// anymcp runtime: runs on one user's Sprite. Drives Claude Code headless with the
// SaaS's MCP as its only tools, for that one user. No dependencies.
//
// Env (written by provisioning to ~/anymcp.env):
//   PORT              default 8080
//   SAAS_NAME         "minmax"
//   MCP_NAME          tool prefix, mcp__<MCP_NAME>__*  (default "saas")
//   MCP_URL, MCP_TOKEN  the SaaS's MCP and this user's bearer token for it
//   JWKS_URL, JWT_ISS, JWT_AUD  verify the bar's token (the user's SaaS session)
//   USER_SUB          the one user this Sprite serves (the JWT's sub)
//   ALLOWED_ORIGINS   comma-separated origins allowed to call (the SaaS app)
//   CONFIRM_TOOLS     comma-separated tool names that need the user's "Yes" first
//   MODEL, INSTRUCTIONS, MAX_BUDGET_USD
//   ANTHROPIC_BASE_URL, CLAUDE_CODE_OAUTH_TOKEN  Claude via the Sprites connector
import http from "node:http";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const E = process.env;
const list = (s) => (s || "").split(",").map((x) => x.trim()).filter(Boolean);
const PORT = Number(E.PORT) || 8080;
const MCP = E.MCP_NAME || "saas";
const CONFIRM = list(E.CONFIRM_TOOLS);
const ORIGINS = list(E.ALLOWED_ORIGINS);
const HOME = E.ANYMCP_HOME || path.join(os.homedir(), "anymcp");
const WORK = path.join(HOME, "work"); // empty cwd: no CLAUDE.md, nothing to read
const STATE = path.join(HOME, "state.json");
const MCP_CFG = path.join(HOME, "mcp.json");
for (const k of ["MCP_URL", "MCP_TOKEN", "JWKS_URL", "USER_SUB"]) if (!E[k]) throw new Error(`${k} is not set`);

fs.mkdirSync(WORK, { recursive: true });
fs.writeFileSync(MCP_CFG, JSON.stringify({ mcpServers: { [MCP]: { type: "http", url: E.MCP_URL, headers: { Authorization: `Bearer ${E.MCP_TOKEN}` } } } }), { mode: 0o600 });
let state = { session: null, history: [] };
try { state = JSON.parse(fs.readFileSync(STATE, "utf8")); } catch {}
const save = () => fs.writeFileSync(STATE, JSON.stringify(state));

// ---- MCP tools: which ones write (anything not marked readOnlyHint) ----
const readOnly = new Set();
async function mcpCall(method, params, sid) {
  const r = await fetch(E.MCP_URL, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${E.MCP_TOKEN}`, ...(sid ? { "mcp-session-id": sid } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const text = await r.text();
  const json = text.trim().startsWith("{") ? text : text.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5)).pop();
  return { sid: r.headers.get("mcp-session-id") || sid, body: JSON.parse(json || "{}") };
}
async function loadTools() {
  const init = await mcpCall("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "anymcp", version: "1" } });
  const { body } = await mcpCall("tools/list", {}, init.sid);
  for (const t of body.result?.tools ?? []) if (t.annotations?.readOnlyHint) readOnly.add(t.name);
}
loadTools().catch((e) => console.error("tools/list failed:", e.message));

// ---- Auth: the bar sends the user's SaaS session JWT; check it against the JWKS ----
let jwks = [], jwksAt = 0;
async function publicKey(kid) {
  if (!jwks.some((k) => k.kid === kid) && Date.now() - jwksAt > 60_000) {
    jwksAt = Date.now();
    jwks = (await (await fetch(E.JWKS_URL)).json()).keys ?? [];
  }
  const jwk = jwks.find((k) => k.kid === kid);
  return jwk && crypto.createPublicKey({ key: jwk, format: "jwk" });
}
const b64json = (s) => JSON.parse(Buffer.from(s, "base64url").toString());
async function verify(token) {
  try {
    const [h, p, sig] = token.split(".");
    const head = b64json(h), claims = b64json(p);
    if (head.alg !== "ES256" && head.alg !== "RS256") return null;
    const key = await publicKey(head.kid);
    if (!key) return null;
    const ok = crypto.verify("sha256", Buffer.from(`${h}.${p}`), head.alg === "ES256" ? { key, dsaEncoding: "ieee-p1363" } : key, Buffer.from(sig, "base64url"));
    const aud = [].concat(claims.aud ?? []);
    if (!ok || !(claims.exp * 1000 > Date.now())) return null;
    if ((E.JWT_ISS && claims.iss !== E.JWT_ISS) || (E.JWT_AUD && !aud.includes(E.JWT_AUD))) return null;
    return claims.sub === E.USER_SUB ? claims : null;
  } catch {
    return null;
  }
}

// ---- One Claude turn ----
const note = () =>
  [
    `You are the assistant inside ${E.SAAS_NAME || "this app"}, acting for the signed-in user through the ${MCP} tools only. You have no other tools.`,
    E.INSTRUCTIONS || "",
    CONFIRM.length
      ? `Before calling ${CONFIRM.join(", ")}: say exactly what will happen and ask, ending with a fenced code block with info string \`options\` whose first line starts with "Yes, " (e.g. "Yes, publish it") and second line is "No". Those tools only work right after the user's message starts with "Yes".`
      : "",
    "Your replies show in a small chat panel: keep them short, simple markdown, no tables.",
  ].filter(Boolean).join(" ");

let child = null;
function runTurn(text, send) {
  const confirmed = /^yes\b/i.test(text.trim());
  const sessionArgs = state.session ? ["--resume", state.session] : ["--session-id", (state.session = crypto.randomUUID())];
  const args = [
    "-p", text, ...sessionArgs,
    "--output-format", "stream-json", "--verbose", "--include-partial-messages",
    "--mcp-config", MCP_CFG, "--strict-mcp-config",
    "--tools", "", "--setting-sources", "",
    "--allowedTools", `mcp__${MCP}__*`,
    ...(confirmed || !CONFIRM.length ? [] : ["--disallowedTools", ...CONFIRM.map((t) => `mcp__${MCP}__${t}`)]),
    "--append-system-prompt", note(),
    "--max-budget-usd", E.MAX_BUDGET_USD || "1",
    ...(E.MODEL ? ["--model", E.MODEL] : []),
  ];
  const { MCP_TOKEN, ...env } = E; // the CLI reads the token from mcp.json, not env
  return new Promise((resolve) => {
    const c = (child = spawn("claude", args, { cwd: WORK, env, stdio: ["ignore", "pipe", "pipe"] }));
    const names = new Map();
    let buf = "", err = "", result = null;
    c.stderr.on("data", (d) => (err += d).length > 4000 && (err = err.slice(-4000)));
    c.stdout.on("data", (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let ev;
        try { ev = JSON.parse(line); } catch { continue; }
        if (ev.type === "stream_event" && ev.event?.delta?.type === "text_delta") send({ type: "text", text: ev.event.delta.text });
        else if (ev.type === "assistant") {
          for (const b of ev.message?.content ?? []) {
            if (b.type !== "tool_use") continue;
            const name = String(b.name).replace(`mcp__${MCP}__`, "");
            names.set(b.id, name);
            send({ type: "tool", name });
          }
        } else if (ev.type === "user") {
          for (const b of ev.message?.content ?? []) {
            const name = b.type === "tool_result" && names.get(b.tool_use_id);
            if (name && !b.is_error && !readOnly.has(name)) send({ type: "changed", tool: name });
          }
        } else if (ev.type === "result") result = ev;
      }
    });
    c.on("close", (code) => {
      child = null;
      resolve({ result, code, err });
    });
  });
}

async function turn(text, send) {
  let r = await runTurn(text, send);
  if (!r.result && /No conversation found/i.test(r.err)) {
    state.session = null; // the CLI lost the session: start a new one
    r = await runTurn(text, send);
  }
  if (!r.result || r.result.is_error) {
    console.error("turn failed:", r.code, r.err.slice(-500));
    return { error: r.result?.result || "The agent stopped unexpectedly. Try again." };
  }
  return { reply: r.result.result ?? "" };
}

// ---- HTTP ----
const json = (res, status, body) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
async function readBody(req) {
  let s = "";
  for await (const c of req) if ((s += c).length > 20_000) throw new Error("too large");
  return JSON.parse(s || "{}");
}

http
  .createServer(async (req, res) => {
    const origin = req.headers.origin;
    if (origin && ORIGINS.includes(origin)) {
      res.setHeader("access-control-allow-origin", origin);
      res.setHeader("vary", "origin");
      res.setHeader("access-control-allow-headers", "authorization, content-type");
      res.setHeader("access-control-allow-methods", "GET, POST");
    }
    if (req.method === "OPTIONS") return res.writeHead(204).end();
    const url = new URL(req.url, "http://x");
    if (url.pathname === "/health") return json(res, 200, { ok: true, busy: !!child });

    const token = (req.headers.authorization || "").replace(/^Bearer /i, "");
    if (!(await verify(token))) return json(res, 401, { error: "unauthorized" });

    try {
      if (req.method === "GET" && url.pathname === "/conversation") return json(res, 200, { history: state.history, busy: !!child });
      if (req.method === "POST" && url.pathname === "/cancel") {
        child?.kill("SIGTERM");
        return json(res, 200, { ok: true });
      }
      if (req.method === "POST" && url.pathname === "/restart") {
        if (child) return json(res, 409, { error: "busy" });
        state = { session: null, history: [] };
        save();
        return json(res, 200, { ok: true });
      }
      if (req.method === "POST" && url.pathname === "/messages") {
        const text = String((await readBody(req)).text ?? "").trim().slice(0, 8000);
        if (!text) return json(res, 400, { error: "empty message" });
        if (child) return json(res, 409, { error: "busy" });
        state.history.push({ role: "user", text, ts: Date.now() });
        save();
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
        // The turn finishes (and lands in history) even if the page goes away.
        const send = (f) => res.writableEnded || res.write(`data: ${JSON.stringify(f)}\n\n`);
        const ping = setInterval(() => res.writableEnded || res.write(": ping\n\n"), 15_000);
        const out = await turn(text, send);
        clearInterval(ping);
        state.history.push({ role: "assistant", text: out.reply ?? "", error: out.error, ts: Date.now() });
        save();
        send(out.error ? { type: "error", error: out.error } : { type: "done", text: out.reply });
        return res.end();
      }
      json(res, 404, { error: "not found" });
    } catch (e) {
      if (!res.headersSent) json(res, 400, { error: e.message });
      else res.end();
    }
  })
  .listen(PORT, () => console.log(`anymcp runtime on :${PORT}`));
