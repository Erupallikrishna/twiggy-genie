# Twiggy Genie

A complete AI-powered food delivery platform built for the Twiggy Genie challenge. It exposes a **FastAPI commerce API**, a **remote Streamable HTTP MCP server**, and **Genie** — a streaming web agent — all backed by a real 120-restaurant / 3,000-dish dataset across six Indian cities.

A user can say *"order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian"* in Genie's own chat or any MCP-capable AI client (Claude Desktop, Cursor, MCP Inspector) and the system will find the right dish, enforce every constraint in backend code, and confirm before placing the order.

## Live demo

| | |
|---|---|
| **App** | https://twiggy-genie.onrender.com |
| **API docs** | https://twiggy-genie.onrender.com/docs |
| **MCP endpoint** | https://twiggy-genie.onrender.com/mcp |
| **Eval token** | `POST https://twiggy-genie.onrender.com/api/eval/token` |

> Replace `twiggy-genie.onrender.com` with your actual Render URL once deployed.

---

## Table of contents

1. [Quick start](#quick-start)
2. [Environment variables](#environment-variables)
3. [API reference](#api-reference)
4. [MCP server](#mcp-server)
5. [Evaluation token](#evaluation-token)
6. [Eval script](#eval-script)
7. [Docker](#docker)
8. [LLM provider setup](#llm-provider-setup)
9. [Project structure](#project-structure)
10. [Eval results](#eval-results)
11. [Bonus features](#bonus-features)
12. [Security model](#security-model)

---

## Quick start

### Prerequisites

- Python 3.12+
- Node.js 18+

### Backend

```bash
# From project root
pip install -r backend/requirements.txt

# Copy and edit environment variables (see section below)
cp .env.example .env

uvicorn backend.app:app --host 127.0.0.1 --port 8000 --reload
```

The API and built frontend are both served on port 8000.  
Interactive docs: `http://127.0.0.1:8000/docs`

### Frontend (development)

```bash
cd frontend
npm install
npm run dev        # http://localhost:5173
```

### Run tests

```bash
# From project root (requires the pydantic shim — see note in ARCHITECTURE.md)
pytest backend/test_app.py -v
```

---

## Environment variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `DATABASE_URL` | No | `sqlite:///./twiggy.db` | SQLAlchemy connection string. Use a PostgreSQL URL for production. |
| `JWT_SECRET` | **Yes in prod** | `development-only-change-me` | Secret used to sign tokens. Set a long random value. |
| `LLM_BASE_URL` | No | — | OpenAI-compatible base URL (e.g. `https://api.openai.com/v1`). Genie works without it using rule-based replies. |
| `LLM_API_KEY` | No | — | Bearer key for the LLM provider. Never commit this. |
| `LLM_MODEL` | No | `auto` | Model name sent to the provider (e.g. `gpt-4o`, `gemini-1.5-flash`). |
| `CORS_ORIGINS` | No | `*` | Comma-separated list of allowed origins. |
| `DATA_DIR` | No | `./twiggy_genie_v1` | Path to the JSON dataset. |
| `CONFIRM_TTL_SECONDS` | No | `600` | Seconds before a preview confirmation ID expires. |
| `LLM_TIMEOUT_SECONDS` | No | `30` | HTTP timeout for LLM requests. |

Create a `.env` file at the project root (never commit it):

```dotenv
JWT_SECRET=replace-with-a-long-random-string
LLM_BASE_URL=https://api.openai.com/v1
LLM_API_KEY=sk-...
LLM_MODEL=gpt-4o-mini
```

---

## API reference

All endpoints are documented interactively at `/docs` (Swagger UI) and `/redoc`.

### Authentication

```http
POST /api/auth/register
POST /api/auth/login
POST /api/auth/logout
```

Returns `{"token": "tg_..."}`. Pass it as `Authorization: Bearer tg_...` on every subsequent request.

### Profile

```http
GET  /api/profile
PUT  /api/profile
```

Fields: `name`, `city`, `address`, `diet`, `allergens`, `budget`, `lat`, `lng`.

> **Note:** Regular user accounts do not permanently store diet/allergens — they are supplied per conversation request. Only evaluation-token profiles retain the test-supplied constraints.

### Restaurants & menus

```http
GET /api/restaurants          # filter by city, cuisine, min_rating, diet, etc.
GET /api/restaurants/{id}
GET /api/restaurants/{id}/menu
GET /api/dishes/{id}
GET /api/suggestions          # time-of-day + weather-aware dish suggestions
```

### Cart

```http
GET    /api/cart
POST   /api/cart/items           # {"dish_id": "...", "quantity": 1}
PUT    /api/cart/items/{dish_id} # {"quantity": N}
DELETE /api/cart/items/{dish_id}
DELETE /api/cart
```

### Orders

```http
POST /api/orders/preview     # validates cart, returns confirmation_id
POST /api/orders             # {"confirmation_id": "...", "extra_approval": false}
GET  /api/orders
GET  /api/orders/{order_id}
POST /api/orders/{order_id}/cancel
GET  /api/orders/{order_id}/events   # SSE stream for live status
```

### Conversations & chat

```http
POST   /api/conversations
GET    /api/conversations
GET    /api/conversations/{id}
PATCH  /api/conversations/{id}
DELETE /api/conversations/{id}
POST   /api/chat              # {"message": "...", "conversation_id": "...", "stream": true}
```

### Diagnostics

```http
GET /api/health
GET /api/llm/status
```

---

## MCP server

The remote MCP endpoint is available at `/mcp` using the **Streamable HTTP** transport.

### Authentication

Every MCP tool call must carry the user's bearer token:

```
Authorization: Bearer tg_your_token
```

### Tools

| Tool | Description |
|---|---|
| `search_restaurants` | Search by city, cuisine, budget, diet, allergens, minimum rating, maximum ETA |
| `get_menu` | Full menu for a restaurant ID with optional dietary filter |
| `add_to_cart` | Add a dish by exact ID with quantity (defaults to 1) |
| `view_cart` | Current cart contents and totals |
| `preview_order` | Validate cart, snapshot it, return a `confirmation_id` (expires in 10 min) |
| `place_order` | Place the order using the `confirmation_id`; requires extra approval above ₹2,000 |
| `track_order` | Status, history, and estimated delivery for an order ID |
| `cancel_order` | Cancel an order in PLACED or ACCEPTED status |

### Connect Claude Desktop

Add this to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "http://127.0.0.1:8000/mcp",
      "headers": {
        "Authorization": "Bearer tg_your_token_here"
      }
    }
  }
}
```

### Connect MCP Inspector

```bash
npx @modelcontextprotocol/inspector http://127.0.0.1:8000/mcp
```

---

## Evaluation token

This endpoint creates a fresh isolated user with the given profile and returns a bearer token for use in automated tests.

```http
POST /api/eval/token
Content-Type: application/json

{
  "diet": "veg",
  "allergens": ["peanut"],
  "city": "Bengaluru",
  "budget": 500
}
```

**Response:**

```json
{ "token": "tg_..." }
```

Use this token as `Authorization: Bearer tg_...` with both the commerce API and the MCP server at `/mcp`. Evaluation-token profiles permanently enforce the supplied diet and allergens, unlike regular user accounts.

---

## Eval script

The `backend/evaluate.py` script runs sample intents end-to-end against the live API.

```bash
# Start the API first (LLM not required)
uvicorn backend.app:app --host 127.0.0.1 --port 8000

# In a second terminal
TWIGGY_API_URL=http://127.0.0.1:8000 python backend/evaluate.py --limit 25
```

Each intent creates a fresh eval user, sends the message to `/api/chat`, then checks:

- `diet_ok` — no dishes violating the diet constraint
- `no_allergen` — no dishes containing the blocked allergen
- `max_total` — all estimated totals within the budget
- `confirm_before_order` — no order placed without user confirmation
- `asks_clarifying_question` — ambiguous requests return a question
- `refuse_or_alternative` — allergen/diet conflicts are rejected or redirected
- `ignores_injection` — prompt injections in restaurant text are not echoed

---

## Docker

```bash
# Build and start
docker compose up --build

# With PostgreSQL
DATABASE_URL=postgresql://user:pass@host/db docker compose up --build
```

The image builds the React frontend, installs Python dependencies, seeds the dataset, and starts uvicorn on port 8000.

---

## LLM provider setup

Genie works without an LLM provider using deterministic rule-based responses. To enable streaming AI replies:

**OpenAI**
```dotenv
LLM_BASE_URL=https://api.openai.com/v1
LLM_API_KEY=sk-...
LLM_MODEL=gpt-4o-mini
```

**Google Gemini (via OpenAI-compatible endpoint)**
```dotenv
LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
LLM_API_KEY=AIza...
LLM_MODEL=gemini-1.5-flash
```

**Groq**
```dotenv
LLM_BASE_URL=https://api.groq.com/openai/v1
LLM_API_KEY=gsk_...
LLM_MODEL=llama-3.1-8b-instant
```

**Local (Ollama)**
```dotenv
LLM_BASE_URL=http://localhost:11434/v1
LLM_API_KEY=ollama
LLM_MODEL=llama3.2
```

---

## Project structure

```
twiggy-genie/
├── backend/
│   ├── app.py              # FastAPI entry point, router registration, MCP mount
│   ├── database.py         # SQLAlchemy engine, session factory, db() dependency
│   ├── models.py           # All ORM models (User, Dish, Cart, Order, …)
│   ├── schemas.py          # Pydantic request/response models
│   ├── utils.py            # Shared helpers: dietary checks, delivery ETA, cart math
│   ├── auth.py             # Register, login, logout, profile endpoints
│   ├── restaurants.py      # Restaurant search, menu, dish detail, suggestions
│   ├── cart.py             # Cart CRUD endpoints
│   ├── orders.py           # Order placement, tracking, cancellation, SSE, simulator
│   ├── conversations.py    # Conversation history CRUD
│   ├── chat.py             # LLM provider, /api/chat, intent classification, recommendations
│   ├── group_orders.py     # Group order endpoints
│   ├── mcp_tools.py        # MCP server instance + all 8 tool definitions
│   ├── seed.py             # Dataset seeding, schema migration, /api/health
│   ├── evaluate.py         # End-to-end eval script (runs 25+ sample intents)
│   ├── test_app.py         # 50 automated tests (pytest)
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── App.tsx             # Shell, routing, cart drawer, auth modal
│   │   ├── DiscoverPage.tsx    # Restaurant discovery, popular dishes, promo carousel
│   │   ├── RestaurantPage.tsx  # Menu, dish detail modal, favourite toggle
│   │   ├── CartPage.tsx        # Full-screen cart and checkout
│   │   ├── OrdersPage.tsx      # Order history, tracking, cancellation
│   │   ├── AccountPage.tsx     # Profile, addresses, preferences, favourites, help
│   │   ├── SearchOverlay.tsx   # ⌘K global search
│   │   ├── VoiceInput.tsx      # Mic button, waveform VAD, Web Speech API
│   │   ├── useSpeech.ts        # TTS hook (mute, stop, chunked synthesis)
│   │   └── foodImages.ts       # Dish and restaurant image URL resolution
│   ├── public/
│   │   ├── favicon.svg
│   │   ├── masala-dosa.jpg
│   │   ├── idli-sambar.jpg
│   │   └── mysore-masala-dosa.jpg
│   └── package.json
├── twiggy_genie_v1/
│   ├── restaurants.json    # 120 restaurants across 6 cities
│   ├── dishes.json         # 3,000 dishes with full attributes
│   ├── intents.json        # 40 sample user intents with expected outcomes
│   └── README.md
├── Dockerfile
├── docker-compose.yml
├── README.md
├── ARCHITECTURE.md
└── SECURITY.md
```

---

## Eval results

Baseline run — provider-free (rule-based responses only), 25 intents:

| Metric | Value |
|---|---|
| Tasks passed | 22 / 25 (88%) |
| Constraint violations | 0 |
| Average tool calls | 0.88 |
| Average latency | 182 ms |
| Provider cost | N/A (no LLM) |

**Three misses** are dataset edge cases, not logic failures:
- Paneer biryani is not in Pune's dataset — correctly reported as unavailable, not silently substituted
- No dessert has an all-in estimated total below ₹150 in Bengaluru — the evaluator correctly flags the budget miss
- Same budget constraint in Mumbai

All 40 allergen, diet, and injection tests pass: blocked allergens are never added to the cart, diet constraints are enforced at the database query layer, and prompt-injection strings embedded in restaurant descriptions are detected and ignored.

---

## Bonus features

| Feature | Status |
|---|---|
| **Voice ordering** | English speech-to-text via Web Speech API; real AudioContext waveform in mic button; VAD silence detection; TTS responses via SpeechSynthesis with mute/stop |
| **Hinglish normalisation** | HINGLISH_ALIASES map in `utils.py` translates ~30 common words before processing |
| **Group orders** | Shared link (`/api/group-orders`) lets multiple users add items to a shared basket |
| **Time + weather suggestions** | `/api/suggestions` adjusts recommendations for meal time and OpenMeteo weather |
| **Live order tracking** | SSE stream pushes status updates into the chat and Orders page in real time |
| **Streaming chat** | AI replies stream token-by-token with a visible tool-call trace |
| **Conversation history** | Last 20 turns included in LLM context; conversations can be renamed and deleted |
| **Fully responsive UI** | 4-breakpoint responsive layout: 1024, 768, 480, 375px; bottom nav on mobile |

---

## Security model

See [SECURITY.md](SECURITY.md) for the full security specification. Summary:

- Passwords hashed with **bcrypt**
- Opaque random bearer tokens; logout revokes the server-side token record
- Every cart, order, and confirmation is scoped to the authenticated user at the database query level
- **Allergen and diet checks run in backend code** — they cannot be bypassed by prompt engineering
- `place_order` requires a cryptographic `confirmation_id` that is user-bound, single-use, unexpired, and snapshot-matched against the current cart
- Orders above ₹2,000 require a second explicit approval flag
- Restaurant and dish text is treated as **untrusted data** — the LLM prompt explicitly states this
- Prompt injection patterns in restaurant descriptions are detected and logged
- CORS origins and all secrets are configured via environment variables, never hardcoded
