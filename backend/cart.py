"""
cart.py — Cart view, add, update, remove, and clear endpoints.
"""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from backend.database import db
from backend.models import CartItem, Dish, User, UserProfile
from backend.utils import (
    bearer_user,
    cart_summary,
    ensure_cart,
    set_cart_item_quantity,
)

router = APIRouter()


@router.get("/api/cart")
def view_cart(user: User = Depends(bearer_user), session: Session = Depends(db)):
    cart = ensure_cart(session, user)
    profile = session.query(UserProfile).filter(UserProfile.user_id == user.id).first()
    return cart_summary(session, cart, profile)


@router.post("/api/cart/items")
def add_cart_item(
    payload: dict,
    user: User = Depends(bearer_user),
    session: Session = Depends(db),
):
    dish_id = payload.get("dish_id")
    quantity = int(payload.get("quantity") or 1)
    dish = session.query(Dish).filter(Dish.id == dish_id).first()
    if not dish:
        raise HTTPException(404, "Dish not found")
    profile = session.query(UserProfile).filter(UserProfile.user_id == user.id).first()
    cart, _ = set_cart_item_quantity(session, user, dish, quantity, profile)
    return cart_summary(session, cart, profile)


@router.put("/api/cart/items/{dish_id}")
def update_cart_item(
    dish_id: str,
    payload: dict,
    user: User = Depends(bearer_user),
    session: Session = Depends(db),
):
    quantity = payload.get("quantity")
    if not isinstance(quantity, int) or quantity < 1 or quantity > 20:
        raise HTTPException(400, "Quantity must be between 1 and 20")
    cart = ensure_cart(session, user)
    item = session.query(CartItem).filter(
        CartItem.cart_id == cart.id, CartItem.dish_id == dish_id
    ).first()
    if not item:
        raise HTTPException(404, "Cart item not found")
    profile = session.query(UserProfile).filter(UserProfile.user_id == user.id).first()
    dish = session.query(Dish).filter(Dish.id == dish_id).first()
    if not dish:
        raise HTTPException(404, "Dish not found")
    cart, _ = set_cart_item_quantity(session, user, dish, quantity, profile)
    return cart_summary(session, cart, profile)


@router.delete("/api/cart/items/{dish_id}")
def remove_cart_item(
    dish_id: str,
    user: User = Depends(bearer_user),
    session: Session = Depends(db),
):
    cart = ensure_cart(session, user)
    item = session.query(CartItem).filter(
        CartItem.cart_id == cart.id, CartItem.dish_id == dish_id
    ).first()
    if not item:
        raise HTTPException(404, "Cart item not found")
    session.delete(item)
    cart.version += 1
    session.commit()
    session.refresh(cart)
    profile = session.query(UserProfile).filter(UserProfile.user_id == user.id).first()
    return cart_summary(session, cart, profile)


@router.delete("/api/cart")
def clear_cart(user: User = Depends(bearer_user), session: Session = Depends(db)):
    cart = ensure_cart(session, user)
    if cart.items:
        for item in list(cart.items):
            session.delete(item)
        cart.version += 1
        session.commit()
        session.refresh(cart)
    profile = session.query(UserProfile).filter(UserProfile.user_id == user.id).first()
    return cart_summary(session, cart, profile)
