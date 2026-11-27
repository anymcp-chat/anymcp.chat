// anymcp service (anymcp.chat): turns a SaaS user's agent on and off.
// Enable: Fly code → Sprite → Claude sign-in (connector) → install the runtime. Then the bar talks
// to the Sprite directly. Callers are the SaaS's own pages, with the user's SaaS session JWT.
//
// Env: PORT (8080), DATA_DIR (./data), CLOUD_KEY (64 hex chars: AES-256 key for stored Fly
// assertions), PUBLIC_URL (https://anymcp.chat, where Sprites download the runtime).
import http from "node:http";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { mint, pollClaim, register, sprites } from "./fly.mjs";
import { claudeLoginFinish, claudeLoginStart } from "./claude.mjs";
import { verifier } from "../runtime/jwt.mjs";

const env = process.env;
const PORT = Number(env.PORT) || 8080;
const DATA = env.DATA_DIR ?? "./data";
const BASE = (env.PUBLIC_URL ?? "https://anymcp.chat").replace(/\/$/, "");
const KEY = Buffer.from(env.CLOUD_KEY ?? "", "hex");
if (KEY.length !== 32) throw new Error("CLOUD_KEY must be 64 hex chars");
const TENANTS = JSON.parse(readFileSync(new URL("../tenants.json", import.meta.url), "utf8"));
const verifiers = Object.fromEntries(Object.entries(TENANTS).map(([id, t]) => [id, verifier({ jwksUrl: t.jwksUrl, iss: t.iss, aud: t.aud })]));
const RUNTIME = ["server.mjs", "jwt.mjs"];
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const b64 = (s) => Buffer.from(s).toString("base64");

// ---- store: one JSON file of agents keyed "<tenant>:<sub>"; the Fly assertion is AES-256-GCM sealed ----
mkdirSync(DATA, { recursive: true });
const DB = `${DATA}/agents.json`;
const load = () => (existsSync(DB) ? JSON.parse(readFileSync(DB, "utf8")) : {});
function put(key, agent) {
  const all = load();
  if (agent) all[key] = agent;
  else delete all[key];
  writeFileSync(`${DB}.tmp`, JSON.stringify(all, null, 1), { mode: 0o600 });
  renameSync(`${DB}.tmp`, DB);
}
function seal(s) {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", KEY, iv);
  const enc = Buffer.concat([c.update(s, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString("base64");
}
function open(s) {
  const b = Buffer.from(s, "base64"), d = createDecipheriv("aes-256-gcm", KEY, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
}

// ---- the enable flow (in memory: one machine stays up) ----
const flows = new Map(); // key → { step, detail, error, userCode, verifyUrl, loginUrl, url, ... }
const step = (flow, s, extra = {}) => Object.assign(flow, { step: s, detail: "", error: null }, extra);
const flowView = (f) =>
  f && {
    step: f.step, detail: f.detail, error: f.error, userCode: f.userCode, verifyUrl: f.verifyUrl, loginUrl: f.loginUrl,
    expiresIn: f.step === "fly" ? Math.max(0, Math.round((f.expiresAt - Date.now()) / 1000)) : undefined, // seconds, so client clocks don't matter
  };

async function runFly(flow) {
  try {
    const reg = await register(flow.email);
    const until = Date.now() + (reg.claim.expires_in ?? 600) * 1000;
    step(flow, "fly", { userCode: reg.claim.user_code, verifyUrl: reg.claim.verification_uri_complete ?? reg.claim.verification_uri, expiresAt: until });
    let creds = null;
    while (!creds) {
      if (Date.now() > until) throw new Error("The Fly code expired before it was approved.");
      await new Promise((r) => setTimeout(r, Math.max(5, reg.claim.interval ?? 5) * 1000));
      creds = await pollClaim(reg.claim_token);
    }
    flow.assertion = creds.identity_assertion;
    const api = sprites(creds);
    step(flow, "sprite", { detail: "creating your Sprite" });
    const sprite = await api.create(flow.sprite);
    await api.setPublic(flow.sprite); // the runtime checks every request's JWT itself
    flow.url = sprite.url.replace(/\/$/, "");
    step(flow, "claude", { detail: "starting Claude sign-in" });
    flow.loginUrl = await claudeLoginStart(api, flow.sprite);
    step(flow, "claude"); // the code the user pastes continues in runClaude
  } catch (e) {
    step(flow, "error", { error: e.message });
  }
}

async function runClaude(flow, code) {
  try {
    step(flow, "connector", { detail: "signing in to Claude" });
    const creds = await mint(flow.assertion), api = sprites(creds);
    const connection = await claudeLoginFinish(api, flow.sprite, code, creds);
    flow.loginUrl = null;
    step(flow, "install", { detail: "installing the agent" });
    await api.exec(flow.sprite, install(runtimeEnv(flow, connection)), { timeoutMs: 5 * 60e3 });
    put(flow.key, { tenant: flow.tenant, sub: flow.sub, email: flow.email, sprite: flow.sprite, url: flow.url, connection, assertion: seal(flow.assertion), createdAt: new Date().toISOString() });
    flows.delete(flow.key);
  } catch (e) {
    if (flow.step !== "connector") return step(flow, "error", { error: e.message });
    // Claude's login is single-use: show the error with a fresh link.
    step(flow, "claude", { error: e.message, loginUrl: null });
    mint(flow.assertion).then((c) => claudeLoginStart(sprites(c), flow.sprite)).then((u) => (flow.loginUrl = u), (e2) => step(flow, "error", { error: e2.message }));
  }
}

function runtimeEnv(flow, connection) {
  const t = TENANTS[flow.tenant];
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
    MAX_BUDGET_USD: t.maxBudgetUsd ?? "1",
    INSTRUCTIONS: t.instructions ?? "",
    ANTHROPIC_BASE_URL: `https://api.sprites.dev/v1/gateway/custom_api/${connection}`,
    CLAUDE_CODE_OAUTH_TOKEN: "placeholder", // the connector swaps in the real token
  };
}

// Download the runtime and (re)start the service; with an env, write ~/anymcp.env first.
const download = RUNTIME.map((f) => `curl -fsSL ${shq(`${BASE}/runtime/${f}`)} -o ~/anymcp/app/${f}`).join(" && ");
const health = `for _ in $(seq 30); do curl -sf localhost:8080/health >/dev/null && exit 0; sleep 2; done; echo "the agent did not come up" >&2; exit 1`;
function install(vars) {
  const envFile = Object.entries(vars).map(([k, v]) => `${k}=${shq(v)}`).join("\n") + "\n";
  const run = `#!/usr/bin/env bash\nset -a; . "$HOME/anymcp.env"; set +a\nexport PATH="$HOME/.local/bin:$PATH"\nexec node "$HOME/anymcp/app/server.mjs"\n`;
  return [
    `umask 077; printf %s ${shq(b64(envFile))} | base64 -d > ~/anymcp.env`,
    `mkdir -p ~/anymcp/app && ${download}`,
    `printf %s ${shq(b64(run))} | base64 -d > ~/anymcp-run.sh && chmod 700 ~/anymcp-run.sh`,
    `{ sprite-env services delete anymcp >/dev/null 2>&1 || true; }`,
    `sprite-env services create anymcp --cmd "$HOME/anymcp-run.sh" --http-port 8080 >/dev/null`,
    health,
  ].join(" && ");
}

async function act(key, agent, action) {
  const api = sprites(await mint(open(agent.assertion)));
  if (action === "restart") await api.exec(agent.sprite, `sprite-env services restart anymcp && ${health}`, { timeoutMs: 120e3 });
  else if (action === "update") await api.exec(agent.sprite, `${download} && sprite-env services restart anymcp && ${health}`, { timeoutMs: 120e3 });
  else if (action === "delete") {
    await api.remove(agent.sprite).catch((e) => (e.status === 404 ? null : Promise.reject(e)));
    await api.removeConnection(agent.connection).catch((e) => (e.status === 404 ? null : Promise.reject(e)));
    put(key, null);
  } else throw Object.assign(new Error("unknown action"), { code: 400 });
}

async function status(agent) {
  try {
    return (await sprites(await mint(open(agent.assertion))).get(agent.sprite)).status ?? "unknown";
  } catch (e) {
    return e.status === 404 ? "missing" : e.status === 401 || e.status === 400 ? "reconnect Fly" : "unknown";
  }
}

// ---- http ----
const ipHits = new Map();
function limited(ip) {
  const now = Date.now(), hits = (ipHits.get(ip) ?? []).filter((t) => now - t < 3600e3);
  hits.push(now);
  ipHits.set(ip, hits);
  return hits.length > 5;
}
const send = (res, code, body) => res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(body));
async function body(req) {
  let s = "";
  for await (const c of req) if ((s += c).length > 1e4) throw Object.assign(new Error("too large"), { code: 413 });
  return s ? JSON.parse(s) : {};
}

http
  .createServer(async (req, res) => {
    const u = new URL(req.url, BASE);
    try {
      if (u.pathname === "/health") return send(res, 200, { ok: true });
      const file = u.pathname.match(/^\/runtime\/([a-z]+\.mjs)$/)?.[1];
      if (req.method === "GET" && RUNTIME.includes(file)) {
        return res.writeHead(200, { "content-type": "text/javascript" }).end(readFileSync(new URL(`../runtime/${file}`, import.meta.url)));
      }
      if (req.method === "GET" && u.pathname === "/bar.js") {
        return res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=300" }).end(readFileSync(new URL("../bar/bar.js", import.meta.url)));
      }
      if (!u.pathname.startsWith("/api/")) return send(res, 404, { error: "not found" });

      const tenant = u.searchParams.get("tenant");
      const t = Object.hasOwn(TENANTS, tenant) ? TENANTS[tenant] : null;
      if (!t) return send(res, 404, { error: "unknown tenant" });
      const origin = req.headers.origin;
      if (origin && t.origins.includes(origin)) {
        res.setHeader("access-control-allow-origin", origin);
        res.setHeader("vary", "origin");
        res.setHeader("access-control-allow-headers", "authorization, content-type");
        res.setHeader("access-control-allow-methods", "GET, POST");
      }
      if (req.method === "OPTIONS") return res.writeHead(204).end();
      const claims = await verifiers[tenant]((req.headers.authorization ?? "").replace(/^Bearer /i, ""));
      if (!claims) return send(res, 401, { error: "unauthorized" });
      const key = `${tenant}:${claims.sub}`;
      const agent = load()[key];

      if (req.method === "GET" && u.pathname === "/api/agent") {
        return send(res, 200, { agent: agent && { url: agent.url, status: await status(agent) }, flow: flowView(flows.get(key)) });
      }
      if (req.method === "POST" && u.pathname === "/api/enable") {
        const { mcpToken } = await body(req);
        if (agent) return send(res, 409, { error: "the agent is already on" });
        const running = flows.get(key);
        if (running && running.step !== "error") return send(res, 200, { flow: flowView(running) });
        if (typeof mcpToken !== "string" || !mcpToken) return send(res, 400, { error: "mcpToken is required" });
        if (!claims.email) return send(res, 400, { error: "the session has no email" });
        if (limited(req.headers["fly-client-ip"] ?? req.socket.remoteAddress)) return send(res, 429, { error: "too many attempts, try again later" });
        const flow = { key, tenant, sub: claims.sub, email: claims.email, mcpToken, sprite: `anymcp-${tenant}-${randomBytes(4).toString("hex")}` };
        flows.set(key, step(flow, "starting"));
        runFly(flow);
        return send(res, 200, { flow: flowView(flow) });
      }
      if (req.method === "POST" && u.pathname === "/api/claude") {
        const { code } = await body(req), flow = flows.get(key);
        if (flow?.step !== "claude" || !flow.loginUrl) return send(res, 409, { error: "no Claude sign-in is waiting" });
        if (typeof code !== "string" || !code.trim()) return send(res, 400, { error: "code is required" });
        runClaude(flow, code);
        return send(res, 200, { flow: flowView(flow) });
      }
      if (req.method === "POST" && u.pathname === "/api/agent") {
        if (!agent) return send(res, 404, { error: "the agent is off" });
        await act(key, agent, (await body(req)).action);
        return send(res, 200, { ok: true });
      }
      send(res, 404, { error: "not found" });
    } catch (e) {
      console.error(req.method, u.pathname, e.message);
      if (!res.headersSent) send(res, e.code >= 400 && e.code < 500 ? e.code : 500, { error: e.message });
    }
  })
  .listen(PORT, () => console.log(`anymcp service on :${PORT}`));
