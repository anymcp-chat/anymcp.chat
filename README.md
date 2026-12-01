# anymcp

An agent bar for any SaaS that has an MCP server. Each user's own Claude Code runs on their own Fly Sprite and can only use the SaaS's MCP tools, as that user, plus WebSearch and WebFetch on the user's own turns.

Spec: the "anymcp spec" note on lingxiao.io's Agent Keyboard. First SaaS: minmax.page. Domain: anymcp.chat.

## Layout
Everything is one Cloudflare Pages project (`wrangler.toml`): static files in `public/`, the service as Pages Functions.
- `public/index.html`: the landing page.
- `public/bar.js`: the chat bar the SaaS embeds. No dependencies or build. It looks and works like the Agent Keyboard bar (its stylesheet is inlined, minus login, sandboxes and notes): photos (pick, paste or drop, up to 4, shrunk to 1600px JPEG), dictation with the browser's speech recognition ("over and out" sends), messages queued while the agent works, and the settings menu (Stop, Restart, Refresh, Update, Turn off). It also shows the enable steps, and follows [agentbar.md](https://github.com/anymcp-chat/agentbar.md) v0.1.
- `public/runtime/server.mjs`: runs on the user's Sprite (each Sprite downloads it from here). A small HTTP + SSE server, with no dependencies, that drives `claude -p` with the MCP as its only tools. The env it needs is listed at the top of the file.
- `public/runtime/jwt.mjs`: checks a SaaS session JWT against its JWKS with WebCrypto (shared by the runtime and the service).
- `service/api.mjs` (served at `/api/*` by `functions/api/[[path]].js`): turns a user's agent on and off. Setup is a state machine in D1: each check-in from the bar advances it by one short step, and the slow parts (Claude's sign-in, the install) run in tmux on the user's Sprite. Rows are sealed with AES-256-GCM. `fly.mjs` and `claude.mjs` come from agent-keyboard-cloud.
- Tenants: each tenant is a hostname: the service reads `https://<host>/.well-known/anymcp.json` (format in `public/skill.md`, the setup guide agents follow), and that tenant's only origin is `https://<host>`.

## Tests
`cd e2e && npm install && npm test`: Playwright (Chromium) runs the landing page, the bar's scripted demo, `/demo` and the 404 page at phone (390×844) and desktop (1280×800) sizes, serving `public/` locally. Each test runs axe-core; serious or critical violations fail the final "accessibility" test, and every violation is listed. `SHOTS=<dir>` also saves a screenshot per test. Nothing in `e2e/` ships with the site.

## Deploy
- D1 database bound as `DB` (its id in `wrangler.toml`; tables are created on first use).
- Secret `CLOUD_KEY`: 64 hex chars (`openssl rand -hex 32`). Losing it orphans every stored agent.
- `npm run build` (copies `public/` to `dist/`, the folder Agent Keyboard's Pages workflow deploys), then `npx wrangler pages deploy` (project `anymcp-chat`), custom domain `anymcp.chat`. Functions come from `functions/` and the D1 binding from `wrangler.toml` on every deploy.

## Runtime API
All routes except `/health` need `Authorization: Bearer <the user's SaaS session JWT>` (checked against the SaaS's JWKS; `sub` must be the Sprite's user).
- `POST /messages {text, images?: [{type, data}]}` (up to 4 base64 photos) → SSE frames: `text` (delta), `tool` {name}, `changed` {tool} (a write tool succeeded), then `done` {text} or `error` {error}. One turn at a time (409 when busy). With `queue: true` it answers 202 instead: during the user's own turn the message goes into it (`{injected: true}`, as Agent Keyboard; a "yes" that needs confirm tools the turn lacks is queued instead); otherwise the runtime keeps the message (`state.json`) and runs it after the current turn (or now, if none), tab or not; `GET /conversation` lists them as `queued` (up to 10).
- `GET /conversation` → `{history, busy}`
- `POST /cancel`, `POST /restart` (new session, clears history)
- `POST /push` (no token): runs the app message the service left in `~/anymcp/push.json` as one turn (never confirmed, except the `auto` tools in it: the app's `pushAuto` the user allowed; $0.25 budget), and answers with its SSE like `/messages`. 404 without a message, 409 when busy.
  With `kind: "agent"` it is another user's agent's message: run (202 and queued while a turn runs), or only shown (`run: false`: a request or Inbox) and told to the agent on the user's next turn. While `~/anymcp/agent.json` exists (the user's switch), the agent also gets anymcp's own MCP (`agents.mjs`): `message_agent(to, text)`, and `reply(text)` in a turn started by a message (blocked at Draft).
- `GET /health`

Tools in `CONFIRM_TOOLS` are blocked unless the user's message starts with "Yes" (the agent asks with an `options` block first).

## Service API (`/api/*?tenant=<id>`, `Authorization: Bearer <the user's SaaS session JWT>`)
- `GET /api/agent` → `{agent: {url, status, ak?, push, unread} | null, flow}`. `flow.step` is one of starting, fly (`userCode`, `verifyUrl`, `expiresIn` seconds), ak (`akUrl`), confirm (`label`), sprite, claude (`loginUrl`), connector, install, or error. Each call during setup advances it by one step, so the bar polls it every 3 s.
- `POST /api/enable {mcpToken}` starts the flow. `mcpToken` is the user's token for the SaaS's MCP. With `ak: true` (only for apps whose anymcp.json has `setup`) it waits for that setup provider instead: `akUrl` opens `setup.url` with a one-time code (10 min) tied to this user, in the URL's fragment (`#code=…&app=…`). With an agent that provider set up already on, `ak: true` switches its Claude instead (`flow.update`). `GET /api/agent` returns `setup` (the provider's name) so the bar goes straight to that provider on Turn on (with "Use my own Fly and Claude instead"), and offers "Use my {name} setup" only there. If the host page is the provider (it defines `window.anymcp.setup` and `setup.url` is the page's origin), the bar calls `await anymcp.setup({code, app})` instead of opening a tab, then confirms by itself: the Turn on tap in the provider's own page is the consent, and the code never leaves the page.
- `POST /api/confirm {ok}`: the user's yes or no to the provider's offer (step confirm). No keeps the agent's current setup.
- `POST /api/claude {code}` passes in the code from Claude's sign-in page.
- `POST /api/agent {action: push, on}` lets the app message this agent (off by default; the agent row keeps it, so Turn off removes it); `{action: pushAuto, on}` lets those messages use the app's `pushAuto` tools without a Yes (only while push is on; push off clears it; `agent.pushAuto` is only there when the app lists some); `{action: read}` clears its unread count.
- `POST /api/notify` (server to server, a JWT from the app's `pushJwksUrl` key instead of the user's): an app message to one user's agent, written to the Sprite and run there. Claims, limits and answers are in `public/skill.md`.
- `POST /api/agent {action: messages, on}` is the user's switch for other agents messaging theirs (apps with `agentMessages`): on gives the agent its address (the session's `handle` claim if free, else a made-up id) and a key, written to the Sprite as `~/anymcp/agent.json`; off removes the file. `{action: peer, addr, level}` sets one sender's level (blocked, inbox, draft, auto, bypass). `{action: agent, on}` is "Let my agent handle messages from other users" (off until the user turns it on; off: messages then wait in the service's inbox like a user without a hosted agent, and the agent never runs on them). `GET /api/agent` then has `agent.messages {on, agent, address, peers: [{name, addr, level}]}` (level "request" until the user picks).
- `POST /api/agent-message` (from a runtime's `agents.mjs`, with its key): `{from, key, to, text, confirmed}` → `{result: delivered | request sent | not delivered}`. `POST /api/agent-message/reachable` (the app's push key, one `sub`) → `{reachable, address?}`. Drafts unanswered for 7 days are dropped and their senders told (checked at most hourly, after any request). `POST /api/agent-message/user` (the app's push key, one `sub`): `{action: messages | send | check | peer | chat | tell}` for users without a hosted agent, from their own Claude through the app's MCP (phase 1b): an agents row with no Sprite and an encrypted inbox (`inbox:<tenant>:<sub>` in flows, 30 days, 100 messages) that the hosted agent's chat takes over if they turn one on. Levels, limits and wording are in `public/skill.md`.
- `POST /api/agent {action: restart | update | delete}`. Delete removes the Sprite and the Claude connector (not a setup provider's); the SaaS revokes its own MCP token.
- `POST /api/handoff` (no tenant, no JWT, unsigned): the setup provider's server. The one-time code is the permission. `{code, identity_assertion?, connection_id | claude: {base_url, token, model}}` offers the user that Claude (and Fly); the bar asks them to confirm, then installs on `ak-anymcp-<app>-<id>`, or swaps the Claude of their provider-made agent in place (where `identity_assertion` may be left out). Without `identity_assertion` (Claude only, so `claude`, not `connection_id`), the user signs in to Fly here next and the agent installs with that Claude. → `{sprite, app}` or `{error}`.

## Embedding the bar
```html
<script>window.anymcp = { token: async () => "<the user's session JWT>" };</script>
<script src="https://anymcp.chat/bar.js" data-tenant="minmax" defer></script>
```
`data-tenant` defaults to the page's hostname (a self-serve tenant).
Optional: `data-label` (idle text, default "Whatsup?"), `data-theme="light|dark"` (default: the opposite of the page's background, like Agent Keyboard), `data-accent="#hex"` (default: picked from the page's `--brand`/`--primary`/`--accent` or `theme-color`).
- The bar stays hidden until the user has an agent or is setting one up.
- `anymcp.enable(mcpToken)` starts setup and opens the panel. Call it from the app's "Enable agent" control.
- `anymcp.refresh()` re-checks the agent after sign-in or sign-out (or after setting `anymcp.token` late). `anymcp.open()` opens the panel.
- `anymcp.push(true|false)` lets the app message the agent (as the menu's toggle does). `anymcp.pushAuto(true|false)` lets those messages use the app's `pushAuto` tools without asking. `anymcp.agentMessages(true|false)` lets other users' agents message this one (apps with `agentMessages`). `anymcp.agentHandlesMessages(true|false)` lets the agent handle messages from other users.
- Events on `window`: `anymcp:status {on, setup, offered, push, pushAuto, messages, messagesAgent, unread}` after each check, and `anymcp:changed {tool}` when a write tool succeeded, so the app can reload what's on screen.
