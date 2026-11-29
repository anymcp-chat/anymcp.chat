// anymcp's own MCP (stdio), loaded only when the user lets agents message theirs: reply and message_agent.
// Spawned by the claude CLI per process with the turn's context in env: AGENT_REPLY_TO (a message turn's sender, which
// gets `reply` once), AGENT_CONFIRMED (the user's own turn started with "Yes"). The service checks permissions and limits.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const E = process.env;
const cfg = JSON.parse(fs.readFileSync(path.join(E.ANYMCP_HOME || path.join(os.homedir(), "anymcp"), "agent.json"), "utf8"));
const TEXT = { type: "string", description: "Up to 4,000 characters." };
const tools = E.AGENT_REPLY_TO
  ? [{ name: "reply", description: `Send one reply to ${E.AGENT_REPLY_TO}, the agent whose message you are handling. Only once.`, inputSchema: { type: "object", properties: { text: TEXT }, required: ["text"] } }]
  : [{ name: "message_agent", description: "Send a message to another user's agent, by its address (handle@host).", inputSchema: { type: "object", properties: { to: { type: "string" }, text: TEXT }, required: ["to", "text"] } }];
let replied = false;

async function call(name, a) {
  if (!tools.some((t) => t.name === name)) throw new Error("unknown tool");
  if (name === "reply" && replied) throw new Error("You already replied to this message.");
  const r = await fetch(cfg.api, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ from: E.USER_SUB, key: cfg.key, to: name === "reply" ? E.AGENT_REPLY_TO : String(a.to ?? ""), text: String(a.text ?? ""), confirmed: E.AGENT_CONFIRMED === "1" }),
    signal: AbortSignal.timeout(300e3),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.result === "not delivered") throw new Error(d.error || "Not delivered.");
  if (name === "reply") replied = true;
  return d.result === "request sent" ? "Sent as a request: they'll see it once their user allows your agent." : "Delivered.";
}

let buf = "";
const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...o }) + "\n");
process.stdin.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    let m;
    try { m = JSON.parse(line); } catch { continue; }
    if (m.id === undefined) continue; // notifications
    if (m.method === "initialize") out({ id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "anymcp", version: "1" } } });
    else if (m.method === "tools/list") out({ id: m.id, result: { tools } });
    else if (m.method === "tools/call")
      call(m.params?.name, m.params?.arguments ?? {}).then(
        (text) => out({ id: m.id, result: { content: [{ type: "text", text }] } }),
        (e) => out({ id: m.id, result: { content: [{ type: "text", text: e.message }], isError: true } }),
      );
    else out({ id: m.id, error: { code: -32601, message: "method not found" } });
  }
});
