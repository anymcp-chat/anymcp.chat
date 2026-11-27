// anymcp bar: the chat a SaaS embeds for its users. No dependencies, no build.
//   <script src="https://anymcp.chat/bar.js" data-tenant="minmax" data-label="Agent" defer></script>
// The host page hands it the user's session token (before or after this script loads):
//   window.anymcp = { token: async () => jwt }   then anymcp.refresh() if set after load
//   anymcp.enable(mcpToken)  start turning the agent on (opens the panel on the setup steps)
//   anymcp.refresh()         re-check after sign-in or sign-out
//   anymcp.open()
// It fires anymcp:status {on, setup} after each check, and anymcp:changed {tool} when a write
// tool succeeded (refresh what's on screen). Shares the page with other bars per agentbar.md v0.1.
(() => {
  const script = document.currentScript;
  const TENANT = script.dataset.tenant;
  const SERVICE = new URL(script.src).origin;
  const LABEL = script.dataset.label || "Agent";
  const ID = "anymcp", GAP = 12, BASE = 20, WIDTH = 380;
  const api = (window.anymcp = Object.assign(window.anymcp || {}, { enable, refresh, open: () => openPanel() }));

  let agent = null, flow = null, flowKey = "", mcpToken = null;
  let history = [], busy = false, live = null, view = "chat", isOpen = false, docked = 0, myMargin = null;
  let pollT = 0, convT = 0, lastPill = -1, deadline = 0;

  // ---- markdown (escaped first; links only http/https) ----
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const href = (u) => (/^https:\/\//.test(u || "") ? esc(u) : "#");
  const inline = (s) =>
    esc(s)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  function blocks(t) {
    let out = "", list = null, para = [];
    const flush = () => {
      if (para.length) out += `<p>${para.map(inline).join("<br>")}</p>`;
      if (list) out += `</${list}>`;
      para = [];
      list = null;
    };
    for (const l of t.split("\n")) {
      const ul = l.match(/^\s*[-*] (.*)/), ol = l.match(/^\s*\d+[.)] (.*)/), h = l.match(/^#{1,6} (.*)/);
      const kind = ul ? "ul" : ol ? "ol" : null;
      if (kind) {
        if (para.length || list !== kind) {
          flush();
          out += `<${kind}>`;
          list = kind;
        }
        out += `<li>${inline((ul || ol)[1])}</li>`;
      } else if (!l.trim()) flush();
      else if (h) {
        flush();
        out += `<p class="h">${inline(h[1])}</p>`;
      } else {
        if (list) flush();
        para.push(l);
      }
    }
    flush();
    return out;
  }
  function md(src, active) {
    const parts = String(src).split(/```(\w*)\n?([\s\S]*?)(?:```|$)/);
    let out = "";
    for (let i = 0; i < parts.length; i += 3) {
      out += blocks(parts[i]);
      if (i + 1 >= parts.length) break;
      const lines = parts[i + 2].split("\n").map((l) => l.trim()).filter(Boolean);
      out += parts[i + 1] === "options"
        ? `<div class="opts">${lines.map((l) => `<button type="button" class="opt" data-send="${esc(l)}"${active ? "" : " disabled"}>${esc(l)}</button>`).join("")}</div>`
        : `<pre><code>${esc(parts[i + 2])}</code></pre>`;
    }
    return out;
  }

  // ---- DOM ----
  const host = document.createElement("div");
  host.id = "anymcp-host";
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>
:host{all:initial;--bg:#fff;--fg:#111;--soft:#f2f2f2;--line:#ddd;--mute:#666;--accent:#2563eb}
@media (prefers-color-scheme:dark){:host{--bg:#1b1b1b;--fg:#eee;--soft:#2b2b2b;--line:#3b3b3b;--mute:#999;--accent:#60a5fa}}
*{box-sizing:border-box;font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}
[hidden]{display:none!important}
button{cursor:pointer;color:inherit;background:none;border:1px solid transparent;border-radius:8px;padding:4px 8px}
.pill{position:fixed;z-index:2147483000;display:flex;align-items:center;gap:8px;padding:10px 16px;border:1px solid var(--line);border-radius:999px;background:var(--bg);color:var(--fg);box-shadow:0 4px 16px rgb(0 0 0/.15);transition:right .2s,bottom .2s}
.dot{width:8px;height:8px;border-radius:50%;background:#22c55e}
.panel{position:fixed;z-index:2147483000;top:0;right:0;bottom:0;width:${WIDTH}px;display:flex;flex-direction:column;background:var(--bg);color:var(--fg);border-left:1px solid var(--line)}
.panel.sheet{width:auto;left:0;border:0}
header{display:flex;align-items:center;gap:2px;padding:8px 10px 8px 14px;border-bottom:1px solid var(--line)}
header strong{flex:1;font-weight:600}
header button:hover,.opt:hover:not(:disabled),.btn:hover{background:var(--soft)}
.body{flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:10px}
.u{align-self:flex-end;max-width:85%;background:var(--soft);padding:8px 12px;border-radius:12px;white-space:pre-wrap;overflow-wrap:anywhere}
.a{overflow-wrap:anywhere}
.a p,.a ul,.a ol,.body>p{margin:0 0 8px}.a ul,.a ol{padding-left:20px}.h{font-weight:600}
pre{background:var(--soft);padding:8px;border-radius:8px;overflow-x:auto;margin:0 0 8px}
code{font-family:ui-monospace,Menlo,monospace;font-size:13px}
a{color:var(--accent)}
.err{color:#dc2626}
.mute{color:var(--mute);font-size:13px}
.opts{display:flex;flex-direction:column;gap:6px;margin:4px 0 8px}
.opt,.btn{border:1px solid var(--line);padding:8px 12px;text-align:left;border-radius:10px;text-decoration:none;color:inherit;display:inline-block}
.opt:disabled{opacity:.5;cursor:default}
form{display:flex;gap:8px}
form.ask{padding:10px 12px;border-top:1px solid var(--line)}
textarea,input{flex:1;min-width:0;resize:none;border:1px solid var(--line);border-radius:10px;padding:8px 10px;background:var(--bg);color:var(--fg);max-height:160px}
.go{background:var(--fg);color:var(--bg);border-radius:10px;padding:8px 14px}
.row{display:flex;gap:8px;flex-wrap:wrap}
</style>
<button class="pill" type="button" hidden><span class="dot"></span><span class="label"></span></button>
<section class="panel" role="dialog" hidden>
  <header><strong class="label"></strong>
    <button type="button" class="new">New chat</button>
    <button type="button" class="gear" aria-label="Settings" title="Settings">&#9881;</button>
    <button type="button" class="x" aria-label="Close" title="Close">&#10005;</button></header>
  <div class="body" aria-live="polite"></div>
  <form class="ask"><textarea rows="1" placeholder="Ask for a change&hellip;" aria-label="Message"></textarea><button class="go">Send</button></form>
</section>`;
  const $ = (s) => root.querySelector(s);
  const pill = $(".pill"), panel = $(".panel"), body = $(".body"), form = $(".ask"), input = $("textarea"), go = $(".go");
  root.querySelectorAll(".label").forEach((e) => (e.textContent = LABEL));
  panel.setAttribute("aria-label", LABEL);

  // ---- calls ----
  async function token() {
    try {
      return (await api.token?.()) || null;
    } catch {
      return null;
    }
  }
  async function call(base, path, opts = {}) {
    const t = await token();
    if (!t) throw new Error("Sign in first.");
    return fetch(base + path, { ...opts, headers: { authorization: `Bearer ${t}`, ...(opts.body ? { "content-type": "application/json" } : {}) } });
  }
  async function json(r) {
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
    return j;
  }
  const svc = async (path, data) =>
    json(await call(SERVICE, `${path}?tenant=${encodeURIComponent(TENANT)}`, data ? { method: "POST", body: JSON.stringify(data) } : {}));

  async function refresh() {
    clearTimeout(pollT);
    const had = !!agent;
    if (!(await token())) {
      agent = flow = null;
    } else {
      try {
        ({ agent, flow } = await svc("/api/agent"));
      } catch (e) {
        console.warn("anymcp:", e.message);
      }
    }
    setDeadline();
    dispatchEvent(new CustomEvent("anymcp:status", { detail: { on: !!agent, setup: flow?.step ?? null } }));
    if (!agent && flow && flow.step !== "error") pollT = setTimeout(refresh, 3000);
    if (agent && !had) {
      view = "chat";
      if (isOpen) loadConversation();
    }
    if (!agent && !flow) isOpen = false;
    layout();
    renderBody();
  }

  async function enable(token) {
    mcpToken = token;
    agent = null;
    try {
      ({ flow } = await svc("/api/enable", { mcpToken }));
      setDeadline();
      pollT = setTimeout(refresh, 3000);
    } catch (e) {
      flow = { step: "error", error: e.message };
    }
    openPanel();
  }

  async function loadConversation() {
    clearTimeout(convT);
    if (!agent) return;
    try {
      const j = await json(await call(agent.url, "/conversation"));
      if (live) return; // a turn started meanwhile; it renders itself
      history = j.history;
      busy = j.busy;
      if (busy) convT = setTimeout(loadConversation, 3000); // a turn from before (or another tab) is still running
    } catch (e) {
      history = [{ role: "assistant", text: "", error: `Couldn't reach your agent: ${e.message}` }];
    }
    renderBody();
  }

  async function send(text) {
    text = text.trim();
    if (busy || !text || !agent) return;
    history.push({ role: "user", text });
    busy = true;
    live = { text: "", tool: "" };
    renderBody();
    let end = null, resync = false;
    try {
      const r = await call(agent.url, "/messages", { method: "POST", body: JSON.stringify({ text }) });
      if (r.status === 409) resync = true; // already busy: show that turn instead
      else {
        if (!r.ok) await json(r);
        const rd = r.body.getReader(), dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { done, value } = await rd.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf("\n\n")) >= 0) {
            const line = buf.slice(0, i).split("\n").find((l) => l.startsWith("data: "));
            buf = buf.slice(i + 2);
            if (!line) continue;
            const f = JSON.parse(line.slice(6));
            if (f.type === "text") live.text += f.text;
            else if (f.type === "tool") {
              live.tool = f.name;
              if (live.text && !live.text.endsWith("\n")) live.text += "\n\n";
            } else if (f.type === "changed") dispatchEvent(new CustomEvent("anymcp:changed", { detail: { tool: f.tool } }));
            else end = f;
            renderBody();
          }
        }
        if (!end) resync = true; // the stream dropped; the turn still finishes on the Sprite
      }
    } catch (e) {
      end = { type: "error", error: e.message };
    }
    live = null;
    busy = false;
    if (resync) return loadConversation();
    history.push(end.type === "done" ? { role: "assistant", text: end.text } : { role: "assistant", text: "", error: end.error });
    renderBody();
  }

  // ---- render ----
  const setDeadline = () => flow?.expiresIn != null && (deadline = Date.now() + flow.expiresIn * 1000);
  function expires() {
    const s = Math.max(0, Math.round((deadline - Date.now()) / 1000));
    return s ? `This code expires in ${s >= 60 ? `${Math.ceil(s / 60)} min` : `${s} s`}.` : "This code has expired.";
  }
  function setupHtml() {
    const f = flow;
    const err = f.error ? `<p class="err">${esc(f.error)}</p>` : "";
    if (f.step === "error")
      return err + (mcpToken ? `<div class="row"><button type="button" class="btn retry">${/Fly code expired/.test(f.error) ? "Get a new code" : "Try again"}</button></div>` : `<p class="mute">Start again from the app's settings.</p>`);
    if (f.step === "fly")
      return `<p><b>Step 1 of 2.</b> Your agent runs on its own computer at Fly.io. Sign in there (or create an account) and enter this code:</p>
<p><code style="font-size:18px">${esc(f.userCode)}</code></p><p class="mute expires">${expires()}</p><div class="row"><a class="btn" href="${href(f.verifyUrl)}" target="_blank" rel="noopener">Open Fly.io</a></div>`;
    if (f.step === "claude" && f.loginUrl)
      return `${err}<p><b>Step 2 of 2.</b> Sign in to Claude, then paste the code it shows you here.</p>
<div class="row"><a class="btn" href="${href(f.loginUrl)}" target="_blank" rel="noopener">Sign in to Claude</a></div>
<form class="code"><input aria-label="Code from Claude" placeholder="Paste the code" autocomplete="off"><button class="go">Continue</button></form>`;
    return `${err}<p class="mute">${esc(f.detail || "Setting up your agent")}&hellip;</p>`;
  }
  function settingsHtml() {
    return `<p>Your agent is <b>${esc(agent.status)}</b>.</p>
<div class="row"><button type="button" class="btn act" data-act="restart">Restart</button><button type="button" class="btn act" data-act="update">Update</button></div>
<p class="mute">Restart if it stops answering. Update installs the latest version.</p>
<div class="row"><button type="button" class="btn act err" data-act="delete">Turn off agent</button></div>
<p class="mute">Turning it off deletes its computer, your chat and its Claude sign-in.</p>`;
  }
  function renderBody() {
    const setup = !agent && !!flow, chat = !!agent && view === "chat";
    $(".new").hidden = $(".gear").hidden = !agent;
    form.hidden = !chat;
    if (setup) {
      // Re-render only when the step changes, so a half-typed code isn't wiped by polling.
      const key = JSON.stringify({ ...flow, expiresIn: 0 });
      if (key !== flowKey || !body.querySelector(".setup")) body.innerHTML = `<div class="setup">${setupHtml()}</div>`;
      flowKey = key;
      return;
    }
    flowKey = "";
    if (!agent) return void (body.innerHTML = "");
    if (!chat) return void (body.innerHTML = settingsHtml());
    const msgs = history.map((m, i) =>
      m.role === "user"
        ? `<div class="u">${esc(m.text)}</div>`
        : `<div class="a">${md(m.text, i === history.length - 1 && !busy)}${m.error ? `<p class="err">${esc(m.error)}</p>` : ""}</div>`,
    );
    if (live) msgs.push(`<div class="a">${md(live.text, false)}<p class="mute">${live.tool ? `Using ${esc(live.tool)}&hellip;` : "Thinking&hellip;"}</p></div>`);
    else if (busy) msgs.push(`<p class="mute">Still working on the last message&hellip;</p>`);
    body.innerHTML = msgs.length ? msgs.join("") : `<p class="mute">Ask me to do something for you here, in plain words.</p>`;
    body.scrollTop = body.scrollHeight;
    go.textContent = busy ? "Stop" : "Send";
  }

  // ---- agentbar.md v0.1 ----
  const others = new Map(); // id -> { order, height, dock }
  let seq = 0;
  const fire = (type, extra = {}) => dispatchEvent(new CustomEvent(`agentbar:${type}`, { detail: { id: ID, ...extra } }));
  const pillHeight = () => (pill.hidden ? 0 : Math.round(pill.getBoundingClientRect().height));
  function firePill(force) {
    const h = pillHeight();
    if (force || h !== lastPill) fire("pill", { height: (lastPill = h) });
  }
  addEventListener("agentbar:hello", (e) => {
    if (e.detail?.id === ID || !e.detail?.id) return;
    if (!others.has(e.detail.id)) others.set(e.detail.id, { order: Infinity, height: 0, dock: 0 });
    firePill(true);
  });
  addEventListener("agentbar:pill", (e) => {
    if (e.detail?.id === ID || !e.detail?.id) return;
    const o = others.get(e.detail.id) ?? { order: seq++, height: 0, dock: 0 };
    others.set(e.detail.id, { ...o, height: +e.detail.height || 0 });
    layout();
  });
  addEventListener("agentbar:dock", (e) => {
    if (e.detail?.id === ID || !e.detail?.id) return;
    const o = others.get(e.detail.id) ?? { order: Infinity, height: 0, dock: 0 };
    others.set(e.detail.id, { ...o, dock: +e.detail.width || 0 });
    layout();
  });
  addEventListener("agentbar:open", (e) => e.detail?.id !== ID && isOpen && closePanel());

  const wide = matchMedia("(min-width: 700px)");
  function layout() {
    const show = !!(agent || flow);
    pill.hidden = !show || isOpen;
    panel.hidden = !show || !isOpen;
    panel.classList.toggle("sheet", !wide.matches);
    const dock = show && isOpen && wide.matches ? WIDTH : 0;
    if (dock !== docked) {
      const html = document.documentElement.style;
      if (dock) html.marginRight = myMargin = `${dock}px`;
      else if (html.marginRight === myMargin) html.marginRight = "";
      if (!dock) myMargin = null;
      fire("dock", { width: (docked = dock) });
    }
    const vals = [...others.values()];
    pill.style.bottom = `${BASE + vals.filter((o) => o.order !== Infinity && o.height > 0).reduce((s, o) => s + o.height + GAP, 0)}px`;
    pill.style.right = `${BASE + Math.max(0, ...vals.map((o) => o.dock))}px`;
    firePill();
  }

  function openPanel() {
    if (!(agent || flow)) return;
    if (!isOpen) fire("open");
    isOpen = true;
    sessionStorage.setItem("anymcp-open", "1");
    layout();
    renderBody();
    if (agent && view === "chat") loadConversation();
    (form.hidden ? panel.querySelector("input, .btn, .x") : input)?.focus();
  }
  function closePanel() {
    isOpen = false;
    sessionStorage.removeItem("anymcp-open");
    layout();
  }

  // ---- interactions ----
  pill.onclick = () => openPanel();
  $(".x").onclick = () => {
    closePanel();
    pill.focus();
  };
  $(".gear").onclick = () => {
    view = view === "chat" ? "settings" : "chat";
    renderBody();
    if (view === "chat") input.focus();
  };
  $(".new").onclick = async () => {
    if (busy) return;
    try {
      await json(await call(agent.url, "/restart", { method: "POST" }));
      history = [];
      view = "chat";
      renderBody();
      input.focus();
    } catch (e) {
      alert(e.message);
    }
  };
  panel.addEventListener("keydown", (e) => e.key === "Escape" && $(".x").click());
  input.addEventListener("input", () => {
    input.style.height = "auto";
    input.style.height = `${input.scrollHeight}px`;
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      form.requestSubmit();
    }
  });
  form.onsubmit = (e) => {
    e.preventDefault();
    if (busy) return void call(agent.url, "/cancel", { method: "POST" }).catch(() => {});
    const text = input.value;
    input.value = "";
    input.style.height = "auto";
    send(text);
  };
  body.addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.classList.contains("opt")) return send(b.dataset.send);
    if (b.classList.contains("retry")) return enable(mcpToken);
    if (b.classList.contains("act")) {
      const action = b.dataset.act;
      if (action === "delete" && !confirm("Turn off your agent? This deletes its computer, your chat and its Claude sign-in.")) return;
      body.querySelectorAll(".act").forEach((x) => (x.disabled = true));
      b.textContent = "Working\u2026";
      try {
        await svc("/api/agent", { action });
        if (action === "delete") {
          agent = null;
          history = [];
          closePanel();
        }
        await refresh();
      } catch (err) {
        alert(err.message);
        renderBody();
      }
    }
  });
  body.addEventListener("submit", async (e) => {
    e.preventDefault();
    const code = e.target.querySelector("input").value.trim();
    if (!code) return;
    e.target.querySelector("button").disabled = true;
    try {
      ({ flow } = await svc("/api/claude", { code }));
    } catch (err) {
      flow = { ...flow, error: err.message };
    }
    renderBody();
    clearTimeout(pollT);
    pollT = setTimeout(refresh, 3000);
  });
  setInterval(() => {
    const el = body.querySelector(".expires");
    if (el) el.textContent = expires();
  }, 1000);
  wide.addEventListener("change", layout);
  new ResizeObserver(() => firePill()).observe(pill);

  document.body.append(host);
  fire("hello");
  refresh().then(() => sessionStorage.getItem("anymcp-open") && openPanel());
})();
