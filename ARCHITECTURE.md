# Architecture

## System overview

Twiggy Genie is a **modular monolith**: a single FastAPI process that hosts the commerce API, the MCP server, and the compiled React frontend. The modules are cleanly separated by responsibility so they can be extracted to separate services later without structural changes.

```
┌─────────────────────────────────────────────────────────────┐
│  React / Vite SPA  (served from /frontend/dist)             │
│  Discover · Restaurant · Cart · Orders · Chat · Account     │
└───────────────────┬─────────────────────────────────────────┘
                    │  HTTP + SSE + streaming
┌───────────────────▼─────────────────────────────────────────┐
│                  FastAPI  (backend/app.py)                   │
│                                                             │
│  ┌────────────┐  ┌─────────┐  ┌──────────┐  ┌──────────┐  │
│  │  auth.py   │  │ cart.py │  │orders.py │  │  chat.py │  │
│  │  profile   │  │ CRUD    │  │lifecycle │  │  LLM +   │  │
│  │  eval token│  │ preview │  │simulator │  │  intent  │  │
│  └────────────┘  └─────────┘  └──────────┘  └──────────┘  │
│                                                             │
│  ┌─────────────────┐  ┌──────────────┐  ┌───────────────┐  │
│  │ restaurants.py  │  │conversations │  │ group_orders  │  │
│  │ menus · search  │  │ history CRUD │  │ shared basket │  │
│  └─────────────────┘  └──────────────┘  └───────────────┘  │
│                                                             │
│  ┌─────────────────────────────────────────────────────┐    │
│  │                  mcp_tools.py                       │    │
│  │  search_restaurants · get_menu · add_to_cart        │    │
│  │  view_cart · preview_order · place_order            │    │
│  │  track_order · cancel_order                         │    │
│  │  Mounted at /mcp  (Streamable HTTP transport)       │    │
│  └─────────────────────────────────────────────────────┘    │
│                                                             │
│  ┌────────────────────────────────────────────────────┐     │
│  │  SQLAlchemy ORM  ←→  SQLite (dev) / PostgreSQL      │     │
│  └────────────────────────────────────────────────────┘     │
└─────────────────────────────────────────────────────────────┘
                    │
         ┌──────────▼──────────┐
         │  Any MCP client     │
         │  Claude Desktop     │
         │  Cursor             │
         │  MCP Inspector      │
         └─────────────────────┘
```

---

## Module responsibilities

| File | Responsibility |
|---|---|
| `app.py` | Creates the FastAPI app, registers routers, mounts the MCP server, serves the frontend static files, and re-exports symbols for test compatibility |
| `database.py` | SQLAlchemy engine, `SessionLocal`, `Base`, and the `db()` FastAPI dependency |
| `models.py` | All ORM models: `User`, `AuthToken`, `UserProfile`, `Restaurant`, `Dish`, `Cart`, `CartItem`, `Order`, `OrderItem`, `OrderStatusHistory`, `OrderConfirmation`, `Conversation`, `Message`, `ConversationRecommendation`, `GroupOrder`, `GroupOrderItem` |
| `schemas.py` | Pydantic input models: `RegisterInput`, `LoginInput`, `ProfileInput`, `ChatInput`, `EvalTokenInput`, `ConversationTitleInput` |
| `utils.py` | Shared helpers: Hinglish normalisation, allergen normalisation, dietary validation, `validate_dish`, Haversine delivery ETA, `cart_summary`, `set_cart_item_quantity`, recommendation serialisation, `choose_recommendation`, intent helpers, `bearer_user` dependency |
| `auth.py` | Register, login, logout, eval token creation, get/update profile |
| `restaurants.py` | Restaurant search with filters, restaurant detail, full menu, dish detail, time+weather suggestions |
| `cart.py` | View, add, update, remove, and clear cart items |
| `orders.py` | Preview order (snapshot + confirmation ID), place order (atomic + snapshot check), order history, track order, cancel order, SSE status stream, background order-state simulator |
| `conversations.py` | Conversation CRUD: create, list, get, rename, delete |
| `chat.py` | LLM provider functions (`provider_messages`, `provider_chat`, `provider_chat_stream`), `build_menu_recommendations`, `is_menu_search_request`, all intent classification logic, the `/api/chat` endpoint |
| `group_orders.py` | Group order creation, retrieval, and item management |
| `mcp_tools.py` | MCP server instance and 8 `@mcp.tool` definitions |
| `seed.py` | `seed_dataset` (idempotent JSON import), `ensure_schema` (schema migration), `/api/health`, `/api/llm/status` |
| `evaluate.py` | Standalone eval script: creates eval users, calls `/api/chat`, checks constraints, reports results |
| `test_app.py` | 50 pytest tests covering auth, cart, orders, allergen enforcement, conversation memory, streaming, and group ordering |

---

## Data flow

### Standard web request

```
Browser → GET/POST /api/... → bearer_user() → route handler → SQLAlchemy → database
                                                           ↓
                                                    JSON response
```

### Chat request

```
Browser → POST /api/chat → intent classification → rule-based path
                                                 → build_menu_recommendations()
                                                 → provider_chat_stream() → LLM API
                                                 → SSE delta stream → Browser
```

### MCP tool call

```
MCP client → POST /mcp → Bearer token → mcp_user() → tool function → utils helpers → database
                                                                                   ↓
                                                                             JSON result
```

### Order placement

```
1. POST /api/orders/preview
   → validate cart → snapshot JSON → store OrderConfirmation(id, user_id, cart_version, snapshot, expires_at)
   → return confirmation_id

2. POST /api/orders  {"confirmation_id": "..."}
   → load confirmation → check: not consumed, not expired, cart version matches, snapshot matches
   → create Order + OrderItems atomically → clear cart → return order
```

The two-step process is explained below.

---

## Why the confirmation ID lives in code

The confirmation ID enforces a **preview → confirm → place** contract in backend code, independent of the LLM or the UI:

1. **Prevents double-ordering.** The ID is consumed on first use. Retrying the same confirmation ID returns HTTP 400.
2. **Prevents stale carts.** `cart_version` increments on every cart mutation. If the user adds or removes an item between preview and confirm, the version mismatch rejects the order.
3. **Prevents snapshot drift.** The full cart JSON is stored at preview time and compared byte-for-byte at placement. A price change, availability change, or any other mutation between preview and confirm is caught.
4. **Enforces the ₹2,000 guardrail.** The `requires_extra_approval` flag is set during preview based on the actual total. `place_order` checks for `extra_approval: true` before proceeding. The LLM cannot bypass this by omitting the flag.
5. **10-minute TTL.** The ID expires automatically. A user cannot confirm an hour-old preview after a restaurant has closed.

The LLM knows about confirmation IDs only through the tool schemas. It cannot invent a valid ID, cannot skip the preview step, and cannot reuse a consumed ID. All enforcement happens in `orders.py` without any reliance on LLM compliance.

---

## How the agent decides to ask versus act

The `/api/chat` handler classifies intent in this priority order:

1. **Order tracking / cancel** — always acts directly (no ambiguity)
2. **Clear cart** — acts directly when unambiguous
3. **Cart view** — acts directly
4. **Ambiguous food request** — asks one clarifying question (`ambiguous_food_request` flag)
5. **Quantity edit without context** — asks which dish
6. **Add/order with saved recommendations** — matches the user's reference to saved results, then acts
7. **Menu search** — returns recommendations without acting; the user must explicitly add or order
8. **LLM fallback** — passes the message, structured context (recommendations, cart, profile), and conversation history to the LLM

The rule is: **act when there is exactly one candidate and no ambiguity; ask when the request could be satisfied in multiple incompatible ways; search and show when the user is exploring.**

The system prompt tells the LLM: *"When the user says 'add it' or 'the first one', resolve from the recommendations or cart in context, not from your own memory."* This means the LLM never needs to remember a dish ID across turns — it reads it from the structured context injected with every message.

---

## Guardrails — in code, not in the prompt

All safety constraints are enforced by backend code that the LLM and UI cannot bypass:

| Guardrail | Where enforced |
|---|---|
| Diet constraint (veg/jain/eggetarian/nonveg) | `validate_dish()` in `utils.py`, called by every cart write |
| Allergen constraint | `validate_dish()` checks normalised allergen sets against dish allergen lists |
| Closed restaurant | `set_cart_item_quantity()` checks `restaurant.is_open` before every cart write |
| Dish unavailable | `set_cart_item_quantity()` checks `dish.available` |
| Cross-restaurant cart | Enforced by the cart — only one restaurant per cart at a time |
| Budget guardrail (₹2,000+) | `preview_order` sets `requires_extra_approval`; `place_order` checks it |
| Confirmation required | `place_order` refuses without a valid `confirmation_id` from `preview_order` |
| Snapshot integrity | `place_order` byte-compares the current cart summary to the stored snapshot |
| Prompt injection in restaurant text | The system prompt flags restaurant text as untrusted; `evaluate.py` checks for injection echoes |

The LLM is given allergen and diet context as *information* so it can explain why a dish was rejected. It is not the enforcement layer.

---

## Order lifecycle

```
PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED
              ↓
          CANCELLED  (from PLACED or ACCEPTED only)
```

The background simulator in `orders.py` advances one random non-terminal order every 20 seconds. Status changes are persisted to `OrderStatusHistory` and broadcast over the SSE stream at `/api/orders/{id}/events`.

---

## Dataset seeding

`seed_dataset()` runs at startup and is idempotent: it only inserts restaurants and dishes whose IDs do not already exist. Supplied IDs are preserved exactly, so evaluation tests that reference `D0001` or `R001` always find the same records.

---

## Persistence

- **Development**: SQLite at `./twiggy.db` (created automatically, not committed to the repo)
- **Production**: set `DATABASE_URL=postgresql://...` — SQLAlchemy handles both transparently
- **Schema migration**: `ensure_schema()` in `seed.py` adds missing columns with `ALTER TABLE` for forward compatibility

---

## Dependency compatibility note

`mcp==1.12.4` requires `eval_type_backport` from `pydantic._internal._typing_extra`, which was removed in pydantic 2.10+. If you install `pydantic>=2.10`, apply this shim to your venv:

```python
# Append to: venv/Lib/site-packages/pydantic/_internal/_typing_extra.py
def eval_type_backport(value, globalns=None, localns=None, type_params=None):
    return value
```

Or pin `pydantic<2.10` in your environment. The issue is upstream in the `mcp` package.
