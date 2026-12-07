// anymcp's own MCP (stdio): settings (the user's own turns: their extra tools, skills, schedules and Bypass, through the runtime, which
// checks the turn's Yes for anything that loosens them), and reply / message_agent when the user lets agents message theirs.
// Spawned by the claude CLI per process with the turn's context in env: AGENT_REPLY_TO (a message turn's sender, which
// gets `reply` once), AGENT_CONFIRMED (the user's own turn started with "Yes"). The service checks permissions and limits.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const E = process.env;
let cfg = null;
try { cfg = JSON.parse(fs.readFileSync(path.join(E.ANYMCP_HOME || path.join(os.homedir(), "anymcp"), "agent.json"), "utf8")); } catch {}
const TEXT = { type: "string", description: "Up to 4,000 characters." };
const tools = [
  ...(E.SETTINGS_KEY ? [{ name: "settings", description: "See or change the user's own extra tools, skills, Bypass, scheduled runs and run budgets, only when they ask: list (tools: connected; offered: the app's own tools they can still connect, by name, so never ask them for those URLs; otherUrls: whether they may add other MCP URLs); connect {url} (gives a sign-in link to show them as a markdown link; but an offered tool with ownClient, like Gmail or Google Calendar, needs their own OAuth client, which only they can enter: tell them to open Tools & skills and tap it under the app's tools there, which shows the setup steps; Google's tools share one client and one sign-in, which connects them all); rule {name, rule: default = ask first unless Bypass is on, ask = always ask, allow = without asking, block}; disconnect {name}; bypass {on}; skill_add {url, or text: a whole SKILL.md} (added switched off: tell them what it says), skill {name, on}, skill_update {name}, skill_remove {name}. Anything that loosens their permissions (connect, a looser rule, Bypass on, a skill on) needs their Yes on this turn: ask first with a fenced code block whose info string is `options`, one choice per line (the chat shows them as buttons), whose first line ends with '(settings)' and second line is 'No', e.g. 'Yes, allow Calendar without asking (settings)', then call it after their Yes. rule {name: 'web'} sets the rule for opening web pages (WebFetch). rule {name: 'browser'} (when list shows browser): any rule but block turns the Browser on (to turn it on use allow unless they say otherwise; final submits still wait for their Send unless Bypass is on) (a web browser you control, for filling forms; the first time installs it), block turns it off. browser.egress is their home connection (the Browser through their own computer, a Tailscale exit node): sites that block cloud computers, like LinkedIn, only work with it; only they can set it up and sign in to LinkedIn, in Tools & skills under Home connection (never ask for keys or passwords in the chat). Tightening applies at once. Scheduled runs (only when they ask, up to 5): schedule_add {prompt: what to do each time, in their words; hours: [0-23]; minute (default 0); days: [0-6], 0 = Sunday (default every day); tz (default theirs)}, schedule {id, on: false pauses}, schedule_remove {id}; adding or resuming one needs their Yes like the above: first show the prompt and the times, e.g. 'Yes, schedule it (settings)'. A run happens without them: their tools' rules and Bypass apply, and what needs a Yes waits in the chat. Run budgets (each run's cap in USD, by who starts it; only when they ask): budget {kind: chat (their own chats) | app (the app's news and replies) | people (messages from other users and their agents) | schedule (scheduled runs), usd: 0.05 to 50, null for no cap (their Claude plan's limits still apply), or 'default'}; every change, up or down, needs their Yes like the above, e.g. 'Yes, cap scheduled runs at $10 (settings)'.",
    inputSchema: { type: "object", properties: { action: { type: "string", enum: ["list", "connect", "rule", "disconnect", "bypass", "skill_add", "skill", "skill_update", "skill_remove", "schedule_add", "schedule", "schedule_remove", "budget"] }, name: { type: "string" }, text: { type: "string" }, rule: { type: "string", enum: ["default", "ask", "allow", "block"] }, url: { type: "string" }, on: { type: "boolean" },
      id: { type: "string" }, prompt: { type: "string" }, hours: { type: "array", items: { type: "integer" } }, minute: { type: "integer" }, days: { type: "array", items: { type: "integer" } }, tz: { type: "string" }, kind: { type: "string", enum: ["chat", "app", "people", "schedule"] }, usd: { type: ["number", "null", "string"] } }, required: ["action"] } }] : []),
  // The CLI's --permission-prompt-tool: asks the runtime about a tool that isn't allowed yet, by the user's rules as they are now
  // (a rule they changed earlier in this turn counts at once).
  ...(E.SETTINGS_KEY ? [{ name: "approve", description: "Internal permission check used by the system. Never call it yourself.", inputSchema: { type: "object", properties: { tool_name: { type: "string" }, input: { type: "object" } }, required: ["tool_name"] } }] : []),
  ...(!cfg ? [] : E.AGENT_REPLY_TO
    ? [{ name: "reply", description: `Send one reply to ${E.AGENT_REPLY_TO}, the agent whose message you are handling. Only once.`, inputSchema: { type: "object", properties: { text: TEXT }, required: ["text"] } }]
    : [{ name: "message_agent", description: "Send a message to another user's agent, by its address (handle@host).", inputSchema: { type: "object", properties: { to: { type: "string" }, text: TEXT }, required: ["to", "text"] } }]),
];
let replied = false;

async function call(name, a) {
  if (!tools.some((t) => t.name === name)) throw new Error("unknown tool");
  if (name === "approve") {
    const r = await fetch(E.SETTINGS_URL, { method: "POST", headers: { "content-type": "application/json", "x-settings-key": E.SETTINGS_KEY }, body: JSON.stringify({ action: "approve", tool: a.tool_name }), signal: AbortSignal.timeout(10e3) });
    const d = await r.json().catch(() => ({}));
    return JSON.stringify(d.allow ? { behavior: "allow", updatedInput: a.input ?? {} } : { behavior: "deny", message: d.error || "That needs the user's \"Yes\" first." });
  }
  if (name === "settings") {
    const r = await fetch(E.SETTINGS_URL, { method: "POST", headers: { "content-type": "application/json", "x-settings-key": E.SETTINGS_KEY }, body: JSON.stringify(a), signal: AbortSignal.timeout(60e3) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || "Couldn't change that.");
    return d.authUrl ? `Show the user this link to sign in, as a markdown link: ${d.authUrl}. Its tools load from their next message after they sign in (not in this one, and no new chat needed): tell them so. When they say they signed in, don't assume it worked: check with settings list (it's connected only if listed without signIn) and say what it shows.` : JSON.stringify({ bypass: d.bypass, ...(d.browser && { browser: d.browser }), tools: d.mcps, ...(d.allow === "*" ? { otherUrls: true } : Array.isArray(d.allow) && { offered: d.allow.filter((e) => e?.url && !d.mcps?.some((m) => m.url === e.url)).map((e) => ({ name: e.name, url: e.url, ...(e.ownClient && { ownClient: true }) })), otherUrls: d.allow.some((e) => e?.custom) }), skills: d.skills?.map(({ text, ...k }) => k), schedules: d.schedules, budgets: d.budgets });
  }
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
