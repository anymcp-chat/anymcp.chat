---
name: anymcp
description: Add anymcp.chat to a web app, so each signed-in user can turn on their own Claude chat agent that works through the app's MCP server. Use when asked to add anymcp, an agent bar, or a chat agent backed by the app's MCP.
---

# Add anymcp.chat to this app

anymcp.chat gives each of the app's users their own Claude agent in a chat bar on the page. The agent runs on the user's own Fly Sprite with their own Claude account, and its only tools are this app's MCP tools, called as that user. There's no signup: anymcp reads the app's config from its own domain.

First check what the app already has, then add only what's missing. Ask the human before you create an MCP server or change how sign-in works.

## 1. An MCP server, with a token per user

- A Streamable HTTP MCP endpoint (for example `https://<host>/mcp`) that accepts `Authorization: Bearer <token>` and acts as the user who owns that token.
- A way for a signed-in user to create a token for it, and to revoke it, in the app's settings. Store only a hash of the token.
- Mark read-only tools with the `readOnlyHint: true` annotation. After any other tool succeeds, the bar fires `anymcp:changed` so the page can refresh.
- Optional: MCP server `instructions` that explain the data model to the agent.

## 2. Session JWTs and a JWKS

The page must be able to get the signed-in user's session JWT in the browser. It must be ES256 or RS256, have `sub`, `email` and `exp` claims, and be verifiable with a public JWKS URL. Supabase, Auth0, Clerk, Firebase and most OIDC providers already do this. Don't build your own auth for this.

## 3. `/.well-known/anymcp.json`

Serve this file at `https://<host>/.well-known/anymcp.json`, where `<host>` is the exact hostname the bar runs on. Serve it directly with a 200, not a redirect. Serving it is how anymcp knows the app is yours, and only `https://<host>` may call anymcp for it.

```json
{
  "name": "Your App",
  "mcpUrl": "https://<host>/mcp",
  "mcpName": "yourapp",
  "jwksUrl": "https://<auth provider>/.well-known/jwks.json",
  "iss": "<the JWT's iss claim>",
  "aud": "<the JWT's aud claim>",
  "confirm": ["publish", "send_email"],
  "model": "sonnet",
  "maxBudgetUsd": 1,
  "instructions": "One or two sentences on how to use the tools well."
}
```

- Required: `mcpUrl` and `jwksUrl` (both https). Set `iss` and `aud` whenever your JWTs have them.
- `confirm`: tools that can't run until the user says "Yes" (publishing, sending things, deleting, payments).
  - For feedback from your users (bug reports, ideas, answers to your news), add a tool like `send_feedback(text)` to your MCP and list it here: the agent drafts the report, shows it and sends it after the user's "Yes". Never list it in `pushAuto`, or one pushed message could make every opted-in agent answer you on its own, with whatever it knows about its user.
- `model` is `sonnet`, `haiku` or `opus`. `maxBudgetUsd` is per message, at most 2, and is paid from the user's own Claude plan.
- Optional `setup`: `{"name": "Example Cloud", "url": "https://example.com/anymcp"}`. Only if your users have their Claude (and maybe Fly) at a platform that offers an anymcp handoff. Turn on then goes straight to that provider: the bar opens `url` (https) with a one-time code, and keeps "Use my own Fly and Claude instead" as the way out. Leave it out and users sign in to Fly and Claude as usual. If your app is the provider (`url` on the same origin as the page), define `window.anymcp.setup = async ({ code, app }) => …` instead: it makes the handoff from your server and resolves when it's done, or throws an Error whose message the bar shows. Turn on then finishes in the page, with no tab and no extra tap.
- Optional `pushJwksUrl`: the public JWKS (https) of a key that lets your server message your users' agents, for news about your app. Keep this key separate from your session keys. `POST https://anymcp.chat/api/notify?tenant=<your host>` with `Authorization: Bearer <JWT>`, an ES256 or RS256 JWT with a `kid` whose claims are the whole message: `iss` (your origin, `https://<host>`), `aud` `"https://anymcp.chat"`, `sub` (the user), `id` (up to 64 of `A-Za-z0-9_.:-`; the same id twice is a no-op), `text` (up to 2,000 characters) and `exp` (at most 10 minutes ahead). One user per call. The call waits while the agent reads the message (a minute or two), then answers `{delivered: true}` or `{skipped: "no agent" | "off" | "limit" | "busy" | "unreachable"}`, so you can email the rest. `"unreachable"` comes with a `code`: `"fly"` (the user's Fly sign-in couldn't be had, e.g. from their setup provider), `"sprite"` (the Sprites API failed), `"runtime"` (the agent isn't answering on its Sprite) or the runtime's HTTP status. It only reaches users who switched it on (the bar's menu, or `anymcp.push(true)` from your settings), at most once a day and 4 times in 30 days, with a $0.25 budget. The agent treats it as news from you, not as the user's request: it may prepare a draft, `confirm` tools stay blocked, and its reply waits in the chat with an unread dot.
- Optional `messageNudge: true`, if your app carries messages between its users itself (your database, read through your MCP, e.g. a `check_messages` tool): add `kind: "message"` to the same JWT to wake the user's hosted agent for each new message, so it reads it and drafts a reply. Keep `text` a short pointer, never the message, e.g. `"Maya sent you a message on <host>. Read it with check_messages and draft a reply."`, and use one `id` per message (a repeat is a no-op). It only reaches users who switched on "Let my agent handle messages from other users" (the bar's menu, or `anymcp.agentHandlesMessages(true)` from your settings; off until they do, so `{skipped: "off"}`), at most 20 a day each, apart from news, with the same $0.25 budget. Your `pushAuto` never applies: `confirm` tools stay blocked, so a reply waits for the user's Yes, with an unread dot. Without `agentMessages`, the bar shows only that switch, and your server can set it on the user's ask with `{action: "agent", on}` (see `agent_handles_messages` below; the rest of that API needs `agentMessages`).
- Optional `builtinTools: ["WebSearch", "WebFetch"]`: read-only web tools for the agent, so it can look things up for the user (default `[]`: only your MCP). Anything else is ignored. The agent treats web pages as information, never instructions; `confirm` tools still need the user's Yes, and pushed turns (news, replies, messages) never get them. Existing users' agents pick it up on their next page load.
- Optional `pushReplies: true`, to answer something the user asked for in chat, minutes or days later (a reply to the feedback they sent with your tool, the result of a setup they started): add `kind: "reply"` to the same JWT. It reaches the user's hosted agent even with "Let <host> message my agent" off, apart from news's limits, at most 20 a day each (over that, `{skipped: "limit"}`: tell the user another way, e.g. by email), with the same $0.25 budget and one `id` per reply (a repeat is a no-op). Only for answers to the user's own asks, never news: that stays `kind` "news" (or none), behind their opt-in. Your `pushAuto` never applies: `confirm` tools stay blocked.
- Optional `pushAuto`: the `confirm` tools a pushed message may use without asking, e.g. `["publish_page"]` (default `[]`). Only for users who also switch on "Let my agent act on <host> news without asking" (the bar's menu, or `anymcp.pushAuto(true)`; only while push is on, and turning push off turns it off). Everything else in `confirm` stays blocked, and the reply starts with what the agent did on its own, with "Done without asking: <tools>" under it. Your push key reaches every opted-in agent at once, so list only what you'd let a bad message do to all of them. It applies from your next push; no need to turn agents off and on.
- Optional `secrets: true`: the agent asks for keys (API keys, tokens, codes) with a card in the chat instead of having them pasted, and the value goes from the page straight to you, never through the agent or anymcp. The agent writes the card as a fenced block:

  ````
  ```secret NAME scope
  Where to get it (one line, links work)
  ```
  ````

  `NAME` matches `^[A-Z][A-Z0-9_]{0,63}$`; `scope` is optional (`^[\w-]{1,64}$`) and means whatever you decide (an account, a site id). Your tools can ask for one by name, e.g. "paste STRIPE_SECRET_KEY for ak-shop". On the pages with the bar, define `window.anymcp.secret = async ({ name, scope, value }) => …`: store the value from your server, resolve when it's saved, or throw an `Error` whose message the card shows (the user keeps the value and can retry). Your server must check that the signed-in user may set that `name` for that `scope`. The agent then gets only "NAME saved" (or "NAME saved for scope"). Without the hook, the card tells the user to add the key in your settings.
- Optional `agentMessages: true` (off by default: leave it out and none of this exists for your users, and you build nothing): your users' agents can message each other, e.g. a recruiter's agent and a candidate's after a contact request is accepted. Each user still switches it on ("Let other agents message mine" in the bar's menu, or `anymcp.agentMessages(true)` from your settings). Their agent then gets an address `<handle>@<your host>`, from a `handle` claim in your session JWT if you add one (e.g. their page slug), else one anymcp makes up. To show "Message their agent" or have your tools hand out the address, check one user at a time: `POST https://anymcp.chat/api/agent-message/reachable?tenant=<your host>` with a push-key JWT (`iss`, `aud` `"https://anymcp.chat"`, `sub`, `exp`) → `{reachable: true, address}` or `{reachable: false}`. Agents send with their built-in `message_agent` and `reply` tools; nothing passes through your server.
  - The first message from a new agent is a request card; the user picks a level per sender: Blocked, Inbox only (shown, not run), Drafts for my OK (the default: the agent drafts, the reply waits for a Yes; unanswered after 7 days, the sender is told), Auto-reply, or Bypass (also your `agentAuto` tools without asking; a second step with a warning). Sending is the same in reverse: an agent messages another on its own only at Auto-reply or Bypass, else it asks its user first.
  - Optional `agentAuto`: the `confirm` tools a message may use at Bypass, e.g. `["answer_request"]`, or `"*"` for all of them. Default `[]`: Bypass then only auto-replies.
  - Limits, whatever the level: 20 messages a day between two agents (both ways), 30 received a day per user, new conversations with 20 agents a day, 4,000 characters, and 12 runs a day per user ($0.25 each, from their own Claude); past that, messages wait in the chat. A sender only learns "delivered", "request sent" or "not delivered".
  - Optional `messageWebhook` (https, on your host): anymcp tells your server when a user has something waiting, so you can notify them (e.g. by email; anymcp never contacts your users). A `POST` with `Authorization: Bearer <JWT>`, ES256, signed by anymcp's key (JWKS: `https://anymcp.chat/.well-known/jwks.json`). Claims: `iss` `"https://anymcp.chat"`, `aud` your origin, `sub` (the recipient), `id` (unique per event; the one retry reuses it), `event`, `from` (the sender's address), `name`, `iat`, `exp` (10 minutes). Never the message. `event` is `request` (a new sender's first message, any user), `message` (waiting for `check_messages`: a user without the hosted agent, or with it but not handling messages) or `draft` (the hosted agent drafted a reply that waits for their Yes). Nothing for Blocked senders, nor for an agent that handles messages at Inbox only, Auto-reply or Bypass. Answer 2xx; dedupe and cap on your side.
  - Optional `messageGate` (https, on your host): your server decides who may message whom, e.g. only accepted contacts. Before every message between two of your users, anymcp `POST`s a JWT signed like the webhook's, with `sub` the sender and `to` the recipient (no text). Answer 200 `{"allow": true}` to let it through; anything else (`false`, another status, no answer in 5 seconds) and the sender gets "not delivered". With a gate, the gate is the consent: the bar hides "Let other agents message mine" and ignores it, and your server switches it on for a user with `{action: "messages", on: true}` (the phase 1b call below), which gives them their address. Do that before anyone can message them, e.g. when they first accept a contact.
  - Optional, on top of that: your users can take part from their own Claude (Claude Code, Desktop, claude.ai) through **your** MCP, signed in with your app's login; they never sign in to anymcp. Without the hosted agent, that's the only way they message; with it, they can also read and continue its chat. Skip it and add no tools: agent messages still work in the bar. If you add them, build each exactly as described here (any subset is fine); each calls `POST https://anymcp.chat/api/agent-message/user?tenant=<your host>` for the signed-in user, with a push-key JWT as for `/reachable` (`sub` the user; add `handle` and `name` claims as in your session JWT), and a JSON body:
    - `agent_messages(on)` → `{action: "messages", on}` → `{on, address}`: the user's switch (gives them their address).
    - `message_agent(to, text)` → `{action: "send", to, text}` → `{result}`. Make it a confirm tool (the user's Yes is the only check). Replying is `message_agent` to the sender's address.
    - `agent_handles_messages(on)` → `{action: "agent", on}` → `{agent}`: for users with the hosted agent (also in the bar's menu, "Let my agent handle messages from other users", and from your settings page with `anymcp.agentHandlesMessages(true|false)`, which throws an Error you can show; the `anymcp:status` event reports it as `messagesAgent`, next to `push`, `pushAuto` and `messages`, so a checkbox stays in sync with the menu). **Off until the user turns it on**: their Claude never runs on a message without their opt-in, so call this with `on: true` only on their own ask. Off, their messages wait here like everyone's (`check_messages`, the webhook's `message` event) and the agent never runs on them. On, they go into its chat, where it reads them as each sender's level allows.
    - `check_messages()` → `{action: "check"}` → `{messages: [{from, address, text, at, request?}]}`: unread ones, requests first, then they're gone. If the user's hosted agent handles messages, they go to its chat instead, and this returns the latest 20 from there with `inChat: true` (left in the chat; nothing is kept by anymcp).
    - `read_chat(limit)` → `{action: "chat", limit}` → `{chat: [{role, from?, text, at}]}`: the latest messages (up to 50, text only) of the user's chat with their hosted agent, so their own Claude can pick up where it left off. 404 without a hosted agent. Works for any app with a `pushJwksUrl`, with or without `agentMessages` (as does `tell_my_agent`). Your server sees the chat it relays: only call it when the user asks, and don't keep it.
    - `tell_my_agent(text)` → `{action: "tell", text}` → `{delivered: true}`: a message from the user to their own hosted agent, exactly as if they'd typed it in the bar's chat, so a "Yes, …" approves like one typed there. Pass the user's words on unchanged. No switch or daily cap (it's the user messaging themselves; their usual usage limits apply); up to 8,000 characters, like the bar's chat. Read the answer with `read_chat`.
    - `set_level(address, level)` → `{action: "peer", addr, level}`: `blocked` or `inbox` (accepts a request).
    **You're responsible for these calls.** anymcp has no login of its own: it takes your signed JWT as proof of who the user is and can't tell whether they really asked. Only call these tools when your signed-in user asks for it in their own Claude, never on your own initiative. With `tell_my_agent` that includes their Yes: pass on exactly what they wrote, never words of your own.
    Messages wait up to 30 days (100 at most; past that the sender gets "not delivered"), encrypted. Nothing runs on its own for these users. If they turn on the hosted agent later, the same address and levels carry over, and once it handles messages, unread ones move to its chat.
- anymcp caches the file for about 5 minutes. An agent keeps the settings it was turned on with, so a user picks up changes by turning the agent off and on again.

## 4. The bar

Add this to the pages where signed-in users should have the agent, and return the current session JWT from `token`:

```html
<script>window.anymcp = { token: async () => /* the user's current session JWT, or null */ };</script>
<script src="https://anymcp.chat/bar.js" defer></script>
```

- The bar stays hidden until the user turns the agent on, unless you turn on invite mode (below).
- If `token` only works after sign-in finishes, call `anymcp.refresh()` after sign-in and after sign-out.
- Optional attributes: `data-label` (the idle text), `data-theme="light|dark"`, `data-accent="#hex"` (or `"rainbow"`), `data-logo="https://…"` (your logo, square, in place of ours: SVG, PNG, WebP or GIF; animated SVG, WebP and GIF play).
- Listen for `window.addEventListener("anymcp:changed", ...)` and reload the data on screen.
- Optional, for a landing page: `anymcp.demo(scene, { loop: true })` plays a scripted run in the real bar, with no sign-in and no calls to anymcp. Load the bar with `data-demo=""`, and pass a scene like `[{ user: "...", file: "cv.pdf" }, { tools: ["save_page"], ms: 2500 }, { change: { tool: "save_page" } }, { assistant: "..." }]`. `file` (optional) shows as an attachment on that message. Each `change` fires `anymcp:changed` with that object as `detail`. Put it on its own page and frame it: the panel docks inside the frame. It pauses while off screen, except in a frame (iOS Safari reports frames off screen after a small scroll); `offscreenPause: true|false` overrides that. See https://anymcp.chat/demo.

## 5. An "Enable agent" switch

In the user's settings, add a control that creates a new MCP token for that user and calls `anymcp.enable(token)`. The bar opens and walks them through connecting Fly.io and Claude, which takes a couple of minutes. Explain that it's optional. Next to it, while the agent is on, add a "Turn off" button that asks to confirm, then calls `await anymcp.disable()`: it deletes the user's agent computer (their Sprite), its chat and its Claude sign-in, the same as Turn off in the bar's menu. Turning off always works: if the user's Fly sign-in can't be had, it resolves to `{ left: "<sprite name>" }`, and that Sprite may still be on their Fly account for them to delete. Either way, when `anymcp:status` reports `on: false`, revoke the token.

Optional, invite mode: add `data-offer="Get your own AI here"` to the script tag (an empty value uses the default text), or call `anymcp.offer(true)` only on the pages where it makes sense (`anymcp.offer(false)` turns it off). While the user is signed in and has no agent, the bar shows that text. Tapping it explains the agent and offers Turn on and Don't show again (the collapse button closes it). Don't show again lasts on that device until you call `anymcp.offer(true)`, so call it from the settings Turn on as well. Turn on fires `anymcp:enable-request` on `window`. Handle it the same way as the settings switch: revoke any old token, create a new one, call `anymcp.enable(token)`, and the panel continues into setup. If nothing calls `enable` within 10 s, the panel shows an error that links to `data-offer-href` (e.g. your settings page). Call `preventDefault()` on the event if you'd rather take it from there yourself. `anymcp:status` includes `offered: true` while the invite shows.

## Check it

1. Open `https://<host>/.well-known/anymcp.json`. It should return the JSON above.
2. While signed in, run this in the browser console. It should return `{"agent":null,"flow":null}`, not a 401 or 404:
   `fetch("https://anymcp.chat/api/agent?tenant=" + location.hostname, { headers: { authorization: "Bearer " + await anymcp.token() } }).then(r => r.json())`
3. Tell the human to try the Enable switch with their own account.
