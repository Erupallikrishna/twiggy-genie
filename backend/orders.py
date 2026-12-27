"""
orders.py — Order preview, placement, tracking, history, cancel, and SSE events.
"""
import json
import os
import secrets
import threading
from datetime import datetime, timedelta
from decimal import Decimal
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from backend.database import SessionLocal, db
from backend.models import (
    Cart,
    Dish,
    Order,
    OrderConfirmation,
    OrderItem,
    OrderStatusHistory,
    Restaurant,
    User,
    UserProfile,
)
from backend.utils import (
    bearer_user,
    cart_summary,
    delivery_eta,
    ensure_cart,
)

CONFIRM_TTL_SECONDS = int(os.getenv("CONFIRM_TTL_SECONDS", "600"))

router = APIRouter()


def serialize_order(session: Session, order: Order) -> dict:
    return {
        "order_id": order.id,
        "restaurant": {
            "id": order.restaurant.id,
            "name": order.restaurant.name,
            "city": order.restaurant.city,
        },
        "items": [
            {
                "dish_id": i.dish_id,
                "name": i.name,
                "quantity": i.quantity,
                "unit_price": float(i.unit_price),
            }
            for i in order.items
        ],
        "subtotal": float(order.subtotal),
        "delivery_fee": float(order.delivery_fee),
        "tax": float(order.tax),
        "grand_total": float(order.grand_total),
        "address": order.address,
        "status": order.status,
        "status_history": [
            {
                "status": h.status,
                "changed_at": h.changed_at.isoformat() + "Z",
            }
            for h in sorted(order.history, key=lambda x: x.changed_at)
        ],
        "estimated_delivery": (
            order.estimated_delivery.isoformat() + "Z"
            if order.estimated_delivery
            else None
        ),
        "created_at": order.created_at.isoformat() + "Z",
    }


@router.post("/api/orders/preview")
def preview_order(user: User = Depends(bearer_user), session: Session = Depends(db)):
    cart = ensure_cart(session, user)
    profile = session.query(UserProfile).filter(UserProfile.user_id == user.id).first()
    summary = cart_summary(session, cart, profile)
    if not summary["items"]:
        raise HTTPException(400, "Cart is empty")
    rid = summary["restaurant"]["id"]
    restaurant = session.query(Restaurant).filter(Restaurant.id == rid).first()
    if not restaurant or not restaurant.is_open:
        raise HTTPException(400, "Restaurant is closed")
    snapshot = json.dumps(summary, sort_keys=True)
    confirmation_id = "confirm-" + secrets.token_urlsafe(32)
    confirmation = OrderConfirmation(
        id=confirmation_id,
        user_id=user.id,
        cart_id=cart.id,
        cart_version=cart.version,
        snapshot=snapshot,
        expires_at=datetime.utcnow() + timedelta(seconds=CONFIRM_TTL_SECONDS),
    )
    session.add(confirmation)
    session.commit()
    return {
        **summary,
        "confirmation_id": confirmation_id,
        "expires_at": confirmation.expires_at.isoformat() + "Z",
        "requires_confirmation": True,
        "requires_extra_approval": summary["grand_total"] > 2000,
    }


@router.post("/api/orders")
def place_order(
    payload: dict,
    user: User = Depends(bearer_user),
    session: Session = Depends(db),
):
    confirmation_id = payload.get("confirmation_id")
    confirmation = session.query(OrderConfirmation).filter(
        OrderConfirmation.id == confirmation_id,
        OrderConfirmation.user_id == user.id,
    ).first()
    if not confirmation:
        raise HTTPException(404, "Invalid confirmation ID")
    if confirmation.consumed:
        raise HTTPException(400, "Confirmation ID has already been consumed")
    if confirmation.expires_at < datetime.utcnow():
        raise HTTPException(400, "Confirmation ID has expired")
    cart = session.query(Cart).filter(
        Cart.id == confirmation.cart_id, Cart.user_id == user.id
    ).first()
    if not cart or cart.version != confirmation.cart_version:
        raise HTTPException(409, "Cart changed after preview")
    profile = session.query(UserProfile).filter(UserProfile.user_id == user.id).first()
    summary = cart_summary(session, cart, profile)
    if json.dumps(summary, sort_keys=True) != confirmation.snapshot:
        raise HTTPException(409, "Order snapshot changed")
    if summary["grand_total"] > 2000 and payload.get("extra_approval") is not True:
        raise HTTPException(
            400, "Orders over ₹2,000 require an additional explicit approval"
        )
    if not summary["items"]:
        raise HTTPException(400, "Cart is empty")
    restaurant_id = summary["restaurant"]["id"]
    restaurant = session.query(Restaurant).filter(Restaurant.id == restaurant_id).first()
    if not restaurant or not restaurant.is_open:
        raise HTTPException(400, "Restaurant is closed")
    try:
        confirmation.consumed = True
        confirmation.consumed_at = datetime.utcnow()
        order_id = "ORD-" + secrets.token_hex(8).upper()
        profile_address = profile.address if profile and profile.address else "No address configured"
        estimated = datetime.utcnow() + timedelta(
            minutes=delivery_eta(
                session,
                restaurant,
                profile,
                max(
                    session.query(Dish).filter(Dish.id == i["dish_id"]).first().prep_minutes
                    for i in summary["items"]
                ) if summary["items"] else 15,
            )
        )
        order = Order(
            id=order_id,
            user_id=user.id,
            restaurant_id=restaurant_id,
            status="PLACED",
            subtotal=Decimal(str(summary["subtotal"])),
            delivery_fee=Decimal(str(summary["delivery_fee"])),
            tax=Decimal(str(summary["tax"])),
            grand_total=Decimal(str(summary["grand_total"])),
            address=profile_address,
            estimated_delivery=estimated,
        )
        session.add(order)
        for item in summary["items"]:
            session.add(OrderItem(
                id="oi-" + secrets.token_hex(8),
                order_id=order_id,
                dish_id=item["dish_id"],
                name=item["name"],
                quantity=item["quantity"],
                unit_price=Decimal(str(item["unit_price"])),
            ))
        session.add(OrderStatusHistory(
            id="osh-" + secrets.token_hex(8), order_id=order_id, status="PLACED"
        ))
        for ci in list(cart.items):
            session.delete(ci)
        cart.version += 1
        session.commit()
        session.refresh(order)
        return track_order(order_id, user, session)
    except Exception:
        session.rollback()
        raise


@router.get("/api/orders")
def order_history(user: User = Depends(bearer_user), session: Session = Depends(db)):
    orders = (
        session.query(Order)
        .filter(Order.user_id == user.id)
        .order_by(Order.created_at.desc())
        .all()
    )
    return {"orders": [serialize_order(session, o) for o in orders]}


@router.get("/api/orders/{order_id}")
def track_order(
    order_id: str,
    user: User = Depends(bearer_user),
    session: Session = Depends(db),
):
    order = session.query(Order).filter(
        Order.id == order_id, Order.user_id == user.id
    ).first()
    if not order:
        raise HTTPException(404, "Order not found")
    return serialize_order(session, order)


@router.post("/api/orders/{order_id}/cancel")
def cancel_order(
    order_id: str,
    user: User = Depends(bearer_user),
    session: Session = Depends(db),
):
    order = session.query(Order).filter(
        Order.id == order_id, Order.user_id == user.id
    ).first()
    if not order:
        raise HTTPException(404, "Order not found")
    if order.status not in ("PLACED", "ACCEPTED"):
        raise HTTPException(400, f"Order cannot be cancelled in {order.status} status")
    order.status = "CANCELLED"
    session.add(OrderStatusHistory(
        id="osh-" + secrets.token_hex(8), order_id=order.id, status="CANCELLED"
    ))
    session.commit()
    session.refresh(order)
    return serialize_order(session, order)


@router.get("/api/orders/{order_id}/events")
def order_events(
    order_id: str,
    user: User = Depends(bearer_user),
    session: Session = Depends(db),
):
    order = session.query(Order).filter(
        Order.id == order_id, Order.user_id == user.id
    ).first()
    if not order:
        raise HTTPException(404, "Order not found")
    owner_id = user.id

    def stream():
        db2 = SessionLocal()
        try:
            last_status = None
            while True:
                latest = db2.query(Order).filter(
                    Order.id == order_id,
                    Order.user_id == owner_id,
                ).first()
                if not latest:
                    break
                if latest.status != last_status:
                    yield f"data: {json.dumps(serialize_order(db2, latest))}\n\n"
                    last_status = latest.status
                if latest.status in ("DELIVERED", "CANCELLED"):
                    break
                threading.Event().wait(2)
                db2.expire_all()
        finally:
            db2.close()

    return StreamingResponse(stream(), media_type="text/event-stream")


def advance_order_simulator():
    intervals = [
        ("ACCEPTED", 5),
        ("PREPARING", 10),
        ("OUT_FOR_DELIVERY", 15),
        ("DELIVERED", 20),
    ]
    while True:
        threading.Event().wait(5)
        session = SessionLocal()
        now = datetime.utcnow()
        try:
            orders = session.query(Order).filter(
                Order.status.notin_(["DELIVERED", "CANCELLED"])
            ).all()
            for order in orders:
                age = (now - order.created_at).total_seconds()
                target = order.status
                for status, seconds in intervals:
                    if age >= int(os.getenv("ORDER_" + status, str(seconds))):
                        target = status
                if target != order.status:
                    order.status = target
                    session.add(OrderStatusHistory(
                        id="osh-" + secrets.token_hex(8),
                        order_id=order.id,
                        status=target,
                    ))
            session.commit()
        finally:
            session.close()


# Start simulator thread when module is imported
simulator_thread = threading.Thread(target=advance_order_simulator, daemon=True)
simulator_thread.start()
