"""
restaurants.py — Restaurant search, detail, menu, and dish endpoints.
"""
import json
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from backend.database import db
from backend.models import Dish, Restaurant
from backend.utils import (
    delivery_eta,
    normalize_allergen,
    restaurant_delivery_eta,
)

router = APIRouter()


@router.get("/api/restaurants")
def search_restaurants(
    city: Optional[str] = None,
    cuisine: Optional[str] = None,
    diet: Optional[str] = None,
    vegetarian: Optional[bool] = None,
    jain: Optional[bool] = None,
    max_price: Optional[float] = None,
    min_rating: Optional[float] = None,
    max_delivery_eta: Optional[int] = None,
    latitude: Optional[float] = None,
    longitude: Optional[float] = None,
    open: Optional[bool] = None,
    q: Optional[str] = None,
    session: Session = Depends(db),
):
    query = session.query(Restaurant)
    if city:
        query = query.filter(Restaurant.city.ilike(f"%{city}%"))
    if cuisine:
        query = query.filter(Restaurant.cuisine.ilike(f"%{cuisine}%"))
    if min_rating is not None:
        query = query.filter(Restaurant.rating >= min_rating)
    if open is not None:
        query = query.filter(Restaurant.is_open == open)
    if q:
        query = query.filter(
            (Restaurant.name.ilike(f"%{q}%"))
            | (Restaurant.cuisine.ilike(f"%{q}%"))
            | (Restaurant.dishes.any(Dish.name.ilike(f"%{q}%")))
        )
    rows = query.all()
    result = []
    for r in rows:
        dishes = r.dishes
        available_prices = [float(d.price) for d in dishes if d.available]
        if diet:
            if diet == "veg":
                dishes = [d for d in dishes if d.veg_type == "veg"]
            elif diet == "jain":
                dishes = [d for d in dishes if d.jain_friendly]
            elif diet == "eggetarian":
                dishes = [d for d in dishes if d.veg_type in ("veg", "egg")]
        if vegetarian:
            dishes = [d for d in dishes if d.veg_type == "veg"]
        if jain:
            dishes = [d for d in dishes if d.jain_friendly]
        if max_price is not None:
            dishes = [d for d in dishes if float(d.price) <= max_price]
        if max_delivery_eta is not None:
            dishes = [
                d for d in dishes
                if delivery_eta(session, r, None, d.prep_minutes, latitude, longitude)
                <= max_delivery_eta
            ]
        if not dishes and (
            diet or vegetarian or jain or max_price is not None or max_delivery_eta is not None
        ):
            continue
        result.append({
            "id": r.id,
            "name": r.name,
            "city": r.city,
            "cuisine": r.cuisine,
            "description": r.description,
            "lat": r.lat,
            "lng": r.lng,
            "rating": r.rating,
            "open_hours": r.open_hours,
            "is_open": r.is_open,
            "price_band": r.price_band,
            "min_item_price": min(available_prices) if available_prices else None,
            "max_item_price": max(available_prices) if available_prices else None,
            "estimated_delivery_eta": restaurant_delivery_eta(
                session, r, None, dishes, latitude, longitude
            ),
        })
    return {"restaurants": result, "count": len(result)}


@router.get("/api/restaurants/{restaurant_id}")
def restaurant_detail(restaurant_id: str, session: Session = Depends(db)):
    r = session.query(Restaurant).filter(Restaurant.id == restaurant_id).first()
    if not r:
        raise HTTPException(404, "Restaurant not found")
    return {
        "id": r.id,
        "name": r.name,
        "city": r.city,
        "cuisine": r.cuisine,
        "description": r.description,
        "lat": r.lat,
        "lng": r.lng,
        "rating": r.rating,
        "open_hours": r.open_hours,
        "is_open": r.is_open,
        "price_band": r.price_band,
    }


@router.get("/api/restaurants/{restaurant_id}/menu")
def get_menu(
    restaurant_id: str,
    diet: Optional[str] = None,
    jain: Optional[bool] = None,
    allergens: Optional[str] = None,
    session: Session = Depends(db),
):
    r = session.query(Restaurant).filter(Restaurant.id == restaurant_id).first()
    if not r:
        raise HTTPException(404, "Restaurant not found")
    dishes = session.query(Dish).filter(Dish.restaurant_id == restaurant_id).all()
    if diet:
        if diet == "veg":
            dishes = [d for d in dishes if d.veg_type == "veg"]
        elif diet == "jain":
            dishes = [d for d in dishes if d.jain_friendly]
        elif diet == "eggetarian":
            dishes = [d for d in dishes if d.veg_type in ("veg", "egg")]
    if jain:
        dishes = [d for d in dishes if d.jain_friendly]
    if allergens:
        blocked = {
            normalize_allergen(value)
            for value in allergens.split(",")
            if value.strip()
        }
        dishes = [
            d for d in dishes
            if not blocked.intersection(
                normalize_allergen(value)
                for value in json.loads(d.allergens or "[]")
            )
        ]
    return {
        "restaurant": restaurant_detail(restaurant_id, session),
        "dishes": [
            {
                "id": d.id,
                "name": d.name,
                "description": d.description,
                "veg_type": d.veg_type,
                "jain_friendly": d.jain_friendly,
                "spice_level": d.spice_level,
                "allergens": json.loads(d.allergens),
                "price": float(d.price),
                "prep_minutes": d.prep_minutes,
                "rating": d.rating,
                "available": d.available,
            }
            for d in dishes
        ],
    }


@router.get("/api/dishes/{dish_id}")
def dish_detail(dish_id: str, session: Session = Depends(db)):
    d = session.query(Dish).filter(Dish.id == dish_id).first()
    if not d:
        raise HTTPException(404, "Dish not found")
    return {
        "id": d.id,
        "restaurant_id": d.restaurant_id,
        "name": d.name,
        "description": d.description,
        "veg_type": d.veg_type,
        "jain_friendly": d.jain_friendly,
        "spice_level": d.spice_level,
        "allergens": json.loads(d.allergens),
        "price": float(d.price),
        "prep_minutes": d.prep_minutes,
        "rating": d.rating,
        "available": d.available,
    }
