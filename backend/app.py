"""
app.py — Twiggy Genie Commerce API entry point.

Creates the FastAPI application, registers all feature routers, mounts the
MCP server, and serves the compiled frontend. Business logic lives in the
feature modules:

    database.py        engine / session / db() dependency
    models.py          SQLAlchemy ORM models
    schemas.py         Pydantic request/response models
    utils.py           shared helpers (diet, delivery ETA, cart, recommendations)
    seed.py            dataset seeding, schema migration, /api/health etc.
    auth.py            registration, login, logout, profile
    restaurants.py     restaurant search, menu, dish detail, suggestions
    cart.py            cart CRUD
    orders.py          order placement, tracking, cancellation, SSE events
    conversations.py   conversation history CRUD
    chat.py            LLM provider, /api/chat, intent logic
    group_orders.py    group order endpoints
    mcp_tools.py       MCP server + tool definitions
"""

import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

# ── Import models first so Base.metadata knows all tables ────────────────────
import backend.models  # noqa: F401

from backend.database import engine
from backend.models import Base

Base.metadata.create_all(engine)

# ── Feature routers ───────────────────────────────────────────────────────────
from backend import (  # noqa: E402
    auth,
    cart,
    chat,
    conversations,
    group_orders,
    orders,
    restaurants,
    seed,
)

# ── Re-exports for test compatibility ─────────────────────────────────────────
# Tests import `backend.app` and access these names directly.
from backend.database import SessionLocal  # noqa: F401
from backend.models import (  # noqa: F401
    Cart,
    CartItem,
    Dish,
    Message,
    Order,
    OrderConfirmation,
    OrderItem,
    OrderStatusHistory,
    Restaurant,
    User,
    UserProfile,
)
from backend.utils import (  # noqa: F401
    is_sweet_dish,
    is_tiffin_dish,
    normalize_allergen,
    delivery_eta,
    cart_summary,
)
# provider_chat / provider_chat_stream live in backend.chat.
# Tests that need to monkeypatch them should patch backend.chat directly
# (import backend.chat as _backend_chat and patch _backend_chat.provider_chat).
from backend.chat import (  # noqa: F401
    provider_chat,
    provider_chat_stream,
    build_menu_recommendations,
)
import httpx  # noqa: F401  (test patches backend_app.httpx.stream)


# ── Application factory ───────────────────────────────────────────────────────

def create_app() -> FastAPI:
    application = FastAPI(title="Twiggy Genie Commerce API", version="1.0.0")

    application.add_middleware(
        CORSMiddleware,
        allow_origins=os.getenv("CORS_ORIGINS", "*").split(","),
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    # Register every feature router
    for router in (
        seed.router,
        auth.router,
        restaurants.router,
        cart.router,
        orders.router,
        conversations.router,
        chat.router,
        group_orders.router,
    ):
        application.include_router(router)

    # Mount MCP server
    try:
        from backend.mcp_tools import mcp  # noqa: F401

        mcp_application = mcp.streamable_http_app()
        application.mount("/mcp", mcp_application)

        @asynccontextmanager
        async def mcp_lifespan(main_app):  # noqa: ANN001
            seed.seed_dataset()
            async with mcp.session_manager.run():
                yield

        application.router.lifespan_context = mcp_lifespan

    except Exception as exc:  # pragma: no cover
        print(f"MCP mount warning: {exc}")

        @application.on_event("startup")
        def _startup():  # pragma: no cover
            seed.seed_startup()

    # Serve compiled frontend (production)
    frontend_dist = os.path.join(
        os.path.dirname(__file__), "..", "frontend", "dist"
    )
    if os.path.isdir(frontend_dist):
        application.mount(
            "/", StaticFiles(directory=frontend_dist, html=True), name="frontend"
        )

    return application


app = create_app()
