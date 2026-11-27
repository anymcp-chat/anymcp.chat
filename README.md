# anymcp

An agent bar for any SaaS that has an MCP server. Each user's own Claude Code runs on their own Fly Sprite and can only use the SaaS's MCP tools, as that user.

Spec: the "anymcp spec" note on lingxiao.io's Agent Keyboard. First SaaS: minmax.page. Domain: anymcp.chat.

## Layout
- `runtime/server.mjs`: runs on the user's Sprite. A small HTTP + SSE server, with no dependencies, that drives `claude -p` with the MCP as its only tools. The env it needs is listed at the top of the file.

## Runtime API
All routes except `/health` need `Authorization: Bearer <the user's SaaS session JWT>` (checked against the SaaS's JWKS; `sub` must be the Sprite's user).
- `POST /messages {text}` → SSE frames: `text` (delta), `tool` {name}, `changed` {tool} (a write tool succeeded), then `done` {text} or `error` {error}. One turn at a time (409 when busy).
- `GET /conversation` → `{history, busy}`
- `POST /cancel`, `POST /restart` (new session, clears history)
- `GET /health`

Tools in `CONFIRM_TOOLS` are blocked unless the user's message starts with "Yes" (the agent asks with an `options` block first).
