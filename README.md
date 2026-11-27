# anymcp

An agent bar for any SaaS that has an MCP server. Each user's own Claude Code runs on their own Fly Sprite and can only use the SaaS's MCP tools, as that user.

Spec: the "anymcp spec" note on lingxiao.io's Agent Keyboard. First SaaS: minmax.page. Domain: anymcp.chat.

## Layout
- `runtime/jwt.mjs`: checks a SaaS session JWT against its JWKS (shared by the runtime and the service).
- `service/server.mjs`: the anymcp.chat service. It turns a user's agent on (Fly code, Sprite, Claude sign-in, install) and off. `fly.mjs` and `claude.mjs` come unchanged from agent-keyboard-cloud. Env: `CLOUD_KEY` (64 hex), `DATA_DIR`, `PUBLIC_URL`, `PORT`.
- `tenants.json`: one entry per SaaS (MCP, JWKS, origins, confirm list, model, instructions).
- `bar/bar.js`: the chat bar the SaaS embeds, served at `/bar.js`. No dependencies or build. It also shows the enable steps and the agent's settings, and follows [agentbar.md](https://github.com/anymcp-chat/agentbar.md) v0.1.
- `runtime/server.mjs`: runs on the user's Sprite. A small HTTP + SSE server, with no dependencies, that drives `claude -p` with the MCP as its only tools. The env it needs is listed at the top of the file.

## Runtime API
All routes except `/health` need `Authorization: Bearer <the user's SaaS session JWT>` (checked against the SaaS's JWKS; `sub` must be the Sprite's user).
- `POST /messages {text}` → SSE frames: `text` (delta), `tool` {name}, `changed` {tool} (a write tool succeeded), then `done` {text} or `error` {error}. One turn at a time (409 when busy).
- `GET /conversation` → `{history, busy}`
- `POST /cancel`, `POST /restart` (new session, clears history)
- `GET /health`

Tools in `CONFIRM_TOOLS` are blocked unless the user's message starts with "Yes" (the agent asks with an `options` block first).

## Service API (`?tenant=<id>`, `Authorization: Bearer <the user's SaaS session JWT>`)
- `GET /api/agent` → `{agent: {url, status} | null, flow}`. `flow.step` is one of starting, fly (`userCode`, `verifyUrl`), sprite, claude (`loginUrl`), connector, install, or error.
- `POST /api/enable {mcpToken}` starts the flow. `mcpToken` is the user's token for the SaaS's MCP.
- `POST /api/claude {code}` passes in the code from Claude's sign-in page.
- `POST /api/agent {action: restart | update | delete}`. Delete removes the Sprite and the Claude connector; the SaaS revokes its own MCP token.
- `GET /runtime/{server,jwt}.mjs` is the runtime, which each Sprite downloads when it installs or updates.

## Embedding the bar
```html
<script>window.anymcp = { token: async () => "<the user's session JWT>" };</script>
<script src="https://anymcp.chat/bar.js" data-tenant="minmax" data-label="Agent" defer></script>
```
- The bar stays hidden until the user has an agent or is setting one up.
- `anymcp.enable(mcpToken)` starts setup and opens the panel. Call it from the app's "Enable agent" control.
- `anymcp.refresh()` re-checks the agent after sign-in or sign-out (or after setting `anymcp.token` late). `anymcp.open()` opens the panel.
- Events on `window`: `anymcp:status {on, setup}` after each check, and `anymcp:changed {tool}` when a write tool succeeded, so the app can reload what's on screen.
