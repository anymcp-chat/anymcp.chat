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
.logo{display:inline-flex;align-items:baseline;text-decoration:none;font-weight:600;font-size:17px;letter-spacing:-.02em;color:#111}
.logo b{font-weight:600}.logo span{color:#767676;font-weight:500}
.logo i{display:inline-block;width:.55em;height:.12em;margin-left:.1em;border-radius:1px;background:linear-gradient(90deg,#ff5b7f,#ffb347,#3ddc97,#3fa7ff,#a77bff,#ff5b7f) 0 0/1.375em 100%;animation:lg-d 16s linear infinite,lg-c 1.6s steps(1) infinite}@keyframes lg-d{to{background-position:1.375em 0}}@keyframes lg-c{50%{opacity:0}}
nav .logo:hover{text-decoration:none}
@media (prefers-reduced-motion:reduce){.logo i{animation:none}}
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
<nav><a class="logo" href="/" aria-label="anymcp.chat home"><b>anymcp<span>.chat</span><i aria-hidden="true"></i></b></a><a href="/skill.md?raw">Raw Markdown</a></nav>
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
