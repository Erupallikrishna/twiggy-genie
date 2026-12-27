"""
seed.py — Database seeding, schema migration and diagnostic endpoints.
"""
import json
import os
from datetime import datetime
from decimal import Decimal
from typing import Optional

import httpx
from fastapi import APIRouter, Depends
from sqlalchemy import inspect, text
from sqlalchemy.orm import Session

from backend.database import SessionLocal, engine, db
from backend.models import Dish, Restaurant
from backend.utils import delivery_eta

DATA_DIR = os.getenv(
    "DATA_DIR",
    os.path.join(os.path.dirname(__file__), "..", "twiggy_genie_v1"),
)

router = APIRouter()


def ensure_schema():
    inspector = inspect(engine)
    tables = inspector.get_table_names()
    if "group_orders" not in tables:
        with engine.begin() as conn:
            conn.execute(text("""
                CREATE TABLE IF NOT EXISTS group_orders (
                    id VARCHAR PRIMARY KEY,
                    code VARCHAR,
                    owner_user_id VARCHAR NOT NULL REFERENCES users(id),
                    city VARCHAR DEFAULT '',
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
                )
            """))
            conn.execute(text("""
                CREATE TABLE IF NOT EXISTS group_order_items (
                    id VARCHAR PRIMARY KEY,
                    group_order_id VARCHAR NOT NULL REFERENCES group_orders(id),
                    user_id VARCHAR NOT NULL REFERENCES users(id),
                    dish_id VARCHAR NOT NULL REFERENCES dishes(id),
                    quantity INTEGER NOT NULL DEFAULT 1
                )
            """))
            conn.execute(text(
                "CREATE UNIQUE INDEX IF NOT EXISTS uq_group_orders_code ON group_orders(code)"
            ))
    if "group_orders" in tables:
        columns = {col["name"] for col in inspector.get_columns("group_orders")}
        with engine.begin() as conn:
            if "code" not in columns:
                conn.execute(text("ALTER TABLE group_orders ADD COLUMN code VARCHAR"))
                conn.execute(text(
                    "CREATE UNIQUE INDEX IF NOT EXISTS uq_group_orders_code ON group_orders(code)"
                ))
            if "city" not in columns:
                conn.execute(text("ALTER TABLE group_orders ADD COLUMN city VARCHAR DEFAULT ''"))
            if "owner_user_id" not in columns:
                conn.execute(text(
                    "ALTER TABLE group_orders ADD COLUMN owner_user_id VARCHAR NOT NULL DEFAULT ''"
                ))
            if "share_code_hash" not in columns:
                conn.execute(text(
                    "ALTER TABLE group_orders ADD COLUMN share_code_hash VARCHAR"
                ))


def seed_dataset():
    session = SessionLocal()
    restaurants_path = os.path.join(DATA_DIR, "restaurants.json")
    dishes_path = os.path.join(DATA_DIR, "dishes.json")
    if not os.path.exists(restaurants_path) or not os.path.exists(dishes_path):
        session.close()
        return
    with open(restaurants_path, "r", encoding="utf-8") as f:
        restaurants = json.load(f)
    with open(dishes_path, "r", encoding="utf-8") as f:
        dishes = json.load(f)
    for r in restaurants:
        if not session.query(Restaurant).filter(Restaurant.id == r["id"]).first():
            session.add(Restaurant(
                id=r["id"], name=r["name"], city=r["city"], cuisine=r["cuisine"],
                description=r.get("description", ""), lat=float(r["lat"]),
                lng=float(r["lng"]), rating=float(r.get("rating", 0)),
                open_hours=r.get("open_hours", ""),
                is_open=bool(r.get("is_open", True)),
                price_band=int(r.get("price_band", 1)),
            ))
    session.commit()
    for d in dishes:
        if not session.query(Dish).filter(Dish.id == d["id"]).first():
            session.add(Dish(
                id=d["id"], restaurant_id=d["restaurant_id"], name=d["name"],
                description=d.get("description", ""), veg_type=d["veg_type"],
                jain_friendly=bool(d.get("jain_friendly", False)),
                spice_level=int(d.get("spice_level", 1)),
                allergens=json.dumps(d.get("allergens", [])),
                price=Decimal(str(d["price"])), prep_minutes=int(d["prep_minutes"]),
                rating=float(d.get("rating", 0)), available=True,
            ))
    session.commit()
    session.close()


def seed_startup():
    seed_dataset()
    ensure_schema()


@router.get("/api/health")
def health(session: Session = Depends(db)):
    return {
        "status": "ok",
        "restaurants": session.query(Restaurant).count(),
        "dishes": session.query(Dish).count(),
    }


@router.get("/api/llm/status")
def llm_status():
    return {
        "configured": bool(os.getenv("LLM_API_KEY") and os.getenv("LLM_BASE_URL")),
        "base_url": os.getenv("LLM_BASE_URL", ""),
        "model": os.getenv("LLM_MODEL", "auto"),
    }


@router.get("/api/suggestions")
def suggestions(
    city: Optional[str] = None,
    lat: Optional[float] = None,
    lng: Optional[float] = None,
    session: Session = Depends(db),
):
    hour = datetime.now().hour
    if 5 <= hour < 11:
        time_bucket = "breakfast"
        preferred = ["tiffin", "idli", "dosa", "upma", "poha"]
    elif 11 <= hour < 16:
        time_bucket = "lunch"
        preferred = ["biryani", "thali", "rice", "curry"]
    elif 16 <= hour < 19:
        time_bucket = "snack"
        preferred = ["samosa", "tea", "coffee", "chaat"]
    else:
        time_bucket = "dinner"
        preferred = ["biryani", "curry", "naan", "paneer"]
    weather = "clear"
    try:
        if lat is not None and lng is not None:
            r = httpx.get(
                f"https://api.open-meteo.com/v1/forecast"
                f"?latitude={lat}&longitude={lng}"
                f"&current=temperature_2m,weather_code",
                timeout=4,
            )
            if r.status_code == 200:
                data = r.json()
                temp = data.get("current", {}).get("temperature_2m")
                code = data.get("current", {}).get("weather_code", 0)
                if code and code >= 51:
                    weather = "rainy"
                elif temp is not None and temp < 18:
                    weather = "cold"
                elif temp is not None and temp > 32:
                    weather = "hot"
    except Exception:
        pass
    if weather == "rainy":
        preferred = ["soup", "tea", "coffee", "hot"] + preferred
    elif weather == "cold":
        preferred = ["soup", "tea", "coffee", "hot", "biryani"] + preferred
    elif weather == "hot":
        preferred = ["lassi", "juice", "salad", "cold"] + preferred
    query = session.query(Dish).filter(Dish.available == True)
    if city:
        query = query.join(Restaurant).filter(Restaurant.city.ilike(f"%{city}%"))
    dishes = query.all()
    picks = []
    seen = set()
    for dish in dishes:
        name_l = dish.name.lower()
        if any(p in name_l for p in preferred) and dish.id not in seen:
            seen.add(dish.id)
            picks.append(dish)
            if len(picks) >= 8:
                break
    if not picks:
        picks = [d for d in dishes if d.id not in seen][:8]
    result = []
    for dish in picks:
        r = session.query(Restaurant).filter(Restaurant.id == dish.restaurant_id).first()
        if not r:
            continue
        result.append({
            "dish_id": dish.id,
            "dish_name": dish.name,
            "price": float(dish.price),
            "restaurant": r.name,
            "city": r.city,
            "estimated_total": round(float(dish.price) * 1.05 + 49, 2),
        })
    return {
        "time_bucket": time_bucket,
        "weather": weather,
        "hour": hour,
        "suggestions": result,
    }
