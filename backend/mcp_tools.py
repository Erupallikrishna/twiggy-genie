"""
mcp_tools.py — MCP server and tool definitions.

Exposes food-discovery and ordering tools over the Model Context Protocol.
All tools delegate to the existing REST handler functions so business logic
is never duplicated.
"""
import json
from typing import Optional

from mcp.server.fastmcp import FastMCP, Context

from backend.database import SessionLocal
from backend.models import Dish, Restaurant, User, UserProfile
from backend.utils import (
    cart_summary,
    delivery_eta,
    ensure_cart,
    get_user_from_token,
    normalize_allergen,
    set_cart_item_quantity,
    serialize_recommendation,
)
# Import business-logic functions that accept (user, session) directly
from backend.orders import cancel_order, place_order, preview_order, track_order

# ── MCP server instance ───────────────────────────────────────────────────────

mcp = FastMCP(
    "Twiggy Commerce MCP",
    instructions=(
        "Authenticated food discovery and ordering tools. "
        "Ordering requires preview confirmation."
    ),
    stateless_http=True,
    streamable_http_path="/",
)

# ── Internal helpers ──────────────────────────────────────────────────────────


def _mcp_session():
    """Open a fresh DB session for an MCP tool call."""
    return SessionLocal()


def _mcp_user(ctx: Context) -> User:
    """Extract and validate the bearer token from the MCP request context."""
    request = ctx.request_context.request
    authorization = request.headers.get("authorization", "")
    if not authorization.lower().startswith("bearer "):
        raise PermissionError("Bearer token required")
    token = authorization.split(" ", 1)[1].strip()
    session = _mcp_session()
    try:
        user = get_user_from_token(token, session)
        session.expunge_all()
        return user
    finally:
        session.close()


# ── Tools ─────────────────────────────────────────────────────────────────────


@mcp.tool(name="search_restaurants")
def mcp_search_restaurants(
    city: str = "",
    cuisine: str = "",
    maximum_budget: float = 0,
    minimum_rating: float = 0,
    maximum_delivery_eta: int = 0,
    open_status: bool = True,
    search_query: str = "",
    dietary_filter: str = "",
    exclude_allergens: Optional[list[str]] = None,
    ctx: Context = None,
):
    """
    Search restaurants and their menus.

    Use this tool when the user wants to find restaurants, discover food,
    or search for dishes by name, cuisine, budget, dietary preference or
    delivery speed. Do NOT call this when the user is asking about their
    existing cart, placing an order, or tracking an order.
    """
    session = _mcp_session()
    try:
        identity = _mcp_user(ctx)
        profile = session.query(UserProfile).filter(
            UserProfile.user_id == identity.id
        ).first()

        query = session.query(Restaurant)
        if city:
            query = query.filter(Restaurant.city.ilike(f"%{city}%"))
        if cuisine:
            query = query.filter(Restaurant.cuisine.ilike(f"%{cuisine}%"))
        if minimum_rating:
            query = query.filter(Restaurant.rating >= minimum_rating)
        if open_status:
            query = query.filter(Restaurant.is_open == True)  # noqa: E712
        elif open_status is False:
            query = query.filter(Restaurant.is_open == False)  # noqa: E712
        if search_query:
            query = query.filter(
                Restaurant.name.ilike(f"%{search_query}%")
                | Restaurant.cuisine.ilike(f"%{search_query}%")
                | Restaurant.dishes.any(Dish.name.ilike(f"%{search_query}%"))
            )

        blocked = {normalize_allergen(v) for v in (exclude_allergens or [])}
        diet = dietary_filter.lower().replace("-", "").replace("_", "")
        rows = []

        for restaurant in query.all():
            dishes = session.query(Dish).filter(
                Dish.restaurant_id == restaurant.id,
                Dish.available == True,  # noqa: E712
            ).all()

            if diet == "veg":
                dishes = [d for d in dishes if d.veg_type == "veg"]
            elif diet == "jain":
                dishes = [d for d in dishes if d.jain_friendly]
            elif diet == "eggetarian":
                dishes = [d for d in dishes if d.veg_type in ("veg", "egg")]
            elif diet in ("nonveg", "nonvegetarian"):
                dishes = [d for d in dishes if d.veg_type == "nonveg"]

            if blocked:
                dishes = [
                    d for d in dishes
                    if not blocked.intersection(
                        normalize_allergen(v)
                        for v in json.loads(d.allergens or "[]")
                    )
                ]

            if maximum_budget > 0:
                dishes = [d for d in dishes if float(d.price) * 1.05 + 49 <= maximum_budget]

            etas = [delivery_eta(session, restaurant, profile, d.prep_minutes) for d in dishes]

            if maximum_delivery_eta > 0:
                dishes = [
                    d for d in dishes
                    if delivery_eta(session, restaurant, profile, d.prep_minutes) <= maximum_delivery_eta
                ]
                etas = [delivery_eta(session, restaurant, profile, d.prep_minutes) for d in dishes]

            if (diet or blocked or maximum_budget > 0 or maximum_delivery_eta > 0) and not dishes:
                continue

            rows.append({
                "id": restaurant.id,
                "name": restaurant.name,
                "cuisine": restaurant.cuisine,
                "rating": restaurant.rating,
                "city": restaurant.city,
                "open": restaurant.is_open,
                "price_band": restaurant.price_band,
                "estimated_delivery_eta": min(etas) if etas else None,
            })

        return {"restaurants": rows[:30], "count": len(rows[:30])}
    finally:
        session.close()


@mcp.tool(name="get_menu")
def mcp_get_menu(
    restaurant_id: str,
    dietary_filters: str = "",
    ctx: Context = None,
):
    """
    Fetch the full menu for a specific restaurant.

    Use this when the user asks to see a restaurant's dishes or menu items.
    Pass the restaurant ID from a prior search_restaurants result.
    """
    session = _mcp_session()
    try:
        _mcp_user(ctx)
        restaurant = session.query(Restaurant).filter(
            Restaurant.id == restaurant_id
        ).first()
        if not restaurant:
            raise LookupError("Restaurant not found")

        dishes = session.query(Dish).filter(Dish.restaurant_id == restaurant_id).all()
        diet = dietary_filters.lower()
        if diet == "veg":
            dishes = [d for d in dishes if d.veg_type == "veg"]
        elif diet == "jain":
            dishes = [d for d in dishes if d.jain_friendly]

        return {
            "restaurant": {"id": restaurant.id, "name": restaurant.name, "open": restaurant.is_open},
            "dishes": [
                {
                    "id": d.id,
                    "name": d.name,
                    "description": d.description,
                    "price": float(d.price),
                    "veg_type": d.veg_type,
                    "jain_friendly": d.jain_friendly,
                    "spice_level": d.spice_level,
                    "allergens": json.loads(d.allergens),
                    "prep_minutes": d.prep_minutes,
                    "available": d.available,
                }
                for d in dishes
            ],
        }
    finally:
        session.close()


@mcp.tool(name="add_to_cart")
def mcp_add_to_cart(dish_id: str, quantity: int = 1, ctx: Context = None):
    """
    Add a dish to the user's cart.

    Use this tool ONLY when the user explicitly asks to add a specific dish.
    Always use an exact dish ID from a prior search_restaurants or get_menu
    result — never invent or guess an ID.
    quantity defaults to 1 when not specified by the user.
    """
    session = _mcp_session()
    try:
        user = _mcp_user(ctx)
        user = session.query(User).filter(User.id == user.id).first()
        dish = session.query(Dish).filter(Dish.id == dish_id).first()
        if not dish:
            raise LookupError(f"Dish {dish_id} not found")
        profile = session.query(UserProfile).filter(UserProfile.user_id == user.id).first()
        cart, _ = set_cart_item_quantity(session, user, dish, quantity, profile)
        return cart_summary(session, cart, profile)
    finally:
        session.close()


@mcp.tool(name="view_cart")
def mcp_view_cart(ctx: Context = None):
    """
    Show the current contents and totals of the user's cart.

    Use this when the user asks to see their cart, bag, or current order.
    Do NOT call this when the user wants to add, remove, or place an order.
    """
    session = _mcp_session()
    try:
        user = _mcp_user(ctx)
        user = session.query(User).filter(User.id == user.id).first()
        cart = ensure_cart(session, user)
        profile = session.query(UserProfile).filter(UserProfile.user_id == user.id).first()
        return cart_summary(session, cart, profile)
    finally:
        session.close()


@mcp.tool(name="preview_order")
def mcp_preview_order(ctx: Context = None):
    """
    Generate an order preview (totals + confirmation_id) from the current cart.

    Use this as the first step when the user wants to place an order. The
    returned confirmation_id must then be passed to place_order after the
    user explicitly confirms.
    """
    session = _mcp_session()
    try:
        user = _mcp_user(ctx)
        user = session.query(User).filter(User.id == user.id).first()
        return preview_order(user, session)
    finally:
        session.close()


@mcp.tool(name="place_order")
def mcp_place_order(
    confirmation_id: str,
    extra_approval: bool = False,
    ctx: Context = None,
):
    """
    Place an order using a confirmation_id from preview_order.

    Only call this AFTER the user has explicitly confirmed the order total
    shown in the preview. Never call this speculatively.
    Set extra_approval=True only when the preview indicated it is required
    (orders over ₹2,000).
    """
    session = _mcp_session()
    try:
        user = _mcp_user(ctx)
        user = session.query(User).filter(User.id == user.id).first()
        return place_order(
            {"confirmation_id": confirmation_id, "extra_approval": extra_approval},
            user,
            session,
        )
    finally:
        session.close()


@mcp.tool(name="track_order")
def mcp_track_order(order_id: str, ctx: Context = None):
    """
    Retrieve the status and details of a specific order.

    Use this when the user asks for delivery status, tracking, or order details.
    Pass the order_id returned when the order was placed.
    """
    session = _mcp_session()
    try:
        user = _mcp_user(ctx)
        user = session.query(User).filter(User.id == user.id).first()
        return track_order(order_id, user, session)
    finally:
        session.close()


@mcp.tool(name="cancel_order")
def mcp_cancel_order(order_id: str, ctx: Context = None):
    """
    Cancel an order.

    Only call this after the user has explicitly confirmed they want to cancel.
    Cancellation is only possible for orders in PLACED or ACCEPTED status.
    """
    session = _mcp_session()
    try:
        user = _mcp_user(ctx)
        user = session.query(User).filter(User.id == user.id).first()
        return cancel_order(order_id, user, session)
    finally:
        session.close()
