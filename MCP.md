# MCP

Endpoint: `POST/GET /mcp`

Transport: MCP Streamable HTTP from the official Python MCP SDK.

Authentication:

```http
Authorization: Bearer USER_TOKEN
```

Obtain a token with `POST /api/eval/token`.

## Tools

1. `search_restaurants`
2. `get_menu`
3. `add_to_cart`
4. `view_cart`
5. `preview_order`
6. `place_order`
7. `track_order`
8. `cancel_order`

Tools are discoverable with `tools/list`. Tool calls revalidate ownership and commerce constraints in the backend.
