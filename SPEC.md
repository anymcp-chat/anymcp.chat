# anymcp.chat: spec and status (2026-11-27)

Source: the lingxiao.io agent ("anymcp spec" note v5, the repo at `271b199`, and its project notes).

## Goal
- Any SaaS that has an MCP server can give each of its users an optional agent bar inside its app.
- Each user's own Claude Code runs on their own Fly Sprite. It changes only that user's data, and only through the SaaS's MCP ("add my new job", "shorten my headline").
- Opt-in: the app works unchanged without it.
- Lingxiao's own project, separate from Agent Keyboard. Repo `anymcp-chat/anymcp.chat`, domain `anymcp.chat`. First SaaS: minmax.page.

## Decisions
- **M1:** bring-your-own Claude on minmax.
- **M2:** pay-as-you-go, through a metering proxy and Stripe.
- **Users without a card:** not supported for now (Fly's Free plan needs a card).
- **New SaaS customers:** onboarded by hand, one `tenants.json` entry each. No self-serve signup.
- **Hosting:** one Cloudflare Pages project (`anymcp-chat`) with Pages Functions and D1 (moved from the planned Fly app on 2026-11-27).

## Architecture (as built)
- **`public/index.html`:** landing page.
- **`public/bar.js`:** the embeddable bar, no dependencies (source: `.tmp/akscripts/bar.src.js` in the lingxiao-io checkout).
  - Copies the Agent Keyboard widget's look and features: photos (up to 4, shrunk to 1600px JPEG), dictation ("over and out" sends), queued messages, settings menu (Stop, Restart, Refresh, Update, Turn off). No login, sandboxes or notes. Follows agentbar.md v0.1.
  - Embed:
    ```html
    <script>window.anymcp={token:async()=>"<session JWT>"}</script>
    <script src="https://anymcp.chat/bar.js" data-tenant="minmax" defer></script>
    ```
    Options: `data-label`, `data-theme`, `data-accent`.
  - API: `anymcp.enable(mcpToken)`, `anymcp.refresh()`, `anymcp.open()`. Events: `anymcp:status {on, setup}`, `anymcp:changed {tool}`.
  - Hidden until the user has an agent or is setting one up.
- **`public/runtime/server.mjs` + `jwt.mjs`:** runs on each user's Sprite (downloaded from anymcp.chat).
  - HTTP + SSE server, no dependencies. Drives `claude -p` with the tenant's MCP as the only tools (no Bash, files or web).
  - Routes: `POST /messages {text, images?}` (SSE: text, tool, changed, done, error; 409 when busy), `GET /conversation`, `POST /cancel`, `POST /restart`, `GET /health`.
  - All routes except `/health` need the user's SaaS session JWT, checked against the tenant's JWKS with WebCrypto; `sub` must be the Sprite's one user.
  - Tools on the tenant's confirm list are blocked unless the user's message starts with "Yes"; the agent asks first with an options block.
- **`service/api.mjs`:** served at `/api/*?tenant=<id>` by `functions/api/[[path]].js`. Turns a user's agent on and off.
  - `GET /api/agent` → `{agent, flow}`. Setup steps: starting → fly (device code) → sprite → claude (loginUrl) → connector → install, or error.
  - `POST /api/enable {mcpToken}`, `POST /api/claude {code}`, `POST /api/agent {action: restart | update | delete}`.
  - Setup is a state machine in D1; each bar poll (every 3 s) advances one step; slow parts run in tmux on the Sprite.
  - Rows sealed with AES-256-GCM using the `CLOUD_KEY` secret. Losing that key orphans every stored agent.
  - `fly.mjs` and `claude.mjs` adapted from agent-keyboard-cloud.
- **Per-user setup:**
  - Fly sign-up with a short device code.
  - `claude setup-token` runs on the user's own Sprite; the token goes into a Sprites Custom API connector usable only by that Sprite.
  - Sprite name `anymcp-<user>-<suffix>` (unique suffix matters: connector policies match a name prefix).
  - Env sets `ANTHROPIC_BASE_URL` to the connector's gateway and `CLAUDE_CODE_OAUTH_TOKEN=placeholder`, so Claude credentials never reach anymcp or the SaaS.
- **`tenants.json`, minmax entry:** MCP `https://minmax.page/mcp`, Supabase JWKS/iss/aud, origin `https://minmax.page`; confirm list `publish_page`, `change_link`, `request_contact`, `answer_request`, `domain`; model sonnet, `maxBudgetUsd` 1, plus instructions.
- **D1:** `anymcp` (`c764a181…`) for production, `anymcp-preview` (`ed003eaf…`) for preview branches via `[env.preview]` in `wrangler.toml`. Previews have their own `CLOUD_KEY`. Tables created on first use.
- **Deploy:** `npm run build` copies `public/` to `dist/`, then Pages deploy (project `anymcp-chat`) on `anymcp.chat`.

## What a SaaS must provide
- A Streamable HTTP MCP that accepts a per-user bearer token.
- A way to issue and revoke that token for the signed-in user.
- A JWKS that verifies the user's session token, and a way for the bar to get that token.
- The script tag and an "Enable agent" control.
- Recommended: MCP server instructions and tool annotations.
- M2 only: an Anthropic key and a Stripe metered price.

## minmax specifics
- **MCP token:** `mnml_…` personal tokens. Enable calls `token_create('anymcp')`, Disable calls `token_revoke`. They never expire.
- **Bar auth:** the user's Supabase access token (ES256 JWKS, project `pzievdmmqmunyulbakvm`; staging `krcmfvaizzuqwwpofowu`).
- **Refresh:** the editor already follows `postgres_changes`, so `anymcp:changed` is optional.
- **Control placement:** `-/account/index.html`, "Connect your AI" section (`#claude`).
- **No iframes:** minmax sends `frame-ancestors 'none'`; bar and panel are drawn by script.
- **Coexisting with Agent Keyboard's bar:** bars take turns via `agentbar:open` / `agentbar:dock`; anymcp's pill sits 12px above AK's (bottom-right); anymcp uses `padding-right` until AK stops re-applying `margin-right`.

## User flows
- **Enable:** minmax's "Enable agent" calls `anymcp.enable(mcpToken)`; the panel walks through Fly code, Sprite creation, Claude sign-in (paste code), connector, install. Then the bar is live.
- **Chat:** bar sends the session JWT to the Sprite and gets SSE back. Publishing or contacting people needs a "Yes" first.
- **Manage:** Stop, Restart, Refresh, Update, Turn off. Turn off deletes the Sprite and connector; minmax revokes its MCP token.

## Safety
- The MCP is the security boundary: the agent can do only what the user's own token allows.
- Claude is limited to the MCP's tools; publishing/contacting needs the user's "yes".
- Users' Claude credentials stay in their own Sprite connector.
- The only key anymcp will ever hold is each SaaS's own Anthropic key (M2).

## Status
**Done:**
- Runtime, service (enable/disable flow), bar (AK look and features, agentbar v0.1), landing page.
- Moved to Pages Functions + D1, live at https://anymcp.chat. `/api/agent` answers 401 without a session.
- Production D1 created, `CLOUD_KEY` set (Pages secret only).
- Build step for the Agent Keyboard Pages workflow.
- Separate preview database and preview `CLOUD_KEY`.

**Tested:** only against fakes (local node harness, `wrangler pages dev`) plus the live 401 check. No real end-to-end run yet.

**Left for M1:**
1. minmax's side: script tag and "Enable agent" control (minmax's own agent owns that repo).
2. End-to-end test with a real user: Fly code, Sprite, Claude sign-in, connector, install, chat, publish with "Yes", Turn off and token revoke.
3. Check the bar next to Agent Keyboard's bar on minmax.

**Open items / known issues:**
- anymcp.chat is now its own Agent Keyboard site: confirm it deploys to the same Pages project (`anymcp-chat`) so `CLOUD_KEY`, D1 bindings and the custom domain stay intact.
- `PUBLIC_URL` in preview points at production `anymcp.chat`, so preview Sprites download the runtime from production.
- The spec planned a local MCP proxy so the agent never sees the MCP token; verify whether `server.mjs` does this.
- The "anymcp spec" note (v5) still describes a Fly-hosted server; it needs a v6 matching this file.

**M2 (not started):**
- Metering proxy: per-user proxy tokens, usage records, monthly cap (402), revocation.
- Stripe: customer per user, metered usage, webhooks.
- Pay-as-you-go option in setup, switching with BYO, usage shown to the user.
- minmax: an Anthropic key and a Stripe account.
