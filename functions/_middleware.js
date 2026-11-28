// /skill.md: browsers (Accept starts with text/html) get it rendered; agents, curl and ?raw get the Markdown.
export async function onRequest({ request, next }) {
  const url = new URL(request.url);
  if (url.pathname !== "/skill.md") return next();
  if (url.searchParams.has("raw") || !(request.headers.get("accept") || "").startsWith("text/html")) {
    const res = await next();
    const out = new Response(res.body, res);
    out.headers.set("content-type", "text/markdown; charset=utf-8");
    out.headers.append("vary", "Accept");
    return out;
  }
  return new Response(PAGE, { headers: { "content-type": "text/html; charset=utf-8", vary: "Accept" } });
}

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<title>skill.md · anymcp.chat</title>
<meta name="description" content="The instructions your coding agent follows to add anymcp.chat to your app.">
<style>
:root{--fg:#17171c;--mute:#55555e;--line:#e7e5e1;--bg2:#fafaf9;--sans:Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;--mono:"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace;color-scheme:light}
body{margin:0;background:#fff;color:var(--fg);font:16px/1.65 var(--sans);-webkit-font-smoothing:antialiased}
main{max-width:720px;margin:0 auto;padding:24px 24px 96px}
nav{display:flex;justify-content:space-between;align-items:center;font-size:14px;margin-bottom:40px}
nav a{color:var(--mute);text-decoration:none}nav a:hover{text-decoration:underline}
.logo{display:inline-flex;align-items:center;gap:10px;text-decoration:none;font-weight:600;font-size:17px;letter-spacing:-.02em;color:#111}
.logo svg{width:30px;height:30px;flex:none}
.logo b{font-weight:600}.logo span{color:#767676;font-weight:500}
.lg-d{animation:lg-d 6s linear infinite}@keyframes lg-d{to{transform:translateX(16px)}}
.lg-c{animation:lg-c 1.1s steps(1) infinite}@keyframes lg-c{50%{opacity:0}}
nav .logo:hover{text-decoration:none}
@media (prefers-reduced-motion:reduce){.lg-d,.lg-c{animation:none}}
h1{font-size:36px;line-height:1.15;letter-spacing:-.03em;font-weight:600;margin:0 0 16px}
h2{font-size:22px;letter-spacing:-.02em;font-weight:600;margin:40px 0 10px;padding-top:24px;border-top:1px solid var(--line)}
h3{font-size:17px;margin:28px 0 8px}
p,li{color:#2b2b33}a{color:inherit}
code{font:.88em var(--mono);font-variant-ligatures:none;background:var(--bg2);border:1px solid var(--line);border-radius:5px;padding:1px 5px}
pre{background:var(--bg2);border:1px solid var(--line);border-radius:12px;padding:16px;overflow-x:auto;font:13px/1.65 var(--mono)}
pre code{background:none;border:0;padding:0;font-size:inherit}
table{border-collapse:collapse;width:100%;font-size:15px}th,td{border:1px solid var(--line);padding:6px 10px;text-align:left}
blockquote{margin:0;padding-left:16px;border-left:3px solid var(--line);color:var(--mute)}
:focus-visible{outline:2px solid #3d93ff;outline-offset:3px;border-radius:6px}
</style>
</head>
<body>
<main>
<nav><a class="logo" href="/" aria-label="anymcp.chat home"><svg viewBox="0 0 32 32" aria-hidden="true"><defs><linearGradient id="lg-r" gradientUnits="userSpaceOnUse" x1="0" x2="16" spreadMethod="repeat"><stop stop-color="#ff5b7f"/><stop offset=".2" stop-color="#ffb347"/><stop offset=".4" stop-color="#3ddc97"/><stop offset=".6" stop-color="#3fa7ff"/><stop offset=".8" stop-color="#a77bff"/><stop offset="1" stop-color="#ff5b7f"/></linearGradient><clipPath id="lg-b"><rect x="16" y="19" width="9" height="3.4" rx="1"/></clipPath></defs><path d="M4 11V4h7m10 0h7v7m0 10v7h-7m-10 0H4v-7" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M11.5 10.5Q12 15.5 16.5 16 12 16.5 11.5 21.5 11 16.5 6.5 16 11 15.5 11.5 10.5Z" fill="currentColor"/><g class="lg-c" clip-path="url(#lg-b)"><rect class="lg-d" x="-8" y="19" width="48" height="3.4" fill="url(#lg-r)"/></g></svg><b>anymcp<span>.chat</span></b></a><a href="/skill.md?raw">Raw Markdown</a></nav>
<article id="doc">Loading…</article>
</main>
<script type="module">
import { marked } from "https://cdn.jsdelivr.net/npm/marked@15/lib/marked.esm.js";
const doc = document.getElementById("doc");
try {
  const res = await fetch("/skill.md?raw");
  if (!res.ok) throw new Error(res.status);
  doc.innerHTML = marked.parse((await res.text()).replace(/^---\\n[\\s\\S]*?\\n---\\n/, ""));
} catch { doc.innerHTML = 'Couldn\\'t load it. <a href="/skill.md">Try again</a>.'; }
</script>
<script src="https://ak-anymcp-chat-b5dxn.sprites.app/widget.js" data-site="anymcp-chat" data-summon="signed-out" defer></script>
</body>
</html>`;
