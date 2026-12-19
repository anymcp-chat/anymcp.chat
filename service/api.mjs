// anymcp service on Cloudflare Pages Functions (/api/*): turns a SaaS user's agent on and off.
// Setup is a small state machine kept in D1. Every GET /api/agent from the bar (each 3 s while it
// shows the setup) advances it by at most one short step, so no request waits long; the slow parts
// (Claude's sign-in, the install) run in tmux on the user's Sprite and leave a file we check.
// Rows are sealed with AES-256-GCM (they hold the user's Fly assertion and MCP token).
//
// Bindings: DB (D1). Secrets/vars: CLOUD_KEY (64 hex chars), PUBLIC_URL (https://anymcp.chat; defaults to the request's origin),
// TICK_SECRET (the anymcp-tick Worker's key to POST /api/tick; without it, no scheduled runs).
import { mint, pollClaim, register, sprites } from "./fly.mjs";
import { WAIT, claudeConnection, claudeLoginStart, claudeLoginSubmit, claudeLoginUrl, claudeLoginWhy } from "./claude.mjs";
import { verifier } from "../public/runtime/jwt.mjs";

const RUNTIME = ["server.mjs", "jwt.mjs", "agents.mjs", "browser.mjs", "studio.mjs", "canvas.mjs"];
const now = () => Date.now();
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const b64 = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");

// ---- tenants: self-serve, the app's own https://<host>/.well-known/anymcp.json.
// Serving that file proves the app controls <host>, so the only origin it gets is https://<host>.
const HOST = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const httpsUrl = (u) => typeof u === "string" && /^https:\/\/[^/]+/.test(u) && URL.canParse(u);
const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : undefined);
const configs = new Map(); // host -> { at, t }, cached 5 min per isolate
async function fetchConfig(host) {
  const r = await fetch(`https://${host}/.well-known/anymcp.json`, { redirect: "manual", signal: AbortSignal.timeout(5000), cf: { cacheTtl: 300 } });
  const text = r.ok ? await r.text() : "";
  if (!text || text.length > 2e4) return null;
  const c = JSON.parse(text);
  if (!httpsUrl(c.mcpUrl) || !httpsUrl(c.jwksUrl)) return null;
  return {
    name: str(c.name, 40) || host,
    mcpUrl: c.mcpUrl,
    mcpName: /^[a-z0-9_-]{1,32}$/.test(c.mcpName) ? c.mcpName : "app",
    jwksUrl: c.jwksUrl,
    iss: str(c.iss, 300),
    aud: str(c.aud, 300),
    origins: [`https://${host}`],
    confirm: Array.isArray(c.confirm) ? c.confirm.filter((x) => typeof x === "string").slice(0, 50) : [],
    model: ["sonnet", "haiku", "opus"].includes(c.model) ? c.model : "sonnet",
    // Suggested run caps (USD): the runtime takes them up to $5; the user's own setting wins. maxBudgetUsd: the old name for chat.
    budgets: Object.fromEntries(["chat", "app", "people", "schedule"].map((k) => [k, Number(k === "chat" ? (c.budgets?.chat ?? c.maxBudgetUsd) : c.budgets?.[k])]).filter(([, v]) => v >= 0.05)),
    instructions: str(c.instructions, 4000) ?? "",
    ...(httpsUrl(c.pushJwksUrl) && { pushJwksUrl: c.pushJwksUrl }), // the app's push key (POST /api/notify)
    ...(c.secrets === true && { secrets: true }), // the agent asks for keys with secret cards (the page's anymcp.secret takes them)
    ...(Array.isArray(c.pushAuto) && { pushAuto: c.pushAuto.filter((x) => typeof x === "string").slice(0, 50) }), // confirm tools a push may use, for users who allow it
    ...(c.agentMessages === true && { agentMessages: true }), // users' agents may message each other (POST /api/agent-message)
    ...(c.browser === true && { browser: true }), // users may turn on the Browser (Playwright on their Sprite, in their own chats and scheduled runs)
    ...(c.browser === true && c.homeConnection === false && { homeConnection: false }), // no Home connection (Tailscale) for the Browser
    ...(c.schedules === false && { schedules: false }), // no scheduled runs (they call the app's MCP with nobody watching)
    ...(c.pushReplies === true && { pushReplies: true }), // replies to the user's own asks (POST /api/notify, kind "reply")
    ...(c.messageNudge === true && { messageNudge: true }), // the app carries messages itself and wakes the agent for each (POST /api/notify, kind "message")
    ...(httpsUrl(c.messageWebhook) && new URL(c.messageWebhook).host === host && { messageWebhook: c.messageWebhook }), // told when a user has a message waiting
    ...(httpsUrl(c.messageGate) && new URL(c.messageGate).host === host && { messageGate: c.messageGate }), // asked before each message between two users
    ...(c.telegram === true && { telegram: true }), // the app's manager bot hands each user's own bot to their agent (POST /api/telegram)
    ...(c.telegram === true && httpsUrl(c.telegramConnect) && new URL(c.telegramConnect).host === host && { telegramConnect: c.telegramConnect }), // the bar's "Connect Telegram" link
    // Extra tools and skills users may add (the limit): [{name, url, preinstalled, ownClient, scope} | {skill, name, preinstalled} | {custom: true}], or "*" for any.
    ...(c.tools?.allow === "*" ? { tools: "*" } : Array.isArray(c.tools?.allow) && { tools: c.tools.allow.slice(0, 30).map((e) =>
      e?.custom === true ? { custom: true } : httpsUrl(e?.skill) ? { skill: e.skill, name: str(e.name, 40) ?? "", ...(e.preinstalled === true && { preinstalled: true }) } : httpsUrl(e?.url) ? { name: str(e.name, 40) ?? "", url: e.url, ...(e.preinstalled === true && { preinstalled: true }), ...(e.ownClient === true && { ownClient: true }), ...(str(e.scope, 1000) && { scope: str(e.scope, 1000) }) } : null).filter(Boolean) }),
    ...((c.agentAuto === "*" || Array.isArray(c.agentAuto)) && { agentAuto: c.agentAuto === "*" ? "*" : c.agentAuto.filter((x) => typeof x === "string").slice(0, 50) }), // Bypass's ceiling
    // Optional: the app pays for its users' agents (its own Claude API key and Sprites org, registered with POST /api/hosted):
    // usd: the most one user's agent spends, again every `days` days if set; max: users at once (a queue past it); hours: a
    // session's length (the agent and its Sprite go after it).
    ...(c.hosted?.usd >= 0.05 && { hosted: { usd: Math.min(100, +c.hosted.usd), ...[["days", 365], ["max", 1e4], ["hours", 720]].reduce((o, [k, hi]) => (Number.isInteger(c.hosted[k]) && c.hosted[k] >= 1 ? { ...o, [k]: Math.min(hi, c.hosted[k]) } : o), {}) } }),
    // Optional: a platform that already holds the user's Claude (and maybe Fly) and hands it over (POST /api/handoff).
    ...(str(c.setup?.name, 40) && httpsUrl(c.setup.url) && { setup: { name: str(c.setup.name, 40), url: c.setup.url.split("#")[0] } }),
  };
}
async function tenantOf(id) {
  if (id === PG) return pgEnv?.SPRITES2_TOKEN ? pgTenant() : null;
  if (!HOST.test(id ?? "")) return null;
  const hit = configs.get(id);
  if (hit && now() - hit.at < 300e3) return hit.t;
  const t = await fetchConfig(id).catch(() => null);
  configs.set(id, { at: now(), t });
  return t;
}
const verifiers = new Map();
const verify = (t, token) => {
  const k = `${t.jwksUrl} ${t.iss} ${t.aud}`;
  if (!verifiers.has(k)) verifiers.set(k, verifier({ jwksUrl: t.jwksUrl, iss: t.iss, aud: t.aud }));
  return verifiers.get(k)(token);
};

// ---- storage: D1 tables agents/flows (key "<tenant>:<sub>", sealed JSON) and hits (rate limit) ----
let ready = null;
const init = (DB) =>
  (ready ??= DB.batch([
    DB.prepare("CREATE TABLE IF NOT EXISTS agents (key TEXT PRIMARY KEY, data TEXT NOT NULL)"),
    DB.prepare("CREATE TABLE IF NOT EXISTS flows (key TEXT PRIMARY KEY, data TEXT NOT NULL, lock INTEGER NOT NULL DEFAULT 0)"),
    DB.prepare("CREATE TABLE IF NOT EXISTS hits (ip TEXT NOT NULL, at INTEGER NOT NULL)"),
    DB.prepare("CREATE TABLE IF NOT EXISTS due (key TEXT PRIMARY KEY, at INTEGER NOT NULL)"), // each agent's next scheduled run
    // Agents on an app's own Claude (hosted; the playground's free sessions too), key "<tenant>:<sub>", and the users waiting for
    // a place when the app has a max (service/tla/PlaygroundQueue.tla, per tenant).
    DB.prepare("CREATE TABLE IF NOT EXISTS slots (key TEXT PRIMARY KEY, tenant TEXT NOT NULL, at INTEGER NOT NULL, ip TEXT NOT NULL DEFAULT '')"),
    DB.prepare("CREATE TABLE IF NOT EXISTS queue (key TEXT PRIMARY KEY, tenant TEXT NOT NULL, joined INTEGER NOT NULL, seen INTEGER NOT NULL)"),
    DB.prepare("DROP TABLE IF EXISTS pg_slots"), DB.prepare("DROP TABLE IF EXISTS pg_queue"), // their playground-only forms
    DB.prepare("CREATE INDEX IF NOT EXISTS due_at ON due (at)"), // the tick reads only what's due, soonest first
  ]).catch((e) => ((ready = null), Promise.reject(e))));

let aes = null;
const key = (env) => {
  if (!/^[0-9a-f]{64}$/i.test(env.CLOUD_KEY ?? "")) throw new Error("CLOUD_KEY must be 64 hex chars");
  return (aes ??= crypto.subtle.importKey("raw", Uint8Array.from(env.CLOUD_KEY.match(/../g), (h) => parseInt(h, 16)), "AES-GCM", false, ["encrypt", "decrypt"]));
};
async function seal(env, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const enc = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key(env), new TextEncoder().encode(JSON.stringify(obj))));
  const b = new Uint8Array(12 + enc.length);
  b.set(iv), b.set(enc, 12);
  let s = ""; // in chunks: a spread of a large photo's bytes overflows the stack
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
async function open(env, s) {
  const b = Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b.subarray(0, 12) }, await key(env), b.subarray(12))));
}
async function get(env, table, k) {
  const row = await env.DB.prepare(`SELECT data FROM ${table} WHERE key = ?`).bind(k).first();
  return row?.data ? open(env, row.data) : null; // a lock taken before the first put leaves an empty row
}
async function put(env, table, k, value) {
  if (!value) return env.DB.prepare(`DELETE FROM ${table} WHERE key = ?`).bind(k).run();
  return env.DB.prepare(`INSERT INTO ${table} (key, data) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET data = excluded.data`).bind(k, await seal(env, value)).run();
}
// One step at a time per user (two tabs polling must not both create a Sprite).
const lock = async (env, k) =>
  (await env.DB.prepare("INSERT INTO flows (key, data, lock) VALUES (?, '', ?) ON CONFLICT(key) DO UPDATE SET lock = excluded.lock WHERE flows.lock < ?").bind(k, now() + 120e3, now()).run()).meta.changes === 1;
const unlock = (env, k) => env.DB.prepare("UPDATE flows SET lock = 0 WHERE key = ?").bind(k).run();
async function limited(env, ip, max = 20) { // ip: a counter of its own per prefix (session:, share:)
  await env.DB.prepare("DELETE FROM hits WHERE at < ?").bind(now() - 3600e3).run();
  await env.DB.prepare("INSERT INTO hits (ip, at) VALUES (?, ?)").bind(ip, now()).run();
  return (await env.DB.prepare("SELECT COUNT(*) AS n FROM hits WHERE ip = ?").bind(ip).first()).n > max;
}

// ---- the setup flow ----
// Each app's Sprites are anymcp-<app>-<id>, with <app> squeezed to [a-z0-9] so one app's prefix (the Claude connector's
// policy) can't match another's (anymcp-minmax- vs anymcp-minmaxstaging-). Sprites rejected "--"; older ones still count.
const slug = (tenant) => tenant.replace(/[^a-z0-9]+/g, "").slice(0, 30);
const prefix = (tenant) => `anymcp-${slug(tenant)}-`;
const spriteName = (tenant) => prefix(tenant) + hex(4);
const akName = (tenant) => `ak-${prefix(tenant)}${hex(4)}`; // handoff installs with a Fly sign-in: Agent Keyboard's connection policy covers ak-*
const isApps = (tenant, name) => new RegExp(`^anymcp-(${slug(tenant)}|${tenant.replace(/[^a-z0-9]+/g, "-").slice(0, 30)}-?)-[0-9a-f]{8}$`).test(name);
const to = (flow, step, detail = "", error = null) => Object.assign(flow, { step, detail, error, since: now() });
const flowView = (f) =>
  f && {
    step: f.step, detail: f.detail, error: f.error,
    ...(f.step === "fly" && { userCode: f.userCode, verifyUrl: f.verifyUrl, expiresIn: Math.max(0, Math.round((f.expiresAt - now()) / 1000)) }), // seconds, so client clocks don't matter
    ...(f.step === "claude" && { loginUrl: f.loginUrl }),
    ...(f.step === "ak" && { akUrl: f.akUrl }),
    ...(f.step === "confirm" && { label: f.label, needsFly: !f.offer?.assertion && !f.update }),
    ...(f.source === "ak" && { ak: true, provider: f.provider }), // through the app's setup provider (its handoff)
    ...(f.update && { update: true }),
    ...(f.reconnect && { reconnect: true }), // signing in to Fly again for an agent that's on // the provider's setup for an agent that's already on: only its Claude changes
    ...(f.step === "error" && { canRetry: !!f.mcpToken || !!f.update || !!f.reconnect, savedFly: !!f.assertion && f.source !== "ak" && !f.reconnect }),
    ...(f.step === "install" && { reused: !!f.reused }),
  };
// An agent set up through Agent Keyboard pulls its Fly sign-in from there (x.fly: { url, key }), so reconnecting Fly on
// Agent Keyboard reaches it. Fly rejecting a sign-in (invalid_grant, 401; not 429 or 5xx) means it's dead.
const dead = (e) => e.code === "invalid_grant" || e.status === 401;
const pulled = new Map(); // fly.key -> its current assertion, per isolate
async function pull(fly, data = {}) {
  const r = await fetch(fly.url, { method: "POST", headers: { authorization: `Bearer ${fly.key}`, "content-type": "application/json" }, body: JSON.stringify(data), signal: AbortSignal.timeout(10e3) });
  const d = await r.json().catch(() => ({}));
  if (r.status === 409) throw Object.assign(new Error("Your Fly sign-in on Agent Keyboard expired. Reconnect Fly there, then try again."), { code: 409, reconnect: httpsUrl(d.reconnect) ? d.reconnect : null });
  if (!r.ok || typeof d.identity_assertion !== "string") throw Object.assign(new Error(`Agent Keyboard didn't give the Fly sign-in (${r.status}${d.error ? ` ${d.error}` : ""}).`), { status: r.status });
  pulled.set(fly.key, d.identity_assertion);
  return d.identity_assertion;
}
// Minted tokens, per isolate, reused for 50 minutes (they last an hour): each page load's status check skips a ~0.3 s mint.
const minted = new Map(); // fly.key or assertion -> { c, at }
// In our Sprites 2 org: a free session, or an older one there with the visitor's own Claude sign-in (not one on their own Fly).
const inOurs = (x) => x.tenant === PG && (x.hosted || !!x.sprite?.startsWith("ak-pg-"));
async function creds(x) {
  if (inOurs(x)) return pgCreds();
  if (x.hosted) return appCreds(x.tenant);
  const k = x.fly?.key ?? x.assertion, m = minted.get(k);
  if (m && now() - m.at < 50 * 60e3) return m.c;
  const c = await mintFor(x);
  minted.set(k, { c, at: now() });
  return c;
}
async function mintFor(x) {
  if (!x.fly) return mint(x.assertion);
  const a = pulled.get(x.fly.key) ?? (await pull(x.fly));
  try {
    return await mint(a);
  } catch (e) {
    if (!dead(e)) throw e;
    const b = await pull(x.fly, { dead: a }); // Agent Keyboard re-checks it, or hands over a newer one
    if (b === a) throw e;
    return mint(b);
  }
}
async function api(flow) {
  if (inOurs(flow) || flow.hosted) return sprites(await creds(flow)); // never kept in the flow
  if (!flow.creds || now() - flow.credsAt > 3600e3) Object.assign(flow, { creds: await creds(flow), credsAt: now() });
  return sprites(flow.creds);
}

/** Advance `flow` by one short step. Returns "done" when the agent is installed. */
async function advance(env, flow, t) {
  switch (flow.step) {
    case "starting": {
      const { claim, claim_token } = await register(flow.email);
      Object.assign(flow, {
        claimToken: claim_token, userCode: claim.user_code, verifyUrl: claim.verification_uri_complete ?? claim.verification_uri,
        interval: Math.max(5, claim.interval ?? 5), nextPoll: 0, expiresAt: now() + (claim.expires_in ?? 600) * 1000,
      });
      return to(flow, "fly");
    }
    case "fly": {
      if (now() > flow.expiresAt) throw new Error("The Fly code expired before it was approved.");
      if (now() < flow.nextPoll) return;
      flow.nextPoll = now() + flow.interval * 1000;
      const creds = await pollClaim(flow.claimToken);
      if (!creds) return;
      Object.assign(flow, { assertion: creds.identity_assertion, creds, credsAt: now(), claimToken: null });
      if (flow.reconnect) return "done"; // only the sign-in was dead: the agent keeps its Sprite
      return to(flow, "sprite", "creating your Sprite");
    }
    case "sprite": {
      const s = await api(flow);
      if (flow.hosted) { // on the app's own Claude, in its Sprites 2 org: labelled for its Claude connector. The playground's: ours, egress to us and Claude only
        const pg = flow.tenant === PG, connection = pg ? env.PG_CONNECTION : (await appKey(flow.tenant))?.connection;
        if (!connection) throw new Error(pg ? "The free sessions aren't set up here." : `${t.name} hasn't set up its Claude for agents yet.`);
        const sprite = await s.create(flow.sprite, { labels: [flow.sprite, pg ? PG_LABEL : APP_LABEL] }).catch((e) => (e.status === 409 ? s.get(flow.sprite) : Promise.reject(e)));
        if (pg) await s.network(flow.sprite, pgRules(env)); // the first rules cold-restart the Sprite: before anything runs on it
        await s.setPublic(flow.sprite);
        Object.assign(flow, { url: sprite.url.replace(/\/$/, ""), connection });
        await s.exec(flow.sprite, instructionsCmd(t), { timeoutMs: 30e3 }), await s.exec(flow.sprite, install(env, flow, t), { timeoutMs: 30e3 });
        return to(flow, "install", "installing your agent");
      }
      const sprite = await s.create(flow.sprite).catch((e) => (e.status === 409 ? s.get(flow.sprite) : Promise.reject(e)));
      await s.setPublic(flow.sprite); // the runtime checks every request's JWT itself
      flow.url = sprite.url.replace(/\/$/, "");
      // Remove the Sprites earlier failed setups for this app left behind.
      const P = prefix(flow.tenant), mine = (n) => isApps(flow.tenant, n ?? "");
      for (const x of await s.list("anymcp-").catch(() => [])) if (mine(x.name) && x.name !== flow.sprite) await s.remove(x.name).catch(() => {});
      if (flow.claude) { // the setup provider's Claude, after our own Fly sign-in: no Claude sign-in
        await s.exec(flow.sprite, instructionsCmd(t), { timeoutMs: 30e3 }), await s.exec(flow.sprite, install(env, flow, t), { timeoutMs: 30e3 });
        return to(flow, "install", `installing the agent with your ${flow.provider} Claude`);
      }
      // Each app has one Claude connector in the user's Fly account, for its Sprites only (policy P), as Agent
      // Keyboard has for its ak-* ones: reuse it and skip the sign-in. The app's older per-Sprite ones go.
      const ours = (await s.connections().catch(() => [])).filter((c) => c.access_policy?.name_prefix === P || mine(c.access_policy?.name_prefix));
      const keep = flow.newClaude ? null : (ours.filter((c) => c.access_policy?.name_prefix === P).at(-1) ?? ours.at(-1));
      for (const c of ours) if (c !== keep && mine(c.access_policy?.name_prefix)) await s.removeConnection(c.id).catch(() => {});
      if (keep) {
        if (keep.access_policy?.name_prefix !== P) await s.setPolicy(keep.id, P);
        Object.assign(flow, { connection: keep.id, gateway: await s.gateway(keep.id), reused: true });
        await s.exec(flow.sprite, instructionsCmd(t), { timeoutMs: 30e3 }), await s.exec(flow.sprite, install(env, flow, t), { timeoutMs: 30e3 });
        return to(flow, "install", "installing the agent with your saved Claude sign-in");
      }
      await claudeLoginStart(s, flow.sprite);
      return to(flow, "claude", "starting Claude sign-in");
    }
    case "claude": {
      if (flow.loginUrl) return; // waiting for the user's code (POST /api/claude)
      const url = await claudeLoginUrl(await api(flow), flow.sprite);
      if (url) return Object.assign(flow, { loginUrl: url, detail: "" });
      if (now() - flow.since > 90e3) throw new Error(`Claude's sign-in link did not appear on the Sprite. ${await claudeLoginWhy(await api(flow), flow.sprite)}`.trim());
      return;
    }
    case "connector": {
      const s = await api(flow);
      const r = await claudeConnection(s, flow.sprite);
      if (!r && now() - flow.since < 180e3) return;
      if (!r?.id) {
        // Claude's login is single-use: show the error and start a fresh sign-in.
        await claudeLoginStart(s, flow.sprite);
        flow.loginUrl = null;
        return to(flow, "claude", "starting Claude sign-in", r?.error ?? "Claude sign-in took too long. Try again.");
      }
      Object.assign(flow, { connection: r.id, gateway: await s.gateway(r.id) });
      const P = prefix(flow.tenant);
      await s.setPolicy(r.id, P); // shared by this app's Sprites
      // A new Claude account replaces the app's old connector (setup only runs while the app has no agent).
      if (flow.newClaude) for (const c of await s.connections().catch(() => [])) if (c.id !== r.id && c.access_policy?.name_prefix === P) await s.removeConnection(c.id).catch(() => {});
      await s.exec(flow.sprite, instructionsCmd(t), { timeoutMs: 30e3 }), await s.exec(flow.sprite, install(env, flow, t), { timeoutMs: 30e3 });
      return to(flow, "install", "installing the agent");
    }
    case "install": {
      const { out } = await (await api(flow)).exec(flow.sprite, `${WAIT("[ -f ~/anymcp-install.status ]")}; cat ~/anymcp-install.status 2>/dev/null; true`, { timeoutMs: 30e3 });
      if (out.startsWith("ok")) return "done";
      if (out.startsWith("fail")) throw new Error(`The install failed: ${out.slice(4).trim().slice(-300)}`);
      if (now() - flow.since > 600e3) throw new Error("The install took too long.");
      return;
    }
  }
}

function runtimeEnv(flow, t) {
  return {
    PORT: "8080",
    SAAS_NAME: t.name,
    MCP_NAME: t.mcpName,
    MCP_URL: t.mcpUrl,
    MCP_TOKEN: flow.mcpToken,
    JWKS_URL: t.jwksUrl,
    JWT_ISS: t.iss ?? "",
    JWT_AUD: t.aud ?? "",
    USER_SUB: flow.sub,
    ALLOWED_ORIGINS: t.origins.join(","),
    CONFIRM_TOOLS: (t.confirm ?? []).join(","),
    MODEL: t.model ?? "",
    SECRETS: t.secrets ? "1" : "",
    ...(flow.hosted && { SESSION_USD: String(t.hosted.usd), ...(t.hosted.days && { USD_DAYS: String(t.hosted.days) }), ...(flow.spent && { SPENT: JSON.stringify(flow.spent) }) }),
    ...claudeEnv(flow),
  };
}
// Claude through the Sprites connector (the connector swaps in the real token), or Agent Keyboard's pay-as-you-go proxy.
const claudeEnv = (a) =>
  a.claude
    ? { ANTHROPIC_BASE_URL: a.claude.base_url, CLAUDE_CODE_OAUTH_TOKEN: a.claude.token, ANTHROPIC_MODEL: a.claude.model, MODEL: a.claude.model }
    : { ANTHROPIC_BASE_URL: a.gateway ?? `${a.hosted ? "http://sprite.internal" : "https://api.sprites.dev"}/v1/gateway/custom_api/${a.connection}`, // hosted: Sprites 2
      // An app's API key goes as a plain bearer token (Sprites' connector only sends Authorization), never as a Claude sign-in.
      ...(a.hosted && a.tenant !== PG ? { ANTHROPIC_AUTH_TOKEN: "placeholder" } : { CLAUDE_CODE_OAUTH_TOKEN: "placeholder" }) };

// Download the runtime from PUBLIC_URL (else the deploy serving this request) and (re)start the service on the Sprite.
const base = (env) => env.PUBLIC_URL.replace(/\/$/, "");
const download = (env) => RUNTIME.map((f) => `curl -fsSL ${shq(`${base(env)}/runtime/${f}`)} -o ~/anymcp/app/${f}`).join(" && ");
// Swap in a newer runtime when one is published, unless a turn is running. With the tenant: also the app's tools limit
// and the Sprite's own URL (the extra tools' sign-in comes back to it), read by the runtime on each turn.
// due: where the runtime reports its next scheduled run (POST /api/due, with this agent's key).
const toolsJson = (t, url, due) => `mkdir -p ~/anymcp && printf %s ${shq(b64(JSON.stringify({ allow: t.tools ?? [], self: url, budgets: t.budgets ?? {}, ...(t.browser && { browser: true }), ...(t.homeConnection === false && { homeConnection: false }), ...(t.studio && { studio: true }), ...(t.schedules === false ? { schedules: false } : due && { due }), ...(due && { awake: due }) })))} | base64 -d > ~/anymcp/tools.json`;
// Sprites 2 can drop a service it was told to keep (a Sprite resumed on a new host with only its http entry: the agent
// 502s). Recreate anymcp as install does, unless an install is running (it recreates it itself). As AK Cloud's e3be197.
const revive = `{ [ ! -x ~/anymcp-run.sh ] || tmux has-session -t anymcp-install 2>/dev/null || sprite-env services list | grep -q '"anymcp"' || ` +
  `timeout 60 sprite-env services create anymcp --cmd "$HOME/anymcp-run.sh" --http-port 8080 >/dev/null || true; }`;
const autoUpdate = (env, t, agent, due) =>
  `${revive} && ` + (t ? `${toolsJson(t, agent.url, due)} && ` : "") +
  `mkdir -p ~/anymcp/app/new && cd ~/anymcp/app && ${download(env).replaceAll("/app/", "/app/new/")} && ` +
  `{ ${RUNTIME.map((f) => `cmp -s new/${f} ${f}`).join(" && ")} || { curl -sf localhost:8080/health | grep -q '"busy":false' && mv new/* . && sprite-env services restart anymcp; }; }`;
// The app's instructions, on their own, before each install and on page loads: exec's command goes in its URL (Sprites
// rejects one over ~8 kB as invalid_argv), too long beside install's or autoUpdate's. The runtime reads them each turn, so a change reaches running agents (anymcp.env is only written at install).
const instructionsCmd = (t) => `mkdir -p ~/anymcp && printf %s ${shq(b64(t.instructions ?? ""))} | base64 -d > ~/anymcp/instructions.new && mv ~/anymcp/instructions.new ~/anymcp/instructions.txt`;
const health = `for _ in $(seq 30); do curl -sf localhost:8080/health >/dev/null && exit 0; sleep 2; done; echo "the agent did not come up" >&2; exit 1`;
/** Starts the install in tmux on the Sprite and returns at once; it leaves ok/fail in ~/anymcp-install.status. */
function install(env, flow, t) {
  const vars = runtimeEnv(flow, t); // and the app's tools limit now, not at the next page load (until then every connect failed)
  const envFile = Object.entries(vars).map(([k, v]) => `${k}=${shq(v)}`).join("\n") + "\n";
  const run = `#!/usr/bin/env bash\nset -a; . "$HOME/anymcp.env"; set +a\nexport PATH="$HOME/.local/bin:/opt/s2-default/bin:$PATH"\nexec node "$HOME/anymcp/app/server.mjs"\n`;
  const steps = [
    `mkdir -p ~/anymcp/app && ${download(env)}`,
    `printf %s ${shq(b64(run))} | base64 -d > ~/anymcp-run.sh && chmod 700 ~/anymcp-run.sh`,
    `{ sprite-env services delete anymcp >/dev/null 2>&1 || true; }`,
    `sprite-env services create anymcp --cmd "$HOME/anymcp-run.sh" --http-port 8080 >/dev/null`,
    `(${health})`,
  ].join(" && ");
  const job = `#!/usr/bin/env bash\nif { ${steps}; } > ~/anymcp-install.log 2>&1; then echo ok > ~/anymcp-install.status; else { echo fail; tail -c 300 ~/anymcp-install.log; } > ~/anymcp-install.status; fi\nrm -f ~/anymcp-install.sh\n`;
  return [
    `umask 077; rm -f ~/anymcp-install.status`,
    toolsJson(t, flow.url),
    `printf %s ${shq(b64(envFile))} | base64 -d > ~/anymcp.env`,
    `printf %s ${shq(b64(job))} | base64 -d > ~/anymcp-install.sh`,
    `{ tmux kill-session -t anymcp-install 2>/dev/null || true; }`,
    `tmux new-session -d -s anymcp-install "bash $HOME/anymcp-install.sh"`,
  ].join(" && ");
}

async function act(env, k, agent, action, ended = false) {
  if (action === "delete") await env.DB.prepare("DELETE FROM due WHERE key = ?").bind(k).run(); // its schedules go with its Sprite
  if (action === "delete" && agent.hosted) await env.DB.prepare("DELETE FROM slots WHERE key = ?").bind(k).run(); // its place goes to the next in the queue
  let s;
  try {
    s = sprites(await creds(agent));
  } catch (e) {
    if (action !== "delete") throw e;
    // Turning off always works: without a Fly sign-in we drop ours anyway and name the Sprite, which may be left on the user's Fly.
    console.error("turn off without Fly:", k, e.message);
    await put(env, "agents", k, null);
    return { left: agent.sprite };
  }
  if (action === "restart") await s.exec(agent.sprite, `${revive} && sprite-env services restart anymcp && ${health}`, { timeoutMs: 90e3 });
  else if (action === "update") await s.exec(agent.sprite, `${download(env)} && sprite-env services restart anymcp && ${health}`, { timeoutMs: 90e3 });
  else if (action === "delete") {
    // Turning off and on again doesn't renew what an app's key covers: what it spent carries over (not after a session's hours).
    if (agent.hosted && agent.tenant !== PG && !ended)
      await s.exec(agent.sprite, "cat ~/anymcp/state.json", { timeoutMs: 20e3 }).then(({ out }) => { const j = JSON.parse(out); return j.spent > 0 && put(env, "flows", `spent:${k}`, { spent: j.spent, since: j.since ?? now() }); })
        .catch((e) => console.error("turn off, spent:", k, e.message));
    await s.remove(agent.sprite).catch((e) => (e.status === 404 ? null : Promise.reject(e)));
    // The app's Claude connector is shared by its Sprites: it goes with the last one. Agent Keyboard's connection stays.
    if (agent.source !== "ak" && !agent.hosted && agent.connection && !(await s.list("anymcp-")).some((x) => isApps(agent.tenant, x.name) && x.name !== agent.sprite))
      await s.removeConnection(agent.connection).catch((e) => (e.status === 404 ? null : Promise.reject(e)));
    for (const x of [agent.telegram, agent.tgFiles]) if (x) await s.removeConnection(x).catch(() => {});
    await put(env, "agents", k, null);
  } else throw Object.assign(new Error("unknown action"), { code: 400 });
}

async function status(agent) {
  try {
    return { status: (await sprites(await creds(agent)).get(agent.sprite)).status ?? "unknown" };
  } catch (e) {
    minted.delete(agent.fly?.key ?? agent.assertion); // a revoked token: mint afresh next time
    if (e.reconnect !== undefined) return { status: "reconnect Fly", reconnect: e.reconnect }; // on Agent Keyboard
    return { status: e.status === 404 ? "missing" : e.status === 401 || e.status === 400 ? "reconnect Fly" : "unknown" };
  }
}

// ---- the setup provider's handoff: POST /api/handoff, server to server, unsigned ----
// The one-time code is the permission: the bar made it for one app user and gave it only to the app's setup provider
// (its anymcp.json `setup.url`, in the URL's fragment). The handoff offers its Claude and maybe its Fly; the user says
// yes in the bar (POST /api/confirm). Without a Fly sign-in the user signs in to Fly here next.
const fail = (code, error) => Object.assign(new Error(error), { code });
const failed = (e) => typeof e.code === "number"; // one of ours, with a sentence the provider shows the user as written
const offerLabel = (o, name) => (o.connection ? `${name}, your Claude subscription` : `${name}, Claude through ${new URL(o.claude.base_url).hostname}`);
async function handoff(req, env) {
  const raw = await req.text();
  if (raw.length > 1e4) throw fail(413, "The request is too large.");
  let b;
  try {
    b = JSON.parse(raw);
  } catch {
    throw fail(400, "The request isn't valid JSON.");
  }
  const c = b?.claude;
  const claude =
    typeof b.connection_id === "string" && /^[\w-]{1,128}$/.test(b.connection_id) ? { connection: b.connection_id, claude: null }
    : c && httpsUrl(c.base_url) && typeof c.token === "string" && c.token && /^[\w.-]{1,64}$/.test(c.model ?? "") ? { connection: null, claude: { base_url: c.base_url, token: c.token, model: c.model } }
    : null;
  if (!claude) throw fail(400, "The handoff is missing the Claude details.");
  if (b.identity_assertion != null && (typeof b.identity_assertion !== "string" || !b.identity_assertion)) throw fail(400, "The Fly sign-in isn't valid.");
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(b.code ?? "")) throw fail(400, "The link's code is missing.");
  if (b.fly != null && !(httpsUrl(b.fly.url) && typeof b.fly.key === "string" && /^[\w.~+/=-]{16,256}$/.test(b.fly.key))) throw fail(400, "The Fly sign-in link isn't valid.");
  await init(env.DB);
  const row = await env.DB.prepare("DELETE FROM flows WHERE key = ? RETURNING data").bind(`code:${b.code}`).first(); // works once
  if (!row?.data) throw fail(410, "This link has expired or was already used. Start again from the app.");
  const { k } = await open(env, row.data);
  let got = false;
  for (let i = 0; i < 40 && !(got = await lock(env, k)); i++) await new Promise((r) => setTimeout(r, 500)); // the bar's poll may hold it
  if (!got) throw fail(409, "The app is busy with this setup. Try again in a moment.");
  const flow = await get(env, "flows", k);
  try {
    if (flow?.step !== "ak" || flow.code !== b.code || now() > flow.codeExpires) throw fail(410, "This link has expired or was already used. Start again from the app.");
    const t = await tenantOf(flow.tenant);
    if (!t) throw fail(404, "That app is no longer set up for anymcp.chat.");
    const agent = flow.update ? await get(env, "agents", k) : null;
    if (flow.update && agent?.source !== "ak") throw fail(410, "This link has expired or was already used. Start again from the app.");
    const assertion = b.identity_assertion || agent?.assertion; // a switch may leave out the Fly sign-in: the agent's stays
    // Without one, the user signs in to Fly here; a connection_id lives in the provider's Fly account, so it needs its sign-in.
    if (!assertion && claude.connection) throw fail(400, "A connection_id needs the Fly sign-in it belongs to (identity_assertion).");
    if (assertion) await mint(assertion).catch(() => Promise.reject(fail(400, "Fly didn't accept the Fly sign-in.")));
    // Where to pull the Fly sign-in from later: only the provider's own site (its setup.url's origin).
    if (b.fly && new URL(b.fly.url).origin !== new URL(t.setup?.url ?? "https://invalid").origin) throw fail(400, "The Fly sign-in link must be on the setup provider's site.");
    const fly = b.fly ? { url: b.fly.url, key: b.fly.key } : b.identity_assertion ? null : agent?.fly;
    const offer = { assertion, fly, ...claude };
    Object.assign(flow, { code: null, offer, label: offerLabel(offer, flow.provider), codeExpires: now() + 600e3 });
    await put(env, "flows", k, to(flow, "confirm", "waiting for your OK in the app"));
    return send(200, { sprite: flow.sprite, app: t.name });
  } catch (e) {
    if (flow?.step === "ak") await put(env, "flows", k, to(flow, "error", "", failed(e) ? e.message : `${flow.provider}'s setup didn't go through: ${e.message}`));
    throw failed(e) ? e : fail(502, `Setting up the agent failed: ${e.message}`);
  } finally {
    await unlock(env, k);
  }
}
// The user said yes: a new agent installs on the reserved Sprite; an agent that's on gets the new Claude env and a restart.
async function accept(env, k, flow, agent, t) {
  const o = flow.offer;
  if (agent) {
    const s = sprites(await creds(o));
    await s.get(agent.sprite).catch((e) => Promise.reject(e.status === 404 ? new Error("That setup uses a different Fly account than your agent. Turn the agent off, then turn it on again.") : e));
    Object.assign(agent, { assertion: o.assertion, fly: o.fly, connection: o.connection, gateway: o.connection && (await s.gateway(o.connection)), claude: o.claude });
    const vars = Object.entries({ MODEL: t.model ?? "", ...claudeEnv(agent) }).map(([n, v]) => `${n}=${shq(v)}`).join("\n") + "\n";
    await s.exec(agent.sprite, `umask 077 && cd ~ && grep -vE '^(ANTHROPIC_BASE_URL|CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_MODEL|MODEL)=' anymcp.env > anymcp.env.new; ` +
      `printf %s ${shq(b64(vars))} | base64 -d >> anymcp.env.new && mv anymcp.env.new anymcp.env && sprite-env services restart anymcp && ${health}`, { timeoutMs: 90e3 });
    await put(env, "agents", k, agent);
    return null;
  }
  Object.assign(flow, { assertion: o.assertion, fly: o.fly, connection: o.connection, claude: o.claude, creds: null, offer: null });
  if (!o.assertion) return to(Object.assign(flow, { sprite: spriteName(flow.tenant) }), "starting", "getting a Fly code"); // our own Fly step, then install
  const s = await api(flow);
  if (o.connection) flow.gateway = await s.gateway(o.connection);
  const sprite = await s.create(flow.sprite).catch((e) => (e.status === 409 ? s.get(flow.sprite) : Promise.reject(e)));
  await s.setPublic(flow.sprite);
  flow.url = sprite.url.replace(/\/$/, "");
  await s.exec(flow.sprite, instructionsCmd(t), { timeoutMs: 30e3 }), await s.exec(flow.sprite, install(env, flow, t), { timeoutMs: 30e3 }); // the bar's poll follows the rest
  return to(flow, "install", `installing the agent with your ${flow.provider} setup`);
}

// ---- an app's message to a user's agent: POST /api/notify?tenant=<id>, server to server ----
// Authorization: Bearer <a JWT from the app's push key (its pushJwksUrl)>. The claims are the whole request:
// { iss: the app's origin, aud: "https://anymcp.chat", sub: the user, id, text (up to 2,000 characters), exp (at most 10 min) }.
// Only to users who turned it on in the bar; at most 1 a day and 4 in 30 days each. The same id twice is a no-op.
// kind: "message" (apps with messageNudge): a pointer to a message the app holds, so the agent drafts a reply. Only to users with
// "Let my agent handle messages from other users" on; at most 20 a day, apart from news; never the app's pushAuto tools.
// kind: "reply" (apps with pushReplies): the answer to something the user asked for in chat (a feedback reply, a setup's
// result). Delivered with push off, apart from news's limits; at most 20 a day; never the app's pushAuto tools.
const PUSH_AUD = "https://anymcp.chat";
const DAY = 864e5;
// The app's server, by its push key: the JWT's claims, or null.
async function pushClaims(req, t) {
  if (!verifiers.has(t.pushJwksUrl)) verifiers.set(t.pushJwksUrl, verifier({ jwksUrl: t.pushJwksUrl, aud: PUSH_AUD }));
  const c = await verifiers.get(t.pushJwksUrl)((req.headers.get("authorization") ?? "").replace(/^Bearer /i, ""));
  return c && t.origins.includes(c.iss) && c.exp * 1000 - now() <= 600e3 ? c : null;
}
// A detached session that prints while the runtime is busy: it keeps the Sprite awake through a whole turn with no
// request open (a closed tab, an exec's timeout). One per Sprite (the lock). Prints at once (a silent session lets a Sprite
// pause right after waking, as Agent Keyboard Cloud found), checks 5 s in, then every 10 s, and stops at
// the first check with no turn, so the Sprite's own ~30 s idle starts right after the turn; for its first minute it also
// waits while a pushed message (push.json) hasn't started its turn yet. Up to 2 h.
const WATCH = `exec 9>/tmp/anymcp-wake.lock; flock -n 9 || exit 0
echo .; sleep 5; for i in $(seq 720); do
  curl -s --max-time 5 localhost:8080/health | grep -q '"busy":true' || { [ $i -le 6 ] && [ -e ~/anymcp/push.json ]; } || break
  echo .; sleep 10
done; true`;
// On the Sprite: leave the message where only we can write, bring the runtime up to date, then run it (WATCH keeps the
// Sprite awake until the turn ends, past the exec's timeout). The runtime's status: 200 ran, 202 kept or queued, 409 busy with the user's own turn.
async function deliver(env, agent, msg) {
  if (!agent.sprite) // no hosted agent (phase 1b): kept for the app's check_messages, at most 100
    return (await inboxed(env, inboxKey(agent), (xs) => xs.length < 100 ? [[...xs, { at: now(), from: msg.from, addr: msg.addr, text: msg.text, ...(msg.request && { request: true }) }], "202"] : [xs, "full"])) ?? "busy";
  const key = hex(16); // only this exec's curl knows it: the runtime's /push is on the Sprite's public URL
  const script = `umask 077 && mkdir -p ~/anymcp && printf %s ${shq(b64(JSON.stringify({ ...msg, key })))} | base64 -d > ~/anymcp/push.json && { (${autoUpdate(env)}) >/dev/null 2>&1; (${health}) >/dev/null; true; } && ` +
    `curl -s -o /dev/null -w '%{http_code}' -X POST --max-time 280 -H 'x-push-key: ${key}' localhost:8080/push`;
  let api;
  try {
    api = sprites(await creds(agent));
  } catch (e) {
    console.error("deliver: fly:", e.message);
    return "fly"; // no Fly sign-in: for agents set up through Agent Keyboard, its pull of the user's Fly sign-in failed
  }
  if (msg.run !== false) await api.detach(agent.sprite, WATCH).catch((e) => console.error("deliver: watch:", e.message)); // run: false only files it
  try {
    return (await api.exec(agent.sprite, script, { timeoutMs: 300e3 })).out.slice(-3);
  } catch (e) {
    console.error("deliver:", e.message);
    if (e.name === "TimeoutError") return "200"; // timed out mid-turn: it's in the chat
    return /^exec on .* exited \d+/.test(e.message) ? "runtime" : "sprite"; // the runtime isn't answering on the Sprite, or the Sprites API failed
  }
}
async function notify(req, env, t, tenant) {
  if (req.method !== "POST") return send(405, { error: "Use POST." });
  if (!t.pushJwksUrl) return send(403, { error: "This app has no pushJwksUrl in its anymcp.json." });
  const c = await pushClaims(req, t);
  if (!c) return send(401, { error: "unauthorized: sign a JWT with iss (your origin), aud, sub, id, text and exp within 10 minutes" });
  if (typeof c.text !== "string" || !c.text.trim() || c.text.length > 2000) return send(400, { error: "text must be 1 to 2,000 characters" });
  if (!/^[\w.:-]{1,64}$/.test(c.id ?? "")) return send(400, { error: "id must be 1 to 64 letters, digits or _.:-" });
  const nudge = c.kind === "message", reply = c.kind === "reply", field = nudge ? "nudges" : reply ? "replies" : "pushes";
  if (nudge && !t.messageNudge) return send(403, { error: "This app has no messageNudge in its anymcp.json." });
  if (reply && !t.pushReplies) return send(403, { error: "This app has no pushReplies in its anymcp.json." });
  await init(env.DB);
  const k = `${tenant}:${c.sub}`;
  if (!(await lock(env, k))) return send(200, { skipped: "busy" });
  let agent;
  try {
    agent = await get(env, "agents", k);
    if (!agent?.sprite) return send(200, { skipped: "no agent" });
    if (!(reply || (nudge ? handles(t, agent) : agent.push))) return send(200, { skipped: "off" });
    const p = (agent[field] ?? []).filter((x) => now() - x.at < (nudge || reply ? DAY : 30 * DAY));
    if (p.some((x) => x.id === c.id)) return send(200, { delivered: true, duplicate: true });
    if (nudge || reply ? p.length >= 20 : p.some((x) => now() - x.at < DAY) || p.length >= 4) return send(200, { skipped: "limit" });
    await put(env, "agents", k, Object.assign(agent, { [field]: [...p, { id: c.id, at: now() }] })); // before the turn: a retry meanwhile is a duplicate
  } finally {
    await unlock(env, k);
  }
  // pushAuto: only the app's listed confirm tools, only if this user allowed it (read now, so the app can take one back at once).
  // A nudge with Act for me on: the user's own rules for their tools, and the app's confirm tools within agentAuto.
  const act = nudge && !!agent.actNudge;
  const auto = act ? (t.agentAuto === "*" ? t.confirm : (t.agentAuto ?? []).filter((x) => t.confirm.includes(x))) : agent.pushAuto && !nudge && !reply ? (t.pushAuto ?? []).filter((x) => t.confirm.includes(x)) : [];
  const code = await deliver(env, agent, { from: new URL(c.iss).host, text: c.text, auto, ...(act && { act }), ...(nudge && { kind: "message" }), ...(reply && { kind: "reply" }) });
  const a = await get(env, "agents", k);
  if (code === "200") {
    if (a) await put(env, "agents", k, { ...a, unread: (a.unread ?? 0) + 1 });
    return send(200, { delivered: true });
  }
  if (a) await put(env, "agents", k, { ...a, [field]: (a[field] ?? []).filter((x) => x.id !== c.id) }); // not delivered: doesn't count
  if (code !== "409") console.error("notify unreachable:", tenant, code);
  return send(200, code === "409" ? { skipped: "busy" } : { skipped: "unreachable", code }); // code: the runtime's HTTP status, "fly", "sprite", "runtime" or "busy" (inbox)
}

// ---- Telegram: POST /api/telegram?tenant=<id>, the app's manager bot hands over the user's own bot (push-key JWT: sub, token, owner) ----
// The token goes into a Sprites connector only the user's Sprite may use (Telegram wants it in the path: /bot<token> as the
// base URL), never onto the Sprite, where the agent's shell could read it. We set the bot's webhook to the Sprite's
// POST /telegram with a fresh secret; the runtime gets { api: the connector's gateway URL, owner, bot, secret }. token: null disconnects.
const TG = "https://api.telegram.org/bot";
async function telegram(req, env, t, tenant) {
  if (req.method !== "POST") return send(405, { error: "Use POST." });
  if (!t.telegram || !t.pushJwksUrl) return send(404, { error: "This app has no telegram (and pushJwksUrl) in its anymcp.json." });
  const c = await pushClaims(req, t);
  if (!c) return send(401, { error: "unauthorized: sign a JWT with iss (your origin), aud, sub, token, owner and exp within 10 minutes" });
  if (c.token !== null && !(typeof c.token === "string" && /^\d{4,15}:[\w-]{20,80}$/.test(c.token) && Number.isSafeInteger(c.owner)))
    return send(400, { error: "token must be the bot's token (null disconnects) and owner the user's Telegram user id" });
  await init(env.DB);
  const k = `${tenant}:${c.sub}`;
  if (await limited(env, `telegram:${k}`, 10)) return send(429, { error: "Up to 10 an hour per user." });
  const agent = await get(env, "agents", k);
  if (!agent?.sprite) return send(404, { error: "This user has no hosted agent." });
  const [code, out] = await setTelegram(env, tenant, k, agent, c);
  return send(code, out);
}
// Connect (c.token, c.owner) or disconnect (c.token null): the app's POST /api/telegram, or the bar's Disconnect.
async function setTelegram(env, tenant, k, agent, c) {
  const s = sprites(await creds(agent));
  let tg = null, conn = null, files = null;
  if (c.token) {
    const call = (m, b) => fetch(TG + c.token + "/" + m, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b ?? {}), signal: AbortSignal.timeout(10e3) }).then((r) => r.json()).catch(() => ({}));
    const me = await call("getMe");
    if (!me.ok) return [400, { error: "Telegram didn't accept that token." }];
    const secret = hex(24);
    // Two connectors, both only for this Sprite: the Bot API, and its file downloads (under /file/bot<token>/), as AK Cloud 68fd07b.
    const make = async (base) => {
      const id = (await s.createConnection({ name: `telegram-${agent.sprite}-${hex(3)}`, base_api_url: base, access_token: "unused", auth_method: "header", auth_header_prefix: "Bearer" })).id;
      await (agent.hosted ? s.setLabels(id, [agent.sprite]) : s.setPolicy(id, agent.sprite)).catch((e) => s.removeConnection(id).catch(() => {}).then(() => Promise.reject(e)));
      return id;
    };
    const gw = async (id) => agent.hosted ? `http://sprite.internal/v1/gateway/custom_api/${id}` : await s.gateway(id);
    conn = await make(TG + c.token);
    try {
      files = await make("https://api.telegram.org/file/bot" + c.token);
      if (!(await call("setWebhook", { url: `${agent.url}/telegram`, secret_token: secret, allowed_updates: ["message", "callback_query"] })).ok) throw new Error("setWebhook failed");
    } catch (e) {
      for (const x of [conn, files]) if (x) await s.removeConnection(x).catch(() => {});
      console.error("telegram:", tenant, e.message);
      return [502, { error: "Couldn't connect the bot. Try again." }];
    }
    tg = { api: await gw(conn), files: await gw(files), owner: c.owner, bot: me.result.username, secret };
  }
  const code = await deliver(env, agent, { kind: "telegram", telegram: tg, run: false }); // a disconnect: the runtime deletes the webhook through the old connector first
  if (code !== "200") {
    for (const x of [conn, files]) if (x) await s.removeConnection(x).catch(() => {});
    console.error("telegram unreachable:", tenant, code);
    return [502, { error: "The user's agent isn't answering. Try again.", code }];
  }
  if (!(await lock(env, k))) console.error("telegram: busy, an old connector stays:", k);
  else {
    try {
      const a = await get(env, "agents", k);
      for (const x of [a?.telegram, a?.tgFiles]) if (x && x !== conn && x !== files) await s.removeConnection(x).catch(() => {});
      if (a) await put(env, "agents", k, { ...a, telegram: conn, tgFiles: files, tgBot: tg?.bot });
    } finally { await unlock(env, k); }
  }
  return [200, tg ? { connected: true, bot: tg.bot } : { disconnected: true }];
}

// ---- Scheduled runs: the runtime reports its next one (POST /api/due), the anymcp-tick Worker wakes what's due ----
// The prompts and times stay on the Sprite; here only each agent's next time. Its key: an HMAC of its row key, so nothing to store.
const dueKey = async (env, k) =>
  hex0(await crypto.subtle.sign("HMAC", await crypto.subtle.importKey("raw", new TextEncoder().encode(env.TICK_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), new TextEncoder().encode(`due:${k}`)));
const hex0 = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
async function due(req, env, tenant, waitUntil) {
  if (req.method !== "POST") return send(405, { error: "Use POST." });
  const b = await body(req), k = `${tenant}:${b.sub}`;
  if (!env.TICK_SECRET || typeof b.sub !== "string" || typeof b.key !== "string" || b.key !== (await dueKey(env, k))) return send(401, { error: "unauthorized" });
  await init(env.DB);
  // awake: a turn started on the Sprite (a Telegram message): keep it up until the turn ends, as the bar's awake does.
  if (b.awake === true) { const agent = await get(env, "agents", k); if (agent?.sprite) waitUntil?.((async () => sprites(await creds(agent)).detach(agent.sprite, WATCH))().catch((e) => console.error("awake:", e.message))); return send(200, { ok: true }); }
  if (!Number.isFinite(b.at)) await env.DB.prepare("DELETE FROM due WHERE key = ?").bind(k).run();
  else await env.DB.prepare("INSERT INTO due (key, at) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET at = excluded.at").bind(k, Math.max(b.at, now())).run();
  return send(200, { ok: true });
}
// Every 5 minutes. Each due agent is pushed an hour ahead first (so an overlapping tick skips it, and an unreachable one is
// tried again then); the runtime runs what's due, skips what's over 15 min late, and reports its real next time.
// Up to 10 a request (its subrequest limit): the Worker asks again while a full 10 came back.
async function tick(req, env) {
  if (req.method !== "POST") return send(405, { error: "Use POST." });
  const a = new TextEncoder().encode(req.headers.get("authorization") ?? ""), b = new TextEncoder().encode(`Bearer ${env.TICK_SECRET}`);
  if (!env.TICK_SECRET || a.length !== b.length || !crypto.subtle.timingSafeEqual(a, b)) return send(401, { error: "unauthorized" });
  await init(env.DB);
  if (env.SPRITES2_TOKEN) await pgSweep(env).catch((e) => console.error("playground sweep:", e.message));
  await hostedSweep(env).catch((e) => console.error("hosted sweep:", e.message));
  const { results } = await env.DB.prepare("SELECT key FROM due WHERE at <= ? ORDER BY at LIMIT 10").bind(now()).all();
  const out = await Promise.all(results.map(async ({ key: k }) => {
    await env.DB.prepare("UPDATE due SET at = ? WHERE key = ?").bind(now() + 3600e3, k).run();
    const tenant = k.slice(0, k.indexOf(":")), t = await tenantOf(tenant), agent = await get(env, "agents", k);
    if (!t || t.schedules === false || !agent?.sprite) return void (await env.DB.prepare("DELETE FROM due WHERE key = ?").bind(k).run());
    const code = await deliver(env, agent, { kind: "schedule" });
    if (code === "202") { const a = await get(env, "agents", k); if (a) await put(env, "agents", k, { ...a, unread: (a.unread ?? 0) + 1 }); }
    else if (code !== "204") console.error("tick unreachable:", tenant, code);
    return code;
  }));
  return send(200, { due: results.length, ran: out.filter((c) => c === "202").length });
}

// ---- users' agents messaging each other: POST /api/agent-message?tenant=<id>, from a runtime's agents.mjs ----
// { from: the sender's sub, key: its agent's key (agent.json), to: handle@host, text, confirmed: the sender's user said Yes }.
// The recipient's level for the sender decides: none = a request card, blocked, inbox (shown, not run), draft (run, the
// reply waits for their Yes), auto (may reply), bypass (may reply and use the app's agentAuto tools). The sender only
// learns delivered / request sent / not delivered.
const LEVELS = ["blocked", "inbox", "draft", "auto", "bypass"];
const NOT = { result: "not delivered" };
const lastDay = (xs) => (xs ?? []).filter((x) => now() - x.at < DAY);
const hostOf = (t) => new URL(t.origins[0]).host;
const nameOf = (c) => str(c.name || c.user_metadata?.full_name || c.user_metadata?.name, 60) || null;
async function addrSub(env, t, tenant, addr) {
  const m = /^([a-z0-9][a-z0-9._-]{0,39})@(.+)$/.exec(String(addr ?? "").toLowerCase());
  if (!m || m[2] !== hostOf(t)) return null; // phase 1: the same app's users only
  return (await get(env, "flows", `addr:${tenant}:${m[1]}`))?.sub ?? null;
}
async function agentMessage(req, env, t, tenant) {
  if (req.method !== "POST") return send(405, { error: "Use POST." });
  if (!t.agentMessages) return send(403, { error: "This app doesn't have agent messages on." });
  const b = await body(req);
  await init(env.DB);
  const s0 = await get(env, "agents", `${tenant}:${b.from}`);
  if (!s0?.msgs || typeof b.key !== "string" || b.key !== s0.msg?.key) return send(401, { error: "unauthorized" });
  return sendMessage(env, t, tenant, b.from, b.to, b.text, !!b.confirmed);
}
// From one user (`from`, a sub) to another's address. confirmed: the sender's user said Yes to this message.
async function sendMessage(env, t, tenant, from, toAddr, text, confirmed) {
  const b = { from, text, confirmed };
  const ks = `${tenant}:${from}`;
  const s0 = await get(env, "agents", ks);
  if (!s0?.msgs) return send(200, { ...NOT, error: "Turn on agent messages first." });
  if (typeof b.text !== "string" || !b.text.trim() || b.text.length > 4000) return send(400, { error: "text must be 1 to 4,000 characters" });
  const to = await addrSub(env, t, tenant, toAddr);
  if (!to || to === b.from) return send(200, NOT);
  const mine = s0.peers?.[to]?.level;
  if (!b.confirmed && mine !== "auto" && mine !== "bypass")
    return send(200, { ...NOT, error: "Your user hasn't let you message this agent on your own: show them the exact message and ask first." });
  if (t.messageGate && !(await gate(env, t, b.from, to))) return send(200, NOT);
  const kr = `${tenant}:${to}`;
  let msg, rec;
  if (!(await lock(env, kr))) return send(200, NOT);
  try {
    if (!(await lock(env, ks))) return send(200, NOT);
    try {
      const r = await get(env, "agents", kr), s = await get(env, "agents", ks);
      if (!r?.msgs || !r.msg || !s?.msgs) return send(200, NOT);
      const level = r.peers?.[b.from]?.level ?? null;
      const recv = lastDay(r.recv), sent = lastDay(s.sent);
      const pair = recv.filter((x) => x.from === b.from).length + lastDay(s.recv).filter((x) => x.from === to).length;
      const fresh = !sent.some((x) => x.to === to);
      if (level === "blocked" || pair >= 20 || recv.length >= 30 || (fresh && new Set(sent.map((x) => x.to)).size >= 20)) return send(200, NOT);
      // Only a hosted agent runs. At most 12 runs a day (each within the user's `people` run budget); past that, messages wait in the chat like Inbox.
      const run = !!r.sprite && handles(t, r) && ["draft", "auto", "bypass"].includes(level) && recv.filter((x) => x.run).length < 12;
      const ceiling = t.agentAuto === "*" ? t.confirm : (t.agentAuto ?? []).filter((x) => t.confirm.includes(x));
      const name = (a) => a.name || a.msg.addr.split("@")[0];
      msg = { kind: "agent", from: name(s), addr: s.msg.addr, text: b.text, run, request: !level, reply: run && level !== "draft", auto: run && level === "bypass" ? ceiling : [], act: run && level === "bypass" }; // bypass = Act for me
      rec = { at: now(), from: b.from, run };
      // Counted before delivering (a retry meanwhile counts); the sender's agent may hear back from the recipient's.
      await put(env, "agents", kr, { ...r, recv: [...recv, rec], peers: { ...r.peers, [b.from]: { name: name(s), addr: s.msg.addr, level } } });
      await put(env, "agents", ks, { ...s, sent: [...sent, { at: now(), to }], peers: s.peers?.[to]?.level ? s.peers : { ...s.peers, [to]: { name: name(r), addr: r.msg.addr, level: "draft" } } });
    } finally {
      await unlock(env, ks);
    }
  } finally {
    await unlock(env, kr);
  }
  const code = await deliver(env, viaAgent(t, await get(env, "agents", kr)), msg);
  const ok = code === "200" || code === "202";
  // Under the lock again: deliver() may take long, and a put from a stale copy would undo other senders' recv entries
  // (service/tla/AgentMessage.tla). Past the wait, the count is skipped rather than risked.
  let got = false;
  for (let i = 0; i < 20 && !(got = await lock(env, kr)); i++) await new Promise((r) => setTimeout(r, 250));
  let a;
  if (got) {
    try {
      a = await get(env, "agents", kr);
      if (a) await put(env, "agents", kr, ok ? { ...a, unread: (a.unread ?? 0) + 1 } : { ...a, recv: (a.recv ?? []).filter((x) => x.at !== rec.at || x.from !== rec.from) }); // not delivered: doesn't count
    } finally {
      await unlock(env, kr);
    }
  } else a = await get(env, "agents", kr);
  if (!ok) return send(200, NOT);
  // Draft: waiting for the recipient's Yes (the first unanswered one counts); any message back from them answers it.
  const dk = `draft:${tenant}:${to}:${b.from}`;
  if (msg.run && !msg.reply && !(await get(env, "flows", dk))) await put(env, "flows", dk, { at: now() });
  await put(env, "flows", `draft:${tenant}:${b.from}:${to}`, null);
  const event = msg.request ? "request" : !viaAgent(t, a)?.sprite ? "message" : msg.run && !msg.reply ? "draft" : null;
  if (event) await hook(env, t, to, event, { addr: msg.addr, name: msg.from }).catch((e) => console.error("messageWebhook:", e.message));
  return send(200, { result: msg.request ? "request sent" : "delivered" });
}
// Drafts unanswered for 7 days: dropped, and the sender's chat says so. No scheduler on Pages: any request runs this
// after answering, at most once an hour (the row's lock column holds the next run's time); each draft goes once.
async function expireDrafts(env) {
  await init(env.DB);
  const t = now();
  if (!(await env.DB.prepare("INSERT INTO flows (key, data, lock) VALUES ('expire', '', ?) ON CONFLICT(key) DO UPDATE SET lock = excluded.lock WHERE flows.lock < ?").bind(t + 3600e3, t).run()).meta.changes) return;
  const { results } = await env.DB.prepare("SELECT key, data FROM flows WHERE key LIKE 'draft:%' AND data != ''").all();
  let n = 0;
  for (const row of results) {
    if (n >= 5 || now() - (await open(env, row.data)).at < 7 * DAY) continue; // the rest on the next run
    if (!(await env.DB.prepare("DELETE FROM flows WHERE key = ? RETURNING key").bind(row.key).first())) continue; // taken
    n++;
    const [, tenant, to, from] = row.key.split(":");
    const r = await get(env, "agents", `${tenant}:${to}`), s = await get(env, "agents", `${tenant}:${from}`);
    if (!r?.msg || !s?.msgs) continue;
    const name = r.name || r.msg.addr.split("@")[0];
    await deliver(env, viaAgent(await tenantOf(tenant), s), { kind: "agent", from: name, addr: r.msg.addr, text: `(anymcp: ${name} didn't answer your agent's message within 7 days.)`, run: false });
  }
}
// The app's messageWebhook: a POST with a JWT signed by anymcp's key (/.well-known/jwks.json) when a user has something
// waiting (request, message for a user without a hosted agent, draft), so the app can tell them. Never the text; one retry.
let signKey;
async function signed(env, t, claims, ttl = 600) {
  const jwk = JSON.parse(env.SIGN_KEY), b64u = (x) => btoa(typeof x === "string" ? x : String.fromCharCode(...new Uint8Array(x))).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  signKey ??= crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const iat = Math.floor(now() / 1000);
  const data = `${b64u(JSON.stringify({ alg: "ES256", typ: "JWT", kid: jwk.kid }))}.${b64u(JSON.stringify({ iss: "https://anymcp.chat", aud: t?.origins[0], id: hex(16), ...claims, iat, exp: iat + ttl }))}`;
  return `${data}.${b64u(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, await signKey, new TextEncoder().encode(data)))}`;
}
async function hook(env, t, sub, event, from) {
  if (!t.messageWebhook || !env.SIGN_KEY) return;
  const jwt = await signed(env, t, { sub, event, from: from.addr, ...(from.name && { name: from.name }) });
  for (let i = 0; i < 2; i++) {
    try {
      if ((await fetch(t.messageWebhook, { method: "POST", headers: { authorization: `Bearer ${jwt}` }, redirect: "manual", signal: AbortSignal.timeout(5000) })).ok) return;
    } catch {}
  }
  console.error("messageWebhook: not delivered");
}
// The app's messageGate: may `sub` (the sender) message `to` (the recipient)? Only a 2xx {allow: true} lets it through.
async function gate(env, t, sub, to) {
  try {
    const r = await fetch(t.messageGate, { method: "POST", headers: { authorization: `Bearer ${await signed(env, t, { sub, to })}` }, redirect: "manual", signal: AbortSignal.timeout(5000) });
    return r.ok && (await r.json()).allow === true;
  } catch (e) {
    console.error("messageGate:", e.message);
    return false;
  }
}
// The user's "Let my agent handle messages from other users" (agentMsgs, off until they turn it on; an app can't): off, a hosted user's messages wait in the
// inbox like a user without one (check_messages), and the agent never runs on them.
const handles = (t, a) => !!a?.agentMsgs;
const viaAgent = (t, a) => (a && !handles(t, a) ? { ...a, sprite: null } : a);
// The app's server checks one user (its push key, the user's sub as the JWT's sub): can other agents message theirs?
async function reachable(req, env, t, tenant) {
  if (req.method !== "POST") return send(405, { error: "Use POST." });
  if (!t.pushJwksUrl) return send(403, { error: "This app has no pushJwksUrl in its anymcp.json." });
  const c = await pushClaims(req, t);
  if (!c) return send(401, { error: "unauthorized: sign a JWT with iss (your origin), aud, sub and exp within 10 minutes" });
  await init(env.DB);
  const a = t.agentMessages && (await get(env, "agents", `${tenant}:${c.sub}`));
  return send(200, a?.msgs && a.msg ? { reachable: true, address: a.msg.addr } : { reachable: false });
}
// The user's switch: on gives the agent its address (the session's handle claim if free, else a made-up one) and a key,
// written to the Sprite for agents.mjs; off removes the file (the levels stay, for turning it on again).
async function setMessages(env, t, tenant, agent, on, claims) {
  if (on && !agent.msg) {
    let h = typeof claims.handle === "string" && /^[a-z0-9][a-z0-9._-]{0,39}$/i.test(claims.handle) ? claims.handle.toLowerCase() : null;
    const held = h && (await get(env, "flows", `addr:${tenant}:${h}`));
    if (held && held.sub !== agent.sub) h = null; // someone else's
    h ??= hex(4);
    await put(env, "flows", `addr:${tenant}:${h}`, { sub: agent.sub });
    agent.msg = { key: hex(24), addr: `${h}@${hostOf(t)}` };
  }
  const file = b64(JSON.stringify({ key: agent.msg?.key, address: agent.msg?.addr, api: `${base(env)}/api/agent-message?tenant=${encodeURIComponent(tenant)}` }));
  if (agent.sprite) await sprites(await creds(agent)).exec(agent.sprite, on ? `umask 077 && mkdir -p ~/anymcp && printf %s ${shq(file)} | base64 -d > ~/anymcp/agent.json` : "rm -f ~/anymcp/agent.json", { timeoutMs: 60e3 });
  return { ...agent, msgs: !!on, name: nameOf(claims) ?? agent.name };
}

// ---- phase 1b: users without a hosted agent, from their own Claude through the app's MCP ----
// POST /api/agent-message/user?tenant=<id>, server to server: the app's server, for its signed-in user, with its push key
// (the user's sub as the JWT's sub, as /reachable). Optional handle and name claims, as in the session JWT.
// { action: "messages", on } the user's switch; "send" { to, text } (the app's MCP asked the user first); "check" (unread
// messages, requests first, then gone; with a hosted agent, the latest 20 from its chat, left there); "chat" { limit }
// (the hosted agent's whole chat, text only, up to 50: the app's server sees what it relays); "tell" { text } (a turn in
// the user's own hosted agent, the same as typing it in the bar: a Yes counts); "peer" { addr, level }. Users with a hosted agent get messages in its chat instead.
const inboxKey = (a) => `inbox:${a.tenant}:${a.sub}`;
// fn(the inbox's messages from the last 30 days) => [the new list, the result]. null when busy.
async function inboxed(env, k, fn) {
  let got = false;
  for (let i = 0; i < 20 && !(got = await lock(env, k)); i++) await new Promise((r) => setTimeout(r, 250));
  if (!got) return null;
  try {
    const [xs, out] = fn(((await get(env, "flows", k))?.list ?? []).filter((x) => now() - x.at < 30 * DAY));
    await put(env, "flows", k, xs.length ? { list: xs } : null);
    return out;
  } finally {
    await unlock(env, k);
  }
}
async function setAgentMsgs(env, k, on) {
  if (!(await lock(env, k))) throw Object.assign(new Error("busy, try again in a moment"), { code: 409 });
  try {
    const a = await get(env, "agents", k);
    if (a) await put(env, "agents", k, { ...a, agentMsgs: on });
    return !!a && on;
  } finally {
    await unlock(env, k);
  }
}
async function setPeer(env, k, agent, addr, level) {
  const sub = Object.keys(agent?.peers ?? {}).find((x) => agent.peers[x].addr === addr);
  if (!sub || !LEVELS.includes(level)) return false;
  await put(env, "agents", k, { ...agent, peers: { ...agent.peers, [sub]: { ...agent.peers[sub], level } } });
  return true;
}
async function userApi(req, env, t, tenant) {
  if (req.method !== "POST") return send(405, { error: "Use POST." });
  if (!t.pushJwksUrl) return send(403, { error: "This app has no pushJwksUrl in its anymcp.json." });
  const c = await pushClaims(req, t);
  if (!c?.sub) return send(401, { error: "unauthorized: sign a JWT with iss (your origin), aud, sub and exp within 10 minutes" });
  const b = await body(req);
  // chat and tell are the user's own agent, for any app; the switch also for messageNudge; the rest is agent messages
  if (!t.agentMessages && !["chat", "tell", ...(t.messageNudge ? ["agent"] : [])].includes(b.action)) return send(403, { error: "This app doesn't have agent messages on." });
  await init(env.DB);
  const k = `${tenant}:${c.sub}`;
  if (b.action === "send") return sendMessage(env, t, tenant, c.sub, b.to, b.text, true);
  if (b.action === "peer") return (await setPeer(env, k, await get(env, "agents", k), b.addr, b.level)) ? send(200, { ok: true }) : send(400, { error: "unknown agent or level" });
  if (b.action === "check") {
    const row = await get(env, "agents", k);
    if (row?.sprite && handles(t, row)) // a hosted agent that handles messages has them in its chat: the latest 20 from there, nothing kept or marked read
      return send(200, { inChat: true, messages: (await readChat(row, true, 20)).map((x) => ({ from: String(x.from).replace(/'s agent$/, ""), address: x.peer, text: x.text, at: x.ts ? new Date(x.ts).toISOString() : null, ...(x.request && { request: true }) })) });
    const ik = inboxKey({ tenant, sub: c.sub });
    if (!(await get(env, "flows", ik))?.list?.length) return send(200, { messages: [] }); // empty: one read, no lock or writes
    const xs = await inboxed(env, ik, (xs) => [[], xs]);
    if (!xs) return send(409, { error: "busy, try again in a moment" });
    return send(200, { messages: [...xs.filter((x) => x.request), ...xs.filter((x) => !x.request)].map((x) => ({ from: x.from, address: x.addr, text: x.text, at: new Date(x.at).toISOString(), ...(x.request && { request: true }) })) });
  }
  if (b.action === "chat") { // the user's whole chat with their hosted agent, text only, latest first-to-last
    const row = await get(env, "agents", k);
    if (!row?.sprite) return send(404, { error: "This user has no hosted agent." });
    const n = Math.min(Math.max(Math.floor(Number(b.limit)) || 20, 1), 50);
    return send(200, { chat: (await readChat(row, false, n)).map((x) => ({ role: x.role, ...(x.from && { from: x.from }), text: x.text ?? "", at: x.ts ? new Date(x.ts).toISOString() : null })) });
  }
  if (b.action === "tell") { // the user, to their own hosted agent: no switch or cap (it's them), the bar's own 8,000 characters
    if (typeof b.text !== "string" || !b.text.trim() || b.text.length > 8000) return send(400, { error: "text must be 1 to 8,000 characters" });
    const row = await get(env, "agents", k);
    if (!row?.sprite) return send(404, { error: "This user has no hosted agent." });
    const code = await deliver(env, row, { kind: "self", text: b.text });
    const a = code === "200" && (await get(env, "agents", k));
    if (a) await put(env, "agents", k, { ...a, unread: (a.unread ?? 0) + 1 }); // the bar's dot
    return code === "200" ? send(200, { delivered: true }) : send(409, { error: code === "409" ? "The agent is busy with a turn: try again in a minute." : "The agent couldn't be reached." });
  }
  if (b.action === "agent") return send(200, { agent: await setAgentMsgs(env, k, !!b.on) });
  if (b.action === "messages") {
    if (!(await lock(env, k))) return send(409, { error: "busy, try again in a moment" });
    try {
      const a = await setMessages(env, t, tenant, (await get(env, "agents", k)) ?? { tenant, sub: c.sub, createdAt: new Date().toISOString() }, !!b.on, c);
      await put(env, "agents", k, a);
      return send(200, { on: a.msgs, ...(a.msgs && { address: a.msg.addr }) });
    } finally {
      await unlock(env, k);
    }
  }
  return send(400, { error: "action must be messages, agent, send, check, peer, chat or tell" });
}
// The latest n entries of the hosted agent's chat (only those from other agents with peers), read on its Sprite.
async function readChat(row, peers, n) {
  const js = `const h=JSON.parse(require("fs").readFileSync(require("os").homedir()+"/anymcp/state.json","utf8")).history??[];` +
    `console.log(JSON.stringify(h.filter((x)=>${peers ? "x.peer" : "true"}).slice(-${n}).map(({role,from,peer,text,request,ts})=>({role,from,peer,text,request,ts}))))`;
  const { out } = await sprites(await creds(row)).exec(row.sprite, `node -e ${shq(js)} 2>/dev/null || echo '[]'`, { timeoutMs: 60e3 });
  return JSON.parse(out.trim().split("\n").at(-1) || "[]");
}
// A user who turned on a hosted agent: what waited in their inbox shows in its chat, 5 per page load.
async function drainInbox(env, agent) {
  const k = inboxKey(agent);
  if (!(await env.DB.prepare("SELECT 1 FROM flows WHERE key = ? AND data != ''").bind(k).first())) return;
  const xs = (await inboxed(env, k, (xs) => [xs.slice(5), xs.slice(0, 5)])) ?? [];
  const left = [];
  for (const x of xs) if (!["200", "202"].includes(await deliver(env, agent, { kind: "agent", from: x.from, addr: x.addr, text: x.text, run: false, request: !!x.request }))) left.push(x);
  if (left.length) await inboxed(env, k, (ys) => [[...left, ...ys], null]);
}

// ---- the playground (tenant "playground"): anymcp.chat's own demo app, the Pop Art Studio ----
// Visitors get a session here (POST /api/playground/session, no sign-up) and an agent on a Sprite in our own Sprites 2 org
// (SPRITES2_TOKEN), with their own Claude: its sign-in becomes a connector in our org that only their Sprite (its label) may use.
// Free sessions' Sprites go after an hour (the tick, and each new session).
// Free sessions: on the owner's Claude (the PG_CONNECTION connector, for Sprites labelled PG_LABEL), as pgTenant's hosted says
// (how many at once, an hour each, $ in all); the rest wait in the queue, as any hosted app's users do.
// Visitors who don't want to wait use their own Fly and Claude (own: the usual flow, their Sprite on their Fly).
const PG = "playground", PG_AUD = "anymcp-playground", PG_TTL = 3600e3, PG_LABEL = "ak-pg-hosted";
let pgEnv = null; // this request's env (tenantOf and creds have no env of their own)
const pgCreds = () => ({ sprites_api: "https://api.sprites.dev/v1", sprites_token: pgEnv.SPRITES2_TOKEN, beta: true });
const pgTenant = () => ({
  name: "Pop Art Studio", mcpUrl: `${base(pgEnv)}/api/playground/mcp`, mcpName: "canvas", jwksUrl: `${base(pgEnv)}/.well-known/jwks.json`,
  iss: base(pgEnv), aud: PG_AUD, origins: [base(pgEnv)], confirm: [], model: "opus", budgets: { chat: 3 }, studio: true, schedules: false, hosted: { usd: 5, max: 20, hours: 1 }, // studio: the canvas MCP runs on the Sprite (runtime/studio.mjs); opus: the visitor's own Claude, and far better at spatial work
  instructions: "You are the art director of a pop-art studio: the user's photo becomes a black halftone print over bold flat colour patches, like 1960s pop-art screen prints and comic books. Be opinionated: make something people want to save and share. Look first (get_art: the photo, the print, and a guide with a line every 0.1 for placing shapes). Then work in steps, one tool each, so the user sees the print come together: crop_photo: crop tight to the face or subject (a square, filling the frame), contrast 1.4-2 so the shadows go solid and the highlights go clean; then remove_background if needed (below); then add_colours: 3-6 patches of loud, clashing flat colour: one over the face and neck, hair, lips, maybe eyelids or clothes, a block or ellipse behind the head. Patches are loose polygons, slightly off the features like a misregistered screen print, never fussy outlines. The paper is the background: when the photo's background is busy or distracting (a room, a crowd, clutter), remove_background with keep around the subject (head, hair, neck, shoulders, 16-40 points, loose like a hand-cut stencil) so only the person is printed; a patch with clean: true hides anything else that distracts (a stray hand, a logo); a border makes the cut-out a sticker. To fix one patch, edit_patch. For a four-panel grid, make_grid with 4 panels, each recolouring everything (paper and every patch) in a different clashing palette. add_caption for a burst (POW!, WOW!, a short line in the person's spirit) only when it adds to it; add_stickers for a few emoji stickers (a rainbow, a sun, hearts, sparkles: picked to suit the subject, off the face). Keep the bottom-right corner clear of both: the anymcp.chat mark goes there when the user saves. When the user attached several photos (up to 8, get_art shows them numbered), decide: one print of the best (crop_photo's photo), or a collage (make_collage): cut-outs of them, or several of one, at different places, sizes and angles, overlapping like a hand-made collage, each with its own crop, keep, border and patches, over the paper and background patches. A single photo can make a collage too. add_motion, picked to suit the print: a ready-made motion (flicker, best with a grid's palettes; wobble, a misregistered screen; pulse, the dots breathing) and its speed, or an animation you choreograph yourself, keyframe by keyframe with easing, like CSS @keyframes: any cut-out, patch, sticker, the caption or the paper can move, turn, grow, change colour, appear and disappear, in turn (sunglasses drop onto a face with a bounce, then a DEAL WITH IT burst pops in, a hold, loop). One idea, one main move. You see it as a filmstrip; Save then makes a looping GIF. Each step returns the print and the guide. After a pass, critique: at least 3 rounds, each a different lens and a score out of 10; act on each in full (every failing thing, each fix checked in the print it returns, again or undo until it lands), and start_over when it's beyond saving. When the user attaches photos in the chat, upload_photo loads them into the studio (a new set, its style starting over; add: true joins them to the current photos): it is the only way a photo gets there. If there's no photo yet, ask them to attach one in the chat, or offer to make one up: paint_photo paints a base in greys from their idea (a face, a pet, an object), then the usual steps. When they want a link to share, share_link: it appears under the print on the page (you don't get the URL). Saving to Photos is the page's Save image button (it needs their tap). Keep replies to a sentence or two.",
});
// ---- an app's own Claude (anymcp.json hosted, POST /api/hosted): its places and queue ----
// Where a user stands in their app's queue: ahead (live entries who joined first; everyone, if they aren't in it) and go (a
// place is free for them). join: add or keep them (each check-in: the bar's retries, the studio page's); without it, only read.
// Admission (POST /api/enable) takes the place and leaves the queue in one batch, so two users can't both take the last one
// (service/tla/PlaygroundQueue.tla). A place past the app's hours doesn't count; the tick removes it with its agent.
const SEEN = 90e3; // a waiting page gone this long loses its place (a background tab checks in less often)
const cutoff = (t) => (t.hosted?.hours ? now() - t.hosted.hours * 3600e3 : 0);
async function slotQueue(env, t, tenant, k, join) {
  const at = now(), DB = env.DB;
  await DB.batch([DB.prepare("DELETE FROM queue WHERE tenant = ? AND seen < ?").bind(tenant, at - SEEN),
    ...(join ? [DB.prepare("INSERT INTO queue (key, tenant, joined, seen) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET seen = excluded.seen").bind(k, tenant, at, at)] : [])]);
  const r = await DB.prepare(`SELECT (SELECT COUNT(*) FROM slots WHERE tenant = ?2 AND at >= ?3) AS used, (SELECT COUNT(*) FROM queue WHERE tenant = ?2) AS waiting,
    (SELECT COUNT(*) FROM queue q, queue me WHERE me.key = ?1 AND q.tenant = ?2 AND (q.joined < me.joined OR (q.joined = me.joined AND q.key < me.key))) AS ahead, (SELECT COUNT(*) FROM queue WHERE key = ?1) AS mine`).bind(k, tenant, cutoff(t)).first();
  const ahead = r.mine ? r.ahead : r.waiting;
  return { ahead, go: ahead < (t.hosted.max ?? 1e9) - r.used };
}
// The app's registration: its Sprites 2 org token and the Claude connector there holding its API key, for Sprites labelled APP_LABEL.
const APP_LABEL = "anymcp-hosted", appKeys = new Map(); // tenant -> { at, v }, 1 min per isolate
async function appKey(tenant) {
  const hit = appKeys.get(tenant);
  if (hit && now() - hit.at < 60e3) return hit.v;
  const v = await get(pgEnv, "flows", `hosted:${tenant}`);
  appKeys.set(tenant, { at: now(), v });
  return v;
}
async function appCreds(tenant) {
  const r = await appKey(tenant);
  if (!r) throw Object.assign(new Error("The app's Claude for agents is off."), { status: 404 });
  return { sprites_api: "https://api.sprites.dev/v1", sprites_token: r.token, beta: true };
}
// POST /api/hosted?tenant=<host>, the app's server with its push key (as /api/notify; no sub needed): { spritesToken, anthropicKey }
// turns it on (again: a new key replaces the old one in place), { off: true } removes the key (its users' agents stop answering).
async function hostedApi(req, env, t, tenant) {
  if (req.method !== "POST") return send(405, { error: "Use POST." });
  if (!t.hosted) return send(403, { error: "Add hosted: { usd } to your anymcp.json first." });
  if (!t.pushJwksUrl) return send(403, { error: "This app has no pushJwksUrl in its anymcp.json." });
  if (!(await pushClaims(req, t))) return send(401, { error: "unauthorized: sign a JWT with iss (your origin), aud and exp within 10 minutes" });
  await init(env.DB);
  const b = await body(req), old = await get(env, "flows", `hosted:${tenant}`);
  appKeys.delete(tenant);
  if (b.off) {
    if (old) await sprites({ sprites_api: "https://api.sprites.dev/v1", sprites_token: old.token, beta: true }).removeConnection(old.connection).catch((e) => console.error("hosted off:", tenant, e.message));
    await put(env, "flows", `hosted:${tenant}`, null);
    return send(200, { ok: true });
  }
  if (typeof b.spritesToken !== "string" || typeof b.anthropicKey !== "string" || !/^sk-ant-api/.test(b.anthropicKey)) return send(400, { error: "spritesToken (a Sprites 2 org token) and anthropicKey (sk-ant-api…) are required" });
  const k = await fetch("https://api.anthropic.com/v1/models", { headers: { "x-api-key": b.anthropicKey, "anthropic-version": "2023-06-01" } });
  if (!k.ok) return send(400, { error: `Anthropic didn't accept that key (${k.status}).` });
  const s = sprites({ sprites_api: "https://api.sprites.dev/v1", sprites_token: b.spritesToken, beta: true });
  try {
    await s.list(prefix(tenant));
    let connection = old?.token === b.spritesToken ? old.connection : null;
    if (connection) await s.setToken(connection, b.anthropicKey).catch((e) => (e.status === 404 ? (connection = null) : Promise.reject(e)));
    if (!connection) {
      connection = (await s.createConnection({ name: `anthropic-${APP_LABEL}`, base_api_url: "https://api.anthropic.com", access_token: b.anthropicKey, auth_method: "header", auth_header_prefix: "Bearer" })).id;
      await s.setLabels(connection, [APP_LABEL]);
    }
    await put(env, "flows", `hosted:${tenant}`, { token: b.spritesToken, connection });
    return send(200, { ok: true, label: APP_LABEL });
  } catch (e) {
    return send(400, { error: `Sprites didn't accept that token: ${e.message}` });
  }
}
// The tick: agents past their app's hours go (the playground's go in pgSweep).
async function hostedSweep(env) {
  const { results } = await env.DB.prepare("SELECT key, tenant, at FROM slots WHERE tenant != ?").bind(PG).all();
  for (const r of results) {
    const t = await tenantOf(r.tenant);
    if (t?.hosted && (!t.hosted.hours || r.at >= cutoff(t))) continue; // within its session (none end without hours)
    const agent = await get(env, "agents", r.key);
    if (t?.hosted?.hours && agent?.hosted) await act(env, r.key, agent, "delete", true).catch((e) => console.error("hosted sweep:", r.key, e.message));
    else if (!agent?.hosted) await env.DB.prepare("DELETE FROM slots WHERE key = ?").bind(r.key).run(); // its agent is gone
  }
}
// Egress: the runtime's download (this deploy), and Claude (the model goes through the gateway).
const pgRules = (env) => [new URL(base(env)).host, "api.sprites.dev", "*.anthropic.com", "claude.ai", "*.claude.ai", "claude.com", "*.claude.com"].map((domain) => ({ domain, action: "allow" }));
async function pgSweep(env) {
  const s = sprites(pgCreds()), all = await s.list("ak-pg-");
  const { results } = await env.DB.prepare("SELECT key, data FROM agents WHERE key LIKE 'playground:%'").all();
  const agents = await Promise.all(results.map(async (r) => ({ key: r.key, sprite: (await open(env, r.data)).sprite })));
  const age = (x) => now() - (x.created_at_ms ?? Date.parse(x.created_at));
  const old = all.filter((x) => age(x) > PG_TTL);
  for (const x of old) await s.remove(x.name).catch((e) => console.error("playground sweep:", x.name, e.message));
  const live = new Set(all.filter((x) => !old.includes(x)).map((x) => x.name));
  for (const c of await s.connections()) { // an older session's own Claude sign-in (anthropic-ak-pg-<8 hex>), never the shared one
    const n = /^anthropic-(ak-pg-[0-9a-f]{8})$/.exec(c.provider_account_name ?? "")?.[1];
    if (n && !live.has(n)) await s.removeConnection(c.id).catch(() => {});
  }
  for (const a of agents) if (a.sprite?.startsWith("ak-pg-") && !live.has(a.sprite)) await put(env, "agents", a.key, null); // not an agent on the visitor's own Fly
  await env.DB.prepare("DELETE FROM slots WHERE tenant = ? AND at < ?").bind(PG, now() - PG_TTL).run();
  await env.DB.prepare("DELETE FROM flows WHERE (key LIKE 'canvas:%' OR key LIKE 'art:%') AND lock < ?").bind(now() - PG_TTL - 3600e3).run(); // lock: its last write
}
// The studio (the visitor's photos and the agent's style, and every print the agent sees) lives on the visitor's own Sprite:
// runtime/studio.mjs, the agent's canvas MCP there. Here only shared prints: piece:<id>, the page's finished JPEG (and piece-gif:<id>, a moving print's loop), public at
// /p/<id> until its delete key (kept by the sharer's browser) removes it.
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function bigBody(req, max) {
  const s = await req.text();
  if (s.length > max) throw Object.assign(new Error("That image is too large."), { code: 413 });
  return JSON.parse(s || "{}");
}
const B64 = /^[A-Za-z0-9+/]+=*$/, esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
// A shared print's page: the image, with Open Graph and Twitter tags so the link previews as the art.
async function piecePage(env, id) {
  const p = /^[0-9a-f]{16}$/.test(id) && (await get(env, "flows", `piece:${id}`));
  if (!p) return new Response("Not found", { status: 404, headers: { "content-type": "text/plain" } });
  const img = esc(`${base(env)}/api/playground/piece/${id}.jpg`), url = esc(`${base(env)}/p/${id}`), t = "Pop art made with Claude", d = "A photo as a pop-art print, art-directed by Claude in the Pop Art Studio on anymcp.chat. Make yours.";
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="/favicon.svg" type="image/svg+xml">
<title>${t} · anymcp.chat</title><meta name="description" content="${d}"><meta name="robots" content="noindex">
<meta property="og:type" content="website"><meta property="og:url" content="${url}"><meta property="og:title" content="${t}"><meta property="og:description" content="${d}"><meta property="og:image" content="${img}"><meta property="og:image:width" content="1080"><meta property="og:image:height" content="1080">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${t}"><meta name="twitter:description" content="${d}"><meta name="twitter:image" content="${img}">
<style>body{margin:0;font:16px/1.6 Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#17171c;background:#fff}main{max-width:640px;margin:0 auto;padding:24px}img{display:block;width:100%;height:auto;border-radius:10px;border:1px solid #e7e5e1;-webkit-touch-callout:none;-webkit-user-select:none;user-select:none}h1{font-size:24px;letter-spacing:-.02em;margin:8px 0 16px}.row{display:flex;flex-wrap:wrap;gap:12px;margin-top:20px}a.go,button.go{font:inherit;font-weight:600;padding:10px 18px;border-radius:999px;border:1px solid #17171c;background:#17171c;color:#fff;text-decoration:none;min-height:44px;box-sizing:border-box;cursor:pointer}button.go{background:#fff;color:#b3261e;border-color:#b3261e}button.go.save{background:#17171c;color:#fff;border-color:#17171c}a.go:focus-visible,button.go:focus-visible{outline:2px solid #3d93ff;outline-offset:3px}.back{display:inline-block;padding:10px 0;margin:-10px 0 6px;color:#55555e;font-size:14px;text-decoration:none}.back:hover{color:#17171c}</style></head>
<body><main><a class="back" href="/studio">← Pop Art Studio</a><picture>${p.gif ? `<source srcset="${esc(`${base(env)}/api/playground/piece/${id}.gif`)}" type="image/gif" media="(prefers-reduced-motion: no-preference)">` : ""}<img src="${img}" width="1080" height="1080" draggable="false" alt="A pop-art halftone print of a photo, with flat colour patches"></picture><div class="row"><a class="go" href="/studio">Make your own</a></div></main>
<script type="module">import{mark}from"/runtime/canvas.mjs";const img=document.querySelector("main img");img.oncontextmenu=(e)=>e.preventDefault();
const h=/^#k=([0-9a-f]{32})$/.exec(location.hash);if(h){localStorage.setItem("anymcp:pieces",JSON.stringify([{id:"${id}",key:h[1],at:Date.now()},...JSON.parse(localStorage.getItem("anymcp:pieces")||"[]").filter((p)=>p.id!=="${id}")]));history.replaceState(null,"",location.pathname)}
const k=JSON.parse(localStorage.getItem("anymcp:pieces")||"[]").find((p)=>p.id==="${id}");if(k){const s=Object.assign(document.createElement("button"),{className:"go save",type:"button",textContent:"Save image"});document.querySelector("a.go").replaceWith(s);
${p.mgif ? `const mg=fetch("${esc(`${base(env)}/api/playground/piece/${id}-mark.gif`)}").then((r)=>r.ok?r.blob():null).catch(()=>null);s.textContent="Save GIF";` : ""}
s.onclick=async()=>{${p.mgif ? `const g=await mg;if(g){const f=new File([g],"pop-art-anymcp.gif",{type:"image/gif"});if(matchMedia("(pointer: coarse)").matches&&navigator.canShare?.({files:[f]}))return navigator.share({files:[f]}).catch(()=>{});const a=Object.assign(document.createElement("a"),{href:URL.createObjectURL(f),download:f.name});return a.click()}` : ""}const im=new Image();im.src="${img}";await im.decode();const c=Object.assign(document.createElement("canvas"),{width:1080,height:1080}),x=c.getContext("2d");x.drawImage(im,0,0,1080,1080),mark(x);const f=new File([await new Promise((ok)=>c.toBlob(ok,"image/png"))],"pop-art-anymcp.png",{type:"image/png"});
if(matchMedia("(pointer: coarse)").matches&&navigator.canShare?.({files:[f]}))return navigator.share({files:[f]}).catch(()=>{});const a=Object.assign(document.createElement("a"),{href:URL.createObjectURL(f),download:f.name});a.click()};
const b=Object.assign(document.createElement("button"),{className:"go",type:"button",textContent:"Delete this print"});b.onclick=async()=>{if(!confirm("Delete this print? Its link stops working."))return;const r=await fetch("/api/playground/piece/${id}",{method:"DELETE",headers:{"x-delete-key":k.key}});if(r.ok){localStorage.setItem("anymcp:pieces",JSON.stringify(JSON.parse(localStorage.getItem("anymcp:pieces")||"[]").filter((p)=>p.id!=="${id}")));location.href="/studio"}else alert("Couldn't delete it. Try again.")};document.querySelector(".row").append(b)}</script>
</body></html>`, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}
// The bar's session at /api/playground/session, the page's shares at /share and /piece/<id>.
async function playground(req, env, waitUntil) {
  const path = new URL(req.url).pathname, piece = /^\/api\/playground\/piece\/([0-9a-f]{16})(\.jpg|\.gif|-mark\.gif)?$/.exec(path);
  if (piece && piece[2] && req.method === "GET") { // public: anyone with the link
    const gif = piece[2] !== ".jpg", p = await get(env, "flows", `${{ ".gif": "piece-gif", "-mark.gif": "piece-mgif" }[piece[2]] ?? "piece"}:${piece[1]}`);
    return p ? new Response(unb64(gif ? p.gif : p.jpeg), { headers: { "content-type": gif ? "image/gif" : "image/jpeg", "cache-control": "public, max-age=300" } }) : send(404, { error: "not found" });
  }
  if (piece && req.method === "DELETE") { // the delete key, from the sharer's browser
    const p = await get(env, "flows", `piece:${piece[1]}`), k = req.headers.get("x-delete-key") ?? "";
    if (!p || k.length !== 32 || k !== p.key) return send(404, { error: "not found" });
    await put(env, "flows", `piece:${piece[1]}`, null), await put(env, "flows", `piece-gif:${piece[1]}`, null), await put(env, "flows", `piece-mgif:${piece[1]}`, null);
    return send(200, { ok: true });
  }
  if (!env.SPRITES2_TOKEN || !env.SIGN_KEY) return send(503, { error: "The studio isn't set up here." });
  await init(env.DB);
  if (/^\/api\/playground\/piece\/[0-9a-f]{16}\/email$/.test(path) && req.method === "POST") { // the private link to the sharer's inbox; the delete key is the proof
    const id = path.split("/")[4], p = await get(env, "flows", `piece:${id}`), k = req.headers.get("x-delete-key") ?? "", to = String((await body(req)).email ?? "").trim();
    if (!p || k.length !== 32 || k !== p.key) return send(404, { error: "not found" });
    if (to.length > 254 || !/^[^\s@<>",]+@[^\s@<>",]+\.[a-z]{2,}$/i.test(to)) return send(400, { error: "That email address doesn't look right." });
    if (!env.RESEND_API_KEY) return send(503, { error: "Email isn't set up here." });
    if ((await limited(env, `mail:${req.headers.get("cf-connecting-ip") ?? "unknown"}`, 10)) || (await limited(env, `mailto:${to.toLowerCase()}`, 5))) return send(429, { error: "Too many emails in the last hour. Try again later." });
    const pub = `${base(env)}/p/${id}`, own = `${pub}#k=${k}`;
    const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" }, body: JSON.stringify({
      from: "Pop Art Studio <notify@anymcp.chat>", to: [to], subject: "Your pop-art print on anymcp.chat",
      text: `Your print: ${pub}\nShare that link with anyone.\n\nYour private owner link (don't forward it: anyone with it can delete the print):\n${own}\nOpen it in any browser to save or delete the print there.\n\nanymcp.chat`,
      html: `<p>Your print: <a href="${esc(pub)}">${esc(pub.replace(/^https:\/\//, ""))}</a><br>Share that link with anyone.</p><p><b>Your private owner link</b> (don't forward it: anyone with it can delete the print):<br><a href="${esc(own)}">Open as the owner</a><br>Open it in any browser to save or delete the print there.</p><p>anymcp.chat</p>`,
    }) });
    if (!r.ok) return console.error("piece email:", r.status, await r.text()), send(502, { error: "Couldn't send the email. Try again." });
    return send(200, { ok: true });
  }
  if (path === "/api/playground/session") {
    if (req.method !== "POST") return send(405, { error: "Use POST." });
    // A visitor whose agent is on their own Fly and Claude keeps their ID until they turn it off: a year, renewed on each visit.
    const old = (req.headers.get("authorization") ?? "").replace(/^Bearer /i, ""), was = old && (await verify(pgTenant(), old));
    if (was) { const mine = await get(env, "agents", `${PG}:${was.sub}`); return send(200, { token: mine?.sprite && !mine.hosted ? await signed(env, null, { iss: base(env), aud: PG_AUD, sub: was.sub, email: was.email }, 365 * DAY / 1000) : old }); }
    if (await limited(env, `session:${req.headers.get("cf-connecting-ip") ?? "unknown"}`, 60)) return send(429, { error: "Too many tries from this network in the last hour. Try again later." });
    waitUntil?.(pgSweep(env).catch((e) => console.error("playground sweep:", e.message)));
    const sub = `pg-${hex(8)}`; // a day and an hour: a free session (an hour) fits, and an agent on the visitor's own Fly keeps its page a day
    return send(200, { token: await signed(env, null, { iss: base(env), aud: PG_AUD, sub, email: `${sub}@playground.anymcp.chat` }, DAY / 1000 + 3600) });
  }
  const c = await verify(pgTenant(), (req.headers.get("authorization") ?? "").replace(/^Bearer /i, ""));
  if (!c) return send(401, { error: "unauthorized" });
  if (path === "/api/playground/queue" && req.method === "POST") return send(200, await slotQueue(env, pgTenant(), PG, `${PG}:${c.sub}`, true)); // the waiting page, every few seconds
  if (path === "/api/playground/share" && req.method === "POST") {
    if (await limited(env, `share:${req.headers.get("cf-connecting-ip") ?? "unknown"}`)) return send(429, { error: "Too many shares from this network in the last hour. Try again later." });
    const b = await bigBody(req, 4e6); // a row holds about 2 MB: the JPEG up to 1.4e6, a moving print's GIF and its copy with our mark (a row each) up to 1.2e6
    if (typeof b.jpeg !== "string" || b.jpeg.length > 1.4e6 || !B64.test(b.jpeg) || !b.jpeg.startsWith("/9j/")) return send(400, { error: "A JPEG, please." });
    const isGif = (x) => typeof x === "string" && x.length <= 1.2e6 && B64.test(x) && x.startsWith("R0lGOD") ? x : null;
    const gif = isGif(b.gif), marked = gif && isGif(b.marked), id = hex(8), k = hex(16);
    if (gif) await put(env, "flows", `piece-gif:${id}`, { gif });
    if (marked) await put(env, "flows", `piece-mgif:${id}`, { gif: marked }); // the sharer's Save on /p/<id>
    await put(env, "flows", `piece:${id}`, { jpeg: b.jpeg, key: k, sub: c.sub, at: now(), gif: !!gif, ...(marked && { mgif: true }) });
    return send(200, { id, key: k, url: `${base(env)}/p/${id}` });
  }
  return send(404, { error: "not found" });
}

// ---- http ----
const send = (code, body, headers = {}) => new Response(JSON.stringify(body), { status: code, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });
async function body(req) {
  const s = await req.text();
  if (s.length > 1e4) throw Object.assign(new Error("too large"), { code: 413 });
  return s ? JSON.parse(s) : {};
}

async function handle(req, env, cors, waitUntil) {
  const u = new URL(req.url);
  waitUntil?.(expireDrafts(env).catch((e) => console.error("expire:", e.message)));
  const tenant = u.searchParams.get("tenant");
  const t = await tenantOf(tenant);
  if (!t) return send(404, { error: "unknown tenant: no valid https://<host>/.well-known/anymcp.json" });
  const origin = req.headers.get("origin");
  if (origin && t.origins.includes(origin))
    Object.assign(cors, { "access-control-allow-origin": origin, vary: "origin", "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "GET, POST" });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (u.pathname === "/api/notify") return notify(req, env, t, tenant);
  if (u.pathname === "/api/hosted") return hostedApi(req, env, t, tenant);
  if (u.pathname === "/api/due") return due(req, env, tenant, waitUntil);
  if (u.pathname === "/api/telegram") return telegram(req, env, t, tenant);
  if (u.pathname === "/api/agent-message") return agentMessage(req, env, t, tenant);
  if (u.pathname === "/api/agent-message/reachable") return reachable(req, env, t, tenant);
  if (u.pathname === "/api/agent-message/user") return userApi(req, env, t, tenant);
  const claims = await verify(t, (req.headers.get("authorization") ?? "").replace(/^Bearer /i, ""));
  if (!claims) return send(401, { error: "unauthorized" }, cors);
  await init(env.DB);
  const k = `${tenant}:${claims.sub}`;
  const row = await get(env, "agents", k);
  const agent = row?.sprite ? row : null; // a row without a Sprite only holds agent messages (phase 1b)
  const path = u.pathname;

  if (req.method === "GET" && path === "/api/agent") {
    // hosted: Turn on runs on the app's own Claude (no Fly or Claude sign-in), up to $usd (renewing every `days`)
    const hosted = t.hosted && tenant !== PG && (await appKey(tenant)) ? { ...t.hosted, name: t.name } : null;
    let flow = await get(env, "flows", k);
    // Waiting for the provider's handoff, then the user's OK (POST /api/confirm): nothing to advance, but they expire.
    const waiting = (f) => f?.step === "ak" || f?.step === "confirm";
    if (waiting(flow) && now() > flow.codeExpires && (await lock(env, k)))
      try {
        flow = await get(env, "flows", k); // a handoff may have just taken it
        if (waiting(flow) && now() > flow.codeExpires)
          await put(env, "flows", k, to(flow, "error", "", flow.step === "ak" ? `The ${flow.provider} link expired before you turned it on there.` : `${flow.provider}'s setup waited too long for your OK. Start again.`));
      } finally {
        await unlock(env, k);
      }
    if (agent) {
      // Signing in to Fly again after Fly stopped accepting the agent's own sign-in (POST /api/enable { fly: true }).
      if (flow?.reconnect && flow.step !== "error" && (await lock(env, k)))
        try {
          flow = await get(env, "flows", k); // again under the lock: a Cancel may have dropped it since (CancelSetup.tla)
          if (flow?.reconnect && flow.step !== "error") {
            const done = await advance(env, flow, t)
              .then(async (d) => d && (await sprites(flow.creds).get(agent.sprite).catch((e) => Promise.reject(e.status === 404 ? new Error("That Fly account doesn't have your agent. Sign in with the account you turned it on with.") : e)), true))
              .catch((e) => void to(flow, "error", "", e.message));
            if (done) await put(env, "agents", k, Object.assign(agent, { assertion: flow.assertion })), (flow = null);
            await put(env, "flows", k, flow);
          }
        } finally {
          await unlock(env, k);
        }
      // Each page load quietly brings the agent up to date.
      waitUntil((async () => {
        const s = sprites(await creds(agent));
        await s.exec(agent.sprite, instructionsCmd(t), { timeoutMs: 30e3 }).catch((e) => console.error("instructions:", e.message));
        await s.exec(agent.sprite, autoUpdate(env, t, agent, env.TICK_SECRET && { api: `${base(env)}/api/due?tenant=${encodeURIComponent(tenant)}`, key: await dueKey(env, k) }), { timeoutMs: 60e3 });
      })().catch((e) => console.error("auto-update:", e.message)));
      if (agent.msgs && handles(t, agent)) waitUntil(drainInbox(env, agent).catch((e) => console.error("inbox:", e.message)));
      return send(200, { agent: { url: agent.url, ...(await status(agent)), ...(agent.source === "ak" && { ak: true }), push: !!agent.push, ...(t.pushAuto?.length && { pushAuto: !!(agent.push && agent.pushAuto) }), unread: agent.unread ?? 0,
        ...(t.agentMessages && { messages: { on: !!agent.msgs, agent: handles(t, agent), ...(t.messageGate && { gated: true }), ...(agent.msgs && { address: agent.msg?.addr }), peers: Object.values(agent.peers ?? {}).map((p) => ({ name: p.name, addr: p.addr, level: p.level ?? "request" })) } }),
        ...(t.telegram && { telegram: { bot: agent.telegram ? agent.tgBot ?? "" : null, ...(t.telegramConnect && { connect: t.telegramConnect }) } }),
        ...(!t.agentMessages && t.messageNudge && { messages: { on: false, nudge: true, agent: handles(t, agent), act: !!agent.actNudge } }) }, flow: flowView(flow), setup: t.setup?.name, ...(hosted && { hosted }) }, cors);
    }
    if (waiting(flow)) return send(200, { agent: null, flow: flowView(flow), setup: t.setup?.name, ...(hosted && { hosted }) }, cors);
    // Waiting for the Claude code: just wait. A short exec keeps the Sprite (and the sign-in on it) awake, without the lock.
    if (flow?.step === "claude" && flow.loginUrl) {
      waitUntil(api(flow).then((s) => s.exec(flow.sprite, "true", { timeoutMs: 30e3 })).catch((e) => console.error("keep awake:", e.message)));
      return send(200, { agent: null, flow: flowView(flow), setup: t.setup?.name, ...(hosted && { hosted }) }, cors);
    }
    if (flow && flow.step !== "error" && (await lock(env, k))) {
      try {
        // Read again under the lock: a Cancel may have dropped it since, and advancing our old copy would bring it back (CancelSetup.tla)
        if (!(flow = await get(env, "flows", k)) || flow.step === "error") return send(200, { agent: null, flow: flowView(flow), setup: t.setup?.name, ...(hosted && { hosted }) }, cors);
        const done = await advance(env, flow, t).catch((e) => void to(flow, "error", "", e.message));
        if (done === "done") {
          const { tenant, sub, email, sprite, url, connection, gateway, claude, source, assertion, fly, hosted } = flow;
          // Agent messages the user had on without a hosted agent carry over: same address, levels and inbox.
          let a = { ...(row && { msgs: row.msgs, agentMsgs: row.agentMsgs, msg: row.msg, name: row.name, peers: row.peers, recv: row.recv, sent: row.sent }), tenant, sub, email, sprite, url, connection, gateway, claude, source, assertion, fly, ...(hosted && { hosted }), createdAt: new Date().toISOString() };
          if (a.msgs) a = await setMessages(env, t, tenant, a, true, claims).catch(() => ({ ...a, msgs: false }));
          await put(env, "agents", k, a);
          await put(env, "flows", k, null);
          return send(200, { agent: { url, status: "running", ...(source === "ak" && { ak: true }) }, flow: null, setup: t.setup?.name, ...(hosted && { hosted }) }, cors);
        }
        await put(env, "flows", k, flow);
      } finally {
        await unlock(env, k);
      }
    }
    return send(200, { agent: null, flow: flowView(flow), setup: t.setup?.name, ...(hosted && { hosted }) }, cors);
  }
  if (req.method === "POST" && path === "/api/enable") {
    // fly: sign in to Fly again (maybe another account). claude: sign in to Claude again instead of reusing the connector.
    // ak: use the user's setup at the app's setup provider (their Claude, maybe their Fly) instead of signing in.
    const { mcpToken: given, fly: newFly, claude: newClaude, ak, own, email: flyEmail } = await body(req);
    if (ak && !t.setup) return send(400, { error: "This app has no setup provider." }, cors);
    const update = !!ak && agent?.source === "ak"; // switch the Claude of an agent the provider set up
    const reconnect = !!newFly && !ak && !!agent && agent.source !== "ak"; // Fly stopped accepting the agent's own sign-in
    if (agent && !update && !reconnect) return send(409, { error: "the agent is already on" }, cors);
    const running = await get(env, "flows", k);
    const switching = ak || (newFly && running?.step === "ak") || (newClaude && running?.reused);
    if (running && running.step !== "error" && !switching) return send(200, { flow: flowView(running) }, cors);
    const mcpToken = typeof given === "string" && given ? given : running?.mcpToken; // a retry after a reload reuses it
    if (!mcpToken && !update && !reconnect) return send(400, { error: "mcpToken is required" }, cors);
    if (!claims.email) return send(400, { error: "the session has no email" }, cors);
    if (!(await lock(env, k))) return send(409, { error: "busy, try again in a moment" }, cors); // before the limit: the bar retries "busy"
    try {
      // On the app's own Claude (hosted, the playground's free sessions too): no Fly or Claude sign-in, once its queue lets them in.
      // Each try is a check-in (the bar retries every 5 s while waiting), so the queue comes before the setup limit; a retry keeps its place and Sprite.
      const h = t.hosted && !own && !newFly && !newClaude && (tenant === PG || !!(await appKey(tenant))), ip = req.headers.get("cf-connecting-ip") ?? "unknown", max = t.hosted?.max ?? 1e9;
      const full = tenant === PG ? "The free sessions are full" : `${t.name}'s agents are all in use`;
      if (h && !running?.hosted && t.hosted.max) {
        const q = await slotQueue(env, t, tenant, k, true);
        if (!q.go) return send(409, { error: `${full}: ${q.ahead ? `${q.ahead} ahead of you` : "you're next"}.`, queue: q }, cors);
      }
      if (await limited(env, ip)) return send(429, { error: "too many setup attempts from this network in the last hour, try again later" }, cors);
      if (h) {
        if (!running?.hosted) {
          if (tenant === PG && (await env.DB.prepare("SELECT COUNT(*) AS n FROM slots WHERE tenant = ? AND ip = ? AND key != ?").bind(PG, ip, k).first()).n >= 2) return send(429, { error: "This network already has 2 free sessions. Use your own Claude, or try again when one ends." }, cors);
          // Only while a place is free (its queue entry may have timed out since the read, and another taken it: PlaygroundQueue.tla)
          const [took] = await env.DB.batch([env.DB.prepare("INSERT OR REPLACE INTO slots (key, tenant, at, ip) SELECT ?1, ?2, ?3, ?4 WHERE (SELECT COUNT(*) FROM slots WHERE tenant = ?2 AND key != ?1 AND at >= ?6) < ?5").bind(k, tenant, now(), ip, max, cutoff(t)),
            env.DB.prepare("DELETE FROM queue WHERE key = ?1 AND EXISTS (SELECT 1 FROM slots WHERE key = ?1)").bind(k)]);
          if (!took.meta.changes) return send(409, { error: `${full}. Wait in the queue.`, queue: { ahead: 0, go: false } }, cors);
        }
        const spent = tenant !== PG && (await get(env, "flows", `spent:${k}`)); // what this user's agent spent before they turned it off
        const flow = to({ tenant, sub: claims.sub, email: claims.email, mcpToken, hosted: true, ...(spent && { spent }), sprite: running?.hosted ? running.sprite : tenant === PG ? `ak-pg-${hex(4)}` : spriteName(tenant) }, "sprite", "creating your Sprite");
        await put(env, "flows", k, flow);
        return send(200, { flow: flowView(flow) }, cors);
      }
      // A playground visitor's email is made up (pg-…@playground.anymcp.chat) and Fly's sign-in takes only its own user's: they give theirs.
      const mail = [flyEmail, running?.email, agent?.email].map((e) => String(e ?? "").trim()).find((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && !e.endsWith("@playground.anymcp.chat")); // a retry keeps the one they gave
      const email = tenant !== PG ? claims.email : mail;
      if (!email) return send(400, { error: "Enter the email of your Fly.io account." }, cors);
      if (reconnect) {
        const flow = to({ tenant, sub: claims.sub, email, sprite: agent.sprite, reconnect }, "starting", "getting a Fly code");
        await put(env, "flows", k, flow);
        return send(200, { flow: flowView(flow) }, cors);
      }
      if (ak) {
        // A one-time code, tied to this app user, that the provider hands back with the user's Claude (and maybe Fly).
        const code = hex(24);
        // In the fragment: it stays out of logs, history and Referer headers.
        const flow = to({ tenant, sub: claims.sub, email: claims.email, mcpToken, source: "ak", provider: t.setup.name, sprite: update ? agent.sprite : akName(tenant), update, code, codeExpires: now() + 600e3,
          akUrl: `${t.setup.url}#code=${code}&app=${encodeURIComponent(t.name)}` }, "ak", `waiting for ${t.setup.name}`);
        await put(env, "flows", `code:${code}`, { k });
        await put(env, "flows", k, flow);
        return send(200, { flow: flowView(flow) }, cors);
      }
      const fly = running?.assertion && running.source !== "ak" && (await mint(running.assertion).catch(() => null));
      // A failed setup keeps its Fly sign-in and Sprite: retry from the Sprite step without asking for Fly again.
      if (fly && !newFly) {
        const sprite = running.sprite.startsWith(prefix(tenant)) && !running.sprite.includes("--") ? running.sprite : spriteName(tenant); // older names: move to the new form
        const flow = to({ ...running, sprite, mcpToken, creds: null, loginUrl: null, reused: false, newClaude: !!newClaude }, "sprite", "setting up your Sprite");
        await put(env, "flows", k, flow);
        return send(200, { flow: flowView(flow) }, cors);
      }
      if (fly) await sprites(fly).remove(running.sprite).catch(() => {}); // leaving that Fly account: don't leave its Sprite behind
      const flow = to({ tenant, sub: claims.sub, email, mcpToken, newClaude: !!newClaude, sprite: spriteName(tenant) }, "starting", "getting a Fly code");
      await put(env, "flows", k, flow);
      return send(200, { flow: flowView(flow) }, cors);
    } finally {
      await unlock(env, k);
    }
  }
  if (req.method === "POST" && path === "/api/claude") {
    const { code, renew } = await body(req); // renew: "Get a new link" instead of a code
    if (!renew && (typeof code !== "string" || !code.trim())) return send(400, { error: "code is required" }, cors);
    // The bar's 3 s poll holds the lock for a few seconds while it checks the Sprite: wait for it rather than answer "busy".
    let got = false;
    for (let i = 0; i < 40 && !(got = await lock(env, k)); i++) await new Promise((r) => setTimeout(r, 500));
    if (!got) return send(409, { error: "busy, try again in a moment" }, cors);
    const flow = await get(env, "flows", k); // read after the lock: the poll may have just changed it
    if (flow?.step !== "claude" || !flow.loginUrl) {
      await unlock(env, k);
      return send(409, { error: "no Claude sign-in is waiting" }, cors);
    }
    try {
      if (renew) {
        await claudeLoginStart(await api(flow), flow.sprite);
        flow.loginUrl = null;
        to(flow, "claude", "starting a new Claude sign-in");
      } else {
        await claudeLoginSubmit(await api(flow), flow.sprite, code, flow.creds);
        to(flow, "connector", "signing in to Claude");
      }
    } catch (e) {
      console.error("claude submit:", e.message);
      // Most likely the login on the Sprite is gone: start a new one instead of failing the whole setup.
      await claudeLoginStart(await api(flow), flow.sprite).then(
        () => ((flow.loginUrl = null), to(flow, "claude", "starting a new Claude sign-in", "That code didn't go through, so here's a new Claude link. Sign in again and paste the new code.")),
        () => to(flow, "error", "", e.message),
      );
    } finally {
      await put(env, "flows", k, flow);
      await unlock(env, k);
    }
    return send(200, { flow: flowView(flow) }, cors);
  }
  if (req.method === "POST" && path === "/api/confirm") {
    // ok: true takes the provider's offer; false drops its flow (the agent, if on, keeps its setup).
    const { ok } = await body(req);
    let got = false;
    for (let i = 0; i < 40 && !(got = await lock(env, k)); i++) await new Promise((r) => setTimeout(r, 500));
    if (!got) return send(409, { error: "busy, try again in a moment" }, cors);
    try {
      let flow = await get(env, "flows", k);
      if (!ok) {
        // Cancel while turning on a new agent (own or a provider's setup): its half-made Sprite goes too. A Fly sign-in
        // again or a Claude switch leaves the agent that's on as it was.
        const fresh = flow && !flow.reconnect && !flow.update && !agent;
        if (fresh && flow.sprite && (flow.assertion || flow.fly || flow.hosted || flow.tenant === PG))
          await (await api(flow)).remove(flow.sprite).catch((e) => (e.status === 404 ? null : console.error("cancel setup:", flow.sprite, e.message)));
        if (fresh || flow?.source === "ak" || flow?.reconnect) await put(env, "flows", k, null);
        return send(200, { flow: null }, cors);
      }
      if (flow?.update && !agent) await put(env, "flows", k, (flow = null)); // the agent was turned off meanwhile
      if (flow?.step !== "confirm" || now() > flow.codeExpires) return send(409, { error: "Nothing from the setup is waiting for your OK. Start again." }, cors);
      try {
        flow = await accept(env, k, flow, flow.update ? agent : null, t);
      } catch (e) {
        to(flow, "error", "", `${flow.provider}'s setup didn't go through: ${e.message}`);
      }
      await put(env, "flows", k, flow);
      return send(200, { flow: flowView(flow) }, cors);
    } finally {
      await unlock(env, k);
    }
  }
  if (req.method === "POST" && path === "/api/agent") {
    if (!agent) return send(404, { error: "the agent is off" }, cors);
    const bodyOf = await body(req), { action, on } = bodyOf;
    // push: let the app message this agent (POST /api/notify); pushAuto: let those messages use the app's pushAuto tools
    // without a Yes (only while push is on; push off turns it off); read: the user saw its messages.
    // messages: the user's switch for other agents messaging theirs; peer: their level for one sender ({addr, level}).
    if (action === "messages") {
      if (!t.agentMessages) return send(400, { error: "This app doesn't have agent messages on." }, cors);
      if (t.messageGate) return send(200, { ok: true }, cors); // the app's gate is the consent: the app switches it (its server, action messages)
      await put(env, "agents", k, await setMessages(env, t, tenant, agent, !!on, claims));
      return send(200, { ok: true }, cors);
    }
    // awake: the bar sends a message (or re-attaches to a turn): keep the Sprite up until the turn ends, even if the tab closes.
    // Answered at once, the detach in waitUntil: the tab may close right after sending, and that cancels a pending handler.
    if (action === "awake") return (waitUntil((async () => sprites(await creds(agent)).detach(agent.sprite, WATCH))().catch((e) => console.error("awake:", e.message))), send(200, { ok: true }, cors));
    if (action === "agent") return (await setAgentMsgs(env, k, !!on), send(200, { ok: true }, cors));
    // telegram: the bar's Disconnect (connecting goes through the app's manager bot); the app hears "telegram_off" on its messageWebhook.
    if (action === "telegram") {
      if (!t.telegram || on !== false) return send(400, { error: "Only disconnecting Telegram works here." }, cors);
      const [code, out] = await setTelegram(env, tenant, k, agent, { token: null });
      if (code === 200) waitUntil(hook(env, t, claims.sub, "telegram_off", {}).catch((e) => console.error("messageWebhook:", e.message)));
      return send(code, out, cors);
    }
    if (action === "peer") {
      return (await setPeer(env, k, agent, bodyOf.addr, bodyOf.level)) ? send(200, { ok: true }, cors) : send(400, { error: "unknown agent or level" }, cors);
    }
    // actNudge: Act for me on the app's message nudges (the user's own rules on those turns).
    if (action === "actNudge") return (await put(env, "agents", k, { ...agent, actNudge: !!on }), send(200, { ok: true }, cors));
    if (action === "push" || action === "pushAuto" || action === "read") {
      if (action === "pushAuto" && on && !agent.push) return send(409, { error: "Let the app message your agent first." }, cors);
      await put(env, "agents", k, action === "push" ? { ...agent, push: !!on, ...(!on && { pushAuto: false }) } : action === "pushAuto" ? { ...agent, pushAuto: !!on } : { ...agent, unread: 0 });
      return send(200, { ok: true }, cors);
    }
    return send(200, { ok: true, ...(await act(env, k, agent, action)) }, cors); // left: a Sprite turning off couldn't delete
  }
  return send(404, { error: "not found" }, cors);
}

export async function onRequest({ request, env, waitUntil }) {
  env = { ...env, PUBLIC_URL: env.PUBLIC_URL || new URL(request.url).origin };
  const cors = {};
  pgEnv = env;
  try {
    if (new URL(request.url).pathname.startsWith("/api/playground/")) return await playground(request, env, waitUntil);
    if (new URL(request.url).pathname.startsWith("/p/")) return await piecePage(env, new URL(request.url).pathname.slice(3));
    if (new URL(request.url).pathname === "/api/tick") return await tick(request, env);
    if (new URL(request.url).pathname === "/api/handoff") return request.method === "POST" ? await handoff(request, env) : send(405, { error: "Use POST." });
    return await handle(request, env, cors, waitUntil);
  } catch (e) {
    console.error(request.method, new URL(request.url).pathname, e.message);
    return send(e.code >= 400 && e.code < 600 ? e.code : 500, { error: e.message }, cors);
  }
}
