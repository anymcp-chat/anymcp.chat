// The Browser extra tool (stdio MCP): Playwright's MCP (@playwright/mcp, installed by the runtime under ~/anymcp/browser) in
// front of one headless Chromium that stays open between turns (CDP on 127.0.0.1:9339), so a filled form waits for the
// user's Send. This proxy adds save_file and ask_to_submit, hides the tools that run page code, and refuses the final
// submit until the user's "Yes, send it (submit)", or always with Bypass on (BROWSER_ARMED): a click on a button named like Submit / Apply / Send,
// Enter, or typing with submit. By the element's accessible name, so a form whose last button says "Finish" isn't caught.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const E = process.env;
const HOME = E.ANYMCP_HOME || path.join(os.homedir(), "anymcp");
const BR = path.join(HOME, "browser"), WD = path.join(BR, "work"), PHOTOS = path.join(HOME, "photos");
const CDP = "http://127.0.0.1:9339", ARMED = E.BROWSER_ARMED === "1";
const ORIGINS = (E.APP_ORIGINS || "").split(",").filter(Boolean); // save_file's only sources: the app's own
const HIDDEN = new Set(["browser_evaluate", "browser_run_code_unsafe", "browser_close"]); // page code could click anything; close would end the shared page
const SUBMIT = /\b(submit|apply|send)\b/i;
fs.mkdirSync(path.join(WD, "files"), { recursive: true });

const alive = () => fetch(`${CDP}/json/version`, { signal: AbortSignal.timeout(1000) }).then((r) => r.ok, () => false);
let up = null;
const chrome = () => (up ??= (async () => {
  if (await alive()) return;
  const dir = fs.readdirSync(path.join(BR, "ms")).find((d) => d.startsWith("chromium_headless_shell-"));
  const c = spawn(path.join(BR, "ms", dir, "chrome-headless-shell-linux64", "chrome-headless-shell"), ["--remote-debugging-port=9339", `--user-data-dir=${path.join(BR, "profile")}`, "--no-first-run", "about:blank"], { detached: true, stdio: "ignore" });
  c.unref();
  fs.writeFileSync(path.join(BR, "pid"), String(c.pid)); // the runtime stops it after a long idle or when the Browser is turned off
  for (let i = 0; i < 50; i++) if (await alive()) return; else await new Promise((r) => setTimeout(r, 200));
  throw new Error("The browser didn't start.");
})().catch((e) => ((up = null), Promise.reject(e))));

const pw = spawn(process.execPath, [path.join(BR, "pw", "node_modules", "@playwright", "mcp", "cli.js"), "--cdp-endpoint", CDP, "--ignore-roots", "--output-dir", path.join(WD, "out"), "--image-responses", "omit"], { cwd: WD, stdio: ["pipe", "pipe", "inherit"] });
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const toPw = (o) => pw.stdin.write(JSON.stringify(o) + "\n");
const lists = new Set(), mine = new Map(); // tools/list ids to amend; our own calls to Playwright: id -> resolve
let n = 0;
const inner = (name, args) => new Promise((resolve) => { const id = `px${++n}`; mine.set(id, resolve); toPw({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }); });
const text = (r) => (r.result?.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n");

const OWN = [
  { name: "save_file", description: `Download a file from ${ORIGINS.join(" or ") || "the app"} (like a CV PDF link one of its tools gave you) onto this computer, for browser_file_upload. Returns its path.`, inputSchema: { type: "object", properties: { url: { type: "string" } }, required: ["url"] }, annotations: { readOnlyHint: true } },
  { name: "ask_to_submit", description: "When a form is filled and only the final submit is left: shows the user a screenshot of the page and your answers, with Send / Don't send. Then end your turn.",
    inputSchema: { type: "object", properties: { answers: { type: "array", items: { type: "object", properties: { question: { type: "string" }, answer: { type: "string" } }, required: ["question", "answer"] } }, url: { type: "string", description: "The page's link" } }, required: ["answers"] } },
];

async function saveFile(a) {
  const u = URL.canParse(a.url) && new URL(a.url);
  if (!u || u.protocol !== "https:" || !ORIGINS.includes(u.origin)) throw new Error(`Only files from ${ORIGINS.join(" or ")}.`);
  const r = await fetch(u, { signal: AbortSignal.timeout(60e3) });
  if (!r.ok) throw new Error(`Couldn't download it (${r.status}).`);
  if (Number(r.headers.get("content-length")) > 10e6) throw new Error("Files can be up to 10 MB.");
  const b = Buffer.from(await r.arrayBuffer());
  if (b.length > 10e6) throw new Error("Files can be up to 10 MB.");
  const cd = r.headers.get("content-disposition") ?? "", star = /filename\*=UTF-8''([^;]+)/i.exec(cd)?.[1];
  const name = ((star && decodeURIComponent(star)) || /filename="?([^";]+)"?/i.exec(cd)?.[1] || path.basename(u.pathname) || "file").replace(/[^\w .()-]+/g, "_").replace(/^[.\s]+/, "").slice(0, 100) || "file";
  const p = path.join(WD, "files", name);
  fs.writeFileSync(p, b);
  return `Saved to ${p}. Attach it with browser_file_upload {paths: [${JSON.stringify(p)}]} once the page's file chooser is open (click the upload field first).`;
}
async function askToSubmit(a) {
  const answers = (Array.isArray(a.answers) ? a.answers : []).slice(0, 60);
  const shot = `${crypto.randomUUID()}.jpg`, tmp = path.join("out", shot);
  const r = await inner("browser_take_screenshot", { type: "jpeg", fullPage: true, filename: tmp });
  if (r.result?.isError || !fs.existsSync(path.join(WD, tmp))) throw new Error(`Couldn't take the screenshot: ${text(r).slice(0, 300)}`);
  fs.renameSync(path.join(WD, tmp), path.join(PHOTOS, shot));
  return `Shown to the user (screenshot ${shot}, ${answers.length} answers). Nothing is sent. Now end your turn: say in one line that it's ready for them to check, then end with exactly this block:\n\`\`\`options\nYes, send it (submit)\nNo, don't send\n\`\`\``;
}
// Why this call must wait for the user's Send, or null.
async function held(name, a) {
  if (ARMED) return null;
  const why = "Not until the user taps Send: fill everything in, then call ask_to_submit.";
  if (name === "browser_press_key" && /enter/i.test(String(a.key))) return `Pressing Enter could send the form. ${why}`;
  if (name === "browser_type" && a.submit) return `Typing with submit sends the form. ${why}`;
  if (name !== "browser_click") return null;
  const t = String(a.target ?? "");
  if (!/^(f\d+)?e\d+$/.test(t)) return "Click by a ref from browser_snapshot (like e12), not a selector.";
  const line = text(await inner("browser_snapshot", {})).split("\n").find((l) => l.includes(`[ref=${t}]`));
  if (!line) return "That ref isn't on the page now: take a new browser_snapshot.";
  const [, role, label = ""] = /-\s+([\w-]+)(?:\s+"((?:[^"\\]|\\.)*)")?/.exec(line) ?? [];
  return role !== "link" && SUBMIT.test(label) ? `"${label}" looks like the final submit. ${why}` : null;
}

async function call(m) {
  const { name, arguments: a = {} } = m.params ?? {};
  fs.writeFileSync(path.join(BR, "used"), ""); // the runtime's idle clock
  const reply = (t, err) => out({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: t }], ...(err && { isError: true }) } });
  try {
    await chrome();
    if (name === "save_file") return reply(await saveFile(a));
    if (name === "ask_to_submit") return reply(await askToSubmit(a));
    if (HIDDEN.has(name)) return reply("That tool isn't available here.", true);
    const why = await held(name, a);
    if (why) return reply(why, true);
    toPw(m);
  } catch (e) {
    reply(e.message, true);
  }
}

let buf = "";
process.stdin.on("data", (d) => {
  buf += d;
  for (let i; (i = buf.indexOf("\n")) >= 0; ) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    let m;
    try { m = JSON.parse(line); } catch { continue; }
    if (m.method === "tools/call") call(m);
    else (m.method === "tools/list" && lists.add(m.id), toPw(m));
  }
});
let pbuf = "";
pw.stdout.on("data", (d) => {
  pbuf += d;
  for (let i; (i = pbuf.indexOf("\n")) >= 0; ) {
    const line = pbuf.slice(0, i);
    pbuf = pbuf.slice(i + 1);
    let m;
    try { m = JSON.parse(line); } catch { continue; }
    if (mine.has(m.id)) (mine.get(m.id)(m), mine.delete(m.id));
    else if (lists.delete(m.id) && m.result?.tools) out({ ...m, result: { ...m.result, tools: [...m.result.tools.filter((t) => !HIDDEN.has(t.name)), ...OWN] } });
    else out(m.result?.content ? { ...m, result: { ...m.result, content: m.result.content.map((c) => (c.type === "text" ? { ...c, text: c.text.replace(/- \[Snapshot\]\([^)]*\)/g, "(call browser_snapshot to see the page now)") } : c)) } } : m);
  }
});
pw.on("exit", () => process.exit(0));
process.stdin.on("end", () => pw.kill());
