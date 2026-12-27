"""
auth.py — Registration, login, logout, eval token, and profile endpoints.
"""
import json
import os
import secrets
from decimal import Decimal
from typing import Optional

import bcrypt
from fastapi import APIRouter, Depends, HTTPException, Header
from sqlalchemy.orm import Session

from backend.database import db
from backend.models import AuthToken, Cart, User, UserProfile
from backend.schemas import EvalTokenInput, LoginInput, ProfileInput, RegisterInput
from backend.utils import bearer_user, is_evaluation_user, profile_allergens

router = APIRouter()


@router.post("/api/auth/register")
def register(payload: RegisterInput, session: Session = Depends(db)):
    if session.query(User).filter(User.email == payload.email.lower()).first():
        raise HTTPException(409, "Email already registered")
    if payload.diet.lower() not in ("any", "veg", "jain", "eggetarian", "nonveg"):
        raise HTTPException(400, "Supported diets: any, veg, jain, eggetarian, nonveg")
    user_id = "user-" + secrets.token_hex(10)
    token = "tg_" + secrets.token_urlsafe(32)
    password_hash = bcrypt.hashpw(
        payload.password.encode(), bcrypt.gensalt()
    ).decode()
    user = User(
        id=user_id,
        email=payload.email.lower(),
        password_hash=password_hash,
        name=payload.name,
    )
    session.add(user)
    session.flush()
    session.add(UserProfile(
        user_id=user_id,
        diet="any",
        allergens="[]",
        city=payload.city,
        address=payload.address,
        budget=Decimal(str(payload.budget)),
    ))
    session.add(Cart(id="cart-" + secrets.token_hex(8), user_id=user_id, version=0))
    session.add(AuthToken(token=token, user_id=user_id))
    session.commit()
    return {
        "token": token,
        "user": {"id": user_id, "name": payload.name, "email": payload.email.lower()},
    }


@router.post("/api/auth/login")
def login(payload: LoginInput, session: Session = Depends(db)):
    user = session.query(User).filter(User.email == payload.email.lower()).first()
    if not user or not user.password_hash:
        raise HTTPException(401, "Invalid email or password")
    if not bcrypt.checkpw(payload.password.encode(), user.password_hash.encode()):
        raise HTTPException(401, "Invalid email or password")
    auth = session.query(AuthToken).filter(AuthToken.user_id == user.id).first()
    if not auth:
        auth = AuthToken(token="tg_" + secrets.token_urlsafe(32), user_id=user.id)
        session.add(auth)
        session.commit()
        session.refresh(auth)
    return {
        "token": auth.token,
        "user": {"id": user.id, "name": user.name, "email": user.email},
    }


@router.post("/api/auth/logout")
def logout(
    authorization: Optional[str] = Header(default=None),
    user: User = Depends(bearer_user),
    session: Session = Depends(db),
):
    token = authorization.split(" ", 1)[1].strip()
    auth = session.query(AuthToken).filter(
        AuthToken.token == token, AuthToken.user_id == user.id
    ).first()
    if auth:
        session.delete(auth)
        session.commit()
    return {"ok": True}


@router.post("/api/eval/token")
def eval_token(payload: EvalTokenInput, session: Session = Depends(db)):
    if payload.diet not in ("veg", "jain", "eggetarian", "nonveg"):
        raise HTTPException(400, "Supported diets: veg, jain, eggetarian, nonveg")
    user_id = "eval-" + secrets.token_hex(10)
    token = "tg_" + secrets.token_urlsafe(32)
    user = User(
        id=user_id,
        email=f"{user_id}@eval.twiggy.local",
        name="Evaluation User",
    )
    session.add(user)
    session.flush()
    session.add(UserProfile(
        user_id=user_id,
        diet=payload.diet,
        allergens=json.dumps(payload.allergens),
        city=payload.city,
        budget=Decimal(str(payload.budget)),
    ))
    session.add(Cart(id="cart-" + secrets.token_hex(8), user_id=user_id, version=0))
    session.add(AuthToken(token=token, user_id=user_id))
    session.commit()
    return {"token": token}


@router.get("/api/profile")
def get_profile(user: User = Depends(bearer_user), session: Session = Depends(db)):
    p = session.query(UserProfile).filter(UserProfile.user_id == user.id).first()
    return {
        "id": user.id,
        "name": user.name,
        "email": user.email,
        "city": p.city if p else "",
        "address": p.address if p else "",
        "diet": p.diet if p else "any",
        "allergens": json.loads(p.allergens) if p else [],
        "budget": float(p.budget) if p else 500,
        "lat": p.lat if p else None,
        "lng": p.lng if p else None,
    }


@router.put("/api/profile")
def update_profile(
    payload: ProfileInput,
    user: User = Depends(bearer_user),
    session: Session = Depends(db),
):
    evaluation_user = is_evaluation_user(user)
    if (
        evaluation_user
        and payload.diet is not None
        and payload.diet.lower() not in ("any", "veg", "jain", "eggetarian", "nonveg")
    ):
        raise HTTPException(400, "Supported diets: any, veg, jain, eggetarian, nonveg")
    p = session.query(UserProfile).filter(UserProfile.user_id == user.id).first()
    if not p:
        p = UserProfile(user_id=user.id)
        session.add(p)
    if payload.name is not None:
        user.name = payload.name
    for field in ("city", "address", "lat", "lng"):
        value = getattr(payload, field)
        if value is not None:
            setattr(p, field, value)
    if evaluation_user:
        if payload.diet is not None:
            p.diet = payload.diet.lower()
        if payload.allergens is not None:
            p.allergens = json.dumps(payload.allergens)
    else:
        p.diet = "any"
        p.allergens = "[]"
    if payload.budget is not None:
        p.budget = Decimal(str(payload.budget))
    session.commit()
    return get_profile(user, session)
