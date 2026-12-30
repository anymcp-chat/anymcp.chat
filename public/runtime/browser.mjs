// The Browser extra tool (stdio MCP): Playwright's MCP (@playwright/mcp, installed by the runtime under ~/anymcp/browser) in
// front of one headless Chromium that stays open between turns (CDP on 127.0.0.1:9339), so a filled form waits for the
// user's Send. This proxy adds save_file, ask_to_submit and ask_to_take_over (the user drives the page: server.mjs's
// /view, which holds BR/held meanwhile, so every call here is refused), hides the tools that run page code, and refuses the final
// submit until the user's "Yes, send it (submit)", or always with Bypass on (BROWSER_ARMED): a click on a button named like Submit / Apply / Send,
// Enter, or typing with submit. By the element's accessible name, so a form whose last button says "Finish" isn't caught.
// With the user's home connection (EGRESS, the runtime's Tailscale SOCKS5 on 127.0.0.1:1055) every page goes through it, and
// LinkedIn opens: submits there are capped a day and logged, actions are paced, and a verify/captcha page stops the Browser
// until the user signs in again. Without it LinkedIn doesn't resolve. `node browser.mjs login` is the user's own sign-in
// (from Tools & skills: their password goes into the page, never to the agent).
import { execFile, spawn } from "node:child_process";
import { createRequire } from "node:module";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const E = process.env;
const HOME = E.ANYMCP_HOME || path.join(os.homedir(), "anymcp");
const BR = path.join(HOME, "browser"), WD = path.join(BR, "work"), PHOTOS = path.join(HOME, "photos");
const CDP = "http://127.0.0.1:9339", ARMED = E.BROWSER_ARMED === "1", EGRESS = E.EGRESS === "1";
const LI = /^https:\/\/([\w-]+\.)?linkedin\.com\//i, LOG = path.join(BR, "linkedin.jsonl"), HALT = path.join(BR, "halt"), HELD = path.join(BR, "held"), CAPS = { application: 15, message: 25 };
const VERIFY = /Page URL: https:\/\/([\w-]+\.)?linkedin\.com\/(checkpoint|authwall)|Page Title: .*(security verification|captcha|restricted)/i; // LinkedIn's verify, captcha and restriction pages
const ORIGINS = (E.APP_ORIGINS || "").split(",").filter(Boolean); // save_file's only sources: the app's own
const HIDDEN = new Set(["browser_evaluate", "browser_run_code_unsafe", "browser_close"]); // page code could click anything; close would end the shared page
const SUBMIT = /\b(submit|apply|send)\b/i;
fs.mkdirSync(path.join(WD, "files"), { recursive: true });

const ip = (proxy) => new Promise((r) => execFile("curl", ["-fsS", "--max-time", "15", ...(proxy ? ["--socks5-hostname", "127.0.0.1:1055"] : []), "https://api.ipify.org"], (e, o) => r(e ? "" : o.trim())));
let routed = 0; // when the route was last checked
async function route() { // fail closed: never the cloud IP for a home-connection browser
  if (!EGRESS || Date.now() - routed < 600e3) return;
  const [via, direct] = await Promise.all([ip(true), ip(false)]);
  if (!via || via === direct) throw new Error("The user's home connection is down (their computer is off or offline), so the Browser is stopped: tell them. Don't retry.");
  routed = Date.now();
}
const alive = () => fetch(`${CDP}/json/version`, { signal: AbortSignal.timeout(1000) }).then((r) => r.ok, () => false);
let up = null; // a launch in progress, shared by parallel calls; checked again each call, as Chromium can die between them (the idle stop, a crash)
const chrome = async () => (await alive()) || (up ??= (async () => {
  const dir = fs.readdirSync(path.join(BR, "ms")).find((d) => d.startsWith("chromium_headless_shell-")), err = fs.openSync(path.join(BR, "chrome.log"), "w");
  try { process.kill(-Number(fs.readFileSync(path.join(BR, "pid"), "utf8")), "SIGKILL"); } catch {} // a hung one would hold the port and profile
  const c = spawn(path.join(BR, "ms", dir, "chrome-headless-shell-linux64", "chrome-headless-shell"), ["--remote-debugging-port=9339", `--user-data-dir=${path.join(BR, "profile")}`, "--no-first-run",
    EGRESS ? "--proxy-server=socks5://127.0.0.1:1055" : "--host-resolver-rules=MAP linkedin.com ~NOTFOUND, MAP *.linkedin.com ~NOTFOUND", "about:blank"], { detached: true, stdio: ["ignore", "ignore", err] });
  c.unref(), fs.closeSync(err);
  fs.writeFileSync(path.join(BR, "pid"), String(c.pid)); // the runtime stops it after a long idle or when the Browser is turned off
  for (let i = 0; i < 50; i++) if (await alive()) return; else await new Promise((r) => setTimeout(r, 200));
  const why = fs.readFileSync(path.join(BR, "chrome.log"), "utf8").split("\n").filter((l) => l && !/dbus|vaapi|bluez|DevTools/i.test(l)).pop();
  throw new Error(`The browser didn't start${why ? `: ${why.slice(0, 300).replace(/\.$/, "")}` : ""}.`);
})().finally(() => (up = null)));

if (process.argv[2] === "login") { // stdin {email, password} or {code}; prints {state: "in" | "code" | "verify"}
  try {
    const a = JSON.parse(fs.readFileSync(0, "utf8") || "{}");
    if (!EGRESS) throw new Error("Turn on your home connection first.");
    await route(), await chrome();
    const { chromium } = createRequire(import.meta.url)(path.join(BR, "pw", "node_modules", "playwright-core"));
    const ctx = (await chromium.connectOverCDP(CDP)).contexts()[0];
    let p = ctx.pages().find((x) => /linkedin\.com\/checkpoint/.test(x.url()));
    if (a.code) {
      if (!p) throw new Error("No code is waiting: sign in again.");
      await p.locator('input[name="pin"]').fill(String(a.code).trim().slice(0, 20));
      await p.locator('button[type="submit"], #email-pin-submit-button').first().click();
    } else {
      if (!a.email || !a.password) throw new Error("Give your LinkedIn email and password.");
      p ??= await ctx.newPage();
      await p.goto("https://www.linkedin.com/login", { timeout: 45e3 });
      await p.locator('input[name="session_key"]').fill(String(a.email));
      await p.locator('input[name="session_password"]').fill(String(a.password));
      await p.locator('button[type="submit"]').first().click();
    }
    await p.waitForLoadState("domcontentloaded", { timeout: 30e3 }).catch(() => {}), await p.waitForTimeout(4000);
    const u = p.url();
    if (/linkedin\.com\/(login|uas)/.test(u)) throw new Error("LinkedIn didn't take that email and password.");
    const state = /\/checkpoint\//.test(u) ? ((await p.locator('input[name="pin"]').count()) ? "code" : "verify") : "in";
    if (state === "in") fs.rmSync(HALT, { force: true }), await p.close();
    process.stdout.write(JSON.stringify({ state }));
    process.exit(0);
  } catch (e) {
    console.error(String(e.message).split("\n")[0]);
    process.exit(1);
  }
}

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
  { name: "ask_to_take_over", description: "When only the user can go on in this page (a captcha, a \"verify you're human\" step, a code emailed to them): shows them a screenshot and a Take over button, which lets them tap and type in this same page. Then end your turn. For a filled form whose only step left is the check and the submit, use ask_to_submit (its card has Take over too).",
    inputSchema: { type: "object", properties: { reason: { type: "string", description: "What they need to do there, in one short sentence" }, url: { type: "string", description: "The page's link" } }, required: ["reason"] } },
  ...(EGRESS ? [{ name: "linkedin_log", description: `Every LinkedIn application and message the Browser sent in the last 30 days (time, kind, button, page), newest first. Limits: ${CAPS.application} applications and ${CAPS.message} messages a day.`, inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } }] : []),
];
const sentLog = () => { try { return fs.readFileSync(LOG, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };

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
async function askUser(a, take) {
  const answers = (Array.isArray(a.answers) ? a.answers : []).slice(0, 60);
  fs.writeFileSync(path.join(BR, "page"), /Page URL: (\S+)/.exec(text(await inner("browser_snapshot", {})))?.[1] ?? ""); // the tab Take over opens
  const shot = `${crypto.randomUUID()}.jpg`, tmp = path.join("out", shot);
  const r = await inner("browser_take_screenshot", { type: "jpeg", fullPage: true, filename: tmp });
  if (r.result?.isError || !fs.existsSync(path.join(WD, tmp))) throw new Error(`Couldn't take the screenshot: ${text(r).slice(0, 300)}`);
  fs.renameSync(path.join(WD, tmp), path.join(PHOTOS, shot));
  if (take) return `Shown to the user (screenshot ${shot}) with a Take over button. Now end your turn: say in one line what they need to do there, with no options block.`;
  return `Shown to the user (screenshot ${shot}, ${answers.length} answers). Nothing is sent. Now end your turn: say in one line that it's ready for them to check, then end with exactly this block:\n\`\`\`options\nYes, send it (submit)\nNo, don't send\n\`\`\``;
}
// Why this call must wait for the user's Send, or null. A submit that goes ahead on LinkedIn counts against its day's cap and is logged.
async function held(name, a) {
  const why = "Not until the user taps Send: fill everything in, then call ask_to_submit.";
  const enter = name === "browser_press_key" && /enter/i.test(String(a.key)), typed = name === "browser_type" && a.submit;
  if ((!enter && !typed && name !== "browser_click") || (ARMED && !EGRESS)) return null; // LinkedIn only opens with EGRESS
  if (!ARMED && (enter || typed)) return `${enter ? "Pressing Enter could send the form" : "Typing with submit sends the form"}. ${why}`;
  if (name === "browser_click" && !/^(f\d+)?e\d+$/.test(String(a.target ?? ""))) return "Click by a ref from browser_snapshot (like e12), not a selector.";
  const snap = text(await inner("browser_snapshot", {})), url = /Page URL: (\S+)/.exec(snap)?.[1] ?? "";
  let label = enter ? "Enter" : "typing with submit";
  if (name === "browser_click") {
    const line = snap.split("\n").find((l) => l.includes(`[ref=${a.target}]`));
    if (!line) return "That ref isn't on the page now: take a new browser_snapshot.";
    const [, role, l = ""] = /-\s+([\w-]+)(?:\s+"((?:[^"\\]|\\.)*)")?/.exec(line) ?? [];
    if (role === "link" || !SUBMIT.test(l)) return null;
    label = l;
  }
  if (!ARMED) return `"${label}" looks like the final submit. ${why}`;
  if (!LI.test(url)) return null;
  const kind = /messaging/.test(url) || /^send\b/i.test(label) || enter || typed ? "message" : "application";
  if (sentLog().filter((e) => e.kind === kind && Date.now() - e.at < 864e5).length >= CAPS[kind]) return `That's ${CAPS[kind]} LinkedIn ${kind}s in the last 24 hours, the limit: stop and tell the user.`;
  fs.appendFileSync(LOG, JSON.stringify({ at: Date.now(), kind, label, url: url.slice(0, 500), title: (/Page Title: (.*)/.exec(snap)?.[1] ?? "").slice(0, 200) }) + "\n");
  return null;
}
const READS = new Set(["browser_snapshot", "browser_take_screenshot", "browser_tabs", "browser_console_messages", "browser_network_requests", "browser_network_request", "browser_find", "browser_wait_for"]);
let last = 0; // the last action, for pacing

async function call(m) {
  const { name, arguments: a = {} } = m.params ?? {};
  fs.writeFileSync(path.join(BR, "used"), ""); // the runtime's idle clock
  const reply = (t, err) => out({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: t }], ...(err && { isError: true }) } });
  try {
    if (fs.existsSync(HELD)) return reply("The user has taken over the page, so the Browser waits for them: tell them, end your turn, and don't retry.", true);
    await route(), await chrome();
    if (name === "save_file") return reply(await saveFile(a));
    if (name === "ask_to_submit") return reply(await askUser(a));
    if (name === "ask_to_take_over" && !(EGRESS && fs.existsSync(HALT))) return reply(await askUser(a, true));
    if (name === "linkedin_log") return reply(JSON.stringify(sentLog().filter((e) => Date.now() - e.at < 30 * 864e5).reverse().map((e) => ({ ...e, at: new Date(e.at).toISOString() }))));
    if (HIDDEN.has(name)) return reply("That tool isn't available here.", true);
    if (EGRESS && !READS.has(name)) {
      if (fs.existsSync(HALT)) return reply("LinkedIn asked to verify the account, so the Browser is stopped until the user signs in to LinkedIn again in Tools & skills. Tell them; don't retry.", true);
      const wait = last + 2500 + Math.random() * 3500 - Date.now(); // a person's pace, never parallel bursts
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      last = Date.now();
    }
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
    if (EGRESS && m.result?.content?.some((c) => c.type === "text" && VERIFY.test(c.text))) {
      fs.writeFileSync(HALT, "");
      m.result.content.push({ type: "text", text: "STOP: LinkedIn is asking to verify the account (or shows a captcha or warning). The Browser is stopped: tell the user to sign in to LinkedIn again in Tools & skills. Never retry." });
    }
    if (mine.has(m.id)) (mine.get(m.id)(m), mine.delete(m.id));
    else if (lists.delete(m.id) && m.result?.tools) out({ ...m, result: { ...m.result, tools: [...m.result.tools.filter((t) => !HIDDEN.has(t.name)), ...OWN] } });
    else out(m.result?.content ? { ...m, result: { ...m.result, content: m.result.content.map((c) => (c.type === "text" ? { ...c, text: c.text.replace(/- \[Snapshot\]\([^)]*\)/g, "(call browser_snapshot to see the page now)") } : c)) } } : m);
  }
});
pw.on("exit", () => process.exit(0));
process.stdin.on("end", () => pw.kill());
