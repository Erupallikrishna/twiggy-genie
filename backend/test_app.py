import json
import uuid

from fastapi.testclient import TestClient
from backend.app import app
import backend.app as backend_app
import backend.chat as _backend_chat   # for monkeypatching provider functions

client = TestClient(app)


def eval_token(diet="veg", allergens=None, city="Bengaluru"):
    response = client.post("/api/eval/token", json={
        "diet": diet,
        "allergens": allergens or [],
        "city": city,
        "budget": 500,
    })
    assert response.status_code == 200
    return response.json()["token"]


def auth(token):
    return {"Authorization": f"Bearer {token}"}


def test_health_and_dataset():
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json()["restaurants"] == 120
    assert response.json()["dishes"] == 3000
    restaurants = client.get("/api/restaurants", params={"city": "Bengaluru"}).json()["restaurants"]
    restaurant = restaurants[0]
    menu = client.get(f"/api/restaurants/{restaurant['id']}/menu").json()["dishes"]
    available_prices = [dish["price"] for dish in menu if dish["available"]]
    assert restaurant["min_item_price"] == min(available_prices)
    assert restaurant["max_item_price"] == max(available_prices)

    eta_filtered = client.get("/api/restaurants", params={"city": "Bengaluru", "max_delivery_eta": 1})
    assert eta_filtered.status_code == 200
    assert eta_filtered.json()["restaurants"] == []


def test_eval_cart_preview_place_and_track():
    token = eval_token()
    headers = auth(token)
    add = client.post("/api/cart/items", headers=headers, json={"dish_id": "D0001", "quantity": 1})
    assert add.status_code == 200
    preview = client.post("/api/orders/preview", headers=headers)
    assert preview.status_code == 200
    confirmation_id = preview.json()["confirmation_id"]
    invalid = client.post("/api/orders", headers=headers, json={"confirmation_id": "not-a-confirmation"})
    assert invalid.status_code == 404
    placed = client.post("/api/orders", headers=headers, json={"confirmation_id": confirmation_id})
    assert placed.status_code == 200
    order_id = placed.json()["order_id"]
    track = client.get(f"/api/orders/{order_id}", headers=headers)
    assert track.status_code == 200
    assert track.json()["status"] in ("PLACED", "ACCEPTED")
    replay = client.post("/api/orders", headers=headers, json={"confirmation_id": confirmation_id})
    assert replay.status_code in (400, 404)


def test_orders_over_2000_require_extra_approval():
    headers = auth(eval_token())
    added = client.post("/api/cart/items", headers=headers,
                        json={"dish_id": "D0001", "quantity": 10})
    assert added.status_code == 200
    preview = client.post("/api/orders/preview", headers=headers)
    assert preview.status_code == 200
    assert preview.json()["requires_extra_approval"] is True
    confirmation_id = preview.json()["confirmation_id"]
    missing_approval = client.post("/api/orders", headers=headers, json={
        "confirmation_id": confirmation_id,
    })
    assert missing_approval.status_code == 400
    approved = client.post("/api/orders", headers=headers, json={
        "confirmation_id": confirmation_id,
        "extra_approval": True,
    })
    assert approved.status_code == 200


def test_allergen_and_diet_protection():
    token = eval_token(allergens=["peanut"])
    headers = auth(token)
    response = client.post("/api/cart/items", headers=headers,
                           json={"dish_id": "D0010", "quantity": 1})
    assert response.status_code == 400

    jain_token = eval_token(diet="jain")
    jain_headers = auth(jain_token)
    response = client.post("/api/cart/items", headers=jain_headers,
                           json={"dish_id": "D0001", "quantity": 1})
    assert response.status_code == 400


def test_cross_user_and_closed_restaurant():
    token_a = eval_token()
    token_b = eval_token()
    cart = client.post("/api/cart/items", headers=auth(token_a),
                       json={"dish_id": "D0001", "quantity": 1})
    assert cart.status_code == 200
    cross = client.get("/api/cart", headers=auth(token_b))
    assert cross.status_code == 200
    assert cross.json()["items"] == []


def test_cart_quantity_update_and_clear_invalidate_order_preview():
    token = eval_token()
    headers = auth(token)
    added = client.post("/api/cart/items", headers=headers,
                        json={"dish_id": "D0001", "quantity": 1})
    assert added.status_code == 200

    updated = client.put("/api/cart/items/D0001", headers=headers, json={"quantity": 3})
    assert updated.status_code == 200
    assert updated.json()["items"][0]["quantity"] == 3
    assert client.put("/api/cart/items/D0002", headers=headers, json={"quantity": 2}).status_code == 404

    preview = client.post("/api/orders/preview", headers=headers)
    assert preview.status_code == 200
    cleared = client.delete("/api/cart", headers=headers)
    assert cleared.status_code == 200
    assert cleared.json()["items"] == []
    assert client.post("/api/orders", headers=headers, json={
        "confirmation_id": preview.json()["confirmation_id"],
    }).status_code == 409


def test_registration_uses_no_default_diet_or_allergens_and_allows_prompt_choice(monkeypatch):
    monkeypatch.setattr(_backend_chat, "provider_chat", lambda message, context, history=None: ("Grounded reply.", True))
    email = f"{uuid.uuid4().hex}@example.test"
    registered = client.post("/api/auth/register", json={
        "name": "Flexible Tester",
        "email": email,
        "password": "safe-test-password",
        "city": "Bengaluru",
        "diet": "veg",
        "allergens": ["peanut"],
    })
    assert registered.status_code == 200
    headers = auth(registered.json()["token"])
    profile = client.get("/api/profile", headers=headers)
    assert profile.json()["diet"] == "any"
    assert profile.json()["allergens"] == []

    db = backend_app.SessionLocal()
    try:
        dish = db.query(backend_app.Dish).join(backend_app.Restaurant).filter(
            backend_app.Dish.veg_type == "nonveg",
            backend_app.Restaurant.is_open == True,
        ).first()
        assert dish is not None
        dish_id = dish.id
    finally:
        db.close()
    added = client.post("/api/cart/items", headers=headers, json={"dish_id": dish_id})
    assert added.status_code == 200
    client.put("/api/profile", headers=headers, json={"budget": 1})
    response = client.post("/api/chat", headers=headers, json={
        "message": "Show me sweet dishes under 900 delivered in 60 minutes",
    })
    assert response.status_code == 200
    recommendations = response.json()["recommendations"]
    assert recommendations
    assert all(item["estimated_total"] <= 900 for item in recommendations)
    assert all(item["estimated_delivery_minutes"] <= 60 for item in recommendations)
    assert any(item["estimated_total"] > 1 for item in recommendations)


def test_prompt_nonvegetarian_and_allergen_constraints_are_applied_without_profile_defaults(monkeypatch):
    monkeypatch.setattr(_backend_chat, "provider_chat", lambda message, context, history=None: ("Grounded reply.", True))
    email = f"{uuid.uuid4().hex}@example.test"
    registered = client.post("/api/auth/register", json={
        "name": "Prompt Constraint Tester",
        "email": email,
        "password": "safe-test-password",
        "city": "Bengaluru",
    })
    headers = auth(registered.json()["token"])
    response = client.post("/api/chat", headers=headers, json={
        "message": "Find non-vegetarian dishes without peanuts under 900",
    })
    assert response.status_code == 200
    recommendations = response.json()["recommendations"]
    assert recommendations
    assert all(item["dish"]["veg_type"] == "nonveg" for item in recommendations)
    assert all("peanut" not in item["dish"]["allergens"] for item in recommendations)


def test_ambiguous_request_gets_one_clarifying_question(monkeypatch):
    monkeypatch.setattr(_backend_chat, "provider_chat", lambda message, context, history=None: ("Generic response.", True))
    email = f"{uuid.uuid4().hex}@example.test"
    registered = client.post("/api/auth/register", json={
        "name": "Clarification Tester",
        "email": email,
        "password": "safe-test-password",
        "city": "Bengaluru",
    })
    response = client.post("/api/chat", headers=auth(registered.json()["token"]),
                           json={"message": "suggest me something nice"})
    assert response.status_code == 200
    assert response.json()["response"].count("?") == 1
    assert response.json()["recommendations"] == []


def test_generic_food_prompt_asks_what_the_user_wants(monkeypatch):
    monkeypatch.setattr(_backend_chat, "provider_chat", lambda message, context, history=None: ("Generic response.", True))
    headers = auth(eval_token(city="Bengaluru"))
    response = client.post(
        "/api/chat",
        headers=headers,
        json={"message": "suggest me the food"},
    )
    assert response.status_code == 200
    data = response.json()
    assert data["response"].count("?") == 1
    assert data["recommendations"] == []


def test_chat_followup_sets_recommended_item_quantity(monkeypatch):
    monkeypatch.setattr(_backend_chat, "provider_chat", lambda message, context, history=None: ("Grounded reply.", True))
    email = f"{uuid.uuid4().hex}@example.test"
    registered = client.post("/api/auth/register", json={
        "name": "Quantity Tester",
        "email": email,
        "password": "safe-test-password",
        "city": "Bengaluru",
    })
    headers = auth(registered.json()["token"])
    recommendations = client.post("/api/chat", headers=headers, json={"message": "show me sweet dishes"})
    conversation_id = recommendations.json()["conversation_id"]
    added = client.post("/api/chat", headers=headers, json={
        "message": "add it",
        "conversation_id": conversation_id,
    })
    assert added.status_code == 200
    changed = client.post("/api/chat", headers=headers, json={
        "message": "make it two",
        "conversation_id": conversation_id,
    })
    assert changed.status_code == 200
    assert client.get("/api/cart", headers=headers).json()["items"][0]["quantity"] == 2


def test_streamed_show_cart_includes_the_cart_contents(monkeypatch):
    monkeypatch.setattr(_backend_chat, "provider_chat", lambda message, context, history=None: ("Grounded reply.", True))
    headers = auth(eval_token())
    added = client.post(
        "/api/cart/items",
        headers=headers,
        json={"dish_id": "D0001", "quantity": 2},
    )
    assert added.status_code == 200

    response = client.post(
        "/api/chat",
        headers=headers,
        json={"message": "Show me my cart", "stream": True},
    )
    assert response.status_code == 200
    done_event = json.loads(next(
        line[6:] for line in response.text.splitlines()
        if line.startswith("data: ") and '"type": "done"' in line
    ))
    assert any(step["tool"] == "view_cart" for step in done_event["trace"])
    assert len(done_event["cart"]["items"]) == 1
    assert done_event["cart"]["items"][0]["dish_id"] == "D0001"
    assert done_event["cart"]["items"][0]["quantity"] == 2
    assert done_event["cart"]["grand_total"] > 0


def test_chat_recommendations_are_real_menu_items(monkeypatch):
    monkeypatch.setattr(_backend_chat, "provider_chat", lambda message, context, history=None: ("Grounded reply.", True))
    token = eval_token(allergens=["peanut"])
    response = client.post(
        "/api/chat",
        headers=auth(token),
        json={"message": "Find spicy vegetarian food under 300 without peanuts"},
    )
    assert response.status_code == 200
    data = response.json()
    assert data["recommendations"]
    assert all(r["dish"]["id"].startswith("D") for r in data["recommendations"])
    assert all(r["dish"]["veg_type"] == "veg" for r in data["recommendations"])
    assert all("peanut" not in r["dish"]["allergens"] for r in data["recommendations"])
    assert all(r["estimated_total"] <= 300 for r in data["recommendations"])


def test_chat_tiffin_request_recommends_restaurants_with_tiffin_dishes(monkeypatch):
    refusal = "I'm sorry, I can't make recommendations based on tiffin availability."
    monkeypatch.setattr(_backend_chat, "provider_chat", lambda message, context, history=None: (refusal, True))
    token = eval_token(city="Bengaluru")
    response = client.post(
        "/api/chat",
        headers=auth(token),
        json={"message": "suggest me best restaurants, that can give me tiffins"},
    )
    assert response.status_code == 200
    data = response.json()
    assert data["recommendations"]
    assert "best-rated restaurants" in data["response"]
    assert refusal not in data["response"]
    assert all(
        backend_app.is_tiffin_dish(item["dish"]["name"])
        for item in data["recommendations"]
    )
    ratings = [item["restaurant"]["rating"] for item in data["recommendations"]]
    assert ratings == sorted(ratings, reverse=True)


def test_chat_sweet_request_returns_only_sweet_menu_items(monkeypatch):
    wrong_reply = "Here are some savory dishes."
    monkeypatch.setattr(_backend_chat, "provider_chat", lambda message, context, history=None: (wrong_reply, True))
    headers = auth(eval_token())
    response = client.post(
        "/api/chat",
        headers=headers,
        json={"message": "show me the best restaurants that can i have sweet dishes"},
    )
    assert response.status_code == 200
    data = response.json()
    assert data["recommendations"]
    assert "sweet dishes" in data["response"]
    assert wrong_reply not in data["response"]
    assert all(backend_app.is_sweet_dish(item["dish"]["name"]) for item in data["recommendations"])
    assert any("fruit custard" in item["dish"]["name"].lower() for item in data["recommendations"])


def test_chat_returns_all_matching_dishes_from_the_selected_city(monkeypatch):
    monkeypatch.setattr(_backend_chat, "provider_chat", lambda message, context, history=None: ("Grounded reply.", True))
    headers = auth(eval_token(diet="nonveg", city="Bengaluru"))
    response = client.post(
        "/api/chat",
        headers=headers,
        json={"message": "show me Rogan Josh"},
    )
    assert response.status_code == 200
    recommendations = response.json()["recommendations"]
    assert len(recommendations) == 11
    assert all("rogan josh" in item["dish"]["name"].lower() for item in recommendations)
    assert len({item["dish"]["id"] for item in recommendations}) == len(recommendations)


def test_chat_resolves_numbered_restaurant_alias_and_quantity(monkeypatch):
    monkeypatch.setattr(_backend_chat, "provider_chat", lambda message, context, history=None: ("Grounded reply.", True))
    headers = auth(eval_token(city="Hyderabad"))
    response = client.post(
        "/api/chat",
        headers=headers,
        json={"message": "add Masala Dosa Large of 2 quantites from Tiffin Hub"},
    )
    assert response.status_code == 200
    data = response.json()
    assert len(data["cart"]["items"]) == 1
    assert data["cart"]["items"][0]["name"] == "Masala Dosa (Large)"
    assert data["cart"]["items"][0]["quantity"] == 2
    assert data["trace"][-1]["tool"] == "add_to_cart"


def test_chat_does_not_treat_generic_food_as_a_cuisine(monkeypatch):
    monkeypatch.setattr(_backend_chat, "provider_chat", lambda message, context, history=None: ("Grounded reply.", True))
    headers = auth(eval_token())
    response = client.post(
        "/api/chat",
        headers=headers,
        json={"message": "suggest good vegetarian food"},
    )
    assert response.status_code == 200
    recommendations = response.json()["recommendations"]
    assert recommendations
    assert all(item["dish"]["veg_type"] == "veg" for item in recommendations)
    assert len({item["restaurant"]["cuisine"] for item in recommendations}) > 1


def test_chat_reports_a_requested_restaurant_that_is_not_available(monkeypatch):
    monkeypatch.setattr(_backend_chat, "provider_chat", lambda message, context, history=None: ("Grounded reply.", True))
    headers = auth(eval_token(diet="nonveg"))
    response = client.post(
        "/api/chat",
        headers=headers,
        json={"message": "order from Spice House 7, whatever they recommend"},
    )
    assert response.status_code == 200
    data = response.json()
    assert not data["recommendations"]
    assert "Spice House 7" in data["response"]
    assert "alternatives" in data["response"]


def test_chat_does_not_replace_an_allergen_blocked_exact_dish_with_a_mismatch(monkeypatch):
    monkeypatch.setattr(_backend_chat, "provider_chat", lambda message, context, history=None: ("Grounded reply.", True))
    headers = auth(eval_token(diet="nonveg", allergens=["egg"], city="Chennai"))
    response = client.post(
        "/api/chat",
        headers=headers,
        json={"message": "egg fried rice please"},
    )
    assert response.status_code == 200
    data = response.json()
    assert not data["recommendations"]
    assert "couldn't find egg fried rice dishes" in data["response"]


def test_chat_explains_when_a_prompt_budget_leaves_no_matching_dessert(monkeypatch):
    monkeypatch.setattr(_backend_chat, "provider_chat", lambda message, context, history=None: ("Grounded reply.", True))
    headers = auth(eval_token(allergens=["tree_nut"], city="Bengaluru"))
    response = client.post(
        "/api/chat",
        headers=headers,
        json={"message": "a dessert under 150"},
    )
    assert response.status_code == 200
    data = response.json()
    assert not data["recommendations"]
    assert "under ₹150 including estimated charges" in data["response"]
    assert "raise the budget" in data["response"]


def test_chat_can_replace_cart_with_selected_dish_when_explicitly_requested(monkeypatch):
    monkeypatch.setattr(_backend_chat, "provider_chat", lambda message, context, history=None: ("Grounded reply.", True))
    headers = auth(eval_token())
    existing_cart = client.post(
        "/api/cart/items",
        headers=headers,
        json={"dish_id": "D0001", "quantity": 1},
    )
    assert existing_cart.status_code == 200

    sweets = client.post(
        "/api/chat",
        headers=headers,
        json={"message": "show me sweet dishes"},
    )
    assert sweets.status_code == 200
    conversation_id = sweets.json()["conversation_id"]
    selected_dish_id = sweets.json()["recommendations"][0]["dish"]["id"]

    mismatch = client.post(
        "/api/chat",
        headers=headers,
        json={"message": "yes add it", "conversation_id": conversation_id},
    )
    assert mismatch.status_code == 200
    assert "clear my bag and add this item" in mismatch.json()["response"]
    assert [item["dish_id"] for item in client.get("/api/cart", headers=headers).json()["items"]] == ["D0001"]

    replacement = client.post(
        "/api/chat",
        headers=headers,
        json={
            "message": "clear and place the current requested item",
            "conversation_id": conversation_id,
        },
    )
    assert replacement.status_code == 200
    preview = replacement.json()["pending_order"]
    assert preview
    assert [item["dish_id"] for item in preview["items"]] == [selected_dish_id]
    assert [item["dish_id"] for item in client.get("/api/cart", headers=headers).json()["items"]] == [selected_dish_id]
    assert any(step["tool"] == "clear_cart" for step in replacement.json()["trace"])


def test_chat_conversation_does_not_show_menu_cards_without_a_menu_request(monkeypatch):
    seen_contexts = []

    def fake_provider(message, context, history=None):
        seen_contexts.append(context)
        return "I can help with that.", True

    monkeypatch.setattr(_backend_chat, "provider_chat", fake_provider)
    headers = auth(eval_token())
    first = client.post(
        "/api/chat",
        headers=headers,
        json={"message": "Hello, how are you?"},
    )
    second = client.post(
        "/api/chat",
        headers=headers,
        json={
            "message": "I had dosa for breakfast and it was good",
            "conversation_id": first.json()["conversation_id"],
        },
    )
    assert first.status_code == second.status_code == 200
    assert first.json()["recommendations"] == []
    assert second.json()["recommendations"] == []
    assert all(not context["restaurants"] for context in seen_contexts)


def test_chat_dish_search_respects_city_and_requested_item(monkeypatch):
    monkeypatch.setattr(_backend_chat, "provider_chat", lambda message, context, history=None: ("Grounded reply.", True))
    bengaluru_token = eval_token(diet="veg", city="Bengaluru")
    bengaluru = client.post(
        "/api/chat",
        headers=auth(bengaluru_token),
        json={"message": "Find the best biryanis"},
    )
    assert bengaluru.status_code == 200
    assert bengaluru.json()["recommendations"] == []
    assert "couldn't find biryani dishes in Bengaluru" in bengaluru.json()["response"]

    hyderabad_token = eval_token(diet="veg", city="Hyderabad")
    hyderabad = client.post(
        "/api/chat",
        headers=auth(hyderabad_token),
        json={"message": "Find the best biryanis"},
    )
    assert hyderabad.status_code == 200
    assert hyderabad.json()["recommendations"]
    assert all("biryani" in item["dish"]["name"].lower() for item in hyderabad.json()["recommendations"])


def test_chat_order_first_recommendation_requires_confirmation(monkeypatch):
    monkeypatch.setattr(_backend_chat, "provider_chat", lambda message, context, history=None: ("Grounded reply.", True))
    token = eval_token(diet="veg", city="Hyderabad")
    headers = auth(token)
    recommendations = client.post(
        "/api/chat",
        headers=headers,
        json={"message": "Find biryanis under 500"},
    )
    assert recommendations.status_code == 200
    conversation_id = recommendations.json()["conversation_id"]
    first_dish_id = recommendations.json()["recommendations"][0]["dish"]["id"]

    order_preview = client.post(
        "/api/chat",
        headers=headers,
        json={"message": "Order the first one", "conversation_id": conversation_id},
    )
    assert order_preview.status_code == 200
    preview = order_preview.json()["pending_order"]
    assert preview
    assert preview["items"][0]["dish_id"] == first_dish_id
    assert order_preview.json()["trace"][-1]["status"] == "confirmation_required"
    assert client.get("/api/orders", headers=headers).json()["orders"] == []

    placed = client.post(
        "/api/orders",
        headers=headers,
        json={"confirmation_id": preview["confirmation_id"]},
    )
    assert placed.status_code == 200
    assert placed.json()["order_id"]


def test_streamed_chat_add_refreshes_persisted_cart(monkeypatch):
    monkeypatch.setattr(_backend_chat, "provider_chat", lambda message, context, history=None: ("Grounded reply.", True))
    headers = auth(eval_token())
    recommendations = client.post(
        "/api/chat",
        headers=headers,
        json={"message": "Find dosa"},
    )
    assert recommendations.status_code == 200
    expected_dish_id = recommendations.json()["recommendations"][0]["dish"]["id"]

    response = client.post(
        "/api/chat",
        headers=headers,
        json={
            "message": "Add the first one to my cart",
            "conversation_id": recommendations.json()["conversation_id"],
            "stream": True,
        },
    )
    assert response.status_code == 200
    done_event = json.loads(next(
        line[6:] for line in response.text.splitlines()
        if line.startswith("data: ") and '"type": "done"' in line
    ))
    saved_cart = client.get("/api/cart", headers=headers).json()
    assert [item["dish_id"] for item in done_event["cart"]["items"]] == [expected_dish_id]
    assert [item["dish_id"] for item in saved_cart["items"]] == [expected_dish_id]


def test_registration_profile_and_logout_revoke_token():
    email = f"{uuid.uuid4().hex}@example.test"
    registered = client.post("/api/auth/register", json={
        "name": "Twiggy Tester",
        "email": email,
        "password": "safe-test-password",
        "city": "Bengaluru",
        "diet": "veg",
        "allergens": ["peanut"],
        "address": "Test address",
        "budget": 450,
    })
    assert registered.status_code == 200
    token = registered.json()["token"]
    headers = auth(token)
    profile = client.get("/api/profile", headers=headers)
    assert profile.status_code == 200
    assert profile.json()["diet"] == "any"
    assert profile.json()["allergens"] == []

    updated = client.put("/api/profile", headers=headers, json={
        "name": "Updated Tester",
        "city": "Mumbai",
        "budget": 600,
        "diet": "jain",
        "allergens": ["peanut"],
    })
    assert updated.status_code == 200
    assert updated.json()["name"] == "Updated Tester"
    assert updated.json()["city"] == "Mumbai"
    assert updated.json()["budget"] == 600
    assert updated.json()["diet"] == "any"
    assert updated.json()["allergens"] == []

    logout = client.post("/api/auth/logout", headers=headers)
    assert logout.status_code == 200
    assert client.get("/api/profile", headers=headers).status_code == 401
    login = client.post("/api/auth/login", json={"email": email, "password": "safe-test-password"})
    assert login.status_code == 200
    assert client.get("/api/profile", headers=auth(login.json()["token"])).status_code == 200


def test_conversation_history_is_owner_scoped_and_sent_to_provider(monkeypatch):
    seen_history = []

    def fake_provider(message, context, history=None):
        seen_history.append(history or [])
        return "Grounded reply.", True

    monkeypatch.setattr(_backend_chat, "provider_chat", fake_provider)
    first_token = eval_token()
    first_headers = auth(first_token)
    first = client.post("/api/chat", headers=first_headers, json={"message": "I want a mild vegetarian dinner under 300"})
    assert first.status_code == 200
    conversation_id = first.json()["conversation_id"]
    second = client.post("/api/chat", headers=first_headers, json={
        "message": "Show me more options like that",
        "conversation_id": conversation_id,
    })
    assert second.status_code == 200
    assert any(item["role"] == "user" and "mild vegetarian dinner" in item["content"] for item in seen_history[-1])
    assert any(item["role"] == "assistant" and item["content"] == "Grounded reply." for item in seen_history[-1])
    assert second.json()["recommendations"]
    assert all(item["estimated_total"] <= 300 for item in second.json()["recommendations"])
    restored = client.get(f"/api/conversations/{conversation_id}", headers=first_headers)
    assert restored.status_code == 200
    assert len(restored.json()["messages"]) == 4
    assert client.get(f"/api/conversations/{conversation_id}", headers=auth(eval_token())).status_code == 404


def test_conversation_can_be_renamed_and_deleted_with_owner_checks(monkeypatch):
    monkeypatch.setattr(_backend_chat, "provider_chat", lambda message, context, history=None: ("Saved reply.", True))
    owner_headers = auth(eval_token())
    other_headers = auth(eval_token())
    response = client.post("/api/chat", headers=owner_headers, json={"message": "Hello Genie"})
    assert response.status_code == 200
    conversation_id = response.json()["conversation_id"]

    renamed = client.patch(f"/api/conversations/{conversation_id}", headers=owner_headers,
                           json={"title": "Dinner ideas"})
    assert renamed.status_code == 200
    assert renamed.json()["title"] == "Dinner ideas"
    assert client.get(f"/api/conversations/{conversation_id}", headers=owner_headers).json()["title"] == "Dinner ideas"
    assert client.patch(f"/api/conversations/{conversation_id}", headers=other_headers,
                        json={"title": "Not yours"}).status_code == 404
    assert client.delete(f"/api/conversations/{conversation_id}", headers=other_headers).status_code == 404

    deleted = client.delete(f"/api/conversations/{conversation_id}", headers=owner_headers)
    assert deleted.status_code == 200
    assert deleted.json() == {"ok": True}
    assert client.get(f"/api/conversations/{conversation_id}", headers=owner_headers).status_code == 404


def test_chat_streams_provider_deltas_and_persists_reply(monkeypatch):
    monkeypatch.setenv("LLM_BASE_URL", "http://provider.test/v1")
    monkeypatch.setenv("LLM_API_KEY", "test-key")
    monkeypatch.setattr(_backend_chat, "provider_chat_stream", lambda message, context, history=None: iter(["Live ", "reply."]))
    token = eval_token()
    response = client.post("/api/chat", headers=auth(token), json={
        "message": "Find a vegetarian dinner",
        "stream": True,
    })
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    assert '"text": "Live "' in response.text
    assert '"type": "done"' in response.text
    done_event = json.loads(next(
        line[6:] for line in response.text.splitlines()
        if line.startswith("data: ") and '"type": "done"' in line
    ))
    conversation_id = done_event["conversation_id"]
    assert client.get(f"/api/conversations/{conversation_id}", headers=auth(token)).status_code == 200


def test_provider_stream_ignores_usage_only_chunk(monkeypatch):
    class MockResponse:
        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc_value, traceback):
            return False

        def raise_for_status(self):
            return None

        def iter_lines(self):
            return iter([
                'data: {"choices":[{"delta":{"content":"streamed"}}]}',
                'data: {"choices":[],"usage":{"total_tokens":8}}',
                "data: [DONE]",
            ])

    monkeypatch.setenv("LLM_BASE_URL", "http://provider.test/v1")
    monkeypatch.setenv("LLM_API_KEY", "test-key")
    monkeypatch.setattr(backend_app.httpx, "stream", lambda *args, **kwargs: MockResponse())
    assert list(backend_app.provider_chat_stream("hello", {}, [])) == ["streamed"]


# -----------------------------------------------------------------------------
# STEP 10 Regression Tests � Search, Dish Selection, Cart, Remove, Clear
# -----------------------------------------------------------------------------

def test_search_egg_biryani_returns_only_egg_biryani(monkeypatch):
    """Searching 'egg biryani' must never return chicken or paneer biryani."""
    monkeypatch.setattr(_backend_chat, "provider_chat",
                        lambda *a, **kw: ("Grounded.", True))
    headers = auth(eval_token(diet="nonveg", city="Hyderabad"))
    resp = client.post("/api/chat", headers=headers,
                       json={"message": "show me egg biryani"})
    assert resp.status_code == 200
    recs = resp.json()["recommendations"]
    assert recs, "Expected egg biryani recommendations"
    for r in recs:
        name = r["dish"]["name"].lower()
        assert "egg" in name, f"Non-egg dish in results: {r['dish']['name']!r}"
        assert "chicken" not in name, f"Chicken dish leaked into egg biryani results"
        assert "paneer" not in name, f"Paneer dish leaked into egg biryani results"
        assert "mutton" not in name, f"Mutton dish leaked into egg biryani results"


def test_search_vegetarian_returns_only_veg(monkeypatch):
    """Vegetarian filter must exclude all non-veg and egg dishes."""
    monkeypatch.setattr(_backend_chat, "provider_chat",
                        lambda *a, **kw: ("Grounded.", True))
    headers = auth(eval_token(diet="veg", city="Bengaluru"))
    resp = client.post("/api/chat", headers=headers,
                       json={"message": "show vegetarian food under 400"})
    assert resp.status_code == 200
    recs = resp.json()["recommendations"]
    assert recs
    for r in recs:
        assert r["dish"]["veg_type"] == "veg", (
            f"Non-veg dish {r['dish']['name']!r} returned for vegetarian request")


def test_search_chicken_biryani_price_cap(monkeypatch):
    """Results must respect both dish-type and price constraint."""
    monkeypatch.setattr(_backend_chat, "provider_chat",
                        lambda *a, **kw: ("Grounded.", True))
    headers = auth(eval_token(diet="nonveg", city="Hyderabad"))
    resp = client.post("/api/chat", headers=headers,
                       json={"message": "chicken biryani under 400"})
    assert resp.status_code == 200
    recs = resp.json()["recommendations"]
    assert recs
    for r in recs:
        assert "chicken" in r["dish"]["name"].lower()
        assert r["estimated_total"] <= 400


def test_search_paneer_dishes(monkeypatch):
    """Paneer dish search must return only paneer dishes."""
    monkeypatch.setattr(_backend_chat, "provider_chat",
                        lambda *a, **kw: ("Grounded.", True))
    headers = auth(eval_token(diet="veg", city="Bengaluru"))
    resp = client.post("/api/chat", headers=headers,
                       json={"message": "show me paneer dishes"})
    assert resp.status_code == 200
    recs = resp.json()["recommendations"]
    assert recs
    for r in recs:
        assert "paneer" in r["dish"]["name"].lower()


def test_search_no_cross_contamination_between_dish_types(monkeypatch):
    """Idli search must not return biryani or any non-tiffin dish."""
    monkeypatch.setattr(_backend_chat, "provider_chat",
                        lambda *a, **kw: ("Grounded.", True))
    headers = auth(eval_token(diet="veg", city="Bengaluru"))
    resp = client.post("/api/chat", headers=headers,
                       json={"message": "show me idli"})
    assert resp.status_code == 200
    recs = resp.json()["recommendations"]
    assert recs
    for r in recs:
        assert "idli" in r["dish"]["name"].lower(), (
            f"Non-idli dish {r['dish']['name']!r} returned for idli search")


def test_add_explicit_egg_biryani_adds_egg_not_chicken(monkeypatch):
    """When user asks to add egg biryani the cart must contain egg biryani only."""
    monkeypatch.setattr(_backend_chat, "provider_chat",
                        lambda *a, **kw: ("Grounded.", True))
    headers = auth(eval_token(diet="nonveg", city="Hyderabad"))
    # First message: search
    search = client.post("/api/chat", headers=headers,
                         json={"message": "show me egg biryani"})
    assert search.status_code == 200
    recs = search.json()["recommendations"]
    assert recs
    conv_id = search.json()["conversation_id"]

    # Second message: add first result
    add_resp = client.post("/api/chat", headers=headers,
                           json={"message": "add the first one",
                                 "conversation_id": conv_id})
    assert add_resp.status_code == 200
    cart = client.get("/api/cart", headers=headers).json()
    assert len(cart["items"]) == 1
    added_name = cart["items"][0]["name"].lower()
    assert "egg" in added_name, f"Expected egg biryani in cart, got {cart['items'][0]['name']!r}"
    assert "chicken" not in added_name, "Chicken biryani was added instead of egg biryani"


def test_quantity_defaults_to_one_without_explicit_number(monkeypatch):
    """Adding a dish without specifying quantity must add exactly 1."""
    monkeypatch.setattr(_backend_chat, "provider_chat",
                        lambda *a, **kw: ("Grounded.", True))
    headers = auth(eval_token(diet="veg", city="Bengaluru"))
    search = client.post("/api/chat", headers=headers,
                         json={"message": "show me sweet dishes"})
    conv_id = search.json()["conversation_id"]
    client.post("/api/chat", headers=headers,
                json={"message": "add it", "conversation_id": conv_id})
    cart = client.get("/api/cart", headers=headers).json()
    assert cart["items"][0]["quantity"] == 1


def test_quantity_two_adds_two(monkeypatch):
    """'Add two' must put quantity 2 in the cart, not 1."""
    monkeypatch.setattr(_backend_chat, "provider_chat",
                        lambda *a, **kw: ("Grounded.", True))
    headers = auth(eval_token(diet="veg", city="Bengaluru"))
    search = client.post("/api/chat", headers=headers,
                         json={"message": "show me sweet dishes"})
    conv_id = search.json()["conversation_id"]
    client.post("/api/chat", headers=headers,
                json={"message": "add two of the first one", "conversation_id": conv_id})
    cart = client.get("/api/cart", headers=headers).json()
    assert cart["items"][0]["quantity"] == 2


def test_place_my_order_does_not_trigger_food_search(monkeypatch):
    """'Place my order' must go to checkout path, not food discovery."""
    monkeypatch.setattr(_backend_chat, "provider_chat",
                        lambda *a, **kw: ("Grounded.", True))
    headers = auth(eval_token(diet="veg", city="Bengaluru"))
    # Put something in cart first
    client.post("/api/cart/items", headers=headers,
                json={"dish_id": "D0001", "quantity": 1})
    resp = client.post("/api/chat", headers=headers,
                       json={"message": "place my order"})
    assert resp.status_code == 200
    data = resp.json()
    # Should produce a pending_order preview, not food recommendations
    assert data["pending_order"] is not None, "Expected order preview for 'place my order'"
    assert data["recommendations"] == [], "Should not return food recs for order placement"


def test_show_cart_returns_cart_view_not_food_search(monkeypatch):
    """'Show my cart' must return view_cart, not a food recommendation list."""
    monkeypatch.setattr(_backend_chat, "provider_chat",
                        lambda *a, **kw: ("Grounded.", True))
    headers = auth(eval_token())
    client.post("/api/cart/items", headers=headers,
                json={"dish_id": "D0001", "quantity": 1})
    resp = client.post("/api/chat", headers=headers,
                       json={"message": "show my cart"})
    assert resp.status_code == 200
    data = resp.json()
    assert any(t["tool"] == "view_cart" for t in data["trace"]), (
        "Expected view_cart in trace for 'show my cart'")
    assert data["recommendations"] == []


def test_clear_cart_via_chat_empties_the_cart(monkeypatch):
    """'Clear my cart' via chat must call clear_cart and actually empty the cart."""
    monkeypatch.setattr(_backend_chat, "provider_chat",
                        lambda *a, **kw: ("Grounded.", True))
    headers = auth(eval_token())
    client.post("/api/cart/items", headers=headers,
                json={"dish_id": "D0001", "quantity": 2})
    assert client.get("/api/cart", headers=headers).json()["items"]

    resp = client.post("/api/chat", headers=headers,
                       json={"message": "clear my cart"})
    assert resp.status_code == 200
    assert any(t["tool"] == "clear_cart" for t in resp.json()["trace"])
    assert client.get("/api/cart", headers=headers).json()["items"] == []


def test_empty_my_bag_clears_cart(monkeypatch):
    """'Empty my bag' must also clear the cart."""
    monkeypatch.setattr(_backend_chat, "provider_chat",
                        lambda *a, **kw: ("Grounded.", True))
    headers = auth(eval_token())
    client.post("/api/cart/items", headers=headers,
                json={"dish_id": "D0001", "quantity": 1})
    resp = client.post("/api/chat", headers=headers,
                       json={"message": "empty my bag"})
    assert resp.status_code == 200
    assert client.get("/api/cart", headers=headers).json()["items"] == []


def test_remove_specific_item_from_cart(monkeypatch):
    """'Remove [dish name]' must remove exactly that item, not clear the whole cart."""
    monkeypatch.setattr(_backend_chat, "provider_chat",
                        lambda *a, **kw: ("Grounded.", True))
    headers = auth(eval_token(diet="veg", city="Bengaluru"))
    # Add Mysore Masala Dosa (D0001)
    client.post("/api/cart/items", headers=headers,
                json={"dish_id": "D0001", "quantity": 1})
    cart_before = client.get("/api/cart", headers=headers).json()
    assert len(cart_before["items"]) == 1

    resp = client.post("/api/chat", headers=headers,
                       json={"message": "remove the dosa from my bag"})
    assert resp.status_code == 200
    cart_after = client.get("/api/cart", headers=headers).json()
    assert cart_after["items"] == [], f"Cart should be empty after removing dosa"
    assert any(t["tool"] == "remove_from_cart" for t in resp.json()["trace"])


def test_remove_one_item_keeps_other_items(monkeypatch):
    """Removing one item must leave other items in the cart intact."""
    monkeypatch.setattr(_backend_chat, "provider_chat",
                        lambda *a, **kw: ("Grounded.", True))
    headers = auth(eval_token(diet="veg", city="Bengaluru"))
    db = backend_app.SessionLocal()
    try:
        # Find two different veg dishes from the same restaurant
        from sqlalchemy import func as sqlfunc
        restaurant = db.query(backend_app.Restaurant).filter(
            backend_app.Restaurant.city.ilike("%Bengaluru%"),
            backend_app.Restaurant.is_open == True,
        ).first()
        dishes = db.query(backend_app.Dish).filter(
            backend_app.Dish.restaurant_id == restaurant.id,
            backend_app.Dish.veg_type == "veg",
            backend_app.Dish.available == True,
        ).limit(2).all()
        assert len(dishes) >= 2, "Need at least 2 veg dishes from same restaurant"
        d1, d2 = dishes[0], dishes[1]
    finally:
        db.close()

    client.post("/api/cart/items", headers=headers, json={"dish_id": d1.id, "quantity": 1})
    client.post("/api/cart/items", headers=headers, json={"dish_id": d2.id, "quantity": 1})
    assert len(client.get("/api/cart", headers=headers).json()["items"]) == 2

    resp = client.post("/api/chat", headers=headers,
                       json={"message": f"remove {d1.name} from my cart"})
    assert resp.status_code == 200
    remaining = client.get("/api/cart", headers=headers).json()["items"]
    assert len(remaining) == 1
    assert remaining[0]["dish_id"] == d2.id


def test_add_from_different_restaurant_reports_conflict(monkeypatch):
    """Adding an item from a different restaurant must report the conflict clearly."""
    monkeypatch.setattr(_backend_chat, "provider_chat",
                        lambda *a, **kw: ("Grounded.", True))
    headers = auth(eval_token(diet="veg", city="Bengaluru"))
    db = backend_app.SessionLocal()
    try:
        restaurants = db.query(backend_app.Restaurant).filter(
            backend_app.Restaurant.city.ilike("%Bengaluru%"),
            backend_app.Restaurant.is_open == True,
        ).limit(2).all()
        assert len(restaurants) >= 2
        r1, r2 = restaurants[0], restaurants[1]
        d1 = db.query(backend_app.Dish).filter(
            backend_app.Dish.restaurant_id == r1.id,
            backend_app.Dish.veg_type == "veg",
            backend_app.Dish.available == True,
        ).first()
        d2 = db.query(backend_app.Dish).filter(
            backend_app.Dish.restaurant_id == r2.id,
            backend_app.Dish.veg_type == "veg",
            backend_app.Dish.available == True,
        ).first()
        assert d1 and d2
    finally:
        db.close()

    # Add item from r1
    client.post("/api/cart/items", headers=headers, json={"dish_id": d1.id, "quantity": 1})
    # Try to add item from r2 directly via API � must fail with 400
    conflict = client.post("/api/cart/items", headers=headers, json={"dish_id": d2.id, "quantity": 1})
    assert conflict.status_code == 400
    assert "another restaurant" in conflict.json()["detail"].lower()


def test_view_empty_cart_returns_zero_total(monkeypatch):
    """Viewing an empty cart must return zero items and zero total."""
    monkeypatch.setattr(_backend_chat, "provider_chat",
                        lambda *a, **kw: ("Grounded.", True))
    headers = auth(eval_token())
    resp = client.post("/api/chat", headers=headers,
                       json={"message": "show my cart"})
    assert resp.status_code == 200
    cart = resp.json()["cart"]
    assert cart["items"] == []
    assert cart["grand_total"] == 0


def test_dish_selection_by_name_in_followup(monkeypatch):
    """Naming a dish from prior recommendations must select the correct one."""
    monkeypatch.setattr(_backend_chat, "provider_chat",
                        lambda *a, **kw: ("Grounded.", True))
    headers = auth(eval_token(diet="veg", city="Bengaluru"))
    search = client.post("/api/chat", headers=headers,
                         json={"message": "show me sweet dishes"})
    recs = search.json()["recommendations"]
    assert len(recs) >= 2
    # Pick the second dish by name
    second_dish = recs[1]["dish"]
    conv_id = search.json()["conversation_id"]

    add = client.post("/api/chat", headers=headers,
                      json={"message": f"add the {second_dish['name']}",
                            "conversation_id": conv_id})
    assert add.status_code == 200
    cart = client.get("/api/cart", headers=headers).json()
    assert cart["items"][0]["dish_id"] == second_dish["id"]


def test_place_order_requires_confirmation_not_immediate(monkeypatch):
    """'Place my order' must produce a pending_order preview, not an immediately placed order."""
    monkeypatch.setattr(_backend_chat, "provider_chat",
                        lambda *a, **kw: ("Grounded.", True))
    headers = auth(eval_token(diet="veg", city="Bengaluru"))
    client.post("/api/cart/items", headers=headers,
                json={"dish_id": "D0001", "quantity": 1})
    resp = client.post("/api/chat", headers=headers,
                       json={"message": "place my order"})
    assert resp.status_code == 200
    assert resp.json()["pending_order"] is not None
    # No actual order placed yet
    orders = client.get("/api/orders", headers=headers).json()["orders"]
    assert orders == [], "Order should not be placed until confirmation"


def test_search_multiple_constraints_diet_budget_spice(monkeypatch):
    """Combined constraints (diet + budget + spice) must all be enforced."""
    monkeypatch.setattr(_backend_chat, "provider_chat",
                        lambda *a, **kw: ("Grounded.", True))
    headers = auth(eval_token(diet="veg", city="Bengaluru"))
    resp = client.post("/api/chat", headers=headers,
                       json={"message": "spicy vegetarian food under 300"})
    assert resp.status_code == 200
    recs = resp.json()["recommendations"]
    assert recs
    for r in recs:
        assert r["dish"]["veg_type"] == "veg"
        assert r["estimated_total"] <= 300
        assert r["dish"]["spice_level"] >= 3

