"""
group_orders.py — Group order creation, retrieval, and item addition.
"""
import secrets

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from backend.database import db
from backend.models import Dish, GroupOrder, GroupOrderItem, User, UserProfile
from backend.utils import bearer_user

router = APIRouter()


@router.post("/api/group-orders")
def create_group_order(
    user: User = Depends(bearer_user), session: Session = Depends(db)
):
    profile = session.query(UserProfile).filter(UserProfile.user_id == user.id).first()
    code = secrets.token_urlsafe(8)
    go = GroupOrder(
        id="go-" + secrets.token_hex(8),
        code=code,
        share_code_hash=code,
        owner_user_id=user.id,
        city=profile.city if profile else "",
        status="OPEN",
    )
    session.add(go)
    session.commit()
    return {"code": code, "share_url": f"/group-order/{code}"}


@router.get("/api/group-orders/{code}")
def get_group_order(code: str, session: Session = Depends(db)):
    go = session.query(GroupOrder).filter(GroupOrder.code == code).first()
    if not go:
        raise HTTPException(404, "Group order not found")
    items = session.query(GroupOrderItem).filter(
        GroupOrderItem.group_order_id == go.id
    ).all()
    result_items = []
    for it in items:
        dish = session.query(Dish).filter(Dish.id == it.dish_id).first()
        item_user = session.query(User).filter(User.id == it.user_id).first()
        if dish:
            result_items.append({
                "id": it.id,
                "user": item_user.name if item_user else "",
                "dish_id": dish.id,
                "dish_name": dish.name,
                "quantity": it.quantity,
                "price": float(dish.price),
            })
    return {
        "code": go.code,
        "city": go.city,
        "owner_user_id": go.owner_user_id,
        "items": result_items,
    }


@router.post("/api/group-orders/{code}/items")
def add_group_order_item(
    code: str,
    payload: dict,
    user: User = Depends(bearer_user),
    session: Session = Depends(db),
):
    go = session.query(GroupOrder).filter(GroupOrder.code == code).first()
    if not go:
        raise HTTPException(404, "Group order not found")
    dish_id = payload.get("dish_id")
    quantity = int(payload.get("quantity") or 1)
    dish = session.query(Dish).filter(Dish.id == dish_id).first()
    if not dish:
        raise HTTPException(404, "Dish not found")
    item = GroupOrderItem(
        id="goi-" + secrets.token_hex(8),
        group_order_id=go.id,
        user_id=user.id,
        dish_id=dish_id,
        quantity=quantity,
    )
    session.add(item)
    session.commit()
    return {"ok": True}
