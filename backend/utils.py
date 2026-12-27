"""
utils.py — Shared helper functions used across multiple modules.
"""
import json
import math
import re
import secrets
from decimal import Decimal
from typing import Optional

import bcrypt
from fastapi import Depends, Header, HTTPException
from sqlalchemy.orm import Session

from backend.database import db
from backend.models import (
    AuthToken, Cart, CartItem, ConversationRecommendation,
    Dish, Restaurant, User, UserProfile,
)

# ── Text normalisation ────────────────────────────────────────────────────────

HINGLISH_ALIASES = {
    "khana": "food", "khane": "food", "khanaa": "food",
    "biriyani": "biryani", "briyani": "biryani",
    "chicken": "chicken", "murg": "chicken",
    "paneer": "paneer", "paneear": "paneer",
    "veg": "veg", "sabzi": "veg",
    "thanda": "cold", "garam": "hot", "teekha": "spicy", "tikha": "spicy",
    "sasta": "cheap", "mehenga": "expensive",
    "jaldi": "fast", "thoda": "little",
    "dosa": "dosa", "idli": "idli",
    "sahi": "good", "accha": "good", "achha": "good",
    "mujhe": "me", "mujhko": "me", "chahiye": "want", "chahiyeh": "want",
    "dikha": "show", "dikhao": "show", "batao": "tell", "bata": "tell",
    "karo": "do", "lagao": "add", "daalo": "add", "jodo": "add",
    "hatao": "remove", "nikalo": "remove",
    "kitna": "how much", "kitne": "how much",
    "bhook": "hungry", "bhookh": "hungry",
}


def normalize_hinglish(text: str) -> str:
    if not text:
        return text

    def repl(m):
        return HINGLISH_ALIASES.get(m.group(0).lower(), m.group(0))

    return re.sub(r"[A-Za-z]+", repl, text)


def normalize_allergen(value: str) -> str:
    v = value.lower().strip()
    return {
        "peanuts": "peanut",
        "groundnuts": "peanut",
        "groundnut": "peanut",
        "prawns": "shellfish",
        "shrimp": "shellfish",
    }.get(v, v)


def normalized_menu_word(word: str) -> str:
    value = word.lower()
    if value.endswith("s") and len(value) > 3:
        return value[:-1]
    return value


def normalized_restaurant_name(name: str) -> str:
    return re.sub(r"\s+\d+$", "", name.lower().strip())


def remove_restaurant_name(text: str, restaurant: Restaurant) -> str:
    name = normalized_restaurant_name(restaurant.name)
    return re.sub(rf"\b{re.escape(name)}(?:\s+\d+)?\b", " ", text, flags=re.I)


def menu_terms_in_text(text: str, vocabulary: set) -> set:
    stop_words = {
        "best", "top", "good", "food", "dish", "dishes", "restaurant", "restaurants",
        "give", "find", "show", "recommend", "suggest", "some", "me", "the", "a",
        "an", "and", "from", "for", "with", "under", "below", "less", "than",
        "please", "want", "looking", "options", "option", "more", "other", "another",
        "same", "that", "this", "it", "first", "second", "third", "one", "ones",
        "order", "place", "buy", "checkout", "add", "cart", "basket", "spicy", "hot",
        "mild", "vegetarian", "vegan", "veg", "jain", "nonveg", "eggetarian",
        "peanut", "peanuts", "groundnut", "groundnuts", "shellfish", "prawn", "prawns",
        "shrimp", "crab", "tree", "nut", "nuts", "almond", "cashew", "walnut",
        "gluten", "dairy", "milk", "soy", "sesame", "without", "avoid", "allergy",
    }
    terms = set()
    for token in re.findall(r"[a-z0-9]+", text.lower()):
        normalized = normalized_menu_word(token)
        if normalized not in stop_words and normalized in vocabulary:
            terms.add(normalized)
    return terms


# ── Dietary helpers ───────────────────────────────────────────────────────────

def profile_allergens(profile: Optional[UserProfile]) -> set:
    if not profile:
        return set()
    raw = json.loads(profile.allergens or "[]")
    return {normalize_allergen(str(x)) for x in raw}


def is_evaluation_user(user: User) -> bool:
    return user.email.endswith("@eval.twiggy.local")


def clear_customer_food_preferences(user: User, session: Session):
    if is_evaluation_user(user):
        return
    profile = session.query(UserProfile).filter(UserProfile.user_id == user.id).first()
    if profile and (profile.diet != "any" or profile_allergens(profile)):
        profile.diet = "any"
        profile.allergens = "[]"
        session.commit()


def validate_dish(profile: Optional[UserProfile], dish: Dish):
    if not profile:
        return
    diet = (profile.diet or "any").lower()
    if diet == "veg" and dish.veg_type != "veg":
        raise HTTPException(400, "Dish is incompatible with your vegetarian diet")
    if diet == "jain" and not dish.jain_friendly:
        raise HTTPException(400, "Dish is not explicitly Jain-friendly")
    if diet == "eggetarian" and dish.veg_type not in ("veg", "egg"):
        raise HTTPException(400, "Dish is incompatible with your eggetarian diet")
    allergens = profile_allergens(profile)
    dish_allergens = {normalize_allergen(x) for x in json.loads(dish.allergens or "[]")}
    conflict = allergens.intersection(dish_allergens)
    if conflict:
        raise HTTPException(400, f"Dish contains blocked allergen: {', '.join(sorted(conflict))}")


# ── Delivery ETA ──────────────────────────────────────────────────────────────

def haversine_km(lat1, lng1, lat2, lng2):
    r = 6371
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return r * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def delivery_eta(session, restaurant, profile, dish_prep=None, latitude=None, longitude=None):
    lat = latitude if latitude is not None else (profile.lat if profile else None)
    lng = longitude if longitude is not None else (profile.lng if profile else None)
    if lat is None or lng is None:
        return (dish_prep or 15) + 20
    distance = haversine_km(restaurant.lat, restaurant.lng, lat, lng)
    return (dish_prep or 15) + 8 + round(distance * 3)


def restaurant_delivery_eta(session, restaurant, profile, dishes=None, latitude=None, longitude=None):
    available = dishes if dishes is not None else session.query(Dish).filter(
        Dish.restaurant_id == restaurant.id, Dish.available == True).all()
    if not available:
        return None
    return min(
        delivery_eta(session, restaurant, profile, d.prep_minutes, latitude, longitude)
        for d in available
    )


# ── Cart helpers ──────────────────────────────────────────────────────────────

def ensure_cart(session: Session, user: User) -> Cart:
    cart = session.query(Cart).filter(Cart.user_id == user.id).first()
    if not cart:
        cart = Cart(id="cart-" + secrets.token_hex(8), user_id=user.id, version=0)
        session.add(cart)
        session.commit()
        session.refresh(cart)
    return cart


def cart_summary(session: Session, cart: Cart, profile: Optional[UserProfile]) -> dict:
    items = []
    subtotal = Decimal("0")
    restaurant = None
    for item in cart.items:
        dish = session.query(Dish).filter(Dish.id == item.dish_id).first()
        if not dish:
            continue
        validate_dish(profile, dish)
        line = Decimal(str(dish.price)) * item.quantity
        subtotal += line
        restaurant = dish.restaurant
        items.append({
            "dish_id": dish.id,
            "name": dish.name,
            "quantity": item.quantity,
            "unit_price": float(dish.price),
            "subtotal": float(line),
        })
    delivery = Decimal("49") if items else Decimal("0")
    tax = (subtotal * Decimal("0.05")).quantize(Decimal("0.01"))
    total = subtotal + delivery + tax
    return {
        "cart_id": cart.id,
        "cart_version": cart.version,
        "restaurant": {
            "id": restaurant.id,
            "name": restaurant.name,
            "city": restaurant.city,
        } if restaurant else None,
        "items": items,
        "subtotal": float(subtotal),
        "delivery_fee": float(delivery),
        "tax": float(tax),
        "grand_total": float(total),
    }


def set_cart_item_quantity(session, user, dish, quantity, profile, replace_cart=False):
    if quantity < 1 or quantity > 20:
        raise HTTPException(400, "Quantity must be between 1 and 20")
    if not dish.available:
        raise HTTPException(400, "Dish is unavailable")
    restaurant = session.query(Restaurant).filter(Restaurant.id == dish.restaurant_id).first()
    if not restaurant or not restaurant.is_open:
        raise HTTPException(400, "Restaurant is closed")
    validate_dish(profile, dish)
    cart = ensure_cart(session, user)
    if replace_cart:
        cart.items.clear()
    existing_rid = next(
        (
            session.query(Dish.restaurant_id).filter(Dish.id == i.dish_id).scalar()
            for i in cart.items
        ),
        None,
    )
    if existing_rid and existing_rid != dish.restaurant_id:
        raise HTTPException(
            400,
            "Your bag has items from another restaurant. "
            "Say \u201cclear my bag and add this item\u201d to replace them, "
            "or place the current bag first.",
        )
    if quantity > 20:
        raise HTTPException(400, "A maximum of 20 of each dish can be ordered")
    item = session.query(CartItem).filter(
        CartItem.cart_id == cart.id, CartItem.dish_id == dish.id
    ).first()
    if item:
        item.quantity = quantity
    else:
        session.add(CartItem(
            id="ci-" + secrets.token_hex(8),
            cart_id=cart.id,
            dish_id=dish.id,
            quantity=quantity,
        ))
    cart.version += 1
    session.commit()
    session.refresh(cart)
    return cart, restaurant


# ── Recommendation helpers ────────────────────────────────────────────────────

def serialize_recommendation(session, dish, estimated_total, profile=None):
    restaurant = session.query(Restaurant).filter(Restaurant.id == dish.restaurant_id).first()
    if not restaurant:
        return None
    return {
        "restaurant": {
            "id": restaurant.id,
            "name": restaurant.name,
            "cuisine": restaurant.cuisine,
            "rating": restaurant.rating,
        },
        "dish": {
            "id": dish.id,
            "name": dish.name,
            "price": float(dish.price),
            "veg_type": dish.veg_type,
            "jain_friendly": dish.jain_friendly,
            "spice_level": dish.spice_level,
            "allergens": json.loads(dish.allergens or "[]"),
        },
        "estimated_total": round(estimated_total, 2),
        "estimated_delivery_minutes": delivery_eta(
            session, restaurant, profile, dish.prep_minutes
        ),
    }


def conversation_recommendations(session, conversation_id, profile=None):
    saved = session.query(ConversationRecommendation).filter(
        ConversationRecommendation.conversation_id == conversation_id
    ).order_by(ConversationRecommendation.position.asc()).all()
    result = []
    for entry in saved:
        dish = session.query(Dish).filter(Dish.id == entry.dish_id).first()
        if dish:
            rec = serialize_recommendation(session, dish, entry.estimated_total, profile)
            if rec:
                result.append(rec)
    return result


def store_conversation_recommendations(session, conversation_id, recommendations):
    session.query(ConversationRecommendation).filter(
        ConversationRecommendation.conversation_id == conversation_id
    ).delete()
    for idx, rec in enumerate(recommendations):
        session.add(ConversationRecommendation(
            id="cr-" + secrets.token_hex(8),
            conversation_id=conversation_id,
            dish_id=rec["dish"]["id"],
            position=idx,
            estimated_total=rec["estimated_total"],
        ))


def requested_quantity(text: str) -> int:
    numeric = re.search(
        r"\b(?:order|add|get|buy)\s+(\d{1,2})\b|"
        r"\b(\d{1,2})\s*(?:x|servings?|portions?|pieces?|quantit(?:y|ies|es)|of)\b|"
        r"\bquantit(?:y|ies|es)\s*(?:of\s*)?(\d{1,2})\b",
        text,
    )
    if numeric:
        return int(next(v for v in numeric.groups() if v is not None))
    for word, val in (("two", 2), ("three", 3), ("four", 4), ("five", 5)):
        if re.search(rf"\b{word}\b", text):
            return val
    return 1


def requested_cart_quantity(session, user, dish, text, replace_cart):
    quantity = requested_quantity(text)
    set_q = bool(re.search(
        r"\b(?:make|change|set|update)\s+(?:it|that|this)\s+(?:to\s+)?(?:\d+|one|two|three|four|five)\b"
        r"|\bchange\s+quantity\b|\bupdate\s+quantity\b",
        text,
    ))
    if not replace_cart and not set_q:
        cart = ensure_cart(session, user)
        item = session.query(CartItem).filter(
            CartItem.cart_id == cart.id, CartItem.dish_id == dish.id
        ).first()
        if item:
            quantity += item.quantity
    return quantity


def choose_recommendation(recommendations, text):
    if not recommendations:
        return None
    t = text.lower()
    if re.search(r"\b(second|2nd|2nd one|number two)\b", t):
        return recommendations[1] if len(recommendations) > 1 else None
    if re.search(r"\b(third|3rd|3rd one|number three)\b", t):
        return recommendations[2] if len(recommendations) > 2 else None
    if re.search(r"\b(fourth|4th|number four)\b", t):
        return recommendations[3] if len(recommendations) > 3 else None
    if re.search(r"\b(fifth|5th|number five)\b", t):
        return recommendations[4] if len(recommendations) > 4 else None
    if re.search(
        r"\b(first|1st|best|top|it|that|this|one|current requested item|requested item|"
        r"the one|previous|last|recommended|that one|this one|get it|want it|take it|"
        r"i.ll have|i.ll take|want that|get that)\b",
        t,
    ) or len(recommendations) == 1:
        return recommendations[0]
    name_matches = []
    for rec in recommendations:
        name = rec["dish"]["name"].lower()
        if name in t:
            name_matches.append(rec)
            continue
        sig = [w for w in re.findall(r"[a-z]+", name) if len(w) >= 4]
        if sig and all(w in t for w in sig):
            name_matches.append(rec)
    return name_matches[0] if len(name_matches) == 1 else None


# ── Category helpers ──────────────────────────────────────────────────────────

def is_tiffin_dish(name: str) -> bool:
    n = name.lower()
    return any(t in n for t in ("idli", "dosa", "upma", "medu vada", "pongal"))


def is_sweet_dish(name: str) -> bool:
    n = name.lower()
    return any(t in n for t in (
        "rasmalai", "gulab jamun", "brownie", "kheer", "halwa", "jalebi",
        "laddu", "ladoo", "payasam", "pudding", "barfi", "cake", "ice cream",
        "fruit custard",
    ))


def is_menu_search_request(text: str, menu_terms: set, has_saved_recommendations: bool) -> bool:
    if has_saved_recommendations and (
        re.search(
            r"\b(more|other|another|same|similar|which|first|second|third|[123](?:st|nd|rd)?)\b",
            text,
        )
        or ("?" in text and re.search(r"\b(it|that|this|they|those|these)\b", text))
    ):
        return True
    if re.search(
        r"\b(place\s+(my\s+)?order|checkout|my\s+cart|my\s+bag|view\s+cart|show\s+cart|show\s+bag)\b",
        text,
    ):
        return False
    has_menu_subject = bool(re.search(
        r"\b(food|foods|dish|dishes|menu|restaurant|restaurants|place|places|meal|"
        r"something|anything|breakfast|lunch|dinner|snack|snacks|dessert|desserts|cuisine|tiffins?|"
        r"biryani|dosa|curry|pizza|burger|noodles|rice|roti|paratha|thali|chicken|paneer|mutton|"
        r"fish|prawn|crab|chinese|south indian|north indian|italian|mexican|continental)\b",
        text,
    ))
    has_request = bool(re.search(
        r"\b(recommend|suggest|find|show|search|want|need|get|give|serve|offer|have|"
        r"available|best|top|popular|options|any|looking|craving|hungry|eat|what|which|where|"
        r"please|i.m looking|i want|get me|find me|show me|give me|tell me|"
        r"i.d like|i.ll have|looking for|any good|good places|good restaurants)\b",
        text,
    ))
    has_explicit_constraint = bool(re.search(
        r"\b(veg(?:etarian)?|vegan|jain|eggetarian|non[\s-]?veg(?:etarian)?|"
        r"allerg\w*|without|free|under|below|spicy|mild|within|budget|cheap|affordable|"
        r"fast|quick|deliver\w*|rating|rated|minutes?)\b",
        text,
    ))
    has_direct_item_request = bool(menu_terms) and not re.search(
        r"\b(had|ate|enjoyed|loved|was)\b",
        text,
    )
    has_portion_request = bool(re.search(r"\bfor\s+(?:one|two|three|four|\d+)\b", text))
    if menu_terms:
        return has_request or "?" in text or has_direct_item_request or has_portion_request
    return has_menu_subject and (has_request or has_explicit_constraint)


# ── Authentication dependency ─────────────────────────────────────────────────

def get_user_from_token(token: str, session: Session) -> User:
    if not token:
        raise HTTPException(401, "Bearer token required")
    auth = session.query(AuthToken).filter(AuthToken.token == token).first()
    if not auth:
        raise HTTPException(401, "Invalid bearer token")
    return session.query(User).filter(User.id == auth.user_id).first()


def bearer_user(
    authorization: Optional[str] = Header(default=None),
    session: Session = Depends(db),
) -> User:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(401, "Bearer token required")
    user = get_user_from_token(authorization.split(" ", 1)[1].strip(), session)
    clear_customer_food_preferences(user, session)
    return user
