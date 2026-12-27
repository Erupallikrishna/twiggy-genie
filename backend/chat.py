"""
chat.py — LLM provider helpers, menu recommendation logic, and /api/chat endpoint.
"""
import json
import os
import re
import secrets
from datetime import datetime
from typing import Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from backend.database import SessionLocal, db
from backend.models import (
    Conversation,
    Dish,
    Message,
    Order,
    Restaurant,
    User,
    UserProfile,
)
from backend.schemas import ChatInput
from backend.utils import (
    bearer_user,
    cart_summary,
    choose_recommendation,
    conversation_recommendations,
    delivery_eta,
    ensure_cart,
    is_menu_search_request,
    is_sweet_dish,
    is_tiffin_dish,
    menu_terms_in_text,
    normalize_allergen,
    normalize_hinglish,
    normalized_menu_word,
    normalized_restaurant_name,
    profile_allergens,
    remove_restaurant_name,
    requested_cart_quantity,
    serialize_recommendation,
    set_cart_item_quantity,
    store_conversation_recommendations,
    validate_dish,
)
from backend.conversations import conversation_history
from backend.orders import preview_order, serialize_order

router = APIRouter()

# Reply-language instruction is only applied for these supported codes so the
# default English behaviour (and the evaluation harness) stays unchanged.
SUPPORTED_REPLY_LANGUAGES = {"en": "English", "hi": "Hindi", "te": "Telugu"}


def normalize_reply_language(code: Optional[str]) -> Optional[str]:
    if not code:
        return None
    normalized = code.strip().lower()
    if normalized[:2] not in SUPPORTED_REPLY_LANGUAGES:
        return None
    return normalized[:2]


def provider_messages(
    message: str,
    context: dict,
    history: Optional[list] = None,
    language: Optional[str] = None,
) -> list:
    system = (
        "You are Twiggy Genie, a conversational food ordering assistant.\n\n"
        "## Core rules\n"
        "- Use ONLY the restaurant, dish, cart and profile data in the context JSON. "
        "Never invent dish names, prices, restaurant names, ratings or availability.\n"
        "- Never claim an order was placed unless a backend order result is present.\n"
        "- Never recommend a dish that conflicts with the user allergens or diet.\n"
        "- Before placing an order always present a clear summary and wait for explicit confirmation.\n"
        "- After a successful cart or order action the system already confirms it; keep your reply brief.\n\n"
        "## Context memory\n"
        "- 'restaurants' in the context = current search result. Use these exact IDs.\n"
        "- 'cart' in context = live cart. Reference it for quantities, totals, item names.\n"
        "- 'saved_recommendations' = previous search results still in scope for follow-ups.\n"
        "- When user says 'it', 'that', 'the first one', 'the second', resolve from "
        "recommendations or cart in context, not from your own memory.\n\n"
        "## Natural language understanding\n"
        "- Understand: 'I am craving', 'get me', 'find me', 'show me', 'I want', 'order', "
        "'something spicy', 'arrives fast', 'under X rupees', 'without Y', etc.\n"
        "- Understand dietary keywords: veg, vegetarian, vegan, non-veg, nonveg, jain, eggetarian.\n"
        "- Understand follow-ups: 'make it two', 'change to three', 'remove that', "
        "'show me more', 'something similar', 'what about paneer'.\n\n"
        "## Tone\n"
        "- Be concise, warm and helpful. Never say you cannot help for a valid food request.\n"
        "- If no results found, explain briefly and suggest relaxing a constraint.\n"
        "- Do not use markdown headers or bullet lists in responses unless showing a menu.\n"
    )
    messages = [
        {"role": "system", "content": system},
        {"role": "system", "content": json.dumps(context, ensure_ascii=False)},
    ]
    if language and language in SUPPORTED_REPLY_LANGUAGES:
        messages.append({
            "role": "system",
            "content": (
                f"Always write your entire reply in {SUPPORTED_REPLY_LANGUAGES[language]} using "
                f"the {SUPPORTED_REPLY_LANGUAGES[language]} script. Keep restaurant names and "
                f"dish names exactly as they appear in the supplied data, without translating "
                f"or transliterating them. Numbers may use Western digits."
            ),
        })
    messages.extend(
        {"role": item["role"], "content": item["content"]}
        for item in (history or [])
        if item.get("role") in ("user", "assistant")
        and isinstance(item.get("content"), str)
    )
    messages.append({"role": "user", "content": message})
    return messages


def provider_chat(
    message: str,
    context: dict,
    history: Optional[list] = None,
    language: Optional[str] = None,
    **_kwargs,
) -> tuple:
    base_url = os.getenv("LLM_BASE_URL", "").rstrip("/")
    api_key = os.getenv("LLM_API_KEY", "")
    model = os.getenv("LLM_MODEL", "auto")
    if not base_url or not api_key:
        return "", False
    payload = {
        "model": model,
        "messages": provider_messages(message, context, history, language),
        "stream": False,
        "temperature": 0.2,
    }
    try:
        response = httpx.post(
            f"{base_url}/chat/completions",
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            json=payload,
            timeout=float(os.getenv("LLM_TIMEOUT_SECONDS", "30")),
        )
        response.raise_for_status()
        data = response.json()
        content = data["choices"][0]["message"]["content"]
        return str(content).strip(), True
    except Exception as exc:
        return (
            f"LLM provider unavailable: {type(exc).__name__}. "
            "Please check the provider configuration.",
            True,
        )


def provider_chat_stream(
    message: str,
    context: dict,
    history: Optional[list] = None,
    language: Optional[str] = None,
    **_kwargs,
):
    base_url = os.getenv("LLM_BASE_URL", "").rstrip("/")
    api_key = os.getenv("LLM_API_KEY", "")
    payload = {
        "model": os.getenv("LLM_MODEL", "auto"),
        "messages": provider_messages(message, context, history, language),
        "stream": True,
        "temperature": 0.2,
    }
    try:
        with httpx.stream(
            "POST",
            f"{base_url}/chat/completions",
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            json=payload,
            timeout=float(os.getenv("LLM_TIMEOUT_SECONDS", "30")),
        ) as response:
            response.raise_for_status()
            for line in response.iter_lines():
                if not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if data == "[DONE]":
                    break
                if not data:
                    continue
                chunk = json.loads(data)
                choices = chunk.get("choices") or []
                if not choices:
                    continue
                content = choices[0].get("delta", {}).get("content")
                if content:
                    yield str(content)
    except Exception as exc:
        yield (
            f"LLM provider unavailable: {type(exc).__name__}. "
            "Please check the provider configuration."
        )


def build_menu_recommendations(
    session: Session,
    profile: Optional[UserProfile],
    city: Optional[str],
    text: str,
    history: list,
    cart_state: dict,
    restaurant_id: Optional[str] = None,
) -> tuple:
    all_dishes = session.query(Dish).filter(Dish.available == True).all()
    dish_words = {
        normalized_menu_word(word)
        for dish in all_dishes
        for word in re.findall(r"[a-z0-9]+", dish.name.lower())
    }
    named_restaurant = (
        session.query(Restaurant).filter(Restaurant.id == restaurant_id).first()
        if restaurant_id
        else None
    )
    search_text = (
        remove_restaurant_name(text, named_restaurant) if named_restaurant else text
    )
    query_terms = menu_terms_in_text(search_text, dish_words)
    tiffin_requested = bool(re.search(r"\btiffins?\b", search_text))
    sweet_requested = bool(re.search(r"\b(sweets?|desserts?)\b", search_text))
    if (
        not query_terms
        and not tiffin_requested
        and re.search(
            r"\b(more|other|another|same|similar|that|it|first|second|third|one)\b",
            text,
        )
    ):
        for prior in reversed(history):
            if prior["role"] != "user":
                continue
            query_terms = menu_terms_in_text(prior["content"], dish_words)
            if query_terms:
                break
    if tiffin_requested:
        query_terms = {"tiffin"}
    elif sweet_requested:
        query_terms = {"sweet"}

    constraint_text = " ".join(
        [item["content"].lower() for item in history if item["role"] == "user"] + [text]
    )
    budget_match = list(re.finditer(
        r"(?:under|below|less than|within|budget(?: of)?|₹|rs\.?)\s*₹?\s*(\d{2,5})",
        constraint_text,
    ))
    requested_budget = float(budget_match[-1].group(1)) if budget_match else None
    budget = requested_budget
    eta_matches = list(re.finditer(
        r"\b(?:arriv\w*|deliver\w*|within|in|eta)\s*(?:in|within|under)?\s*(\d{1,3})\s*(?:min(?:ute)?s?)\b",
        constraint_text,
    ))
    maximum_eta = int(eta_matches[-1].group(1)) if eta_matches else None
    requested_allergens = profile_allergens(profile) if profile else set()
    known_allergens = set()
    for dish in all_dishes:
        known_allergens.update(
            normalize_allergen(item) for item in json.loads(dish.allergens or "[]")
        )
    for allergen in known_allergens:
        aliases = {
            "peanut": ("peanut", "peanuts", "groundnut", "groundnuts"),
            "shellfish": ("shellfish", "prawn", "prawns", "shrimp", "crab"),
            "tree_nut": ("tree nut", "tree nuts", "almond", "cashew", "walnut"),
        }.get(allergen, (allergen.replace("_", " "),))
        if any(alias in constraint_text for alias in aliases) and any(
            marker in constraint_text
            for marker in ("allerg", "without", "no ", "free")
        ):
            requested_allergens.add(allergen)
    spicy_requested = any(
        term in constraint_text for term in ("spicy", "spicier", "hot", "fiery")
    )
    if any(term in text for term in ("not spicy", "less spicy", "mild", "no spice")):
        spicy_requested = False
    jain_requested = "jain" in constraint_text and "not jain" not in text
    nonveg_requested = bool(re.search(
        r"\bnon[\s-]?veg(?:etarian)?\b|\bnonvegetarian\b",
        constraint_text,
    ))
    eggetarian_requested = bool(re.search(r"\beggetarian\b", constraint_text))
    vegetarian_requested = (
        bool(re.search(r"\b(vegetarian|vegan)\b", constraint_text))
        and not nonveg_requested
    )
    requested_diet = (
        "jain" if jain_requested else
        "eggetarian" if eggetarian_requested else
        "nonveg" if nonveg_requested else
        "veg" if vegetarian_requested else
        "any"
    )
    available_cuisines = {
        row[0].lower()
        for row in session.query(Restaurant.cuisine).distinct().all()
        if row[0]
    }
    requested_cuisine = next(
        (
            cuisine
            for cuisine in sorted(available_cuisines, key=len, reverse=True)
            if re.search(rf"\b{re.escape(cuisine)}\b", text)
        ),
        None,
    )

    restaurant_query = session.query(Restaurant).filter(Restaurant.is_open == True)
    if city:
        restaurant_query = restaurant_query.filter(
            Restaurant.city.ilike(f"%{city}%")
        )
    if restaurant_id:
        restaurant_query = restaurant_query.filter(Restaurant.id == restaurant_id)
    if requested_cuisine:
        restaurant_query = restaurant_query.filter(
            Restaurant.cuisine.ilike(f"%{requested_cuisine}%")
        )
    restaurants = restaurant_query.all()
    restaurants_by_id = {restaurant.id: restaurant for restaurant in restaurants}
    matching = []
    for dish in all_dishes:
        restaurant = restaurants_by_id.get(dish.restaurant_id)
        if not restaurant:
            continue
        if tiffin_requested and not is_tiffin_dish(dish.name):
            continue
        if sweet_requested and not is_sweet_dish(dish.name):
            continue
        if query_terms and not (tiffin_requested or sweet_requested) and not query_terms.issubset({
            normalized_menu_word(word)
            for word in re.findall(r"[a-z0-9]+", dish.name.lower())
        }):
            continue
        if profile:
            try:
                validate_dish(profile, dish)
            except HTTPException:
                continue
        if jain_requested and not dish.jain_friendly:
            continue
        if nonveg_requested and dish.veg_type != "nonveg":
            continue
        if eggetarian_requested and dish.veg_type not in ("veg", "egg"):
            continue
        if vegetarian_requested and dish.veg_type != "veg":
            continue
        dish_allergens = {
            normalize_allergen(item) for item in json.loads(dish.allergens or "[]")
        }
        if requested_allergens.intersection(dish_allergens):
            continue
        payable = float(dish.price) * 1.05 + 49
        estimated_eta = delivery_eta(session, restaurant, profile, dish.prep_minutes)
        if (budget is not None and payable > budget) or (
            maximum_eta is not None and estimated_eta > maximum_eta
        ):
            continue
        if spicy_requested and dish.spice_level < 3:
            continue
        matching.append((restaurant, dish, payable))

    if tiffin_requested or sweet_requested:
        matching.sort(key=lambda item: (
            -item[0].rating,
            -item[1].rating,
            item[2],
            item[1].name.lower(),
        ))
    else:
        matching.sort(key=lambda item: (
            -(item[1].rating * 0.7 + item[0].rating * 0.3),
            item[2],
            item[1].name.lower(),
        ))

    recommendations = []
    restaurant_request = bool(re.search(r"\brestaurants?\b", text))
    all_results_requested = bool(re.search(r"\b(all|every|each)\b", text))
    return_all_matches = bool(
        restaurant_id
        or (not restaurant_request and (query_terms or all_results_requested))
    )
    used_restaurants = set()
    seen_dish_ids = set()
    for restaurant, dish, payable in matching:
        if dish.id in seen_dish_ids:
            continue
        if not return_all_matches and restaurant.id in used_restaurants:
            continue
        recommendation = serialize_recommendation(session, dish, payable, profile)
        if recommendation:
            recommendations.append(recommendation)
            used_restaurants.add(restaurant.id)
            seen_dish_ids.add(dish.id)
        if not return_all_matches and not all_results_requested and len(recommendations) == 5:
            break

    context = {
        "profile": {
            "diet": profile.diet if profile else "any",
            "allergens": sorted(profile_allergens(profile)) if profile else [],
            "city": city or "",
            "budget": budget,
            "requested_allergens": sorted(requested_allergens),
            "requested_diet": requested_diet,
            "requested_cuisine": requested_cuisine,
            "spicy_requested": spicy_requested,
        },
        "restaurants": [
            {
                "id": item["restaurant"]["id"],
                "name": item["restaurant"]["name"],
                "cuisine": item["restaurant"]["cuisine"],
                "rating": item["restaurant"]["rating"],
                "is_open": True,
                "dish": item["dish"],
                "estimated_total": item["estimated_total"],
                "estimated_delivery_minutes": item["estimated_delivery_minutes"],
            }
            for item in recommendations
        ],
        "cart": cart_state,
    }
    return recommendations, context, query_terms


@router.post("/api/chat")
def chat(
    payload: ChatInput,
    user: User = Depends(bearer_user),
    session: Session = Depends(db),
):
    reply_language = normalize_reply_language(payload.language)
    conversation = None
    if payload.conversation_id:
        conversation = session.query(Conversation).filter(
            Conversation.id == payload.conversation_id,
            Conversation.user_id == user.id,
        ).first()
        if not conversation:
            raise HTTPException(404, "Conversation not found")
    if not conversation:
        conversation = Conversation(
            id="conv-" + secrets.token_hex(8), user_id=user.id
        )
        session.add(conversation)
        session.commit()
    normalized_message = normalize_hinglish(payload.message)
    text = normalized_message.lower()
    history = conversation_history(session, conversation.id)
    if not history:
        conversation.title = normalized_message.strip()[:60] or "New conversation"
    conversation.created_at = datetime.utcnow()
    session.add(Message(
        id="msg-" + secrets.token_hex(8),
        conversation_id=conversation.id,
        role="user",
        content=normalized_message,
    ))
    session.commit()
    profile = session.query(UserProfile).filter(UserProfile.user_id == user.id).first()
    city = payload.city or (profile.city if profile else "")
    restaurant_reference = re.search(
        r"\bfrom\s+(.+?)(?:,|\bwhatever\b|\bwhoever\b|\bto\s+(?:my\s+)?(?:cart|bag|basket)\b|\bplease\b|$)",
        payload.message,
        re.I,
    )
    requested_restaurant_name = (
        restaurant_reference.group(1).strip() if restaurant_reference else ""
    )
    restaurant_candidacy = session.query(Restaurant)
    if city:
        restaurant_candidacy = restaurant_candidacy.filter(
            Restaurant.city.ilike(f"%{city}%")
        )
    city_restaurants = restaurant_candidacy.all()
    exact_restaurant_matches = [
        restaurant for restaurant in city_restaurants
        if restaurant.name.lower() in text
    ]
    if requested_restaurant_name:
        normalized_reference = normalized_restaurant_name(requested_restaurant_name)
        referenced_matches = [
            restaurant for restaurant in city_restaurants
            if normalized_restaurant_name(restaurant.name) == normalized_reference
        ]
    else:
        referenced_matches = []
    restaurant_matches = exact_restaurant_matches or referenced_matches or [
        restaurant for restaurant in city_restaurants
        if re.search(
            rf"\b{re.escape(normalized_restaurant_name(restaurant.name))}\b", text
        )
    ]
    named_restaurant = restaurant_matches[0] if len(restaurant_matches) == 1 else None
    ambiguous_restaurant_request = bool(
        requested_restaurant_name and len(restaurant_matches) > 1
    )
    unknown_restaurant_request = bool(
        requested_restaurant_name
        and not named_restaurant
        and not ambiguous_restaurant_request
        and not re.search(r"\b(cart|bag|basket)\b", requested_restaurant_name)
    )
    cart = ensure_cart(session, user)
    cart_state = (
        cart_summary(session, cart, profile)
        if profile
        else {"items": [], "subtotal": 0, "delivery_fee": 0, "tax": 0, "grand_total": 0}
    )
    saved_recommendations = conversation_recommendations(
        session, conversation.id, profile
    )
    all_dish_names = [row[0] for row in session.query(Dish.name).all()]
    dish_vocabulary = {
        normalized_menu_word(word)
        for name in all_dish_names
        for word in re.findall(r"[a-z0-9]+", name.lower())
    }
    search_text = (
        remove_restaurant_name(text, named_restaurant) if named_restaurant else text
    )
    current_query_terms = menu_terms_in_text(search_text, dish_vocabulary)
    lowered_text = text.lower()
    for (dish_name,) in session.query(Dish.name).all():
        name_lower = dish_name.lower()
        if len(name_lower) >= 4 and name_lower in lowered_text:
            for word in re.findall(r"[a-z0-9]+", name_lower):
                normalized = normalized_menu_word(word)
                if normalized:
                    current_query_terms.add(normalized)
    if re.search(r"\btiffins?\b", search_text):
        current_query_terms = {"tiffin"}
    elif re.search(r"\b(sweets?|desserts?)\b", search_text):
        current_query_terms = {"sweet"}
    cuisine_names = {
        row[0].lower()
        for row in session.query(Restaurant.cuisine).distinct().all()
        if row[0]
    }
    cuisine_requested = any(
        re.search(rf"\b{re.escape(cuisine)}\b", text) for cuisine in cuisine_names
    )
    order_intent = bool(re.search(
        r"\b(order|place|buy|checkout|proceed|confirm order|place order|i want to order)\b",
        text,
    ))
    menu_search_requested = (
        is_menu_search_request(
            text, current_query_terms, bool(saved_recommendations)
        )
        or cuisine_requested
        or bool(named_restaurant)
    ) and not (
        order_intent
        and not current_query_terms
        and not cuisine_requested
        and not named_restaurant
    )
    quantity_edit_intent = bool(re.search(
        r"\b(?:make|change|set|update)\s+(?:it|that|this)\s+(?:to\s+)?(?:\d+|one|two|three|four|five)\b"
        r"|\bchange\s+quantity\b|\bupdate\s+quantity\b",
        text,
    ))
    add_intent = bool(
        re.search(r"\badd\b.*\b(cart|basket|bag)\b", text)
        or re.search(
            r"\b(add|put|get|take|want|i.ll take)\s+(it|that|this|the first|the second|the third|first one|second one|third one)\b",
            text,
        )
        or re.search(
            r"\badd\s+(one|two|three|four|five|\d+)\s+(of\s+)?(the\s+)?(first|second|third|it|that|this|one)\b",
            text,
        )
        or quantity_edit_intent
        or (bool(re.search(r"\b(add|put)\b", text)) and bool(current_query_terms))
    )
    replace_cart_intent = bool(
        re.search(r"\b(clear|empty|remove all|wipe)\b", text)
        and (
            re.search(r"\b(cart|bag|basket)\b", text)
            or re.search(r"\b(clear|empty)\s+(and|then)\b", text)
            or re.search(r"\bclear.*\b(place|order|add|put)\b", text)
        )
    )
    standalone_clear_intent = bool(
        re.search(
            r"\b(clear|empty)\b.*\b(cart|bag|basket|everything|all)\b"
            r"|\b(remove|delete|wipe)\s+(everything|all\s*(items?|dishes?)?|the\s+(cart|bag|basket))\b"
            r"|\b(remove\s+everything|empty\s+everything|clear\s+everything)\b"
            r"|\bremove\s+everything\s+from\b"
            r"|\bempty\s+the\s+bag\b|\bclear\s+the\s+bag\b|\bclear\s+the\s+cart\b",
            text,
        )
        and not (order_intent or add_intent or current_query_terms)
    )
    remove_item_intent = (
        bool(re.search(r"\b(remove|delete|take out|drop)\b", text))
        and not bool(re.search(r"\b(all|everything|every item|entire)\b", text))
        and not add_intent
        and not order_intent
        and not standalone_clear_intent
    )
    action_reference = bool(re.search(
        r"\b(it|that|this|first|second|third|one|best|top|the one|previous|last|recommended|that one|this one)\b",
        text,
    ))
    cart_view_intent = (
        bool(re.search(
            r"\b(cart|basket|bag)\b|\bmy (order|items|bag|cart)\b|\bwhat.s in\b|\bshow (my|the) (cart|bag)\b",
            text,
        ))
        and not (order_intent or add_intent)
        and not standalone_clear_intent
        and not remove_item_intent
    )
    vague_food_request = bool(re.search(
        r"\b(?:something nice|something good|anything nice|anything good|surprise me|what should i eat|"
        r"what.s good|any suggestions|any recommendations|help me choose|not sure what|don.t know what)\b",
        text,
    ))
    unqualified_food_request = bool(
        re.search(r"\b(food|foods|dish|dishes|meal|meals|menu)\b", text)
    ) and not bool(re.search(
        r"\b(restaurants?|veg(?:etarian)?|vegan|jain|eggetarian|non[\s-]?veg|"
        r"spicy|mild|sweet|dessert|tiffin|under|below|without|allerg\w*)\b",
        text,
    ))
    ambiguous_food_request = (
        not saved_recommendations
        and not current_query_terms
        and not cuisine_requested
        and not named_restaurant
        and (vague_food_request or unqualified_food_request)
    )
    trace = []
    answer = ""
    recommendations = []
    pending_order = None

    if any(word in text for word in ("track", "where is", "status", "how long")):
        trace.append({
            "tool": "track_order",
            "input": {"order_id": "latest"},
            "status": "complete",
        })
        latest = (
            session.query(Order)
            .filter(Order.user_id == user.id)
            .order_by(Order.created_at.desc())
            .first()
        )
        if latest:
            rest_obj = session.query(Restaurant).filter(
                Restaurant.id == latest.restaurant_id
            ).first()
            rest_name = rest_obj.name if rest_obj else "the restaurant"
            answer = (
                f"Your latest order ({latest.id}) from {rest_name} is currently {latest.status}."
            )
            if latest.estimated_delivery:
                answer += (
                    f" Estimated delivery: {latest.estimated_delivery.strftime('%H:%M')}."
                )
        else:
            answer = "You don't have any orders yet."
    elif any(word in text for word in ("cancel",)):
        latest = (
            session.query(Order)
            .filter(Order.user_id == user.id)
            .order_by(Order.created_at.desc())
            .first()
        )
        if latest:
            if latest.status in ("PLACED", "ACCEPTED"):
                trace.append({
                    "tool": "cancel_order",
                    "input": {"order_id": latest.id},
                    "status": "confirmation_required",
                })
                answer = (
                    f"Your order {latest.id} is currently {latest.status}. "
                    "Shall I cancel it? Reply 'yes cancel' to confirm."
                )
            elif latest.status in ("DELIVERED", "CANCELLED"):
                answer = (
                    f"Your order {latest.id} is already {latest.status} and cannot be cancelled."
                )
            else:
                trace.append({
                    "tool": "cancel_order",
                    "input": {"order_id": latest.id},
                    "status": "confirmation_required",
                })
                answer = (
                    f"Your order {latest.id} is {latest.status}. "
                    "Cancellation may not be possible at this stage."
                )
        else:
            answer = "You don't have any orders to cancel."
    elif ambiguous_restaurant_request:
        names = ", ".join(restaurant.name for restaurant in restaurant_matches)
        answer = (
            f"I found more than one {requested_restaurant_name} in {city}. "
            f"Which restaurant did you mean: {names}?"
        )
    elif unknown_restaurant_request:
        answer = (
            f"I couldn't find {requested_restaurant_name} in "
            f"{city or 'the available cities'}. "
            "Would you like me to search nearby alternatives?"
        )
    elif (
        order_intent
        and not current_query_terms
        and cart_state["items"]
        and not action_reference
        and not saved_recommendations
        and not replace_cart_intent
    ):
        pending_order = preview_order(user, session)
        trace.append({
            "tool": "preview_order",
            "input": {},
            "status": "confirmation_required",
        })
        extra_approval_text = (
            " Because this exceeds ₹2,000, a second approval is required."
            if pending_order["requires_extra_approval"]
            else ""
        )
        answer = (
            f"Review your bag total of ₹{pending_order['grand_total']:.2f}. "
            f"Confirm below to place this order.{extra_approval_text}"
        )
        cart = ensure_cart(session, user)
        cart_state = cart_summary(session, cart, profile)
    elif cart_view_intent:
        trace.append({"tool": "view_cart", "input": {}, "status": "complete"})
        answer = "Here is your current cart."
    elif standalone_clear_intent:
        if cart_state["items"]:
            cart.items.clear()
            cart.version += 1
            session.commit()
            session.refresh(cart)
            cart_state = cart_summary(session, cart, profile)
            trace.append({"tool": "clear_cart", "input": {}, "status": "complete"})
            answer = "Your bag has been cleared."
        else:
            answer = "Your bag is already empty."
    elif remove_item_intent and cart_state["items"]:
        removed = False
        target_dish = None
        for cart_item in cart_state["items"]:
            item_words = {
                normalized_menu_word(w)
                for w in re.findall(r"[a-z0-9]+", cart_item["name"].lower())
            }
            msg_words = {
                normalized_menu_word(w) for w in re.findall(r"[a-z0-9]+", text)
            }
            if item_words.intersection(msg_words) and len(
                item_words.intersection(msg_words)
            ) >= 1:
                target_dish = session.query(Dish).filter(
                    Dish.id == cart_item["dish_id"]
                ).first()
                break
        if not target_dish and len(cart_state["items"]) == 1 and action_reference:
            target_dish = session.query(Dish).filter(
                Dish.id == cart_state["items"][0]["dish_id"]
            ).first()
        if target_dish:
            db_cart = ensure_cart(session, user)
            item_to_remove = session.query(
                __import__("backend.models", fromlist=["CartItem"]).CartItem
            ).filter(
                __import__("backend.models", fromlist=["CartItem"]).CartItem.cart_id == db_cart.id,
                __import__("backend.models", fromlist=["CartItem"]).CartItem.dish_id == target_dish.id,
            ).first()
            if item_to_remove:
                session.delete(item_to_remove)
                db_cart.version += 1
                session.commit()
                session.refresh(db_cart)
                cart_state = cart_summary(session, db_cart, profile)
                trace.append({
                    "tool": "remove_from_cart",
                    "input": {"dish_id": target_dish.id},
                    "status": "complete",
                })
                answer = f"Removed {target_dish.name} from your bag."
                removed = True
        if not removed:
            if cart_state["items"]:
                items_list = ", ".join(i["name"] for i in cart_state["items"])
                answer = f"Which item should I remove? Your bag has: {items_list}."
            else:
                answer = "Your bag is already empty."
    elif ambiguous_food_request:
        answer = (
            "What kind of food or cuisine are you in the mood for? "
            "You can also mention a budget or dietary need."
        )
    elif quantity_edit_intent and not saved_recommendations:
        answer = "Which dish should I make two of?"
    elif (
        (order_intent or add_intent)
        and not current_query_terms
        and not saved_recommendations
        and not menu_search_requested
    ):
        answer = (
            "Tell me what dish or restaurant you want, or ask me for recommendations first."
        )
    elif (
        (order_intent or add_intent)
        and saved_recommendations
        and (not current_query_terms or action_reference)
    ):
        recommendations = saved_recommendations
        chosen = choose_recommendation(recommendations, text)
        if not chosen:
            answer = (
                "Which recommendation should I add? Say \u201cfirst\u201d, "
                "\u201csecond\u201d, or name the dish."
            )
        else:
            dish = session.query(Dish).filter(Dish.id == chosen["dish"]["id"]).first()
            if not dish or not profile:
                answer = (
                    "I couldn't load that menu item. Please choose another recommendation."
                )
            else:
                try:
                    quantity = requested_cart_quantity(
                        session, user, dish, text, replace_cart_intent
                    )
                    cart, restaurant = set_cart_item_quantity(
                        session,
                        user,
                        dish,
                        quantity,
                        profile,
                        replace_cart=replace_cart_intent,
                    )
                    if order_intent:
                        pending_order = preview_order(user, session)
                        if replace_cart_intent:
                            trace.append({
                                "tool": "clear_cart",
                                "input": {},
                                "status": "complete",
                            })
                        trace.extend([
                            {
                                "tool": "add_to_cart",
                                "input": {"dish_id": dish.id, "quantity": quantity},
                                "status": "complete",
                            },
                            {
                                "tool": "preview_order",
                                "input": {},
                                "status": "confirmation_required",
                            },
                        ])
                        clear_notice = (
                            "Cleared your bag and added "
                            if replace_cart_intent
                            else "Added "
                        )
                        extra_approval_text = (
                            " Because this exceeds ₹2,000, a second approval is required."
                            if pending_order["requires_extra_approval"]
                            else ""
                        )
                        answer = (
                            f"{clear_notice}{quantity} × {dish.name} from {restaurant.name}. "
                            f"Review the total of ₹{pending_order['grand_total']:.2f} and "
                            f"confirm below to place it.{extra_approval_text}"
                        )
                    else:
                        trace.append({
                            "tool": "add_to_cart",
                            "input": {"dish_id": dish.id, "quantity": quantity},
                            "status": "complete",
                        })
                        answer = (
                            f"Added {quantity} × {dish.name} from {restaurant.name} to your bag."
                        )
                    cart_state = cart_summary(session, cart, profile)
                except HTTPException as exc:
                    answer = str(exc.detail)
    else:
        if menu_search_requested:
            trace.append({
                "tool": "search_restaurants",
                "input": {
                    "city": city or None,
                    "search_query": payload.message,
                },
                "status": "complete",
            })
            recommendations, context, query_terms = build_menu_recommendations(
                session,
                profile,
                city,
                text,
                history,
                cart_state,
                named_restaurant.id if named_restaurant else None,
            )
        else:
            query_terms = set()
            context = {
                "profile": {
                    "diet": profile.diet if profile else "any",
                    "allergens": sorted(profile_allergens(profile)) if profile else [],
                    "city": city or "",
                },
                "restaurants": [],
                "cart": cart_state,
                "saved_recommendations": [
                    {
                        "dish_name": r["dish"]["name"],
                        "restaurant_name": r["restaurant"]["name"],
                        "price": r["dish"]["price"],
                        "dish_id": r["dish"]["id"],
                    }
                    for r in saved_recommendations
                ] if saved_recommendations else [],
            }
        if query_terms and not recommendations:
            term_label = " ".join(sorted(query_terms))
            requested_budget = context.get("profile", {}).get("budget")
            if requested_budget is not None:
                answer = (
                    f"I couldn't find {term_label} dishes in {city or 'your selected city'} "
                    f"under ₹{requested_budget:.0f} including estimated charges. "
                    "Would you like to raise the budget or relax a filter?"
                )
            else:
                answer = (
                    f"I couldn't find {term_label} dishes in {city or 'your selected city'} "
                    "that match your preferences. Try another delivery city or ask for a different dish."
                )
        elif menu_search_requested and not recommendations:
            requested_cuisine = context.get("profile", {}).get("requested_cuisine")
            label = requested_cuisine or "menu options"
            requested_budget = context.get("profile", {}).get("budget")
            if requested_budget is not None:
                answer = (
                    f"I couldn't find {label} in {city or 'your selected city'} "
                    f"under ₹{requested_budget:.0f} including estimated charges. "
                    "Would you like to raise the budget or relax a filter?"
                )
            else:
                answer = (
                    f"I couldn't find {label} options in {city or 'your selected city'} "
                    "that match your request. Would you like to try another cuisine or relax a filter?"
                )
        elif order_intent or add_intent:
            chosen = choose_recommendation(recommendations, text)
            if chosen is None and recommendations and (query_terms or order_intent):
                chosen = recommendations[0]
            if not chosen:
                answer = (
                    "Which recommendation should I add? Say \u201cfirst\u201d, "
                    "\u201csecond\u201d, or name the dish."
                )
            elif not profile:
                answer = (
                    "Your food profile is missing. Update your account before placing an order."
                )
            else:
                dish = session.query(Dish).filter(
                    Dish.id == chosen["dish"]["id"]
                ).first()
                if not dish:
                    answer = (
                        "That dish is no longer available. Please choose another recommendation."
                    )
                else:
                    try:
                        quantity = requested_cart_quantity(
                            session, user, dish, text, replace_cart_intent
                        )
                        cart, restaurant = set_cart_item_quantity(
                            session,
                            user,
                            dish,
                            quantity,
                            profile,
                            replace_cart=replace_cart_intent,
                        )
                        if order_intent:
                            pending_order = preview_order(user, session)
                            if replace_cart_intent:
                                trace.append({
                                    "tool": "clear_cart",
                                    "input": {},
                                    "status": "complete",
                                })
                            trace.extend([
                                {
                                    "tool": "add_to_cart",
                                    "input": {
                                        "dish_id": dish.id,
                                        "quantity": quantity,
                                    },
                                    "status": "complete",
                                },
                                {
                                    "tool": "preview_order",
                                    "input": {},
                                    "status": "confirmation_required",
                                },
                            ])
                            clear_notice = (
                                "Cleared your bag and added "
                                if replace_cart_intent
                                else "Added "
                            )
                            extra_approval_text = (
                                " Because this exceeds ₹2,000, a second approval is required."
                                if pending_order["requires_extra_approval"]
                                else ""
                            )
                            answer = (
                                f"{clear_notice}{quantity} × {dish.name} from "
                                f"{restaurant.name}. Review the total of "
                                f"₹{pending_order['grand_total']:.2f} and confirm below "
                                f"to place it.{extra_approval_text}"
                            )
                        else:
                            trace.append({
                                "tool": "add_to_cart",
                                "input": {
                                    "dish_id": dish.id,
                                    "quantity": quantity,
                                },
                                "status": "complete",
                            })
                            answer = (
                                f"Added {quantity} × {dish.name} from "
                                f"{restaurant.name} to your bag."
                            )
                        cart_state = cart_summary(session, cart, profile)
                    except HTTPException as exc:
                        answer = str(exc.detail)

        if not (order_intent or add_intent) and not (
            menu_search_requested and not recommendations
        ):
            answer = ""
        if query_terms == {"tiffin"} and recommendations and not (order_intent or add_intent):
            answer = (
                f"Here are the best-rated restaurants in {city or 'your selected city'} "
                "with tiffin-style items on their menus:"
            )
        elif query_terms == {"sweet"} and recommendations and not (order_intent or add_intent):
            answer = (
                f"Here are the best-rated restaurants in {city or 'your selected city'} "
                "with sweet dishes on their menus:"
            )
        if recommendations and not (order_intent or add_intent):
            store_conversation_recommendations(
                session, conversation.id, recommendations
            )
            session.commit()
        if (
            not answer
            and payload.stream
            and os.getenv("LLM_BASE_URL")
            and os.getenv("LLM_API_KEY")
        ):
            conversation_id = conversation.id
            fallback = (
                "I found these real menu options. Choose one below to add it to your bag."
                if menu_search_requested
                else "I can help you find dishes and restaurants. What are you craving?"
            )

            def stream_response():
                full_answer = ""
                for part in provider_chat_stream(
                    payload.message,
                    context,
                    history,
                    **({'language': reply_language} if reply_language else {}),
                ):
                    full_answer += part
                    yield (
                        "data: "
                        + json.dumps(
                            {"type": "delta", "text": part}, ensure_ascii=False
                        )
                        + "\n\n"
                    )
                if not full_answer:
                    full_answer = fallback
                    yield (
                        "data: "
                        + json.dumps(
                            {"type": "delta", "text": full_answer}, ensure_ascii=False
                        )
                        + "\n\n"
                    )
                stream_db = SessionLocal()
                try:
                    stream_db.add(Message(
                        id="msg-" + secrets.token_hex(8),
                        conversation_id=conversation_id,
                        role="assistant",
                        content=full_answer,
                    ))
                    stream_db.commit()
                finally:
                    stream_db.close()
                yield (
                    "data: "
                    + json.dumps(
                        {
                            "type": "done",
                            "conversation_id": conversation_id,
                            "trace": trace,
                            "cart": cart_state,
                            "recommendations": recommendations,
                            "pending_order": pending_order,
                        },
                        ensure_ascii=False,
                    )
                    + "\n\n"
                )

            return StreamingResponse(
                stream_response(), media_type="text/event-stream"
            )
        if not answer:
            answer, provider_enabled = provider_chat(
                payload.message,
                context,
                history,
                **({'language': reply_language} if reply_language else {}),
            )
            if not provider_enabled:
                answer = (
                    "I found these real menu options. Choose one below to add it to your bag."
                    if menu_search_requested
                    else "I can help you find dishes and restaurants. What are you craving?"
                )
            if recommendations and not answer.startswith("LLM provider unavailable"):
                answer = answer or "Here are suitable options from the current menus."

    if not recommendations and not pending_order:
        store_conversation_recommendations(session, conversation.id, [])
        session.commit()
    if payload.stream:
        conversation_id = conversation.id

        def deterministic_stream():
            for start in range(0, len(answer), 28):
                part = answer[start:start + 28]
                yield (
                    "data: "
                    + json.dumps({"type": "delta", "text": part}, ensure_ascii=False)
                    + "\n\n"
                )
            stream_db = SessionLocal()
            try:
                stream_db.add(Message(
                    id="msg-" + secrets.token_hex(8),
                    conversation_id=conversation_id,
                    role="assistant",
                    content=answer,
                ))
                stream_db.commit()
            finally:
                stream_db.close()
            yield (
                "data: "
                + json.dumps(
                    {
                        "type": "done",
                        "conversation_id": conversation_id,
                        "trace": trace,
                        "cart": cart_state,
                        "recommendations": recommendations,
                        "pending_order": pending_order,
                    },
                    ensure_ascii=False,
                )
                + "\n\n"
            )

        return StreamingResponse(
            deterministic_stream(), media_type="text/event-stream"
        )
    session.add(Message(
        id="msg-" + secrets.token_hex(8),
        conversation_id=conversation.id,
        role="assistant",
        content=answer,
    ))
    session.commit()
    cart = ensure_cart(session, user)
    cart_state = cart_summary(session, cart, profile)
    return {
        "conversation_id": conversation.id,
        "response": answer,
        "trace": trace,
        "cart": cart_state,
        "recommendations": recommendations,
        "pending_order": pending_order,
    }
