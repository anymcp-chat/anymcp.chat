// anymcp bar: the chat a SaaS embeds for its users. No dependencies, no build.
//   <script src="https://anymcp.chat/bar.js" defer></script>   (the tenant is the page's hostname; data-tenant="<host>" to override)
// Optional: data-label (idle text, default "Whatsup?"), data-theme="light|dark", data-accent="#hex" or "rainbow".
// The host page hands it the user's session token (before or after this script loads):
//   window.anymcp = { token: async () => jwt }   then anymcp.refresh() if set after load
//   anymcp.enable(mcpToken)  start turning the agent on (opens the panel on the setup steps; straight to the app's setup provider if it declares one)
//   anymcp.refresh()         re-check after sign-in or sign-out
//   anymcp.open()
//   anymcp.disable()        turn the agent off, as the menu's Turn off does (deletes its Sprite); resolves after the anymcp:status, to
//                           { left: "<sprite>" } when the Fly sign-in couldn't be had: off anyway, but that Sprite may be left on the user's Fly
//   anymcp.push(true|false) let the app message the agent (POST /api/notify), as the menu's toggle does; off by default
//   anymcp.pushAuto(true|false) let those messages use the app's pushAuto tools without asking (only while push is on; push off turns it off)
//   anymcp.bypass(true|false) Bypass: the agent runs what would wait for the user's "Yes" without asking, in the user's own
//                           turns (never in ones the app or other agents start), as the menu's toggle does; off by default.
//                           Call it only when the user taps it in your own settings.
//   anymcp.budget(kind, usd) the user's cap for one kind of run, as the menu's Run budgets do: kind "chat" (their own chats), "app"
//                           (your news and replies), "people" (other users' messages and agents) or "schedule"; usd a number ($0.05 to $50),
//                           null for no cap, undefined for the default. Call it only when the user picks it in your own settings.
//   anymcp.agentMessages(true|false) let other users' agents message this one (apps with agentMessages), as the menu's toggle does
//   anymcp.agentHandlesMessages(true|false) let the agent handle messages from other users, as the menu's toggle does
//   anymcp.actOnMessages(true|false) Act for me on the app's message nudges (apps with messageNudge), as the menu's toggle does;
//                           call it only when the user taps it in your own settings, after your own warning
//   anymcp.demo(scene, { loop, offscreenPause })  a scripted show in the real bar, for a landing page (no sign-in, no calls to anymcp):
//     scene = [{ user: "text", file?: "cv.pdf" }, { tools: ["get_page", "save_page"], ms: 2500 }, { change: { tool: "save_page" } }, { assistant: "markdown" }, { pause: 1000 }]
//     user lines type in, tools show as the working state, change fires anymcp:changed with that object as its detail. The panel docks in its window
//     (so in a frame, beside the framed page), pauses off screen (not in a frame, where iOS Safari reports
//     it off screen after a small scroll; offscreenPause: true|false overrides), skips the animation for reduced motion, and screen
//     readers skip it. data-demo="/scene.json" plays a scene file on a loop; data-demo="" waits for anymcp.demo().
// data-offer="Get your own AI here" (or anymcp.offer(true|false|"text")): while the user is signed in with no agent, the mini bar
//   invites them; tapping it explains the agent with Turn on / Not now / Don't show again (per device, until anymcp.offer(true)).
//   Turn on fires anymcp:enable-request (cancelable): the host makes its MCP token and calls anymcp.enable(token). If it
//   doesn't within 10 s, the panel says so, with a link to data-offer-href (e.g. the app's settings). preventDefault() = the host takes it from there.
// It fires anymcp:status {on, url (the agent's, for an app whose own routes run there), setup, offered, push, pushAuto, bypass, messages, messagesAgent, messagesAct, unread, budgets: {chat, app, people,
// schedule} (each run's cap in USD, null = no cap; budgets is null until the agent's settings load), budgetsSet: [the kinds the user set]} after each check, and anymcp:changed {tool} when a write
// tool succeeded (refresh what's on screen), and anymcp:attach {file} when the user attaches a photo (the page may use it too), and anymcp:out when an agent on the app's Claude has spent what the app covers. Shares the page with other bars per agentbar.md v0.1.
// Look and behaviour follow the Agent Keyboard bar (its stylesheet, minus login/sandbox/notes).
(() => {
  const script = document.currentScript;
  const TENANT = script.dataset.tenant || location.hostname;
  const SERVICE = new URL(script.src).origin;
  const IDLE = script.dataset.label || "Whatsup?";
  const ID = "anymcp";
  const api = (window.anymcp = Object.assign(window.anymcp || {}, { enable, disable, refresh, demo, offer, push, pushAuto, bypass, budget, agentMessages, agentHandlesMessages, actOnMessages, open: () => expand() }));
  const KEY = (k) => `anymcp:${TENANT}:${k}`;
  const STYLE = ":host{all:initial}*,*:before,*:after{box-sizing:border-box}button{-webkit-appearance:none;appearance:none;-webkit-tap-highlight-color:transparent;outline:none;font:inherit}button:focus,button:focus-visible{outline:none}button::-moz-focus-inner{border:0}:host{--ak-bg:#0a0a0a;--ak-bg2:#111110;--ak-ink:#f5f1ea;--ak-ink2:#b8b2a7;--ak-ink3:#6f6a61;--ak-rule:#211f1c;--ak-line:#3d372e;--ak-accent:#fff;--ak-violet:#b794f6;--ak-ok:#6dd396;--ak-err:#f97066;--ak-mono:\"JetBrains Mono\",ui-monospace,SFMono-Regular,Menlo,monospace;--ak-serif:\"Instrument Serif\",Georgia,\"Times New Roman\",serif;--ak-sans:-apple-system,BlinkMacSystemFont,\"Segoe UI\",system-ui,Roboto,sans-serif;--ak-kb:0px;--ak-fs-input:16px;--panel-open-dur:.4s;--panel-close-dur:.35s;--panel-ease:cubic-bezier(.22,1,.36,1);--panel-translate-y:100px;--panel-blur:2px}:host(.ak-light){--ak-bg:#f7f5f0;--ak-bg2:#edeae3;--ak-ink:#151412;--ak-ink2:#4d4943;--ak-ink3:#857f75;--ak-rule:#e2ded6;--ak-line:#cbc5ba;--ak-accent:#151412;--ak-violet:#6d3fd1;--ak-ok:#1d7f46;--ak-err:#c33a2f}.ak-zone,.ak-overlay{font-family:var(--ak-mono)}.ak-zone{position:relative;width:100%;display:block;padding:0 calc(14px + var(--ak-aside,0px)) calc(10px + env(safe-area-inset-bottom,0px) + var(--ak-below,0px)) 14px;transition:padding-right var(--panel-open-dur) var(--panel-ease);font-family:var(--ak-mono);color:var(--ak-ink);touch-action:pan-y}.ak-zone{pointer-events:none}.ak-pill,.ak-composer,.ak-overlay,.ak-lightbox,.ak-mini{pointer-events:auto}.ak-bar{display:flex;justify-content:flex-end}.ak-stash{display:none}.ak-mini{display:flex;align-items:center;gap:9px;margin-left:auto;margin-right:0;width:auto;max-width:206px;height:44px;padding:0 15px 0 17px;border-radius:999px;border:1px solid color-mix(in srgb,var(--ak-ink) 13%,transparent);background:color-mix(in srgb,var(--ak-bg) 92%,transparent);box-shadow:0 7px 24px #00000047;backdrop-filter:blur(24px);-webkit-backdrop-filter:blur(24px);color:var(--ak-accent);cursor:pointer;animation:ak-pop .3s cubic-bezier(.2,.7,.2,1);transition:transform .16s ease,border-color .2s ease,color .2s ease}.ak-mini:hover{transform:scale(1.03)}.ak-mini:active{transform:scale(.98)}.ak-mini.done{color:var(--ak-ok);border-color:#6dd39666}.ak-mini.error{color:var(--ak-err);border-color:#f9706666}.ak-mini.browser-live{max-width:274px;padding-right:78px}.ak-mini.browser-live .ak-mini-arrow{display:none}.ak-mini.unread{position:relative}.ak-mini.unread:after{content:\"\";position:absolute;top:-4px;right:-4px;width:10px;height:10px;border-radius:50%;background:var(--ak-accent);border:2px solid var(--ak-bg)}.ak-mini-glyph{flex:none;width:18px;height:18px;display:block;filter:drop-shadow(0 0 6px color-mix(in srgb,var(--ak-accent) 50%,transparent));animation:ak-breathe 3.4s ease-in-out infinite}@keyframes ak-breathe{0%,to{transform:scale(1)}50%{transform:scale(1.09)}}.ak-mini-glyph.ak-custom{width:auto;height:14px;max-width:28px}.ak-mini-copy{position:relative;top:-.5px;flex:1;min-width:0;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--ak-mono);font-size:11.5px;line-height:1;letter-spacing:.015em}.ak-mini-arrow{flex:none;color:var(--ak-accent);opacity:.75}.ak-pill{width:206px;height:44px;padding:0 15px;margin:0;border-radius:999px;display:flex;align-items:center;background:color-mix(in srgb,var(--ak-bg) 96%,transparent);border:1px solid var(--ak-line);box-shadow:0 7px 24px #0000005c;backdrop-filter:blur(14px) saturate(140%);-webkit-backdrop-filter:blur(14px) saturate(140%);overflow:hidden;position:relative;cursor:pointer;animation:ak-pop .3s cubic-bezier(.2,.7,.2,1)}@keyframes ak-pop{0%{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}.ak-pill.thinking{border-color:#b794f680;box-shadow:0 8px 30px #9571e92e}.ak-pill.browser-live{width:274px;padding-right:78px}@keyframes ak-browser-pulse{0%,to{opacity:1;transform:scale(1)}50%{opacity:.45;transform:scale(.78)}}.ak-shimmer{position:absolute;inset:0;pointer-events:none;transform:translate(-100%);background:linear-gradient(90deg,transparent,color-mix(in srgb,var(--ak-ink) 5%,transparent),transparent);animation:ak-shimmer 1.6s infinite}@keyframes ak-shimmer{to{transform:translate(100%)}}.ak-stream{display:flex;align-items:center;gap:8px;width:100%;min-width:0}.ak-spin{flex:none;width:16px;height:16px;border-radius:50%;border:2px solid var(--ak-ink3);border-top-color:var(--ak-accent);animation:ak-spin .7s linear infinite}@keyframes ak-spin{to{transform:rotate(360deg)}}.ak-timer{flex:none;font-family:var(--ak-mono);font-size:10.5px;color:var(--ak-ink3);font-variant-numeric:tabular-nums}.ak-qbadge{flex:none;font-family:var(--ak-mono);font-size:10.5px;color:var(--ak-ink3)}.ak-ticker{position:relative;flex:1;min-width:0;height:16px;overflow:hidden;display:flex;align-items:center}.ak-line{position:absolute;left:0;right:0;height:100%;display:block;overflow-x:auto;overflow-y:hidden;white-space:nowrap;font-family:var(--ak-mono);font-size:10.5px;letter-spacing:.015em;line-height:16px;transform:translateY(0);opacity:1;transition:transform .6s cubic-bezier(.32,.08,.22,1),opacity .45s ease;scrollbar-width:none;-ms-overflow-style:none}.ak-line::-webkit-scrollbar{display:none}.ak-line.entering{transform:translateY(115%);opacity:0}.ak-line.exiting{transform:translateY(-115%);opacity:0}.ak-line.dim{color:var(--ak-ink3)}.ak-line.thinking{color:var(--ak-violet);font-style:italic}.ak-line.tool,.ak-line.assistant{color:var(--ak-accent)}:host(.ak-rainbow){--ak-rainbow:linear-gradient(90deg,#ff4f7f,#ff7a33,#22b45e,#3d93ff,#a36bff,#ff4f7f);}:host(.ak-rainbow.ak-light){--ak-rainbow:linear-gradient(90deg,#d6245a,#c04a08,#13803f,#1f6fd6,#7a3fd9,#d6245a);}:host(.ak-rainbow) .ak-mini:not(.done):not(.error) .ak-mini-copy,:host(.ak-rainbow) .ak-line.tool,:host(.ak-rainbow) .ak-line.assistant,:host(.ak-rainbow) .ak-t.asst .ak-t-mark:not(.ak-t-star),:host(.ak-rainbow) .ak-t.live .ak-t-body{background:var(--ak-rainbow) 0 0 / 200% 100%;-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;animation:ak-rainbow 8s linear infinite;}:host(.ak-rainbow) .ak-opt.selected:disabled{background:var(--ak-rainbow) 0 0 / 200% 100%,color-mix(in srgb,var(--ak-accent) 13%,transparent);-webkit-background-clip:text,padding-box;background-clip:text,padding-box;-webkit-text-fill-color:transparent;animation:ak-rainbow 8s linear infinite;position:relative;border-color:transparent;}:host(.ak-rainbow) .ak-opt.selected:disabled::before{content:\"\";position:absolute;inset:-1px;padding:1px;border-radius:inherit;pointer-events:none;background:var(--ak-rainbow) 0 0 / 200% 100%;animation:ak-rainbow 8s linear infinite;-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0);}@media (hover:hover){:host(.ak-rainbow) .ak-opt:hover:not(:disabled){background:var(--ak-rainbow) 0 0 / 200% 100%,color-mix(in srgb,var(--ak-accent) 12%,transparent);-webkit-background-clip:text,padding-box;background-clip:text,padding-box;-webkit-text-fill-color:transparent;animation:ak-rainbow 8s linear infinite;position:relative;border-color:transparent;}:host(.ak-rainbow) .ak-opt:hover:not(:disabled)::before{content:\"\";position:absolute;inset:-1px;padding:1px;border-radius:inherit;pointer-events:none;background:var(--ak-rainbow) 0 0 / 200% 100%;animation:ak-rainbow 8s linear infinite;-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0);}}:host(.ak-rainbow){animation:ak-accent-cycle 8s linear infinite;}:host(.ak-rainbow.ak-light){animation-name:ak-accent-cycle-light;}@media (prefers-reduced-motion: reduce){:host(.ak-rainbow),:host(.ak-rainbow) .ak-mini-copy,:host(.ak-rainbow) .ak-line,:host(.ak-rainbow) .ak-t-mark,:host(.ak-rainbow) .ak-t-body,:host(.ak-rainbow) .ak-opt,:host(.ak-rainbow) .ak-opt::before{animation:none;}}@keyframes ak-rainbow{to{background-position:-200% 0}}@keyframes ak-accent-cycle{0%,to{--ak-accent:#ff4f7f}20%{--ak-accent:#ff7a33}30%{--ak-accent:#e6b422}40%{--ak-accent:#22b45e}60%{--ak-accent:#3d93ff}80%{--ak-accent:#a36bff}}@keyframes ak-accent-cycle-light{0%,to{--ak-accent:#d6245a}20%{--ak-accent:#c04a08}30%{--ak-accent:#a07a00}40%{--ak-accent:#13803f}60%{--ak-accent:#1f6fd6}80%{--ak-accent:#7a3fd9}}@keyframes ak-shake{0%,to{transform:translate(0)}20%,60%{transform:translate(-5px)}40%,80%{transform:translate(5px)}}.ak-composer{background:color-mix(in srgb,var(--ak-bg) 96%,transparent);border:1px solid var(--ak-line);border-radius:8px;padding:4px 6px;display:flex;flex-direction:column;gap:4px;backdrop-filter:blur(14px) saturate(140%);-webkit-backdrop-filter:blur(14px) saturate(140%);box-shadow:0 6px 22px #00000080}.ak-ov-foot>.ak-composer{box-shadow:none;background:transparent}.ak-input-row{display:flex;align-items:flex-end;gap:2px}.ak-ta-wrap{position:relative;flex:1;min-width:0;display:flex}.ak-ta-wrap .ak-ta{width:100%;padding-left:8px}.ak-ta{flex:1;min-width:0;border:none;outline:none;resize:none;background:transparent;display:block;box-sizing:border-box;height:36px;min-height:36px;color:var(--ak-ink);font-family:var(--ak-mono);font-size:var(--ak-fs-input);line-height:20px;max-height:88px;padding:8px 4px;overflow-y:auto}.ak-ta::placeholder{color:var(--ak-ink3)}.ak-ta.ak-confirm::placeholder{color:var(--ak-accent);opacity:1}.ak-ta:disabled{opacity:.6}.ak-icon-btn{flex:none;width:36px;height:36px;border-radius:50%;border:none;background:transparent;color:var(--ak-ink2);line-height:0;cursor:pointer;position:relative;display:flex;align-items:center;justify-content:center;transition:color .2s ease,background .2s ease}.ak-icon-btn:hover{color:var(--ak-accent)}.ak-icon-btn:disabled{opacity:.4;cursor:default}.ak-send{color:var(--ak-accent);border-radius:8px}.ak-send:hover{background:color-mix(in srgb,var(--ak-accent) 10%,transparent)}.ak-send:disabled{background:transparent;color:var(--ak-ink3)}.ak-opt:focus-visible,.ak-menu-item:focus-visible{outline:1px solid color-mix(in srgb,var(--ak-accent) 72%,transparent);outline-offset:2px}.ak-mic.connecting,.ak-mic.live{color:var(--ak-accent)}.ak-mic.live:after{content:\"\";position:absolute;inset:4px;border-radius:50%;background:color-mix(in srgb,var(--ak-accent) 35%,transparent);animation:ak-ping 1.3s cubic-bezier(0,0,.2,1) infinite;z-index:-1}.ak-mic .ak-spin{width:15px;height:15px}@keyframes ak-ping{0%{transform:scale(.7);opacity:.7}80%,to{transform:scale(1.9);opacity:0}}.ak-note{font-family:var(--ak-mono);font-size:10px;color:var(--ak-ink3);padding:0 6px 2px}.ak-note.err{color:var(--ak-err)}.ak-chips{display:none;flex-wrap:wrap;gap:6px;padding:2px 4px 0}.ak-file{display:none}.ak-chip{position:relative;width:44px;height:44px;border-radius:10px;overflow:hidden;border:1px solid var(--ak-rule);background:var(--ak-bg2);cursor:default}.ak-chip:has(.ak-chip-img){cursor:zoom-in}.ak-chip.error{cursor:pointer}.ak-chip.error{border-color:var(--ak-err);cursor:pointer}.ak-chip.done{border-color:#6dd39699}.ak-chip-file{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;padding:5px 4px;color:var(--ak-ink2)}.ak-chip-file svg{color:var(--ak-accent);flex:0 0 auto}.ak-chip-ext{max-width:34px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--ak-mono);font-size:9px;line-height:1;color:var(--ak-ink3)}.ak-ta.ak-mask,.ak-tools-url input.ak-mask,.ak-secret input{-webkit-text-security:disc}.ak-chip-img{width:100%;height:100%;object-fit:cover;display:block}.ak-chip-ring{position:absolute;inset:0;background:conic-gradient(color-mix(in srgb,var(--ak-accent) 90%,transparent) calc(var(--p,0)*1%),#00000073 0);mask:radial-gradient(circle 22px at center,transparent 12px,#000 13px);-webkit-mask:radial-gradient(circle 22px at center,transparent 12px,#000 13px)}.ak-chip-ok{position:absolute;right:2px;bottom:2px;width:15px;height:15px;border-radius:50%;background:var(--ak-ok);color:#04140b;font-size:10px;display:flex;align-items:center;justify-content:center}.ak-chip-retry{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:var(--ak-err);font-size:16px;background:#00000059}.ak-chip-x{position:absolute;top:1px;right:1px;width:16px;height:16px;border-radius:50%;border:none;background:#000000a6;color:#fff;font-size:9px;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center}.ak-overlay{position:fixed;inset:0;z-index:1;background:var(--ak-bg);color:var(--ak-ink);display:flex;flex-direction:column;height:100vh;height:100dvh;transform:translateY(var(--panel-translate-y));opacity:0;filter:blur(var(--panel-blur));pointer-events:none;will-change:transform,opacity;transition:transform var(--panel-close-dur) var(--panel-ease),opacity var(--panel-close-dur) ease,filter var(--panel-close-dur) ease}:host(.ak-dropping) .ak-mini,:host(.ak-dropping) .ak-pill{outline:2px dashed var(--ak-accent);outline-offset:3px}:host(.ak-dropping) .ak-overlay[data-open=true]:after{content:\"Drop to attach\";position:absolute;inset:10px;z-index:5;pointer-events:none;display:flex;align-items:center;justify-content:center;border:2px dashed var(--ak-accent);border-radius:12px;background:color-mix(in srgb,var(--ak-accent) 6%,transparent);color:var(--ak-accent);font:500 14px/1 var(--ak-mono);letter-spacing:.04em}.ak-overlay[data-open=true]{transform:translateY(var(--ak-dismiss-y,0px));opacity:var(--ak-dismiss-opacity,1);filter:blur(0);pointer-events:auto;transition:transform var(--panel-open-dur) var(--panel-ease),opacity var(--panel-open-dur) ease,filter var(--panel-open-dur) ease}:host(.ak-docked) .ak-overlay{left:auto;width:clamp(380px,34vw,480px);border-left:1px solid var(--ak-rule)}:host(.ak-docked){--panel-blur:0px}:host(.ak-demo:not(.ak-docked)) .ak-overlay{top:auto;height:60%;border-top:1px solid var(--ak-rule)}:host(.ak-demo) .ak-ov-foot{padding-bottom:10px}@media(max-width:640px){:host(.ak-demo:not(.ak-docked)) .ak-overlay{height:40%}}:host(.ak-docked) .ak-overlay:not([data-open=true]){transform:translate(100%)}:host(.ak-docked) .ak-ov-scroll{padding-top:52px}.ak-overlay.ak-dragging{transition:none!important}.ak-ov-close,.ak-ov-settings{position:absolute;top:calc(8px + env(safe-area-inset-top,0px) + var(--ak-vvt, 0px));z-index:2;width:34px;height:34px;border-radius:50%;border:1px solid color-mix(in srgb,var(--ak-ink) 9%,transparent);background:color-mix(in srgb,var(--ak-bg) 55%,transparent);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);box-shadow:0 2px 10px #0006;color:var(--ak-ink2);line-height:0;cursor:pointer;display:flex;align-items:center;justify-content:center}.ak-ov-close{right:10px}:host(.ak-docked) .ak-ov-close svg{transform:rotate(-90deg)}.ak-ov-settings{left:10px}.ak-ov-close:hover,.ak-ov-settings:hover,.ak-ov-settings.on{color:var(--ak-accent);background:color-mix(in srgb,var(--ak-bg) 72%,transparent)}.ak-menu{position:absolute;z-index:4;top:calc(48px + env(safe-area-inset-top,0px) + var(--ak-vvt, 0px));left:10px;min-width:160px;padding:5px;background:color-mix(in srgb,var(--ak-bg) 98%,transparent);border:1px solid var(--ak-rule);border-radius:11px;box-shadow:0 10px 34px #0000008c;-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);display:flex;flex-direction:column;gap:1px;animation:ak-pop .16s cubic-bezier(.2,.7,.2,1)}.ak-menu-id{font-family:var(--ak-mono);font-size:10.5px;color:var(--ak-ink3);padding:7px 11px 8px;margin-bottom:3px;border-bottom:1px solid var(--ak-rule);max-width:220px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.ak-menu-item{text-decoration:none;position:relative;display:flex;align-items:center;gap:11px;width:100%;padding:9px 11px;border-radius:7px;border:none;background:none;cursor:pointer;font-family:var(--ak-mono);font-size:13px;color:var(--ak-ink2);text-align:left}.ak-menu-item svg{width:16px;height:16px;color:var(--ak-ink3);flex:none}.ak-menu-item:hover{background:color-mix(in srgb,var(--ak-ink) 5%,transparent);color:var(--ak-ink)}.ak-menu-item:hover svg{color:var(--ak-accent)}.ak-menu-item[aria-expanded=false] svg{transform:rotate(-90deg)}.ak-menu-item[data-tip]:after{content:attr(data-tip);position:absolute;left:calc(100% + 8px);top:50%;width:max-content;max-width:238px;padding:7px 9px;border-radius:7px;border:1px solid color-mix(in srgb,var(--ak-ink) 9%,transparent);background:color-mix(in srgb,var(--ak-bg) 98%,transparent);color:var(--ak-ink2);box-shadow:0 8px 26px #00000075;font-size:11px;line-height:1.35;white-space:normal;text-align:left;opacity:0;transform:translate(-4px,-50%);pointer-events:none;transition:opacity .14s ease,transform .14s ease;z-index:5}.ak-menu-item[data-tip]:before{content:\"\";position:absolute;left:calc(100% + 3px);top:50%;width:8px;height:8px;background:color-mix(in srgb,var(--ak-bg) 98%,transparent);border-left:1px solid color-mix(in srgb,var(--ak-ink) 9%,transparent);border-bottom:1px solid color-mix(in srgb,var(--ak-ink) 9%,transparent);opacity:0;transform:translate(-4px,-50%) rotate(45deg);pointer-events:none;transition:opacity .14s ease,transform .14s ease;z-index:6}.ak-menu-item[data-tip]:hover:after,.ak-menu-item[data-tip]:focus-visible:after{opacity:1;transform:translateY(-50%)}.ak-menu-item[data-tip]:hover:before,.ak-menu-item[data-tip]:focus-visible:before{opacity:1;transform:translateY(-50%) rotate(45deg)}.ak-menu-item:disabled{cursor:default;color:color-mix(in srgb,var(--ak-ink2) 38%,transparent)}.ak-menu-item:disabled svg{color:color-mix(in srgb,var(--ak-ink3) 38%,transparent)}.ak-menu-item:disabled:hover{background:none;color:color-mix(in srgb,var(--ak-ink2) 38%,transparent)}.ak-menu-item:disabled:hover svg{color:color-mix(in srgb,var(--ak-ink3) 38%,transparent)}.ak-menu{top:0;left:0;right:0;bottom:0;padding:calc(52px + env(safe-area-inset-top,0px) + var(--ak-vvt, 0px)) max(10px,calc((100% - 600px) / 2)) calc(10px + env(safe-area-inset-bottom,0px));border:none;border-radius:0;box-shadow:none;background:var(--ak-bg);overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain}.ak-menu>*{flex-shrink:0}.ak-ov-settings.on{z-index:5}.ak-menu-id{max-width:none}.ak-menu .ak-tools{width:auto;max-height:none;overflow:visible}.ak-sched-d{flex:1;min-width:0}.ak-sched-d summary{cursor:pointer;list-style:none;white-space:pre-line;overflow-wrap:anywhere}.ak-sched-d summary::-webkit-details-marker{display:none}.ak-sched-d:not([open]) summary{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}.ak-menu-item[data-tip]:before{display:none}.ak-menu-item[data-tip]:after{left:38px;top:calc(100% - 4px);transform:translateY(-4px)}.ak-menu-item[data-tip]:hover:after,.ak-menu-item[data-tip]:focus-visible:after{transform:none}@media(hover:none){.ak-menu-item[data-tip]:after{display:none}}.ak-menu-rule{height:1px;margin:3px 6px;background:var(--ak-rule)}.ak-menu-spin{width:16px;height:16px;border-width:2px}.ak-ov-scroll{position:relative;flex:1;display:flex;flex-direction:column;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:calc(52px + env(safe-area-inset-top,0px)) 18px 10px;scrollbar-width:none;-ms-overflow-style:none;touch-action:pan-y;overscroll-behavior:contain}.ak-ov-scroll::-webkit-scrollbar{display:none;width:0;height:0}.ak-overlay{touch-action:pan-y}.ak-ov-list{max-width:860px;width:100%;margin:auto auto 0}.ak-ov-sentinel{flex:none;height:1px}.ak-ov-foot{padding:6px 14px;padding-bottom:calc(10px + max(env(safe-area-inset-bottom,0px),var(--ak-kb)));max-width:888px;box-sizing:border-box;width:100%;margin:0 auto}.ak-t{display:flex;gap:9px;font-size:13px;line-height:1.6;margin:0 0 10px;word-wrap:break-word;overflow-wrap:anywhere}.ak-t-mark{flex:none;width:13px;text-align:center;user-select:none}.ak-t-body{flex:1;min-width:0;white-space:pre-wrap}.ak-t.user{color:var(--ak-ink2);margin-top:18px}.ak-t.user .ak-t-mark{color:var(--ak-ink3)}.ak-t.asst{color:var(--ak-ink)}.ak-t.asst .ak-t-mark{color:var(--ak-accent)}.ak-t.asst .ak-t-body{white-space:normal}.ak-t.error,.ak-t.error .ak-t-mark{color:var(--ak-err)}.ak-t.tool{color:var(--ak-ink2);margin-bottom:4px}.ak-t.tool .ak-t-mark{color:var(--ak-ok)}.ak-tool-summary{list-style:none;cursor:pointer;color:var(--ak-ink3)!important}.ak-tool-summary::-webkit-details-marker{display:none}.ak-tool-summary .ak-t-mark{color:var(--ak-ink3)}.ak-tool-summary:focus-visible{outline:1px solid color-mix(in srgb,var(--ak-accent) 72%,transparent);outline-offset:2px}.ak-tool-chevron{display:flex;align-items:center;justify-content:center}.ak-tool-chevron svg{transform:rotate(-90deg);transition:transform .16s ease}.ak-tool-group:not([open])>.ak-tool-detail{display:none}.ak-tool-group[open] .ak-tool-chevron svg{transform:none}.ak-t.live,.ak-t.live .ak-t-body{color:var(--ak-accent)}.ak-t-star{color:var(--ak-accent);animation:ak-star 1.2s ease-in-out infinite}@keyframes ak-star{0%,to{opacity:1}50%{opacity:.35}}.ak-t .ak-t-body p{margin:0 0 8px}.ak-t .ak-t-body p:last-child{margin-bottom:0}.ak-t .ak-t-body ul,.ak-t .ak-t-body ol{margin:0 0 8px;padding-left:18px}.ak-t .ak-t-body h1,.ak-t .ak-t-body h2,.ak-t .ak-t-body h3,.ak-t .ak-t-body h4,.ak-t .ak-t-body h5,.ak-t .ak-t-body h6{font-weight:600;margin:12px 0 6px;line-height:1.35}.ak-t .ak-t-body h1{font-size:15px}.ak-t .ak-t-body h2{font-size:14px}.ak-t .ak-t-body h3{font-size:13.5px}.ak-t .ak-t-body h4,.ak-t .ak-t-body h5,.ak-t .ak-t-body h6{font-size:13px}.ak-t .ak-t-body h1:first-child,.ak-t .ak-t-body h2:first-child,.ak-t .ak-t-body h3:first-child,.ak-t .ak-t-body h4:first-child,.ak-t .ak-t-body h5:first-child,.ak-t .ak-t-body h6:first-child{margin-top:0}.ak-t .ak-t-body blockquote{margin:0 0 8px;padding-left:10px;border-left:2px solid var(--ak-rule);color:var(--ak-ink2)}.ak-t .ak-t-body hr{border:0;border-top:1px solid var(--ak-rule);margin:10px 0}.ak-t .ak-t-body code{font-size:12px;background:var(--ak-bg2);padding:1px 5px;border-radius:4px}.ak-t .ak-t-body pre{background:var(--ak-bg2);border:1px solid var(--ak-rule);border-radius:6px;padding:0;overflow:hidden;margin:0 0 8px}.ak-t .ak-t-body pre code{background:none;display:block;padding:10px 12px;overflow-x:auto}.ak-t .ak-t-body pre{display:flex;flex-direction:row-reverse;align-items:center}.ak-t .ak-t-body pre code{flex:1;min-width:0}.ak-bypass{position:absolute;z-index:2;top:calc(14px + env(safe-area-inset-top,0px) + var(--ak-vvt, 0px));left:52px;padding:4px 9px;border-radius:999px;border:1px solid color-mix(in srgb,var(--ak-accent) 45%,transparent);color:var(--ak-accent);font-size:10.5px;line-height:1.2;pointer-events:none;background:color-mix(in srgb,var(--ak-bg) 88%,transparent);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}.ak-tools{display:flex;flex-direction:column;gap:1px;max-height:min(62vh,440px);overflow-y:auto;overscroll-behavior:contain;width:min(300px,calc(100vw - 40px))}.ak-tools-h{font-family:var(--ak-mono);font-size:10.5px;color:var(--ak-ink3);padding:9px 11px 4px;text-transform:uppercase;letter-spacing:.06em}.ak-tools-acct{text-transform:none;letter-spacing:0;font-size:12px;overflow-wrap:anywhere}.ak-tools-p{margin:0;padding:4px 11px 8px;font-size:12.5px;line-height:1.4;color:var(--ak-ink2)}.ak-tools-p ol{margin:4px 0 0;padding-left:18px}.ak-tools-p li{margin:2px 0;overflow-wrap:anywhere}.ak-tools-p a{color:var(--ak-accent);text-underline-offset:2px}.ak-tools-p code{font-size:11.5px;color:var(--ak-ink)}.ak-tools-copy{display:inline-grid;place-items:center;vertical-align:middle;width:28px;height:28px;margin-left:4px;padding:0;border:1px solid var(--ak-rule);border-radius:5px;background:var(--ak-bg2);color:var(--ak-ink3);cursor:pointer}.ak-tools-copy:hover,.ak-tools-copy:focus-visible{color:var(--ak-ink)}.ak-menu-err{color:var(--ak-err)}.ak-menu-err:empty{display:none}.ak-tools .ak-peer{padding-left:11px}.ak-pick{max-width:48%}.ak-tools-x{border:none;background:none;color:var(--ak-ink3);cursor:pointer;min-width:44px;min-height:44px;display:flex;align-items:center;justify-content:center;border-radius:7px}.ak-tools-x:hover{color:var(--ak-accent)}.ak-tools-url{display:flex;align-items:flex-end;gap:2px;margin:4px 11px 8px;padding:0 0 0 4px;border:1px solid var(--ak-line);border-radius:8px}.ak-skill{padding:0 11px 6px;font-size:12px;color:var(--ak-ink3)}.ak-skill summary{cursor:pointer;min-height:28px;display:flex;align-items:center}.ak-skill pre{margin:0 0 6px;max-height:160px;overflow:auto;white-space:pre-wrap;font-size:11px;background:var(--ak-bg2);border:1px solid var(--ak-rule);border-radius:6px;padding:8px;color:var(--ak-ink2)}.ak-skill-acts{display:flex;gap:6px}.ak-tools-url textarea,.ak-tools-url input{flex:1;min-width:0;font-family:var(--ak-mono);font-size:var(--ak-fs-input);line-height:20px;background:transparent;color:var(--ak-ink);border:none;outline:none;resize:none;padding:8px 4px}.ak-tools-url ::placeholder{color:var(--ak-ink3)}.ak-pick{position:relative;flex:none;display:flex;align-items:center;gap:4px;min-height:36px;padding:0 4px;color:var(--ak-ink2);cursor:pointer}.ak-pick:hover,.ak-pick:focus-within{color:var(--ak-accent)}.ak-pick select{position:absolute;inset:0;width:100%;opacity:0;font-size:16px;cursor:pointer}.ak-peer{display:flex;align-items:center;gap:8px;padding:4px 12px 4px 38px;font-size:13px;color:var(--ak-ink2)}.ak-peer span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ak-copy-code{flex:none;align-self:flex-start;display:grid;place-items:center;width:44px;height:44px;padding:0;border:0;background:none;color:var(--ak-ink3);cursor:pointer}.ak-copy-code svg{box-sizing:border-box;width:26px;height:26px;padding:5px;border:1px solid var(--ak-rule);border-radius:5px;pointer-events:none}.ak-copy-code:focus-visible{color:var(--ak-ink)}@media (hover:hover){.ak-copy-code:hover{color:var(--ak-ink)}}.ak-t .ak-t-body a{color:var(--ak-accent);text-decoration:underline;text-underline-offset:2px;overflow-wrap:anywhere}.ak-t .ak-t-body a:hover{color:var(--ak-accent)}.ak-t.queued{opacity:.5}.ak-t-thumbs{display:flex;flex-wrap:wrap;gap:6px;margin:2px 0 8px}.ak-t-thumbs img{width:56px;height:56px;object-fit:cover;border-radius:6px;border:1px solid var(--ak-rule);display:block;cursor:zoom-in}.ak-lightbox{position:fixed;inset:0;z-index:5;background:#000000e6;display:flex;align-items:center;justify-content:center;cursor:zoom-out;animation:ak-fade .15s ease;touch-action:none;overscroll-behavior:contain}.ak-lightbox img{max-width:94vw;max-height:90vh;border-radius:8px;display:block;user-select:none;-webkit-user-drag:none}.ak-submit{border:1px solid var(--ak-rule);border-radius:6px;padding:8px 10px;margin:2px 0 8px;font-size:12px}.ak-submit .ak-t-thumbs img{width:100%;height:140px;object-position:top}.ak-shown .ak-t-thumbs{flex-wrap:wrap;margin-top:8px}.ak-shown .ak-t-thumbs img{width:auto;height:auto;max-width:100%;max-height:240px;object-fit:contain}.ak-submit a{color:inherit}.ak-submit p{margin:6px 0}.ak-view{outline:none;position:fixed;inset:var(--ak-vvt,0px) 0 var(--ak-kb,0px);z-index:6;background:var(--ak-bg);color:var(--ak-ink);display:flex;flex-direction:column;pointer-events:auto;font-family:var(--ak-mono);font-size:12.5px}.ak-view-bar{display:flex;align-items:center;gap:8px;padding:8px 12px}.ak-view-bar:first-child{padding-top:calc(8px + env(safe-area-inset-top))}.ak-view-bar:last-child{padding-bottom:calc(8px + env(safe-area-inset-bottom))}:host(.ak-kbd) .ak-view-bar{padding-top:8px;padding-bottom:8px}.ak-view-bar span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ak-view-hint{margin:0;padding:0 12px 8px;color:var(--ak-ink2);line-height:1.4}:host(.ak-kbd) .ak-view-hint{display:none}.ak-view-stage{flex:1;min-height:0;display:flex;align-items:flex-start;justify-content:center;background:#fff;touch-action:none;overscroll-behavior:contain;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}.ak-view-stage canvas{max-width:100%;max-height:100%;display:block}.ak-view input{flex:1;min-width:0;min-height:44px;font:16px var(--ak-mono);color:var(--ak-ink);background:var(--ak-bg2);border:1px solid var(--ak-line);border-radius:8px;padding:0 12px;outline:none}.ak-view input:focus{border-color:var(--ak-accent)}.ak-view-pick{position:absolute;inset:auto 0 0;max-height:60%;overflow:auto;background:var(--ak-bg);border-top:1px solid var(--ak-line);padding:12px;display:flex;flex-direction:column;gap:7px}.ak-view-pick p{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}.ak-view-pick .ak-opt{text-align:left;flex:none}.ak-submit dl{margin:6px 0 0}.ak-submit dt{color:var(--ak-ink3)}.ak-submit dd{margin:0 0 6px;white-space:pre-wrap;overflow-wrap:anywhere}.ak-t-attach{display:flex;align-items:center;gap:5px;color:var(--ak-ink3);font-size:11px;margin:1px 0 5px}.ak-empty{position:absolute;left:0;right:0;top:calc(50% + var(--ak-vvt,0px) / 2);transform:translateY(-50%);transition:top .25s ease;display:flex;justify-content:center;color:color-mix(in srgb,var(--ak-ink3) 42%,transparent)}.ak-empty-mark{width:36px;height:auto;display:block}.ak-empty-mark.ak-custom{width:auto;height:36px;max-width:56px}.ak-skel-row{position:relative;height:13px;margin:0 0 14px;border-radius:5px;background:var(--ak-bg2);overflow:hidden}.ak-skel-row:first-child{margin-top:4px}.ak-opts{display:flex;flex-wrap:wrap;gap:7px;margin:4px 0 8px}a.ak-opt{display:inline-block;text-decoration:none}.ak-opt{font-family:var(--ak-mono);font-size:12.5px;line-height:1.2;color:var(--ak-ink);background:color-mix(in srgb,var(--ak-accent) 6%,transparent);border:1px solid var(--ak-line);border-radius:8px;padding:7px 12px;cursor:pointer;transition:color .16s ease,background .16s ease,border-color .16s ease}@media(hover:hover){.ak-opt:hover:not(:disabled){color:var(--ak-accent);border-color:var(--ak-accent);background:color-mix(in srgb,var(--ak-accent) 12%,transparent)}}.ak-opt:active:not(:disabled){transform:translateY(1px)}.ak-opt:disabled{cursor:default;opacity:.42}.ak-opt-quiet{margin-left:auto;color:var(--ak-ink2);background:none;border-color:transparent}.ak-opt.selected:disabled{opacity:1;color:var(--ak-accent);border-color:color-mix(in srgb,var(--ak-accent) 68%,transparent);background:color-mix(in srgb,var(--ak-accent) 13%,transparent)}@media(pointer:coarse){.ak-opt{min-height:44px;padding:10px 12px}.ak-menu-item{min-height:44px}.ak-tool-summary{min-height:44px;align-items:center}}.ak-secret{border:1px solid var(--ak-line);border-radius:8px;padding:10px 12px;margin:4px 0 8px;background:var(--ak-bg2)}.ak-secret p{margin:0 0 6px}.ak-secret-row{display:flex;gap:7px}.ak-secret input{flex:1;min-width:0;min-height:44px;border:1px solid var(--ak-line);border-radius:8px;padding:0 10px;background:var(--ak-bg);color:var(--ak-ink);font-family:var(--ak-mono);font-size:16px}.ak-secret-err{color:var(--ak-err)}.ak-secret-fine{font-family:var(--ak-mono);font-size:10px;color:var(--ak-ink3);margin:6px 0 0!important}.ak-secret-ok{color:var(--ak-ok)}@media(prefers-reduced-motion:reduce){.ak-shimmer,.ak-mic.live:after,.ak-mini-glyph{animation:none!important}.ak-line{transition:opacity .2s ease!important}.ak-tool-chevron svg{transition:none}:host{--panel-open-dur:0ms;--panel-close-dur:0ms;--panel-translate-y:0px;--panel-blur:0px}}";

  // ---- state ----
  let agent = null, flow = null, mcpToken = null, deadline = 0, DEMO = script.dataset.demo != null, TAKE = script.dataset.takeover != null, // TAKE: only the Take over view, on the runtime's own page inside Telegram (its /takeover)
     demoRun = 0, coveredBy = null; // coveredBy: another bar whose full-screen sheet is open
  let history = [], start = 0, loaded = false, busy = false, queue = [], connErr = "", convFails = 0;
  let job = { phase: "idle" }; // sending | streaming {startedAt, line, lineState, text, parts} | done {summary} | error {message}
  let expanded = false, voice = "idle", menuOpen = false, pendingAct = null, offArmed = false, toolsOpen = false, permsOpen = false, connecting = null, liCode = false, liNote = "", tools = null, justAdded = "";
  let pollT = 0, convT = 0, doneT = 0;
  let setupName = null, hosted = null, provWin = null; // hosted: the app pays for agents with its own Claude ({usd, days, max, hours}): no sign-ins // the app's setup provider (its anymcp.json `setup`), if any; the tab opened for it in the tap
  let signedIn = false, known = false, offerText = null, offerErr = "", offerT = 0; // invite mode
  const OFFER_HREF = (() => { try { const u = new URL(script.dataset.offerHref, location.href); return /^https?:$/.test(u.protocol) ? u.href : ""; } catch { return ""; } })();

  // ---- tiny DOM helpers ----
  const l = (tag, cls, fn) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    fn?.(e);
    return e;
  };
  const on = (e, t, f, o) => e.addEventListener(t, f, o);
  const show = (e, v) => (e.style.display = v ? "" : "none");
  const clear = (e) => e.replaceChildren();
  const ICONS = { // Lucide (lucide.dev, ISC licence)
    paperclip: '<path d="m16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551"/>',
    camera: '<path d="M13.997 4a2 2 0 0 1 1.76 1.05l.486.9A2 2 0 0 0 18.003 7H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h1.997a2 2 0 0 0 1.759-1.048l.489-.904A2 2 0 0 1 10.004 4z"/><circle cx="12" cy="13" r="3"/>',
    mic: '<path d="M12 19v3M19 10v2a7 7 0 0 1-14 0v-2"/><rect x="9" y="2" width="6" height="13" rx="3"/>',
    stop: '<rect width="18" height="18" x="3" y="3" rx="2" fill="currentColor"/>', // square
    "arrow-up": '<path d="m5 12 7-7 7 7M12 19V5"/>',
    "arrow-right": '<path d="M5 12h14m-7-7 7 7-7 7"/>',
    "chevron-down": '<path d="m6 9 6 6 6-6"/>',
    trash: '<path d="M10 11v6m4-6v6m5-11v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
    copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    send: '<path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z"/><path d="m21.854 2.147-10.94 10.939"/>',
    retry: '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>', // rotate-cw
    restart: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>', // rotate-ccw
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
    wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z"/>',
    "chevron-left": '<path d="m15 18-6-6 6-6"/>',
    settings: '<path d="M14 17H5M19 7h-9"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>', // settings-2
  };
  const svg = (name, size) => icon(name, size).outerHTML; // for markdown's HTML strings
  function icon(name, size = 18) {
    const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: size, height: size, fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }))
      s.setAttribute(k, String(v));
    s.innerHTML = ICONS[name] ?? "";
    return s;
  }
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const flat = (s) => String(s ?? "").replace(/\[([^\]]+)\]\(https?:\/\/[^\s)]+\)/g, "$1").replace(/\s+/g, " ").trim();
  const tail = (s) => ((s = flat(s)).length > 90 ? s.slice(-90) : s);
  const head = (s, n = 140) => ((s = flat(s)).length > n ? s.slice(0, n - 1) + "\u2026" : s);
  const clock = (ms) => {
    const t = Math.max(0, Math.floor(ms / 1000));
    return `${Math.floor(t / 60)}:${t % 60 < 10 ? "0" : ""}${t % 60}`;
  };
  const WORDS = ["Thinking", "Pondering", "Working", "Cooking", "Crunching", "Percolating", "Noodling", "Conjuring"];
  const word = (start) => (reduced() ? WORDS[0] : WORDS[Math.floor(Math.max(0, Date.now() - start) / 2000) % WORDS.length]);

  // ---- markdown (escaped first; links only http/https) ----
  const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  function inline(s) {
    const keep = [], k = (h) => `\uE000${keep.push(h) - 1}\uE000`, a = (u, t) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${t}</a>`;
    return s
      .replace(/`([^`]+)`/g, (_, c) => k(`<code>${c}</code>`))
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, t, u) => k(a(u, t)))
      .replace(/https?:\/\/[^\s<>()\uE000]*[^\s<>().,;:!?'"\uE000]/g, (u) => k(a(u, u)))
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
      .replace(/\uE000(\d+)\uE000/g, (_, i) => keep[+i] ?? "");
  }
  // ```secret NAME [scope]: a key card. The value goes to the page's anymcp.secret hook, never into the chat.
  // Its parts are already escaped (md escapes the source); NAME and scope match safe patterns.
  const appHost = esc(location.hostname);
  // NAME_REDIRECT_LINK: a tool sign-in's localhost link, for the agent's own sign-in (Claude Code's), never the app.
  const isLink = (name) => /_REDIRECT_LINK$/.test(name);
  function secretCard(name, scope, hint) {
    const form = typeof window.anymcp?.secret === "function" || isLink(name)
      ? `<div class="ak-secret-row"><input type="text" autocomplete="off" autocapitalize="off" spellcheck="false" data-1p-ignore data-lpignore="true" aria-label="${name}"><button type="button" class="ak-opt ak-secret-save">Save</button></div><p class="ak-secret-err" role="alert"></p><p class="ak-secret-fine">${isLink(name) ? "Goes straight to your agent's sign-in, never into the chat." : `Goes straight to ${appHost}. The chat agent never sees it.`}</p>`
      : `<p>This page can't take keys. Open ${appHost} settings to add it.</p>`;
    return `<div class="ak-secret" data-name="${name}"${scope ? ` data-scope="${scope}"` : ""}><p>${appHost} \u00b7 <strong>${name}</strong>${scope ? ` \u00b7 ${scope}` : ""}</p>${hint ? `<p>${inline(hint)}</p>` : ""}${form}</div>`;
  }
  const savedText = (c) => `${c.dataset.name} saved${c.dataset.scope ? ` for ${c.dataset.scope}` : ""}`;
  function markSaved(c) {
    for (const x of c.querySelectorAll(".ak-secret-err,.ak-secret-fine")) x.remove();
    c.querySelector(".ak-secret-row")?.replaceWith(l("p", "ak-secret-ok", (p) => (p.textContent = "Saved \u2713")));
  }
  async function saveSecret(c) {
    const input = c.querySelector("input"), btn = c.querySelector(".ak-secret-save"), err = c.querySelector(".ak-secret-err");
    if (!input.value || btn.disabled) return;
    btn.disabled = true;
    err.textContent = "";
    try {
      await (isLink(c.dataset.name) ? toolSet({ action: "paste", link: input.value }) : window.anymcp.secret({ name: c.dataset.name, scope: c.dataset.scope, value: input.value }));
    } catch (e) {
      err.textContent = e?.message || "Couldn't save it. Try again.";
      return void (btn.disabled = false);
    }
    input.value = "";
    markSaved(c);
    submit({ text: savedText(c) });
  }
  function md(src) {
    const lines = esc(src).replace(/\r\n?/g, "\n").split("\n"), out = [];
    let p = [], ul = [], ol = [], q = [], start = 1, i = 0;
    const flush = () => {
      if (p.length) out.push(`<p>${inline(p.join(" "))}</p>`);
      if (ul.length) out.push(`<ul>${ul.map((x) => `<li>${inline(x)}</li>`).join("")}</ul>`);
      if (ol.length) out.push(`<ol${start !== 1 ? ` start="${start}"` : ""}>${ol.map((x) => `<li>${inline(x)}</li>`).join("")}</ol>`);
      if (q.length) out.push(`<blockquote><p>${inline(q.join(" "))}</p></blockquote>`);
      p = []; ul = []; ol = []; q = [];
    };
    while (i < lines.length) {
      const s = lines[i], fence = s.match(/^```(.*)$/);
      if (fence) {
        flush();
        const key = fence[1].trim().match(/^secret\s+([A-Z][A-Z0-9_]{0,63})(?:\s+([\w-]{1,64}))?$/);
        const lang = fence[1].trim().toLowerCase(), body = [];
        for (i++; i < lines.length && !/^```/.test(lines[i]); i++) body.push(lines[i]);
        i++;
        if (key) {
          out.push(secretCard(key[1], key[2], body.find((x) => x.trim())?.trim()));
          continue;
        }
        // ```signin: a sign-in link (the URL, then an optional button label), opened as a popup so the sign-in page can close itself once approved.
        const [su, sl] = lang === "signin" ? body.map((x) => x.trim()).filter(Boolean) : [];
        if (su && /^https?:\/\/[^\s"<>]+$/.test(su)) {
          out.push(`<p><a class="ak-opt ak-signin" href="${su}" target="_blank" rel="noopener">${sl?.slice(0, 80) || `Sign in to ${su.match(/^https?:\/\/([^/:?#]+)/)[1]}`}</a></p>`);
          continue;
        }
        const opts = lang === "options" ? body.map((o) => o.replace(/^\s*[-*]\s+/, "").trim()).filter(Boolean) : [];
        out.push(opts.length
          ? `<div class="ak-opts">${opts.map((o) => `<button type="button" class="ak-opt" data-send="${o}">${o}</button>`).join("")}</div>`
          : `<pre><button type="button" class="ak-copy-code" aria-label="Copy code" title="Copy">${svg("copy", 14)}</button><code>${body.join("\n")}</code></pre>`);
        continue;
      }
      let m;
      if ((m = s.match(/^(#{1,6})\s+(.*)$/))) { flush(); out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); }
      else if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(s)) { flush(); out.push("<hr>"); }
      else if ((m = s.match(/^&gt;\s?(.*)$/))) { if (p.length || ul.length || ol.length) flush(); q.push(m[1]); }
      else if ((m = s.match(/^\s*[-*]\s+(.*)$/))) { if (p.length || ol.length || q.length) flush(); ul.push(m[1]); }
      else if ((m = s.match(/^\s*(\d{1,3})[.)]\s+(.*)$/))) { if (p.length || ul.length || q.length) flush(); if (!ol.length) start = +m[1] || 1; ol.push(m[2]); }
      else if (!s.trim()) flush();
      else { if (ul.length || ol.length || q.length) flush(); p.push(s.trim()); }
      i++;
    }
    flush();
    return out.join("");
  }

  // ---- host + shadow root ----
  const host = document.createElement("div");
  host.id = "anymcp-host";
  host.style.cssText = "position:fixed;inset:auto 0 0 0;z-index:2147483000;pointer-events:none;";
  const root = host.attachShadow({ mode: "open" });
  root.append(l("style", "", (s) => (s.textContent = STYLE)));
  for (const t of ["gesturestart", "gesturechange", "gestureend"]) on(host, t, (e) => e.preventDefault());
  let lastTap = 0; // no double-tap zoom on the bar
  on(host, "touchend", (e) => {
    const now = Date.now();
    if (now - lastTap < 350 && !e.target?.closest?.("button, textarea, input, a")) e.preventDefault();
    lastTap = now;
  }, { passive: false });

  // Fonts and colours, picked from the host page like Agent Keyboard does.
  if (!document.getElementById("ak-fonts")) {
    const link = (rel, href, x) => l("link", "", (e) => Object.assign(e, { rel, href }, x));
    document.head.append(
      link("preconnect", "https://fonts.googleapis.com"),
      link("preconnect", "https://fonts.gstatic.com", { crossOrigin: "anonymous" }),
      link("stylesheet", "https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@1&family=JetBrains+Mono:wght@400;500&display=swap", { id: "ak-fonts" }),
    );
  }
  function theme() {
    const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    if (!ctx) return { light: false, accent: "" };
    const px = (c) => (CSS.supports("color", c) ? (ctx.clearRect(0, 0, 1, 1), (ctx.fillStyle = c), ctx.fillRect(0, 0, 1, 1), ctx.getImageData(0, 0, 1, 1).data) : null);
    const lum = (rgb) => {
      const [r, g, b] = Array.from(rgb, (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const hs = getComputedStyle(document.documentElement), bs = getComputedStyle(document.body);
    const bg = [bs.backgroundColor, hs.backgroundColor].map(px).find((d) => d && d[3] >= 128);
    const t = script.dataset.theme;
    // Like Agent Keyboard: a light panel on dark pages, a dark one on light pages.
    const light = t ? t === "light" : !!bg && lum(bg) < 0.18;
    const base = lum(light ? [247, 245, 240] : [10, 10, 10]), to = light ? 0 : 255;
    const candidates = [script.dataset.accent, ...["--brand", "--primary", "--color-primary", "--accent", "--color-accent"].map((v) => hs.getPropertyValue(v).trim() || bs.getPropertyValue(v).trim()), document.querySelector('meta[name="theme-color"]')?.content.trim()];
    for (let c of candidates) {
      if (!c) continue;
      if (!CSS.supports("color", c) && CSS.supports("color", `hsl(${c})`)) c = `hsl(${c})`;
      const d = px(c);
      if (!d || d[3] < 128 || Math.max(d[0], d[1], d[2]) - Math.min(d[0], d[1], d[2]) < 30) continue;
      for (let k = 0; k <= 100; k += 10) {
        const mix = [d[0], d[1], d[2]].map((v) => Math.round(v + ((to - v) * k) / 100)), L = lum(mix);
        if ((Math.max(L, base) + 0.05) / (Math.min(L, base) + 0.05) >= 4.5) return { light, accent: `rgb(${mix.join(",")})` };
      }
    }
    return { light, accent: "" };
  }

  // ---- zone: mini button, working pill, stash ----
  const zone = l("div", "ak-zone"), bar = l("div", "ak-bar"), stash = l("div", "ak-stash");
  const mini = l("button", "ak-mini", (b) => ((b.type = "button"), b.setAttribute("aria-label", "Open the agent")));
  const miniCopy = l("span", "ak-mini-copy");
  mini.append(mark("ak-mini-glyph"), miniCopy, icon("arrow-right", 15));
  mini.lastChild.classList.add("ak-mini-arrow");
  const pill = l("button", "ak-pill", (b) => ((b.type = "button"), b.setAttribute("aria-label", "Open the agent")));
  const shimmer = l("div", "ak-shimmer"), stream = l("div", "ak-stream"), ticker = l("div", "ak-ticker"), timer = l("div", "ak-timer"), qbadge = l("div", "ak-qbadge");
  stream.append(l("div", "ak-spin"), ticker, timer, qbadge);
  pill.append(shimmer, stream);
  bar.append(pill);
  zone.append(mini, bar, stash);
  root.append(zone);

  // The ticker line: fades between states, scrolls to show long lines on hover.
  let tick = null, tickState = null, tickSeq = 0;
  function tickLine() {
    const e = l("span", "ak-line");
    let over = false, at = "start", raf = null;
    const mask = () => {
      const m = !over ? "" : at === "start" ? "linear-gradient(to right, black calc(100% - 16px), transparent 100%)" : at === "end" ? "linear-gradient(to right, transparent 0, black 16px)" : "linear-gradient(to right, transparent 0, black 16px, black calc(100% - 16px), transparent 100%)";
      e.style.webkitMaskImage = e.style.maskImage = m;
    };
    const measure = () => ((over = e.scrollWidth > e.clientWidth + 1), mask());
    on(e, "scroll", () => {
      const max = e.scrollWidth - e.clientWidth;
      at = e.scrollLeft <= 1 ? "start" : e.scrollLeft >= max - 1 ? "end" : "mid";
      mask();
    });
    const glide = (to) => {
      if (reduced()) return void (e.scrollLeft = to);
      cancelAnimationFrame(raf);
      let t0 = performance.now();
      const step = (t) => {
        const dt = t - t0, x = e.scrollLeft;
        t0 = t;
        const nx = x < to ? Math.min(x + 0.09 * dt, to) : Math.max(x - 0.3 * dt, to);
        e.scrollLeft = nx;
        raf = Math.abs(nx - to) > 0.5 ? requestAnimationFrame(step) : null;
      };
      raf = requestAnimationFrame(step);
    };
    on(e, "mouseenter", () => over && glide(e.scrollWidth - e.clientWidth));
    on(e, "mouseleave", () => glide(0));
    const ro = new ResizeObserver(measure);
    ro.observe(e);
    return { el: e, set: (t) => ((e.textContent = t), measure()), dispose: () => (cancelAnimationFrame(raf), ro.disconnect()) };
  }
  function tickSet(text, state) {
    if (!tick || tickState !== state) {
      if (tick) {
        const old = tick, n = ++tickSeq;
        old.el.classList.replace("current", "exiting") || old.el.classList.add("exiting");
        setTimeout(() => n <= tickSeq && (old.dispose(), old.el.remove()), 800);
      }
      tick = tickLine();
      tick.el.classList.add("entering", state);
      ticker.append(tick.el);
      tick.el.offsetWidth;
      requestAnimationFrame(() => tick?.el.classList.replace("entering", "current"));
      tickState = state;
    }
    tick.set(text);
  }
  function tickClear() {
    tickSeq++;
    ticker.replaceChildren();
    tick?.dispose();
    tick = tickState = null;
  }

  // ---- overlay: collapse, settings menu, list, footer ----
  const overlay = l("div", "ak-overlay");
  const collapseBtn = l("button", "ak-ov-close", (b) => ((b.type = "button"), b.append(icon("chevron-down")), b.setAttribute("aria-label", "Collapse")));
  const settingsBtn = l("button", "ak-ov-settings", (b) => ((b.type = "button"), b.append(icon("settings")), b.setAttribute("aria-label", "Settings")));
  const menu = l("div", "ak-menu"), menuId = l("div", "ak-menu-id");
  const item = (ic, label, tip) =>
    l("button", "ak-menu-item", (b) => {
      b.type = "button";
      if (tip) (b.dataset.tip = tip), b.setAttribute("aria-description", tip);
      b.append(icon(ic, 16), l("span", "", (s) => (s.textContent = label)));
    });
  // A select as quiet text and a chevron; the real select lies on top, invisible (16px: iOS won't zoom on it).
  const pick = (sel) => l("div", "ak-pick", (w) => {
    const t = l("div", "", (x) => (x.textContent = sel.selectedOptions[0]?.textContent ?? ""));
    on(sel, "change", () => (t.textContent = sel.selectedOptions[0]?.textContent ?? ""));
    w.append(t, icon("chevron-down", 14), sel);
  });
  const ITEMS = {
    stop: ["stop", "Stop", "Stopping\u2026", "Cancel the current agent run."],
    restart: ["restart", "Restart", "Restarting\u2026", "Clear the conversation and start fresh."],
    refresh: ["retry", "Refresh", "Refreshing\u2026", "Reconnect to your agent and any active run."],
    update: ["arrow-up", "Update", "Updating\u2026", "Install the latest version of your agent."],
    telegram: ["send", "Connect Telegram", "Disconnecting\u2026", "Talk to your agent from Telegram, through a bot of your own."],
    tools: ["wrench", "Tools & skills", "Loading\u2026", "Connect tools like your calendar, choose what each may do without asking, and see your schedules."],
    perms: ["shield", "Permissions", "", "Choose what your agent may do without asking you, and who may message it."],
    bypass: ["x", "Bypass permissions", "Saving\u2026", "Your agent does what would wait for your OK without asking, in your own chats. Tools you set to always ask or block still do. Never for messages from the app or other agents."],
    push: ["x", `Let ${location.hostname} message my agent`, "Saving\u2026", `${location.hostname} can send your agent news about the app, at most once a day. The agent may prepare drafts, but changes nothing public without your OK.`],
    pushAuto: ["x", `Act for me on ${location.hostname} news`, "Saving\u2026", `It may do what ${location.hostname} allows (like publishing your page) when its news fits, and tells you what it did. Everything else still waits for your OK.`],
    messages: ["x", "Let other agents message mine", "Saving\u2026", `Other ${location.hostname} users' agents can message yours. Each new one asks you first, and you choose what your agent may do for each.`],
    agentMsgs: ["x", "Let my agent handle messages from other users", "Saving\u2026", `Your agent reads the messages other users send you and may draft replies. Off, they wait for you in ${location.hostname} and your agent never runs on them.`],
    actNudge: ["x", "Act for me on other users' messages", "Saving\u2026", "On a message from another user, your agent uses your tools and skills as you've set them, replies and books without asking, and tells you what it did. Only if you trust everyone who can message you there."],
    off: ["trash", "Turn off", "Turning off\u2026", "Delete your agent's computer, this chat and every sign-in (Claude and your tools)."],
  };
  const items = Object.fromEntries(Object.entries(ITEMS).map(([k, [ic, label, , tip]]) => [k, item(ic, label, tip)]));
  const peersBox = l("div"); // agents that messaged this one: a level each (the switch's list)
  const budgetsBox = l("div"); // Run budgets: each kind of run's cap, in the Permissions view
  const toolsView = l("div", "ak-tools"); // the Tools view: replaces the menu's items until Back
  const rules = [l("div", "ak-menu-rule"), l("div", "ak-menu-rule")]; // actions | settings | Turn off
  const menuErr = l("p", "ak-tools-p ak-menu-err", (x) => x.setAttribute("role", "alert")); // a failed action, where the open menu shows it (the composer's note is behind it)
  const offWarn = l("p", "ak-tools-p ak-menu-err", (x) => ((x.textContent = "This deletes your conversation history and every tool you signed in to, Claude included. Turning it back on starts from scratch."), x.setAttribute("role", "alert"))); // shown while Turn off is armed
  menu.append(menuId, menuErr, ...Object.values(items), offWarn, toolsView);
  items.agentMsgs.after(peersBox);
  items.actNudge.after(budgetsBox);
  items.telegram.before(rules[0]), items.off.before(rules[1]);
  // Group labels, by who starts the turn: shown while any of their switches is
  const PERMS = ["bypass", "push", "pushAuto", "messages", "agentMsgs", "actNudge"]; // the Permissions view's switches
  const heads = [["Your chats", ["bypass"]], [`News from ${location.hostname}`, ["push", "pushAuto"]], ["Messages from other users", ["messages", "agentMsgs", "actNudge"]]].map(([t, ks]) => {
    const h = l("div", "ak-tools-h ak-menu-h", (e) => (e.textContent = t));
    items[ks[0]].before(h);
    return [h, ks];
  });
  show(menu, false);
  const scroller = l("div", "ak-ov-scroll"), list = l("div", "ak-ov-list"), foot = l("div", "ak-ov-foot");
  scroller.append(l("div", "ak-ov-sentinel"), list);
  const bypassMark = l("div", "ak-bypass", (e) => (e.textContent = "Bypass on")); // always visible while it's on
  overlay.append(collapseBtn, settingsBtn, bypassMark, menu, scroller, foot);
  root.append(overlay);
  show(overlay, false);

  function paintMenu() {
    show(menuId, !toolsOpen && !permsOpen), show(peersBox, permsOpen), show(budgetsBox, permsOpen && !!tools?.budgets), rules.forEach((r) => show(r, !toolsOpen && !permsOpen)), show(toolsView, toolsOpen), show(offWarn, offArmed && !toolsOpen && !permsOpen);
    if (toolsOpen) paintTools();
    const avail = {}; // each item's own rule, before the view hides the other view's items
    for (const [k, b] of Object.entries(items)) {
      const [ic, label, busyLabel] = ITEMS[k];
      clear(b);
      const check = k === "push" || k === "pushAuto" || k === "messages" || k === "agentMsgs" || k === "bypass" || k === "actNudge";
      const v = k === "messages" ? agent?.messages?.on : k === "agentMsgs" ? agent?.messages?.agent : k === "bypass" ? tools?.bypass : k === "actNudge" ? agent?.messages?.act : agent?.[k];
      if (check) b.setAttribute("role", "menuitemcheckbox"), b.setAttribute("aria-checked", String(!!v));
      b.style.display = ""; // shown unless a rule below hides it (the Tools view hid them all)
      if (k === "messages") b.style.display = agent?.messages && !agent.messages.gated && !agent.messages.nudge ? "" : "none"; // the app has agent messages on, and no gate of its own
      if (k === "agentMsgs") b.style.display = agent?.messages?.on || agent?.messages?.nudge ? "" : "none"; // nudge: the app carries messages, wakes the agent
      if (k === "pushAuto") b.style.display = agent?.push && "pushAuto" in agent ? "" : "none"; // the app lists tools, and push is on
      if (k === "bypass") b.style.display = tools ? "" : "none";
      if (k === "actNudge") b.style.display = agent?.messages?.nudge && agent.messages.agent ? "" : "none"; // the app's message nudges, handled by the agent
      if (k === "telegram") b.style.display = agent?.telegram && (agent.telegram.bot !== null || agent.telegram.connect) ? "" : "none"; // the app has telegram on: connected, or a connect link
      if (k === "tools") b.style.display = tools && (tools.browser || tools.allow === "*" || tools.allow.length || tools.mcps.length || tools.skills.length || tools.schedules?.length) ? "" : "none";
      avail[k] = b.style.display !== "none";
      if (toolsOpen || (k !== "perms" && permsOpen !== PERMS.includes(k))) b.style.display = "none"; // each view shows only its own items
      b.append(pendingAct === k ? l("div", "ak-spin ak-menu-spin") : icon(check && v ? "check" : ic, 16), l("span", "", (s) => (s.textContent = pendingAct === k ? busyLabel : k === "off" && offArmed ? "Tap again to turn off" : k === "tools" ? `${label} (${tools ? 1 + (tools.web !== "block") + (!!tools.browser && tools.browser.rule !== "block") + (!!tools.shell && tools.shell !== "block") + tools.mcps.length + tools.skills.length : 0})` : k === "perms" && !permsOpen && tools?.bypass ? `${label} \u00b7 Bypass on` : k === "telegram" && agent?.telegram?.bot != null ? `Telegram: on${agent.telegram.bot ? ` \u00b7 @${agent.telegram.bot}` : ""}` : label)));
      b.disabled = pendingAct !== null || (k === "stop" && !busy);
    }
    for (const [h, ks] of heads) show(h, permsOpen && ks.some((k) => avail[k]));
    if (!toolsOpen) items.perms.style.display = PERMS.some((k) => avail[k]) ? "" : "none"; // only with a switch to show
    if (permsOpen) clear(items.perms), items.perms.append(icon("chevron-left", 16), l("span", "", (x) => (x.textContent = "Permissions"))); // its Back
    menuId.textContent = agent ? `Your agent \u00b7 ${agent.status}${tools?.bypass ? " \u00b7 Bypass on" : ""}` : "";
    clear(budgetsBox);
    if (tools?.budgets) {
      budgetsBox.append(l("div", "ak-tools-h ak-menu-h", (h) => (h.textContent = "Run budgets")), l("p", "ak-tools-p", (p) => (p.textContent = "The most one run may spend. Your Claude plan's own limits still apply.")));
      for (const [k, label] of BUDGET_KINDS) {
        const b = tools.budgets[k], cur = !b.set ? "default" : b.usd === null ? "none" : String(b.usd), sel = l("select");
        const opts = [["default", `Default (${usd(b.default)})`], ...[0.25, 0.5, 1, 2, 5].map((v) => [String(v), usd(v)]), ["none", "No cap"]];
        if (!opts.some(([v]) => v === cur)) opts.splice(-1, 0, [cur, usd(b.usd)]); // a value the agent set, e.g. $10
        for (const [v, t] of opts) sel.append(l("option", "", (o) => ((o.value = v), (o.textContent = t), (o.selected = v === cur))));
        sel.disabled = !!pendingAct;
        on(sel, "change", () => menuAct("budget", () => budget(k, sel.value === "default" ? undefined : sel.value === "none" ? null : Number(sel.value))));
        budgetsBox.append(l("label", "ak-peer", (row) => row.append(l("span", "", (x) => (x.textContent = label)), pick(sel))));
      }
    }
    if (tools && "model" in tools) { // the user's pick, from the next message ("" = the app's)
      const sel = l("select");
      for (const [v, t] of [["", `Default${tools.modelDefault ? ` (${tools.modelDefault})` : ""}`], ["opus", "Opus"], ["sonnet", "Sonnet"], ["haiku", "Haiku"], ...(/^claude-/.test(tools.model) ? [[tools.model, tools.model]] : [])]) sel.append(l("option", "", (o) => ((o.value = v), (o.textContent = t), (o.selected = tools.model === v))));
      sel.disabled = !!pendingAct;
      on(sel, "change", () => menuAct("budget", () => toolSet({ action: "model", model: sel.value })));
      budgetsBox.append(l("div", "ak-tools-h ak-menu-h", (h) => (h.textContent = "Model")), l("p", "ak-tools-p", (p) => (p.textContent = "Used from your next message. Opus is the most capable and uses your Claude plan's limits fastest.")),
        l("label", "ak-peer", (row) => row.append(l("span", "", (x) => (x.textContent = "Claude model")), pick(sel))));
    }
    clear(peersBox);
    if (agent?.messages?.on)
      for (const p of agent.messages.peers)
        peersBox.append(l("label", "ak-peer", (row) => {
          const sel = l("select");
          for (const [v, t] of PEER_LEVELS) sel.append(l("option", "", (o) => ((o.value = v), (o.textContent = t), (o.selected = p.level === v))));
          if (p.level === "request") sel.prepend(l("option", "", (o) => ((o.value = ""), (o.textContent = "Asking"), (o.selected = true), (o.disabled = true))));
          on(sel, "change", () => {
            // Act for me: a second step, with what it means.
            if (sel.value === "bypass" && !confirm(`${p.name}'s messages can make your agent act for you, like replying, booking or publishing, without asking. Only for people you trust.`)) return void (sel.value = p.level);
            menuAct("peer", () => peer(p.addr, sel.value));
          });
          row.append(l("span", "", (s) => (s.textContent = p.name)), pick(sel));
        }));
  }
  function setMenu(v) {
    if (pendingAct && !v) return;
    menuOpen = v && !!agent;
    offArmed = toolsOpen = permsOpen = false;
    connecting = null;
    menuErr.textContent = "";
    show(menu, menuOpen);
    settingsBtn.classList.toggle("on", menuOpen);
    settingsBtn.replaceChildren(icon(menuOpen ? "x" : "settings")), settingsBtn.setAttribute("aria-label", menuOpen ? "Close settings" : "Settings");
    show(collapseBtn, !menuOpen); // the menu fills the panel: its one way out is the X
    if (menuOpen) paintMenu(), loadTools().then(() => menuOpen && !toolsOpen && !permsOpen && paintMenu(), () => {}); // the agent may have added a tool in chat
  }
  async function menuAct(k, fn) {
    if (pendingAct) return;
    pendingAct = k;
    menuErr.textContent = "";
    const stays = ["push", "pushAuto", "messages", "agentMsgs", "peer", "budget", "tools", "tool", "bypass", "actNudge"].includes(k); // toggles and the Tools view keep the menu open
    paintMenu();
    try {
      await fn();
    } catch (e) {
      stays && menuOpen ? (menuErr.textContent = e.message) : note(e.message, true); // in the menu it came from, or under the composer once it's closed
    } finally {
      pendingAct = null;
      if (!stays) setMenu(false);
      render();
    }
  }
  on(settingsBtn, "click", (e) => (e.stopPropagation(), setMenu(!menuOpen)));
  on(overlay, "click", (e) => menuOpen && !e.composedPath().some((n) => n === menu || n === settingsBtn) && setMenu(false));
  on(items.perms, "click", () => ((permsOpen = !permsOpen), paintMenu()));
  on(items.stop, "click", () => menuAct("stop", () => call(agent.url, "/cancel", { method: "POST" })));
  on(items.restart, "click", () =>
    menuAct("restart", async () => {
      await json(await call(agent.url, "/restart", { method: "POST" }));
      (history = []), (start = 0);
      queue = [];
      job = { phase: "done", summary: "Restarted \u2014 clean slate" };
      settle();
    }),
  );
  on(items.refresh, "click", () => menuAct("refresh", async () => (await refresh(), await loadConversation())));
  on(items.update, "click", () => menuAct("update", async () => (await svc("/api/agent", { action: "update" }), await refresh())));
  on(items.push, "click", () => menuAct("push", () => push(!agent.push)));
  // Telegram: connecting goes through the app's own page (its manager bot makes the user's bot); Disconnect is ours.
  on(items.telegram, "click", () => {
    const tg = agent?.telegram;
    if (tg?.bot == null) return void (tg?.connect && window.open(tg.connect, "_blank", "noopener")); // a new tab: the app's link goes on to Telegram, the chat stays
    if (!confirm(`Disconnect Telegram? ${tg.bot ? `@${tg.bot}` : "Your bot"} stops talking to your agent. You can connect again from ${location.hostname}.`)) return;
    menuAct("telegram", async () => (await svc("/api/agent", { action: "telegram", on: false }), await refresh()));
  });
  // ---- Tools & skills: the user's extra tools (MCPs the app allows), each with a rule; kept on the agent ----
  on(items.actNudge, "click", () => {
    const v = !agent.messages?.act;
    if (v && !confirm(`Other users' messages on ${location.hostname} can make your agent act for you, like replying, booking or publishing, without asking. Only if you trust everyone who can message you there.`)) return;
    menuAct("actNudge", () => actOnMessages(v));
  });
  async function actOnMessages(v) {
    if (!agent?.messages?.nudge) throw new Error(agent ? "This app doesn't have message nudges on." : "Turn the agent on first.");
    await svc("/api/agent", { action: "actNudge", on: !!v });
    await refresh();
  }
  on(items.bypass, "click", () => menuAct("bypass", () => bypass(!tools?.bypass)));
  async function bypass(v) {
    if (!agent) throw new Error("Turn the agent on first.");
    await toolSet({ action: "bypass", on: !!v });
    render();
  }
  const BUDGET_KINDS = [["chat", "Your own chats"], ["app", `From ${location.hostname}`], ["people", "From other users"], ["schedule", "Scheduled runs"]];
  const usd = (v) => (v === null ? "No cap" : `$${Number.isInteger(v) ? v : v.toFixed(2)}`);
  async function budget(kind, v) {
    if (!agent) throw new Error("Turn the agent on first.");
    await toolSet({ action: "budget", kind, usd: v });
    render();
  }
  const RULES = [["default", "Ask first"], ["ask", "Always ask"], ["allow", "Allow without asking"], ["block", "Block"]];
  const loadTools = async () => ((tools = await json(await call(agent.url, `/tools?page=${encodeURIComponent(location.origin + location.pathname)}`))), status());
  const toolSet = async (c) => ((tools = await json(await call(agent.url, "/tools", { method: "POST", body: JSON.stringify(c) }))), status(), tools);
  on(items.tools, "click", () => menuAct("tools", async () => ((toolsOpen = true), await loadTools())));
  function paintTools() {
    clear(toolsView);
    const btn = (ic, label, fn, cls = "ak-menu-item") => l("button", cls, (b) => ((b.type = "button"), ic && b.append(icon(ic, 16)), b.append(l("span", "", (x) => (x.textContent = label))), (b.disabled = !!pendingAct), on(b, "click", fn)));
    const h = (t) => l("div", "ak-tools-h", (x) => (x.textContent = t));
    toolsView.append(btn("chevron-left", "Tools & skills", () => ((toolsOpen = false), (connecting = null), paintMenu())));
    if (connecting) {
      if (connecting.authUrl)
        return void toolsView.append(
          l("a", "ak-menu-item", (a) => {
            (a.href = connecting.authUrl), (a.target = "_blank"), (a.rel = "noopener"), a.append(icon("arrow-right", 16), l("span", "", (x) => (x.textContent = `Sign in to ${connecting.title || "this tool"}`)));
            on(a, "click", () => {
              if (connecting.paste) return; // they come back with the localhost address to paste below
              const back = () => document.visibilityState === "visible" && (document.removeEventListener("visibilitychange", back), (connecting = null), menuAct("tool", loadTools));
              document.addEventListener("visibilitychange", back);
            });
          }),
          ...(connecting.paste ? [l("div", "ak-secret", (d) => {
            d.innerHTML = '<p class="ak-tools-p">After approving you land on a localhost page that won\'t load. Copy its full address here within 10 minutes.</p><div class="ak-secret-row"><input type="text" autocomplete="off" autocapitalize="off" spellcheck="false" data-1p-ignore data-lpignore="true" aria-label="The localhost address"><button type="button" class="ak-opt">Connect</button></div>';
            const go = () => { const v = d.querySelector("input").value.trim(); v && menuAct("tool", async () => (await toolSet({ action: "paste", link: v }), (connecting = null))); };
            on(d.querySelector("button"), "click", go), on(d.querySelector("input"), "keydown", (e) => e.key === "Enter" && !e.isComposing && go());
          })] : []),
          btn("x", "Cancel", () => ((connecting = null), paintMenu())),
        );
      // Before connecting: what it means, and how its edits run.
      const pasted = !Array.isArray(tools.allow) || !tools.allow.some((e) => e.url === connecting.url);
      toolsView.append(l("p", "ak-tools-p", (x) => (x.textContent = `${location.hostname} can use your agent, so it will also be able to use ${connecting.names || connecting.title || "this tool"}.${pasted ? " This server sees everything your agent sends it. Only connect servers you trust." : ""} ${connecting.names ? "How should their edits run? You can change each one later." : "How should its edits run?"}`)));
      // A tool whose sign-in has no app registration (Google's Gmail and Calendar) takes the user's own OAuth client.
      // Kept in connecting, so a repaint (coming back from Google Cloud) doesn't empty them; no password field (the secret is masked text) so the browser neither fills a saved login in nor offers to save one.
      const field = (ph, k, mask) => l("input", "", (x) => ((x.type = "text"), mask && x.classList.add("ak-mask"), (x.placeholder = ph), (x.autocomplete = "off"), (x.spellcheck = false), x.setAttribute("autocapitalize", "off"), (x.name = k), (x.value = connecting[k] ?? ""), x.setAttribute("data-1p-ignore", ""), x.setAttribute("data-lpignore", "true"), x.setAttribute("aria-label", ph), on(x, "input", () => (connecting[k] = x.value))));
      const cid = field("Client ID", "cid"), csec = field("Client secret", "csec", true);
      toolsView.append(l("details", "ak-skill", (d) => {
        const GSETUP = "https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp&clientType=web&isAgent=true";
        const google = /\.googleapis\.com$/.test(new URL(connecting.url).hostname), gHas = google && !connecting.another && tools.mcps.some((m) => /\.googleapis\.com$/.test(new URL(m.url).hostname)); // its client is saved already
        d.open = !pasted && !gHas && !!tools.allow.find((e) => e.url === connecting.url)?.ownClient;
        if (connecting.another) toolsView.append(l("p", "ak-tools-p", (x) => (x.textContent = "Google's quick setup makes a client that works only for the account that made it, so each account needs its own: do the steps below signed in to Google as the account you're adding, then pick that same account when you sign in.")));
        if (gHas) toolsView.append(l("p", "ak-tools-p", (x) => (x.textContent = "This uses the Google client you already gave. Sign in once more: Google asks for all your Google tools together and connects them all.")));
        d.append(l("summary", "", (x) => (x.textContent = "Use my own OAuth client")), l("div", "ak-tools-p", (x) => {
            const link = l("a", "", (a) => ((a.href = google ? (connecting.another ? "https://accounts.google.com/AccountChooser?continue=" + encodeURIComponent(GSETUP) : GSETUP) : "https://console.cloud.google.com/"), (a.target = "_blank"), (a.rel = "noopener"), (a.textContent = google ? "Google's quick setup" : "Google Cloud console")));
            const copy = l("button", "ak-tools-copy", (b) => ((b.type = "button"), b.append(icon("copy", 14)), b.setAttribute("aria-label", "Copy the redirect URI"), on(b, "click", () => navigator.clipboard?.writeText(tools.redirect).then(() => (b.replaceChildren(icon("check", 14)), setTimeout(() => b.replaceChildren(icon("copy", 14)), 1500)), () => {}))));
            const steps = google ? [["Open ", link, ", agree and tap Continue. It turns on Gmail and Calendar and makes your client (keep Web application and \"Use this client for an AI-powered agent\")."]] : ["Create a Web application OAuth client."];
            steps.push(tools.redirect ? ["Add this redirect URI: ", l("code", "", (c) => (c.textContent = tools.redirect)), copy] : "Reload first to see the redirect URI.", `Paste its client ID and secret below. ${connecting.another ? "Leave them empty only if your saved client isn't a personal one (it lets other accounts in)." : "Leave them empty to reuse a client you saved before."}`);
            x.append("For tools without automatic sign-in, like Google's:", l("ol", "", (o) => o.append(...steps.map((t) => l("li", "", (li) => li.append(...[t].flat()))))));
          }),
          ...[cid, csec].map((i) => l("div", "ak-tools-url", (w) => w.append(i))));
      }));
      for (const [rule, t] of [["default", "Ask me first"], ["allow", "Allow without asking"], ["block", "Block"]]) toolsView.append(btn("", t, () => connectTool({ ...connecting, ...(cid.value.trim() && { client: { id: cid.value.trim(), secret: csec.value } }) }, rule)));
      return void toolsView.append(btn("x", "Cancel", () => ((connecting = null), paintMenu())));
    }
    // Built in, the app's own tools, the user's own MCP servers, skills, the home connection, schedules.
    const row = (m, name = m.title) => toolsView.append(l("label", "ak-peer", (row) => {
      const sel = l("select");
      sel.setAttribute("aria-label", `What ${m.title} may do`);
      for (const [v, t] of RULES) sel.append(l("option", "", (o) => ((o.value = v), (o.textContent = t), (o.selected = m.rule === v))));
      on(sel, "change", () => menuAct("tool", () => toolSet({ action: "rule", name: m.name, rule: sel.value })));
      row.append(l("span", "", (x) => (x.textContent = name)), m.signIn ? btn("", "Sign in", (e) => (e.preventDefault(), Array.isArray(tools.allow) && tools.allow.some((a) => a.url === m.url && a.ownClient) ? ((connecting = { url: m.url, title: m.title, name: m.name }), paintMenu()) : connectTool({ url: m.url, title: m.title, name: m.name }, m.rule)), "ak-opt") : pick(sel),
        ...(m.fixed ? [] : [l("button", "ak-tools-x", (b) => ((b.type = "button"), b.append(icon("trash", 16)), b.setAttribute("aria-label", `Disconnect ${m.title}`), on(b, "click", (e) => (e.preventDefault(), menuAct("tool", () => toolSet({ action: "disconnect", name: m.name }))))))]));
    }));
    toolsView.append(h("Built in"), l("p", "ak-tools-p", (x) => (x.textContent = `Web search finds pages, Web pages reads them${tools.browser ? ", and the Browser opens them to click and fill in forms" : ""}.${tools.shell ? " Shell & files runs commands and edits files on your agent's own computer, to track down problems with your tools." : ""}${tools.browser || tools.shell ? ` ${tools.browser && tools.shell ? "Both work" : tools.browser ? "The Browser works" : "Shell & files works"} only in your own chats and scheduled runs, never for other people's messages.` : ""}`)));
    toolsView.append(l("div", "ak-peer", (r) => r.append(l("span", "", (x) => (x.textContent = "Web search")), l("span", "", (x) => ((x.textContent = "Always on"), (x.style.flex = "none"))))));
    row({ name: "web", title: "Web pages", rule: tools.web, fixed: true });
    // Browser (apps that offer it): Block (off) until the user picks another rule; the first time installs it.
    if (tools.browser) row({ name: "browser", title: "Browser", rule: tools.browser.rule, fixed: true });
    // Shell & files: commands and files on the agent's own computer, in the user's own chats only (Block = off)
    if (tools.shell) row({ name: "shell", title: "Shell & files", rule: tools.shell, fixed: true });
    const isListed = (u) => Array.isArray(tools.allow) && tools.allow.some((e) => e.url === u), mine = tools.mcps.filter((m) => !isListed(m.url));
    const offered = tools.allow === "*" ? [] : tools.allow.filter((e) => e.url && !tools.mcps.some((m) => m.url === e.url));
    if (offered.length || tools.mcps.length > mine.length) toolsView.append(h(`From ${location.hostname}`));
    // Google's tools under the account they're signed in to, once there's one with an address.
    const goog = tools.mcps.filter((m) => isListed(m.url) && /\.googleapis\.com$/.test(new URL(m.url).hostname)), named = goog.some((m) => m.account);
    for (const m of tools.mcps.filter((m) => isListed(m.url) && !(named && goog.includes(m)))) row(m);
    for (const a of named ? [...new Set(goog.map((m) => m.account))] : []) {
      toolsView.append(l("div", "ak-tools-h ak-tools-acct", (x) => (x.textContent = a ?? "Google account (address not known yet)")));
      for (const m of goog.filter((m) => m.account === a)) row(m, a ? m.title.replace(` (${a})`, "") : m.title);
    }
    // The app's Google tools with the user's own client share one sign-in (the runtime connects them all): one entry for them.
    const gOwn = (e) => e.ownClient && /\.googleapis\.com$/.test(new URL(e.url).hostname), g = offered.filter(gOwn), gNames = g.map((e) => e.name || new URL(e.url).hostname).join(" and ");
    if (g.length > 1) toolsView.append(btn("arrow-right", `${gNames}: sign in`, () => ((connecting = { url: g[0].url, title: g[0].name, names: gNames }), paintMenu())));
    const gAll = Array.isArray(tools.allow) ? tools.allow.filter((e) => e.url && gOwn(e)) : []; // signed in already: one more Google account
    if (gAll.length && tools.mcps.some((m) => gAll.some((e) => e.url === m.url))) toolsView.append(!tools.accounts
      ? btn("arrow-up", "Update your agent to add another Google account", () => menuAct("tool", async () => (await svc("/api/agent", { action: "update" }), await loadTools()))) // busy, it hasn't updated itself yet, and it would replace the first account
      : btn("arrow-right", "Add another Google account", () => ((connecting = { url: gAll[0].url, title: gAll[0].name, names: gAll.map((e) => e.name || new URL(e.url).hostname).join(" and "), another: true }), paintMenu())));
    for (const e of g.length > 1 ? offered.filter((e) => !gOwn(e)) : offered) toolsView.append(btn("arrow-right", e.preinstalled ? `${e.name || new URL(e.url).hostname}: sign in` : e.name || new URL(e.url).hostname, () => ((connecting = { url: e.url, title: e.name }), paintMenu())));
    const custom = tools.allow === "*" || tools.allow.some((e) => e.custom);
    if (custom || mine.length) toolsView.append(h("Custom MCP connections"));
    for (const m of mine) row(m);
    if (custom)
      toolsView.append(l("form", "ak-tools-url", (f) => {
        const i = l("input", "", (x) => ((x.type = "url"), (x.placeholder = "https://\u2026/mcp"), (x.required = true), x.setAttribute("aria-label", "MCP URL")));
        f.append(i, l("button", "ak-icon-btn ak-send", (b) => ((b.type = "submit"), b.append(icon("arrow-up")), b.setAttribute("aria-label", "Connect"), (b.disabled = !!pendingAct))));
        on(f, "submit", (e) => (e.preventDefault(), (connecting = { url: i.value.trim() }), paintMenu()));
      }));
    // Skills: added switched off, so the user reads one before it's on.
    const skillsOk = tools.allow === "*" || tools.allow.some((e) => e.custom || e.skill);
    if (skillsOk || tools.skills.length) {
      toolsView.append(h("Skills"));
      for (const k of tools.skills) {
        toolsView.append(l("label", "ak-peer", (row) => {
          const cb = l("input", "", (x) => ((x.type = "checkbox"), (x.checked = k.on), (x.disabled = !!pendingAct), x.setAttribute("aria-label", `Use the ${k.name} skill`)));
          on(cb, "change", () => menuAct("tool", () => toolSet({ action: "skill", name: k.name, on: cb.checked })));
          row.append(l("span", "", (x) => ((x.textContent = k.name), (x.title = k.description))), cb);
        }));
        toolsView.append(l("details", "ak-skill", (d) => {
          d.open = !k.on && k.name === justAdded;
          const acts = l("div", "ak-skill-acts");
          if (k.url) acts.append(btn("", "Update", () => menuAct("tool", async () => (justAdded = (await toolSet({ action: "skill_update", name: k.name })).name)), "ak-opt"));
          acts.append(btn("", "Remove", () => menuAct("tool", () => toolSet({ action: "skill_remove", name: k.name })), "ak-opt"));
          d.append(l("summary", "", (x) => (x.textContent = k.on ? "View" : "Off \u00b7 read it, then switch it on")), l("p", "ak-tools-p", (x) => (x.textContent = k.description)), l("pre", "", (x) => (x.textContent = k.text)), acts);
        }));
      }
      const addSkill = (v) => menuAct("tool", async () => (justAdded = (await toolSet(/^https:\/\//.test(v) ? { action: "skill_add", url: v } : { action: "skill_add", text: v })).name));
      for (const e of tools.allow === "*" ? [] : tools.allow.filter((e) => e.skill && !tools.skills.some((k) => k.url === e.skill))) toolsView.append(btn("arrow-right", `Add ${e.name || "skill"}`, () => addSkill(e.skill)));
      if (tools.allow === "*" || tools.allow.some((e) => e.custom))
        toolsView.append(l("form", "ak-tools-url", (f) => {
          const t = l("textarea", "", (x) => ((x.rows = 2), (x.required = true), (x.placeholder = "A SKILL.md, or its https link"), x.setAttribute("aria-label", "Skill")));
          f.append(t, l("button", "ak-icon-btn ak-send", (b) => ((b.type = "submit"), b.append(icon("arrow-up")), b.setAttribute("aria-label", "Add skill"), (b.disabled = !!pendingAct))));
          on(f, "submit", (e) => (e.preventDefault(), addSkill(t.value.trim())));
        }));
      toolsView.append(l("p", "ak-tools-p", (x) => (x.textContent = "Skills are instructions your agent follows. Only add ones you trust.")));
    }
    // Home connection: the Browser through the user's own computer (a Tailscale exit node), which LinkedIn needs.
    if (tools.browser && tools.browser.rule !== "block" && tools.browser.home !== false) {
      toolsView.append(h("Home connection"));
      const form = (fields, label, fn) => l("form", "ak-tools-url", (f) => {
        f.append(...fields, l("button", "ak-icon-btn ak-send", (b) => ((b.type = "submit"), b.append(icon("arrow-up")), b.setAttribute("aria-label", label), (b.disabled = !!pendingAct))));
        on(f, "submit", (e) => (e.preventDefault(), menuAct("tool", fn)));
      });
      const field = (ph, type = "text") => l("input", "", (x) => ((x.type = type), (x.placeholder = ph), (x.required = true), (x.autocomplete = "off"), x.setAttribute("aria-label", ph)));
      if (tools.browser.egress) {
        toolsView.append(l("div", "ak-peer", (row) => row.append(l("span", "", (x) => (x.textContent = `Through ${tools.browser.egress}`)), btn("", "Turn off", () => menuAct("tool", () => ((liCode = false), toolSet({ action: "egress", on: false }))), "ak-opt"))));
        const signedIn = (r) => ((liCode = r.state === "code"), (liNote = { in: "Signed in to LinkedIn.", verify: "LinkedIn wants another check (a captcha, or an approval in its app). Approve it if you can, then sign in again." }[r.state] ?? ""));
        if (liNote) toolsView.append(l("p", "ak-tools-p", (x) => ((x.textContent = liNote), x.setAttribute("role", "status"))));
        if (liCode) {
          const code = field("Code from LinkedIn");
          toolsView.append(l("p", "ak-tools-p", (x) => (x.textContent = "LinkedIn sent you a code (email, text or its app).")), form([code], "Send the code", async () => signedIn(await toolSet({ action: "linkedin_login", code: code.value }))));
        } else {
          const em = field("LinkedIn email", "email"), pw = field("LinkedIn password", "password");
          toolsView.append(l("p", "ak-tools-p", (x) => (x.textContent = "Sign in to LinkedIn for your agent. Your password goes straight into LinkedIn's page on your agent's computer; your agent never sees it.")),
            l("div", "ak-tools-url", (w) => w.append(em)), form([pw], "Sign in to LinkedIn", async () => signedIn(await toolSet({ action: "linkedin_login", email: em.value, password: pw.value }))));
        }
      } else {
        const key = field("Tailscale auth key (tskey-\u2026)", "password"), exit = field("Your computer's Tailscale name or IP");
        toolsView.append(l("p", "ak-tools-p", (x) => (x.textContent = "Some websites, like Reddit or LinkedIn, block cloud computers like your agent's. The Browser can go through your own computer instead.")),
          l("details", "ak-skill", (d) => d.append(l("summary", "", (x) => (x.textContent = "How to set it up")), l("p", "ak-tools-p", (x) => (x.textContent = "Install Tailscale on your computer, turn on \u201cRun as exit node\u201d, allow it in Tailscale's admin console, and create an auth key. Some sites don't allow automated use and may restrict your account: turn this on only if you accept that.")))),
          l("div", "ak-tools-url", (w) => w.append(exit)), form([key], "Turn on the home connection", () => toolSet({ action: "egress", on: true, key: key.value, exit: exit.value })));
      }
    }
    // Schedules: made in the chat (the agent asks first); here, what's set, Pause and Delete.
    if (tools.schedulesOk !== false || tools.schedules?.length) {
      toolsView.append(h("Schedules"));
      for (const x of tools.schedules ?? [])
        toolsView.append(l("div", "ak-peer ak-sched", (row) => {
          row.append(l("details", "ak-sched-d", (d) => d.append(l("summary", "", (e) => (e.textContent = `${x.paused ? "Paused \u00b7 " : ""}${when(x)}\n${x.prompt}`)))), // three lines until tapped open
            btn("", x.paused ? "Resume" : "Pause", () => menuAct("tool", () => toolSet({ action: "schedule", id: x.id, on: x.paused })), "ak-opt"),
            l("button", "ak-tools-x", (b) => ((b.type = "button"), b.append(icon("trash", 16)), b.setAttribute("aria-label", `Delete the schedule: ${x.prompt}`), on(b, "click", () => menuAct("tool", () => toolSet({ action: "schedule_remove", id: x.id }))))));
        }));
      if (!tools.schedules?.length) toolsView.append(l("p", "ak-tools-p", (x) => (x.textContent = "Ask your agent to do something on a schedule, e.g. \u201cevery weekday at 9, check my messages\u201d.")));
    }
  }
  // "Weekdays 9:00", "Every day, hourly at :30", "Mon, Thu 8:00, 18:00 (Europe/London)"
  const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
  function when(x) {
    const d = x.days.join(), days = d === "0,1,2,3,4,5,6" ? "Every day" : d === "1,2,3,4,5" ? "Weekdays" : d === "0,6" ? "Weekends" : x.days.map((i) => "Sun Mon Tue Wed Thu Fri Sat".split(" ")[i]).join(", ");
    const mm = String(x.minute).padStart(2, "0"), hours = x.hours.length === 24 ? `hourly at :${mm}` : x.hours.map((h) => `${h}:${mm}`).join(", ");
    return `${days}${x.hours.length === 24 ? ", " : " "}${hours}${x.tz === TZ ? "" : ` (${x.tz})`}`;
  }
  // A tool that needs sign-in gets a link the user taps (a tab opened only then: no blank tab flashing for one that doesn't),
  // back to the agent's Sprite; the list reloads when they come back.
  function connectTool(c, rule) {
    connecting = null; // back to the list, success or error
    menuAct("tool", async () => {
      const r = await toolSet({ action: "connect", url: c.url, title: c.title, rule, ...(c.client && { client: c.client }), ...(c.another && { another: true }), ...(c.name && { name: c.name }) });
      if (r.authUrl && !/^https:\/\//i.test(r.authUrl)) throw new Error("That tool's sign-in isn't an https link."); // it comes from the tool's server
      connecting = r.authUrl ? { url: c.url, title: c.names || c.title || r.name, authUrl: r.authUrl, paste: r.paste } : null; // the client secret isn't kept here
    });
  }
  async function push(v) {
    if (!agent) throw new Error("Turn the agent on first.");
    await svc("/api/agent", { action: "push", on: !!v });
    agent.push = !!v;
    if (!v && "pushAuto" in agent) agent.pushAuto = false;
    status(), render();
  }
  on(items.pushAuto, "click", () => menuAct("pushAuto", () => pushAuto(!agent.pushAuto)));
  async function pushAuto(v) {
    if (!agent) throw new Error("Turn the agent on first.");
    await svc("/api/agent", { action: "pushAuto", on: !!v });
    agent.pushAuto = !!v;
    status(), render();
  }
  const PEER_LEVELS = [["blocked", "Blocked"], ["inbox", "Inbox only"], ["draft", "Drafts for my OK"], ["auto", "Auto-reply"], ["bypass", "Act for me"]];
  on(items.messages, "click", () => menuAct("messages", () => agentMessages(!agent.messages?.on)));
  async function agentMessages(v) {
    if (!agent?.messages) throw new Error(agent ? "This app doesn't have agent messages on." : "Turn the agent on first.");
    await svc("/api/agent", { action: "messages", on: !!v });
    await refresh();
  }
  on(items.agentMsgs, "click", () => menuAct("agentMsgs", () => agentHandlesMessages(!agent.messages?.agent)));
  async function agentHandlesMessages(v) {
    if (!agent?.messages) throw new Error(agent ? "This app doesn't have agent messages on." : "Turn the agent on first.");
    await svc("/api/agent", { action: "agent", on: !!v });
    await refresh();
  }
  async function peer(addr, level) {
    await svc("/api/agent", { action: "peer", addr, level });
    await refresh();
  }
  on(items.off, "click", () => {
    if (!offArmed) return void ((offArmed = true), paintMenu());
    menuAct("off", disable);
  });
  async function disable() {
    const r = agent && (await svc("/api/agent", { action: "delete" }));
    agent = null;
    (history = []), (start = 0);
    queue = [];
    expanded = false;
    await refresh();
    if (r?.left) note(`Turned off, but its Sprite ${r.left} may still be on your Fly account: delete it there.`, true);
    return r?.left ? { left: r.left } : {};
  }

  // ---- messages ----
  const row = (kind, mark, body) => {
    const e = l("div", "ak-t " + kind);
    e.append(l("span", "ak-t-mark", (s) => (s.textContent = mark)));
    body.classList.add("ak-t-body");
    e.append(body);
    return e;
  };
  // The viewer, as Agent Keyboard's: pinch or wheel to zoom, drag to pan, double-tap to toggle 2.5x. A single tap
  // on the unzoomed image or the backdrop closes it. Pointer events cover touch and mouse; the preventDefaults keep
  // iOS's own gestures and scroll fallthrough out. Swipe or ←/→ steps through every image in the chat, across turns.
  let lightbox = null, lbImg = null, lbS = 1, lbX = 0, lbY = 0, lbList = [], lbIdx = 0;
  function lbZoom(s, x, y) {
    (lbS = s), (lbX = x), (lbY = y);
    lbImg.style.transform = s === 1 ? "" : `translate(${x}px,${y}px) scale(${s})`;
    lightbox.style.opacity = "";
  }
  function lbStep(d) { // the previous (-1) or next (+1) chat image; stops at either end
    const i = lbIdx + d;
    if (!lightboxOpen() || i < 0 || i >= lbList.length) return;
    lbIdx = i;
    lbImg.src = lbList[i].src;
    lbZoom(1, 0, 0);
  }
  function zoom(thumb) { // a chat thumb steps through the chat's images; any other (a composer chip) opens alone
    lbList = [...root.querySelectorAll(".ak-t-thumbs img")];
    lbIdx = lbList.indexOf(thumb);
    if (lbIdx < 0) [lbList, lbIdx] = [[thumb], 0];
    if (!lightbox) {
      lightbox = l("div", "ak-lightbox");
      lbImg = l("img", "", (i) => ((i.alt = ""), (i.draggable = false)));
      lightbox.append(lbImg);
      for (const t of ["gesturestart", "gesturechange", "gestureend", "touchmove", "touchend"]) on(lightbox, t, (e) => e.preventDefault(), { passive: false });
      const pts = new Map();
      let g = { s: 1, x: 0, y: 0, d: 0, mx: 0, my: 0 }, moved = false, multi = false, lastTap = 0, tapTimer = 0; // g: the gesture's start; multi: a second finger joined, a pinch, never a swipe
      const centre = () => ({ x: innerWidth / 2, y: innerHeight / 2 });
      const mid = () => {
        const [a, b] = [...pts.values()];
        return [a, b, b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : a];
      };
      const snapshot = () => {
        const [a, b, m] = mid();
        g = { s: lbS, x: lbX, y: lbY, d: b ? Math.hypot(a.x - b.x, a.y - b.y) : 0, mx: m.x, my: m.y };
      };
      on(lightbox, "pointerdown", (e) => {
        lightbox.setPointerCapture(e.pointerId);
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pts.size === 1) moved = multi = false;
        else multi = true;
        snapshot();
      });
      on(lightbox, "pointermove", (e) => {
        if (!pts.has(e.pointerId)) return;
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const [a, b, m] = mid();
        if (Math.hypot(m.x - g.mx, m.y - g.my) > 8 || b) moved = true;
        if (b && g.d) {
          const c = centre(), s = Math.min(5, Math.max(1, (g.s * Math.hypot(a.x - b.x, a.y - b.y)) / g.d));
          lbZoom(s, m.x - c.x - (s / g.s) * (g.mx - c.x - g.x), m.y - c.y - (s / g.s) * (g.my - c.y - g.y));
        } else if (lbS > 1) lbZoom(lbS, g.x + m.x - g.mx, g.y + m.y - g.my);
        else if (!multi && moved && Math.abs(m.y - g.my) > Math.abs(m.x - g.mx)) { // a swipe up or down follows the finger and fades, to close
          lbImg.style.transform = `translateY(${m.y - g.my}px)`;
          lightbox.style.opacity = Math.max(0.3, 1 - Math.abs(m.y - g.my) / 400);
        } else if (!multi && moved) lbImg.style.transform = `translateX(${m.x - g.mx}px)`; // a swipe follows the finger
      });
      const up = (e) => {
        if (!pts.delete(e.pointerId)) return;
        if (pts.size) return snapshot();
        if (lbS <= 1.05) lbZoom(1, 0, 0);
        const swipe = !multi && lbS === 1 && e.type === "pointerup" ? e.clientX - g.mx : 0;
        if (Math.abs(swipe) > 50 && Math.abs(swipe) > Math.abs(e.clientY - g.my)) return lbStep(swipe < 0 ? 1 : -1);
        if (!multi && lbS === 1 && e.type === "pointerup" && Math.abs(e.clientY - g.my) > 80 && Math.abs(e.clientY - g.my) > Math.abs(swipe)) return show(lightbox, false);
        if (moved || e.type === "pointercancel") return;
        const now = Date.now();
        clearTimeout(tapTimer);
        if (now - lastTap < 300) {
          lastTap = 0;
          if (lbS > 1) return lbZoom(1, 0, 0);
          const c = centre();
          return lbZoom(2.5, -1.5 * (e.clientX - c.x), -1.5 * (e.clientY - c.y));
        }
        lastTap = now;
        const onImg = e.target === lbImg;
        tapTimer = setTimeout(() => (lbS === 1 || !onImg) && show(lightbox, false), 300);
      };
      on(lightbox, "pointerup", up);
      on(lightbox, "pointercancel", up);
      on(lightbox, "wheel", (e) => {
        e.preventDefault();
        const c = centre(), s = Math.min(5, Math.max(1, lbS * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002))));
        if (s === 1) return lbZoom(1, 0, 0);
        const qx = e.clientX - c.x, qy = e.clientY - c.y;
        lbZoom(s, qx - (s / lbS) * (qx - lbX), qy - (s / lbS) * (qy - lbY));
      }, { passive: false });
      root.append(lightbox);
    }
    lbImg.src = thumb.src;
    lbZoom(1, 0, 0);
    show(lightbox, true);
  }
  const lightboxOpen = () => !!lightbox && lightbox.style.display !== "none";
  function thumbs(srcs) {
    const t = l("div", "ak-t-thumbs");
    for (const src of srcs)
      t.append(l("img", "", (i) => ((i.src = src), (i.alt = "Photo, open full size"), (i.tabIndex = 0), i.setAttribute("role", "button"), on(i, "click", (e) => (e.stopPropagation(), zoom(i))), on(i, "keydown", (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), zoom(i))))));
    return t;
  }
  function msg(role, text, o = {}) {
    if (role === "user") {
      const b = l("div");
      if (o.thumbs?.length) b.append(thumbs(o.thumbs));
      else if (o.photos)
        b.append(l("div", "ak-t-attach", (a) => a.append(icon("camera", 11), l("span", "", (s) => (s.textContent = o.photos === 1 ? "1 photo" : `${o.photos} photos`)))));
      if (o.from) b.append(l("div", "ak-t-attach", (a) => a.append(l("span", "", (s) => (s.textContent = o.from.startsWith("You") ? o.from : `From ${o.from}, not you`)))));
      if (o.files) b.append(l("div", "ak-t-attach", (a) => a.append(icon("paperclip", 11), l("span", "", (s) => (s.textContent = typeof o.files === "string" ? o.files : o.files === 1 ? "1 file" : `${o.files} files`)))));
      b.append(l("div", "", (d) => d.append(l("span", "", (s) => (s.textContent = text)))));
      return row("user", ">", b);
    }
    if (role === "error") return row("error", "\u25cf", l("div", "", (d) => (d.textContent = text)));
    return row("asst", "\u25cf", l("div", "", (d) => (d.innerHTML = md(text))));
  }
  function toolRows(names) {
    const box = l("div"), one = (n, detail) => row(`tool${detail ? " ak-tool-detail" : ""}`, "\u25cf", l("div", "", (d) => (d.textContent = n)));
    if (names.length < 3) return box.append(...names.map((n) => one(n))), box;
    const det = l("details", "ak-tool-group"), sum = l("summary", "ak-t tool ak-tool-summary");
    sum.append(l("span", "ak-t-mark ak-tool-chevron", (s) => s.append(icon("chevron-down", 11))), l("div", "ak-t-body ak-tool-summary-label", (d) => (d.textContent = `ran ${names.length} commands \u00b7 last: ${names[names.length - 1]}`)));
    det.append(sum, ...names.map((n) => one(n, true)));
    box.append(det);
    return box;
  }
  const norm = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
  function markChosen(el, chosen) {
    const c = norm(chosen);
    if (!c) return;
    for (const b of el.querySelectorAll(".ak-opt:not(.ak-secret-save)")) {
      const sel = norm(b.dataset.send || b.textContent) === c;
      b.disabled = true;
      b.classList.toggle("selected", sel);
      b.setAttribute("aria-pressed", String(sel));
    }
  }
  function entry(m, next) {
    if (m.role === "user") {
      const u = msg("user", m.text, { thumbs: m.thumbs?.map((x) => (x.startsWith("/") ? agent.url + x : x)), photos: m.photos, files: m.files, from: m.from });
      // A new agent's first message: the user decides here (later from the menu's list).
      const p = m.request && agent?.messages?.peers.find((x) => x.addr === m.peer);
      if (p) u.lastElementChild.append(l("div", "ak-opts", (o) => o.append(...[["draft", "Allow"], ["auto", "Allow and auto-reply"], ["blocked", "Block"]].map(([v, t]) =>
        l("button", "ak-opt", (b) => ((b.type = "button"), (b.dataset.peer = p.addr), (b.dataset.level = v), (b.textContent = t), (b.disabled = p.level !== "request"), b.classList.toggle("selected", p.level === v)))))));
      return u;
    }
    const box = l("div");
    if (m.tools?.length) box.append(toolRows(m.tools));
    // The Browser's ask_to_submit: what the form will send, before the reply's Send / Don't send.
    if (m.submit) box.append(l("div", "ak-submit", (c) => {
      c.append(thumbs([agent.url + m.submit.shot]));
      if (m.submit.url) c.append(l("a", "", (a) => ((a.href = m.submit.url), (a.target = "_blank"), (a.rel = "noopener"), (a.textContent = new URL(m.submit.url).hostname))));
      if (m.submit.reason) c.append(l("p", "", (p) => (p.textContent = m.submit.reason)));
      if (m.submit.answers.length) c.append(l("dl", "", (d) => m.submit.answers.forEach((x) => d.append(l("dt", "", (t) => (t.textContent = x.question)), l("dd", "", (t) => (t.textContent = x.answer))))));
      if (m.submit.take) c.append(l("button", "ak-opt", (b) => ((b.type = "button"), (b.dataset.take = ""), (b.textContent = "Take over"))));
    }));
    if (m.text) box.append(msg("assistant", m.text));
    if (m.shown?.length) box.append(l("div", "ak-shown", (d) => d.append(thumbs(m.shown.map((x) => agent.url + x)))));
    for (const x of m.sent ?? []) box.append(l("div", "ak-t-attach", (a) => a.append(l("span", "", (s) => (s.textContent = `Sent to ${x.to}: ${x.text}`)))));
    if (m.auto?.length) box.append(l("div", "ak-t-attach", (a) => a.append(l("span", "", (s) => (s.textContent = `Done without asking: ${m.auto.join(", ")}`)))));
    if (m.error) box.append(msg("error", m.error));
    if (next !== undefined) markChosen(box, next);
    return box;
  }
  // anymcp's mark: corner frame, sparkle and a rainbow cursor (the original favicon), in currentColor
  function mark(cls) {
    // data-logo="https://…": the host's logo instead of ours (mini bar and empty panel).
    return l("img", cls, (i) => ((i.src = script.dataset.logo || `${SERVICE}/bar-logo.svg`), (i.alt = ""), (i.style.objectFit = "contain"), script.dataset.logo && i.classList.add("ak-custom")));
  }
  function emptyMark() {
    const e = l("div", "ak-empty"), s = mark("ak-empty-mark");
    e.append(s);
    return e;
  }

  // Setup steps, shown as the agent's messages.
  const setDeadline = () => flow?.expiresIn != null && (deadline = Date.now() + flow.expiresIn * 1000);
  function expires() {
    const s = Math.max(0, Math.round((deadline - Date.now()) / 1000));
    return s ? `This code expires in ${s >= 60 ? `${Math.ceil(s / 60)} min` : `${s} s`}.` : "This code has expired.";
  }
  const linkOpt = (label, url, copy) => (/^https:\/\//.test(url || "") ? `<div class="ak-opts"><button type="button" class="ak-opt" data-href="${esc(url)}"${copy ? ` data-copy="${esc(copy)}"` : ""}>${esc(label)}</button></div>` : "");
  const retryOpt = (what, label, cls = "") => `<button type="button" class="ak-opt${cls}" data-retry="${what}">${label}</button>`;
  // Leave the setup at any step: the service drops it and the Sprite it made (an agent that's on keeps its own).
  // Always last, quiet and at the right end of its row, so it never reads as the next step.
  const cancelOpt = (f) => retryOpt("keep", f.update ? "Keep my current setup" : "Cancel", " ak-opt-quiet");
  function setupHtml() {
    if (!flow)
      return `<p><strong>Your own AI, right in this bar.</strong> It's your own Claude: ask in plain words and it edits your stuff here for you.</p><p>${hosted ? `It runs on ${esc(hosted.name)}'s Claude, so there's nothing to set up or pay for${hosted.hours ? `. Each session lasts ${hosted.hours === 1 ? "an hour" : `${hosted.hours} hours`}` : ""}. You can turn it off any time.` : setupName ? `It turns on with your ${esc(setupName)} setup${inPage() ? "." : ": approve it there, then come back."} It uses your Claude setup saved in ${esc(setupName)} and runs in your Fly account. Fly might cost a little, but its free plan should cover it. You can turn it off any time.` : "Setup takes a couple of minutes. It runs on a small computer in your own Fly.io account and uses your own Claude plan. Fly might cost a little, but its free plan should cover it (Fly asks for a card). You can turn it off any time."}</p>${offerErr ? `<p>${esc(offerErr)} ${OFFER_HREF ? `<a href="${esc(OFFER_HREF)}">Turn it on in settings</a>` : "Turn it on from the app's settings."}</p>` : ""}<div class="ak-opts"><button type="button" class="ak-opt" data-offer="on"${offerT ? " disabled" : ""}>${offerT ? "Turning on\u2026" : "Turn on"}</button><button type="button" class="ak-opt" data-offer="hide">Don't show again</button></div>`;
    const f = flow, err = f.error ? `<p>${esc(f.error)}</p>` : "";
    if (f.step === "error")
      return err + (mcpToken || f.canRetry
        ? `<div class="ak-opts"><button type="button" class="ak-opt" data-retry="${f.ak ? "ak" : f.reconnect ? "fly" : ""}">${/Fly code expired/.test(f.error) ? "Get a new code" : "Try again"}</button>${f.savedFly ? retryOpt("fly", "Use another Fly account") + retryOpt("claude", "Use another Claude account") : ""}${cancelOpt(f)}</div>`
        : `<p>Start again from the app's settings.</p><div class="ak-opts">${cancelOpt(f)}</div>`);
    if (f.step === "install" && f.reused)
      return `<p>Installing your agent with your saved Claude sign-in\u2026</p><div class="ak-opts">${retryOpt("claude", "Use another Claude account")}${cancelOpt(f)}</div>`;
    if (f.step === "fly")
      return `<p>${f.reconnect ? "<strong>Sign in to Fly.io again.</strong> Fly stopped accepting your agent's sign-in. Sign in with the account you turned it on with and paste this code. The button copies it for you." : `<strong>${f.ak ? "Last step." : "Step 1 of 2."}</strong> Your agent runs on its own computer in your Fly.io account. It might cost a little, but Fly's free plan should cover it. You can turn it off any time. Sign in there (or create an account) and paste this code. The button copies it for you.`}</p><pre><code>${esc(f.userCode)}</code></pre><p class="ak-expires">${expires()}</p>${linkOpt("Copy code and open Fly.io", f.verifyUrl, f.userCode)}${setupName && !f.ak && !f.reconnect ? `<p>Already use ${esc(setupName)}? Skip the sign-ins.</p>` : ""}<div class="ak-opts">${setupName && !f.ak && !f.reconnect ? retryOpt("ak", `Use my ${esc(setupName)} setup`) : ""}${cancelOpt(f)}</div>`;
    if (f.step === "ak")
      return `<p>Turn it on at ${esc(f.provider)}: sign in there if you need to, check what's shared and tap Turn on. Then come back here.</p>${linkOpt(`Open ${f.provider}`, f.akUrl)}<div class="ak-opts">${f.update ? "" : retryOpt("fly", "Use my own Fly and Claude instead")}${cancelOpt(f)}</div>`;
    if (f.step === "confirm")
      return f.update
        ? `<p>Switch your agent's Claude to your Claude setup saved in <strong>${esc(f.provider || f.label)}</strong>?</p><div class="ak-opts">${retryOpt("yes", "Switch")}${cancelOpt(f)}</div>`
        : `<p>Turn on your agent with your Claude setup saved in <strong>${esc(f.provider || f.label)}</strong>? It runs in your Fly account${f.needsFly ? " (you sign in to Fly.io next)" : ""}. Fly might cost a little, but its free plan should cover it. You can turn it off any time.</p><div class="ak-opts">${retryOpt("yes", "Turn it on")}${cancelOpt(f)}</div>`;
    if (f.step === "claude" && f.loginUrl)
      return `${err}<p><strong>${f.only ? "One step." : "Step 2 of 2."}</strong> Sign in to Claude, then paste the code it shows you into the box at the bottom of this panel \u2193</p>${linkOpt("Sign in to Claude", f.loginUrl)}<div class="ak-opts"><button type="button" class="ak-opt" data-renew>Get a new link</button>${cancelOpt(f)}</div>`;
    return `${err}<p>${esc(f.detail || "Setting up your agent")}\u2026</p>${f.ak && !f.update && f.provider ? `<p>It uses your Claude setup saved in ${esc(f.provider)} and runs in your Fly account. Fly might cost a little, but its free plan should cover it. You can turn it off any time.</p>` : ""}${f.step === "wait" && !f.queue ? "" : `<div class="ak-opts">${cancelOpt(f)}</div>`}`;
  }
  let codeFocused = false;
  const codeStep = () => !agent && flow?.step === "claude" && !!flow.loginUrl;

  // The list: history, then the live turn, then queued messages.
  let listKey = "", liveBox = null, liveDone = null, liveText = null, liveLine = null, queuedBox = l("div");
  function renderList() {
    const setup = !!flow || (!agent && offering()); // flow with an agent: switching its Claude to the provider's
    const key = setup ? "s" + JSON.stringify({ ...flow, expiresIn: 0, offerErr, offerT: !!offerT }) : `${start}|${history.length}|${connErr}|${loaded}|${busy}|${agent?.status}`;
    if (key === listKey) return;
    listKey = key;
    clear(list);
    liveBox = null;
    if (setup) {
      const r = row("asst", "\u25cf", l("div", "", (d) => (d.innerHTML = setupHtml())));
      // Working on its own (not waiting for the user): the dot blinks, so a long step doesn't look stuck.
      if (flow && !["error", "confirm", "fly", "ak"].includes(flow.step) && !(flow.step === "claude" && flow.loginUrl)) r.firstChild.classList.add("ak-t-star");
      return void list.append(r);
    }
    if (!loaded && !history.length) {
      for (const w of ["58%", "82%", "40%", "70%"]) list.append(l("div", "ak-skel-row", (r) => ((r.style.width = w), r.append(l("div", "ak-shimmer")))));
      return;
    }
    if (start > 0) {
      const more = l("button", "ak-opt", (b) => ((b.type = "button"), (b.textContent = "Show earlier messages")));
      on(more, "click", async () => {
        more.disabled = true;
        try {
          const j = await json(await call(agent.url, `/conversation?before=${start}`));
          history = [...j.history, ...history];
          start = j.start;
        } catch (e) {
          more.disabled = false;
        }
        render();
      });
      list.append(l("div", "ak-opts", (d) => d.append(more)));
    }
    history.forEach((m, i) => {
      const later = history.slice(i + 1).filter((x) => x.role === "user"), e = entry(m, m.role === "assistant" ? later[0]?.text : undefined);
      for (const c of e.querySelectorAll?.(".ak-secret") ?? []) if (later.some((x) => norm(x.text) === savedText(c))) markSaved(c);
      list.append(e);
    });
    if (connErr) list.append(msg("error", connErr), l("div", "ak-opts", (d) => (d.innerHTML = '<button type="button" class="ak-opt" data-wake>Restart my agent</button>')));
    // The provider's Claude stopped working (signed out, out of credit, gateway down): offer its setup again.
    if (agent?.ak && setupName && !busy && /API Error: (40[123]|5\d\d)|Invalid API key|\/login|credit/i.test(history[history.length - 1]?.error ?? ""))
      list.append(row("asst", "\u25cf", l("div", "", (d) => (d.innerHTML = `<p>Your Claude from ${esc(setupName)} isn't working.</p><div class="ak-opts">${retryOpt("ak", `Use my ${esc(setupName)} setup again`)}</div>`))));
    // Fly stopped accepting the agent's sign-in: reconnect it on Agent Keyboard, hand off again, or sign in here again.
    if (agent?.status === "reconnect Fly")
      list.append(row("asst", "\u25cf", l("div", "", (d) => (d.innerHTML = agent.reconnect !== undefined
        ? `<p>Your Fly sign-in on Agent Keyboard expired. Reconnect Fly there, then come back.</p>${linkOpt("Reconnect Fly", agent.reconnect)}`
        : agent.ak && setupName
          ? `<p>Fly stopped accepting your agent's sign-in.</p><div class="ak-opts">${retryOpt("ak", `Use my ${esc(setupName)} setup again`)}</div>`
          : `<p>Fly stopped accepting your agent's sign-in.</p><div class="ak-opts">${retryOpt("fly", "Sign in to Fly again")}</div>`))));
    else if (!history.length && !connErr && !busy) list.append(emptyMark());
  }
  function renderLive() {
    const working = job.phase === "sending" || job.phase === "streaming";
    if (working && !agent?.url) return;
    if (working) {
      if (!liveBox) {
        liveBox = l("div");
        liveDone = l("div");
        liveText = l("div");
        const lv = l("div", "ak-t live");
        liveLine = l("div", "ak-t-body");
        lv.append(l("span", "ak-t-mark ak-t-star", (s) => (s.textContent = "\u273b")), liveLine);
        liveBox.append(liveDone, row("asst", "\u25cf", liveText), lv);
        list.append(liveBox);
      }
      const line = flat((job.phase === "streaming" && job.lineState !== "assistant" ? job.line : "") || (job.phase === "streaming" ? "Working\u2026" : "Sending\u2026"));
      liveLine.textContent = `${line} (${clock(Date.now() - job.startedAt)})`;
      const parts = job.parts ?? [];
      if (liveDone.dataset.n !== String(parts.length)) {
        liveDone.dataset.n = parts.length;
        clear(liveDone);
        for (const p of parts) liveDone.append(p.type === "tools" ? toolRows(p.tools) : msg("assistant", p.text));
      }
      // Only the blocks that changed: a full redraw under a finger loses the tap (Copy) and resets a code block's sideways scroll.
      const next = [...l("div", "", (d) => (d.innerHTML = job.text ? md(job.text) : "")).children], html = next.map((b) => b.outerHTML), old = liveText.blocks ?? [];
      let same = 0;
      while (same < html.length && html[same] === old[same]) same++;
      while (liveText.childElementCount > same) liveText.lastElementChild.remove();
      liveText.append(...next.slice(same));
      liveText.blocks = html;
      show(liveText.closest(".ak-t"), !!job.text);
    } else if (liveBox) {
      liveBox.remove();
      liveBox = null;
    }
    clear(queuedBox);
    for (const m of queue) {
      const e = msg("user", m.text, { thumbs: m.thumbs });
      e.classList.add("queued");
      queuedBox.append(e);
    }
    if (queue.length) list.append(queuedBox);
    else queuedBox.remove();
  }
  const nearBottom = () => scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 48;
  const toBottom = () => (scroller.scrollTop = scroller.scrollHeight);
  let stick = true;
  on(scroller, "scroll", () => (stick = nearBottom()));
  new ResizeObserver(() => stick && toBottom()).observe(scroller);
  on(list, "mousedown", (e) => e.target.closest?.(".ak-opt, .ak-copy-code") && e.preventDefault());
  on(list, "keydown", (e) => e.key === "Enter" && !e.isComposing && e.target.closest?.(".ak-secret") && e.target.tagName === "INPUT" && (e.preventDefault(), saveSecret(e.target.closest(".ak-secret"))));
  on(list, "click", (e) => {
    const c = e.target.closest?.(".ak-copy-code");
    if (c)
      return void navigator.clipboard?.writeText(c.nextElementSibling.textContent).then(() => {
        c.innerHTML = svg("check", 14);
        setTimeout(() => (c.innerHTML = svg("copy", 14)), 1500);
      }, () => (c.innerHTML = svg("x", 14)));
    const si = e.target.closest?.(".ak-signin"), w = si && window.open(si.href, "signin", "popup,width=480,height=640");
    if (si) { // blocked: the link opens a tab as usual. Closed (signed in): the agent may have started its next turn, so follow it.
      if (w) clearInterval(si.t), (w.opener = null), e.preventDefault(), (si.t = setInterval(() => w.closed && (clearInterval(si.t), !busy && loadConversation()), 1000));
      return;
    }
    const b = e.target.closest?.(".ak-opt");
    if (!b || b.disabled) return;
    if (b.classList.contains("ak-secret-save")) return void saveSecret(b.closest(".ak-secret"));
    if (b.hasAttribute("data-take")) return void takeOver();
    if (b.dataset.peer) return void peer(b.dataset.peer, b.dataset.level).then(() => (listKey = "", render()), (err) => note(err.message, true));
    if (b.dataset.copy) navigator.clipboard?.writeText(b.dataset.copy).catch(() => {});
    if (b.dataset.href) return void window.open(b.dataset.href, "_blank", "noopener");
    if (b.dataset.retry === "ak") {
      // Open the tab in the tap (a later one gets blocked), then send it to the setup provider once the code is in.
      openProv();
      return void enable(mcpToken, "ak");
    }
    if (b.dataset.retry === "yes" || b.dataset.retry === "keep") return void confirmAk(b.dataset.retry === "yes", b);
    if (b.hasAttribute("data-retry")) return void enable(mcpToken, b.dataset.retry);
    // Unreachable: restart its process through the service (the chat stays), then load the chat again: once (it passed its health
    // check), and redrawn so the button comes back if it still fails (the same error leaves the list's key as it was).
    if (b.hasAttribute("data-wake"))
      return void ((b.disabled = true), (b.textContent = "Restarting\u2026"), svc("/api/agent", { action: "restart" }).then(async () => ((convFails = 2), (listKey = ""), await loadConversation(), connErr && note("Your agent restarted and is running, but this browser still can't reach it.", true)), (err) => ((b.disabled = false), (b.textContent = "Restart my agent"), note(err.message, true))));
    if (b.hasAttribute("data-renew")) return void submitCode({ renew: true });
    if (b.dataset.offer) return void offerAct(b.dataset.offer);
    const t = (b.dataset.send || b.textContent || "").trim();
    if (!t) return;
    markChosen(b.closest(".ak-opts"), t);
    submit({ text: t });
  });

  // ---- composer ----
  const composer = l("div", "ak-composer"), chips = l("div", "ak-chips"), noteEl = l("div", "ak-note");
  const picker = l("input", "ak-file", (i) => ((i.type = "file"), (i.accept = "image/*"), (i.multiple = true)));
  const filePicker = l("input", "ak-file", (i) => ((i.type = "file"), (i.accept = "application/pdf,text/*,.md,.csv,.json"), (i.multiple = true)));
  chips.append(picker, filePicker);
  const inputRow = l("div", "ak-input-row"), taWrap = l("div", "ak-ta-wrap");
  const ta = l("textarea", "ak-ta", (t) => ((t.rows = 1), t.setAttribute("enterkeyhint", "send"), t.setAttribute("aria-label", "Message")));
  const camBtn = l("button", "ak-icon-btn", (b) => ((b.type = "button"), b.append(icon("camera")), b.setAttribute("aria-label", "Add photo")));
  const clipBtn = l("button", "ak-icon-btn", (b) => ((b.type = "button"), b.append(icon("paperclip")), b.setAttribute("aria-label", "Attach file")));
  const micBtn = l("button", "ak-icon-btn ak-mic", (b) => ((b.type = "button"), b.append(icon("mic")), b.setAttribute("aria-label", "Dictate")));
  const sendBtn = l("button", "ak-icon-btn ak-send", (b) => ((b.type = "button"), b.append(icon("arrow-up")), b.setAttribute("aria-label", "Send")));
  taWrap.append(ta);
  inputRow.append(taWrap, camBtn, clipBtn, micBtn, sendBtn);
  composer.append(chips, inputRow, noteEl);
  stash.append(composer);
  show(noteEl, false);
  function note(text, err = false) {
    noteEl.textContent = text;
    noteEl.className = "ak-note" + (err ? " err" : "");
    show(noteEl, !!text);
  }
  const grow = () => {
    ta.style.height = "auto";
    ta.style.height = ta.scrollHeight > 0 ? Math.min(ta.scrollHeight, 88) + "px" : "";
  };
  const saveDraft = () => {
    try {
      ta.value && !codeStep() ? localStorage.setItem(KEY("draft"), ta.value) : localStorage.removeItem(KEY("draft"));
    } catch {}
  };
  try {
    ta.value = localStorage.getItem(KEY("draft")) || "";
  } catch {}

  // Attachments, sent with the message (up to 8): photos shrunk to 1600px JPEG in the browser;
  // PDFs (up to 5 MB) and text files (up to 1 MB) as they are. Claude reads them in the message itself.
  const textFile = (f) => f.type.startsWith("text/") || /\.(md|csv|json|txt)$/i.test(f.name || "");
  const pdfFile = (f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name || "");
  const base64 = (buf) => {
    let b = "";
    const u = new Uint8Array(buf);
    for (let i = 0; i < u.length; i += 0x8000) b += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    return btoa(b);
  };
  const photos = [];
  const shrink = async (file) => {
    let src, w, h;
    try {
      src = await createImageBitmap(file, { imageOrientation: "from-image" });
      (w = src.width), (h = src.height);
    } catch {
      src = await new Promise((ok, no) => {
        const img = new Image(), u = URL.createObjectURL(file);
        img.onload = () => (URL.revokeObjectURL(u), ok(img));
        img.onerror = () => (URL.revokeObjectURL(u), no(new Error("decode failed")));
        img.src = u;
      });
      (w = src.naturalWidth), (h = src.naturalHeight);
    }
    const k = Math.min(1, 1600 / Math.max(w, h)), c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(h * k));
    c.getContext("2d").drawImage(src, 0, 0, c.width, c.height);
    src.close?.();
    return c.toDataURL("image/jpeg", 0.85).split(",")[1];
  };
  function paintChip(p) {
    p.chip.className = "ak-chip " + p.status;
    p.chip.title = p.file.name || "photo";
    if (p.url) p.chip.replaceChildren(l("img", "ak-chip-img", (i) => ((i.src = p.url), (i.alt = ""))));
    else p.chip.replaceChildren(l("div", "ak-chip-file", (d) => d.append(icon("paperclip", 15), l("span", "ak-chip-ext", (x) => (x.textContent = (p.file.name.split(".").pop() || "file").slice(0, 5).toUpperCase())))));
    if (p.status === "processing") p.chip.append(l("div", "ak-chip-ring", (r) => r.style.setProperty("--p", "0")));
    if (p.status === "done") p.chip.append(l("div", "ak-chip-ok", (d) => d.append(icon("check", 9))));
    if (p.status === "error") p.chip.append(l("div", "ak-chip-retry", (d) => ((d.title = "Tap to retry"), d.append(icon("retry", 14)))));
    const x = l("button", "ak-chip-x", (b) => ((b.type = "button"), b.append(icon("x", 8)), b.setAttribute("aria-label", "Remove attachment")));
    on(x, "click", (e) => {
      e.stopPropagation();
      photos.splice(photos.indexOf(p), 1);
      if (p.url) URL.revokeObjectURL(p.url);
      p.chip.remove();
      chips.style.display = photos.length ? "flex" : "none";
    });
    p.chip.append(x);
  }
  async function process(p) {
    p.status = "processing";
    paintChip(p);
    try {
      p.data = p.url ? await shrink(p.file) : base64(await p.file.arrayBuffer());
      p.status = "done";
    } catch {
      p.status = "error";
    }
    paintChip(p);
  }
  function addPhotos(files) {
    for (const file of files) {
      const img = file.type.startsWith("image/"), pdf = pdfFile(file), txt = !pdf && textFile(file);
      if (!img && !pdf && !txt) return void note(`Can't read ${file.name || "that file"}: attach photos, PDFs or text files (export documents as PDF)`, true);
      if (file.size > (pdf ? 5e6 : txt ? 1e6 : 3e7)) return void note(`${file.name} is too big (PDFs up to 5 MB, text up to 1 MB)`, true);
      if (photos.length >= 8) return void note("Up to 8 attachments per message", true);
      const p = { file, type: img ? "image/jpeg" : pdf ? "application/pdf" : "text/plain", url: img ? URL.createObjectURL(file) : "", status: "processing", chip: l("div", "ak-chip") };
      on(p.chip, "click", () => (p.status === "error" ? process(p) : img && zoom(p.chip.querySelector("img")))); // a photo opens full screen before sending
      photos.push(p);
      if (img) dispatchEvent(new CustomEvent("anymcp:attach", { detail: { file } }));
      chips.append(p.chip);
      process(p);
    }
    chips.style.display = photos.length ? "flex" : "none";
  }
  chips.style.display = "none";
  on(picker, "change", () => (addPhotos(Array.from(picker.files || [])), (picker.value = "")));
  on(filePicker, "change", () => (addPhotos(Array.from(filePicker.files || [])), (filePicker.value = "")));
  const filesOf = (dt) => {
    if (!dt) return [];
    const out = [];
    for (const it of Array.from(dt.items || [])) if (it.kind === "file") { const f = it.getAsFile(); if (f) out.push(f); }
    return out.length ? out : Array.from(dt.files || []);
  };
  const hasFiles = (dt) => Array.from(dt?.types ?? []).includes("Files");

  // Voice: the browser's own dictation. "over and out" at the end sends.
  const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null, base = "", partial = "";
  const join = (a, b) => (a.trim() ? a.trim() + " " + b.trim() : b.trim());
  const OVER = /(?:^|\s)over\s+and\s+out[\s.!?,;:]*$/i;
  function paintMic() {
    micBtn.className = "ak-icon-btn ak-mic" + (voice === "live" ? " live" : "");
    micBtn.replaceChildren(icon(voice === "live" ? "stop" : "mic"));
    micBtn.setAttribute("aria-label", voice === "live" ? "Stop dictation" : "Dictate");
  }
  // Still on "Ask" for this site: say where each browser keeps "always allow the mic".
  let micAsked = false;
  const micHint = () => {
    const ua = navigator.userAgent, other = "Asked every time? Allow the mic for this site in your browser's settings";
    if (/iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return /CriOS|FxiOS|EdgiOS/.test(ua) ? other : "Asked every time? aA \u2192 Website Settings \u2192 Microphone \u2192 Allow";
    if (/Safari/.test(ua) && !/Chrome|Chromium|Edg/.test(ua)) return "Asked every time? Safari \u2192 Settings for this website \u2192 Microphone \u2192 Allow";
    if (/Chrome|Edg/.test(ua)) return 'Asked every time? Pick "Allow while visiting the site"';
    return other;
  };
  function setVoice(v, err) {
    voice = v;
    paintMic();
    if (v === "error") note(err, true);
    else if (v === "live") note(micAsked ? micHint() : "");
    else if (!micAsked) note(""); // the hint stays until the message is sent
    paintZone();
  }
  function stopVoice() {
    if (!rec) return;
    rec.onresult = rec.onerror = rec.onend = null;
    try {
      rec.stop();
    } catch {}
    rec = null;
    setVoice("idle");
  }
  function startVoice() {
    const r = (rec = new Rec());
    r.continuous = true;
    r.interimResults = true;
    base = ta.value;
    partial = "";
    r.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) (base = join(base, t)), (partial = "");
        else interim += t;
      }
      partial = interim.trim();
      const all = join(base, partial);
      if (OVER.test(all)) {
        ta.value = all.replace(OVER, "").trim();
        stopVoice();
        return void send();
      }
      ta.value = all;
      grow();
      ta.scrollTop = ta.scrollHeight;
      saveDraft();
    };
    r.onerror = (e) => {
      if (rec !== r || e.error === "no-speech" || e.error === "aborted") return; // onend follows
      rec = null;
      e.error === "not-allowed" ? setVoice("error", "Mic blocked \u2014 allow it in your browser settings") : /network|service-not-allowed/.test(e.error) ? setVoice("error", "Dictation isn't available in this browser") : setVoice("idle");
    };
    // Desktop Chrome ends a continuous session after a short silence: start again until the mic is tapped off
    // (stopVoice drops these handlers). Three ends within a second of starting in a row: it can't listen, stop.
    let started = Date.now(), quick = 0;
    r.onend = () => {
      if (rec !== r) return;
      quick = Date.now() - started < 1000 ? quick + 1 : 0;
      if (quick < 3)
        try {
          return void ((started = Date.now()), (partial = ""), r.start());
        } catch {}
      rec = null;
      setVoice("idle");
    };
    r.start();
    setVoice("live");
  }
  show(micBtn, !!Rec);
  on(micBtn, "click", () => {
    micBtn.blur();
    if (voice === "live") return stopVoice();
    micAsked = false;
    navigator.permissions?.query({ name: "microphone" }).then((p) => (micAsked = p.state === "prompt") && voice === "live" && note(micHint()), () => {}); // Firefox can't query the mic
    startVoice();
  });
  on(camBtn, "click", () => (camBtn.blur(), picker.click()));
  on(clipBtn, "click", () => (clipBtn.blur(), filePicker.click()));
  on(sendBtn, "click", () => send());
  for (const b of [camBtn, clipBtn, micBtn, sendBtn]) on(b, "mousedown", (e) => e.preventDefault());
  on(ta, "input", () => (grow(), saveDraft(), note("")));
  on(ta, "keydown", (e) => e.key === "Enter" && !e.shiftKey && !e.isComposing && (e.preventDefault(), send()));
  on(ta, "paste", (e) => {
    const f = filesOf(e.clipboardData);
    if (f.length && !codeStep()) e.preventDefault(), addPhotos(f);
  });
  on(document, "keydown", (e) => {
    if (voice !== "live") return;
    if (e.key === "Escape") e.preventDefault(), e.stopPropagation(), stopVoice();
    else if (e.key === "Enter" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && !e.isComposing) e.preventDefault(), e.stopPropagation(), send();
  }, true);

  // Mobile keyboard: keep the composer above it.
  let kbUsers = 0;
  function kbMeasure() {
    const vv = window.visualViewport;
    if (!vv) return;
    const r = overlay.getBoundingClientRect(), bottom = Math.max(innerHeight, r.height ? r.bottom : 0);
    host.style.setProperty("--ak-kb", `${Math.round(Math.max(0, bottom - (vv.height + vv.offsetTop)))}px`);
    host.style.setProperty("--ak-vvt", `${Math.round(Math.max(0, vv.offsetTop))}px`);
  }
  function kbWatch() {
    const vv = window.visualViewport;
    if (!vv) return () => {};
    kbUsers++;
    host.classList.add("ak-kbd");
    kbMeasure();
    for (const t of [150, 400, 800]) setTimeout(() => kbUsers && kbMeasure(), t);
    on(vv, "resize", kbMeasure);
    on(vv, "scroll", kbMeasure);
    return () => {
      vv.removeEventListener("resize", kbMeasure);
      vv.removeEventListener("scroll", kbMeasure);
      if (!(kbUsers = Math.max(0, kbUsers - 1))) host.style.setProperty("--ak-kb", "0px"), host.style.setProperty("--ak-vvt", "0px"), host.classList.remove("ak-kbd");
    };
  }
  let kbOff = null;
  on(ta, "focus", () => (kbOff?.(), (kbOff = kbWatch())));
  on(ta, "blur", () => (kbOff?.(), (kbOff = null)));

  function send() {
    if (voice === "live") stopVoice();
    const text = ta.value.trim();
    if (codeStep()) return void (text && submitCode({ code: text }));
    if (!agent) return;
    if (photos.some((p) => p.status === "processing")) return void note("Attachment still uploading\u2026", true);
    const ready = photos.filter((p) => p.status === "done");
    if (!text && !ready.length) return;
    submit({ text, images: ready.map((p) => ({ type: p.type, data: p.data, name: p.file.name })), thumbs: ready.map((p) => p.url).filter(Boolean) });
    for (const p of photos) (p.status === "done" && p.type.startsWith("image/")) || !p.url || URL.revokeObjectURL(p.url), p.chip.remove();
    photos.length = 0;
    chips.style.display = "none";
    resetComposer();
  }
  function resetComposer() {
    ta.value = "";
    grow();
    note("");
    saveDraft();
  }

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
    if (!r.ok) throw Object.assign(new Error(j.error || `Error ${r.status}`), { queue: j.queue }); // queue: the app's agents are all in use
    return j;
  }
  const svc = async (path, data) =>
    json(await call(SERVICE, `${path}?tenant=${encodeURIComponent(TENANT)}`, { ...(data && { method: "POST", body: JSON.stringify(data) }), signal: AbortSignal.timeout(90e3) })); // a request Safari stalled in the background fails instead of stopping the setup's poll
  // Keeps the Sprite awake through the turn even if this tab closes (not waited for).
  const awake = () => DEMO || call(SERVICE, `/api/agent?tenant=${encodeURIComponent(TENANT)}`, { method: "POST", body: JSON.stringify({ action: "awake" }), keepalive: true }).catch(() => {}); // keepalive: still sent as the tab closes

  async function refresh() {
    clearTimeout(pollT);
    const had = !!agent, setting = !!flow;
    let a = null, f = null, ok = true;
    const s = !DEMO && !!(await token());
    if (s)
      try {
        ({ agent: a, flow: f, setup: setupName = null, hosted = null } = await svc("/api/agent"));
      } catch (e) {
        console.warn("anymcp:", e.message);
        (a = agent), (f = flow), (ok = false);
      }
    if (DEMO) return; // a demo started while we were checking
    // Not checked yet (a slow or failed check): don't report "off" or invite someone who may have an agent; try again.
    if (!ok && !known) return void (pollT = setTimeout(refresh, 5000));
    (known = true), (signedIn = s), (agent = a), (flow = f);
    if (!agent) tools = null;
    else if (!tools) loadTools().then(() => menuOpen && paintMenu(), () => {});
    setDeadline();
    status();
    if (flow && flow.step !== "error") pollT = setTimeout(refresh, 3000);
    else if (agent && setting && !flow) pollT = setTimeout(refresh, 0); // setup just finished: that answer has only the agent's url, fetch the full view (its messages, push…)
    if (agent && !had) (loaded = false), note(""), expanded && loadConversation(); // on again: drop the last Turn off's note
    if (!agent && !flow && !offering()) expanded = false;
    render();
    if (agent && takeLink) (takeLink = false), store("takeover", null), expand(), takeOver();
  }

  function status() {
    dispatchEvent(new CustomEvent("anymcp:status", { detail: { on: !!agent, url: agent?.url ?? null, setup: flow?.step ?? null, offered: offering(), push: !!agent?.push, pushAuto: !!agent?.pushAuto, bypass: !!tools?.bypass, messages: !!agent?.messages?.on, messagesAgent: !!agent?.messages?.agent, messagesAct: !!agent?.messages?.act, unread: agent?.unread ?? 0,
      budgets: tools?.budgets ? Object.fromEntries(Object.entries(tools.budgets).map(([k, b]) => [k, b.usd])) : null, budgetsSet: Object.keys(tools?.budgets ?? {}).filter((k) => tools.budgets[k].set) } }));
  }

  // Invite mode: signed in, no agent, no setup, not hidden on this device.
  function offering() {
    try {
      return !DEMO && known && signedIn && offerText != null && !agent && !flow && !localStorage.getItem(KEY("nooffer"));
    } catch {
      return false;
    }
  }
  function offer(v = true) {
    offerText = v === false ? null : typeof v === "string" && v ? v : offerText || "Your own AI, right here";
    try {
      if (v !== false) localStorage.removeItem(KEY("nooffer"));
    } catch {}
    render();
  }
  if (script.dataset.offer != null) offerText = script.dataset.offer || "Your own AI, right here";
  function offerAct(k) {
    clearTimeout(offerT);
    (offerT = 0), (offerErr = "");
    if (k === "on") {
      if (!dispatchEvent(new CustomEvent("anymcp:enable-request", { cancelable: true }))) return collapse(); // the host takes it from here
      if (setupName) openProv(); // the host calls enable() next, which goes straight to the provider
      offerT = setTimeout(() => ((offerT = 0), (offerErr = "This app didn't start the setup."), provWin?.close(), (provWin = null), render()), 10000);
      return render();
    }
    if (k === "hide") try { localStorage.setItem(KEY("nooffer"), "1"); } catch {}
    collapse();
  }

  // The host page is the provider (it defines anymcp.setup, same origin as setup.url): it takes the code in-page, no tab.
  const inPage = (url) => typeof window.anymcp?.setup === "function" && (!url || new URL(url).origin === location.origin);
  function openProv() {
    if (inPage()) return;
    provWin = window.open("", "_blank");
    if (provWin) provWin.opener = null;
  }
  // again: "fly" or "claude" to sign in there again (maybe another account) instead of reusing the saved one;
  // "ak" for the app's setup provider, the default when the app declares one ("" = our own Fly and Claude).
  async function enable(t, again = !hosted && setupName ? "ak" : "", retry = false) { // retry: also the host's quiet start, leaving the panel as it was
    clearTimeout(offerT);
    (offerT = 0), (offerErr = "");
    mcpToken = t;
    agent = null;
    try {
      ({ flow } = await svc("/api/enable", { mcpToken, ...(again && (typeof again === "object" ? again : { [again]: true })) })); // again: "fly", "claude", "ak", "own", or e.g. { own: true, email }
      if (flow?.step === "ak" && inPage(flow.akUrl)) {
        // The tap on Turn on inside the provider's own page is the consent, and the code never leaves the page:
        // no tab and no "Turn on with …?" question. setup() resolves once the provider has made the handoff.
        const h = new URLSearchParams(new URL(flow.akUrl).hash.slice(1)), provider = flow.provider;
        (flow = { step: "wait", detail: "Turning on", ak: true, provider }), expand();
        try {
          await window.anymcp.setup({ code: h.get("code"), app: h.get("app") });
          ({ flow } = await svc("/api/confirm", { ok: true }));
        } catch (e) {
          await svc("/api/confirm", { ok: false }).catch(() => {}); // drop the waiting flow, so a retry starts clean
          return void ((flow = { step: "error", error: e?.message || `${provider}'s setup didn't go through.`, ak: true }), render());
        }
      }
      if (provWin && flow?.step === "ak") provWin.location.replace(flow.akUrl);
      else provWin?.close();
      provWin = null;
      setDeadline();
      pollT = setTimeout(refresh, 3000);
    } catch (e) {
      // busy: an earlier step still holds the lock (a reload can leave it for up to 2 min), so keep retrying.
      if (/^busy/.test(e.message)) (flow = { step: "wait", detail: "Finishing the previous step" }), (pollT = setTimeout(() => enable(t, again, true), 5000));
      // The app's agents are all in use: each try keeps the user's place in its queue, until one is free or they cancel.
      else if (e.queue) (flow = { step: "wait", queue: true, detail: e.message.replace(/\.$/, "") }), (pollT = setTimeout(() => flow?.queue && enable(t, again, true), 5000));
      else (flow = { step: "error", error: e.message }), provWin?.close(), (provWin = null);
    }
    retry ? render() : expand(); // a retry every 5 s doesn't reopen a panel the user closed
  }

  // Yes or no to the provider's setup (or leave its flow, keeping the agent's current setup).
  async function confirmAk(ok, b) {
    markChosen(b.closest(".ak-opts"), b.textContent);
    try {
      ({ flow } = await svc("/api/confirm", { ok }));
    } catch (e) {
      if (!ok) return void (note(`Couldn't cancel: ${e.message}`, true), render()); // refresh() would hide it under the setup that carries on
      flow = { ...flow, step: "error", error: e.message };
    }
    await refresh();
  }

  async function submitCode(data) {
    sendBtn.disabled = true;
    try {
      ({ flow } = await svc("/api/claude", data));
      resetComposer();
    } catch (e) {
      flow = { ...flow, error: e.message };
    }
    sendBtn.disabled = false;
    render();
    clearTimeout(pollT);
    pollT = setTimeout(refresh, 3000);
  }

  async function loadConversation() {
    clearTimeout(convT);
    if (!agent || DEMO) return;
    try {
      const j = await json(await call(agent.url, "/conversation"));
      if (job.phase === "sending" || (job.phase === "streaming" && !job.resync)) return; // a turn from this tab renders itself
      history = j.history;
      start = j.start ?? 0;
      if (j.queued) queue = [...j.queued.map((q) => ({ ...q, sent: true })), ...queue.filter((m) => !m.sent)];
      connErr = "";
      convFails = 0;
      loaded = true;
      if (j.busy) return void attach(j.ms); // a turn from before (or another tab) is running: replay it and follow it
      if (job.resync) {
        busy = false;
        const last = history[history.length - 1];
        finish(last?.error ? { type: "error", error: last.error } : { type: "done", text: last?.text ?? "" });
      }
    } catch (e) {
      // A network error (Safari's "Load failed"): back from the background, the phone's network comes back a moment later.
      const net = e instanceof TypeError;
      if (net && ++convFails < 3) return void (convT = setTimeout(loadConversation, 1500 * convFails));
      // Still a network error: the agent's host (*.sprites.app) is blocked here (a VPN, school or work filter, a content blocker).
      connErr = `Couldn't reach your agent: ${e.message}${net ? `. If this keeps happening, this network or browser may block ${new URL(agent.url).host}: try another network, or turn off a VPN or content blocker.` : ""}`;
      if (job.resync || net) convT = setTimeout(loadConversation, 5000); // a dropped turn or no network: keep checking, so it clears itself
    }
    loaded = true;
    render();
  }
  async function attach(ms = 0) {
    busy = true;
    job = { phase: "streaming", startedAt: Date.now() - ms, line: "", text: "", parts: [], tools: [] };
    render();
    awake();
    const end = await call(agent.url, "/stream").then((r) => (r.ok ? consume(r) : null)).catch(() => null);
    if (!end) {
      job.resync = true; // the turn ended between the two calls, or the stream dropped: check again soon
      return void (convT = setTimeout(loadConversation, 3000));
    }
    history.push(end.type === "done" ? { role: "assistant", text: end.text, tools: job.tools, ...(end.submit && { submit: end.submit }), ...(end.shown && { shown: end.shown }) } : { role: "assistant", text: "", tools: job.tools, error: end.error });
    finish(end);
  }

  function submit(m) {
    if (!agent) return;
    if (busy) return void enqueue(m);
    run(m);
  }
  // Sent while a turn runs: the agent keeps it and runs it next, even if this tab closes (sent: the bar only shows it).
  // An agent from before this answers 409: then this tab keeps it and sends it after the turn, as before.
  async function enqueue(m) {
    queue.push(m);
    render();
    if (DEMO) return;
    m.sending = true; // until the agent answers, the turn's end leaves it be (drain), so it can't go out twice
    m.id ??= crypto.randomUUID();
    try {
      // No answer (a lost 202, the agent restarting): the same id again until one comes; the agent keeps it once.
      // Dropping it here let the user send it again while the agent had it: two runs (service/tla/QueuedSend.tla).
      let r, i = 0;
      for (; ; i++) {
        r = await call(agent.url, "/messages", { method: "POST", body: JSON.stringify({ text: m.text, images: m.images ?? [], queue: true, id: m.id, tz: TZ }) }).catch((e) => e);
        if (!(r instanceof Error) && r.status < 500) break;
        if (!agent || (r instanceof Error && !(r instanceof TypeError))) throw r instanceof Error ? r : new Error(`Error ${r.status}`);
        if (i === 1) note("Can't reach your agent. Trying again…");
        await new Promise((ok) => setTimeout(ok, Math.min(2000 * (i + 1), 10000)));
      }
      if (i > 1) note("");
      if (r.status === 202 && (await r.json()).injected) {
        // In the running turn now: shown above its reply, as the agent records it.
        queue = queue.filter((x) => x !== m);
        const n = (m.images ?? []).filter((i) => i.type.startsWith("image/")).length;
        history.push({ role: "user", text: m.text, thumbs: m.thumbs ?? [], photos: n, files: (m.images ?? []).length - n });
      } else if (r.status === 202) m.sent = true;
      else if (r.status !== 409) await json(r);
    } catch (e) {
      queue = queue.filter((x) => x !== m);
      note(`Couldn't queue that message: ${e.message}`, true);
    }
    m.sending = false;
    render();
    drain();
  }
  // After a turn: follow the queued message the agent started, or send this tab's own.
  function drain() {
    const m = queue[0];
    if (busy || !m || m.sending) return;
    queue.shift();
    m.sent ? loadConversation() : run(m);
  }
  async function run({ text, images = [], thumbs: th = [] }) {
    clearTimeout(doneT);
    const n = images.filter((i) => i.type.startsWith("image/")).length;
    history.push({ role: "user", text, thumbs: th, photos: n, files: images.length - n });
    busy = true;
    stick = true;
    job = { phase: "sending", startedAt: Date.now(), line: "", text: "", parts: [], tools: [] };
    render();
    let end = null;
    try {
      const r = await call(agent.url, "/messages", { method: "POST", body: JSON.stringify({ text, images, tz: TZ }) });
      if (r.status === 409) {
        history.pop();
        job.resync = true;
        job.phase = "streaming";
        enqueue({ text, images, thumbs: th }); // a turn from elsewhere is running: the agent keeps this for after it
        return void loadConversation();
      }
      if (!r.ok) await json(r);
      awake(); // the turn is running now: the watcher's first check sees it
      job.phase = "streaming";
      render();
      end = await consume(r);
    } catch (e) {
      end = { type: "error", error: e.message };
    }
    if (!end) {
      // The stream dropped; the turn still finishes on the agent's computer.
      job.resync = true;
      return void loadConversation();
    }
    history.push(end.type === "done" ? { role: "assistant", text: end.text, tools: job.tools, ...(end.submit && { submit: end.submit }), ...(end.shown && { shown: end.shown }) } : { role: "assistant", text: "", tools: job.tools, error: end.error });
    finish(end);
  }
  // An SSE response's frames, until it ends or drops.
  async function* frames(r) {
    const rd = r.body.getReader(), dec = new TextDecoder();
    let buf = "", t;
    for (;;) {
      // The agent pings every 15 s: 45 s of nothing is a dead connection (a phone that slept), which can hang forever: drop it and resync.
      const x = await Promise.race([rd.read(), new Promise((r) => (t = setTimeout(r, 45e3)))]).finally(() => clearTimeout(t));
      if (!x) return void rd.cancel().catch(() => {});
      const { done, value } = x;
      if (done) return;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const line = buf.slice(0, i).split("\n").find((x) => x.startsWith("data: "));
        buf = buf.slice(i + 2);
        if (line) yield JSON.parse(line.slice(6));
      }
    }
  }
  // Reads the turn's SSE frames into job until its end frame (done/error), which it returns; null if the stream dropped.
  async function consume(r) {
    for await (const f of frames(r)) {
      if (f.type === "text") {
        job.text += f.text;
        job.line = tail(job.text);
        job.lineState = "assistant";
      } else if (f.type === "tool") {
        if (job.text.trim()) job.parts.push({ type: "text", text: job.text });
        job.text = "";
        const last = job.parts[job.parts.length - 1];
        last?.type === "tools" ? last.tools.push(f.name) : job.parts.push({ type: "tools", tools: [f.name] });
        job.parts = [...job.parts];
        job.tools.push(f.name);
        job.line = f.name;
        job.lineState = "tool";
      } else if (f.type === "changed") dispatchEvent(new CustomEvent("anymcp:changed", { detail: { tool: f.tool } }));
      else return f;
      render();
    }
    return null;
  }
  // Take over: the agent's own Browser page, live, for the user to tap and type in (a captcha, an emailed code). Its pictures come over
  // GET /view and what they do goes back over POST /view, in order; the agent can't touch the page meanwhile (the runtime's openView).
  // The link in Telegram (<app>/#anymcp-takeover) opens it as soon as the user is signed in here, even after the app's sign-in page (same tab).
  const store = (k, v) => { try { return v === undefined ? sessionStorage.getItem(KEY(k)) : v === null ? sessionStorage.removeItem(KEY(k)) : sessionStorage.setItem(KEY(k), v); } catch {} };
  let viewer = null, takeLink = location.hash === "#anymcp-takeover";
  if (takeLink) store("takeover", "1"), window.history.replaceState(window.history.state, "", location.pathname + location.search); // a reload doesn't open it again
  else takeLink = !!store("takeover");
  function takeOver() {
    if (viewer || !agent) return;
    if (busy) return void note("Your agent is working. Wait for it to finish, then take over.", true);
    const v = (viewer = { ac: new AbortController(), id: Math.random().toString(36).slice(2) }), q = [], path = "/view";
    const canvas = l("canvas"), stage = l("div", "ak-view-stage", (s) => s.append(canvas)), where = l("span", "", (s) => (s.textContent = "Opening the page\u2026"));
    const opt = (label, fn, name) => l("button", "ak-opt", (b) => ((b.type = "button"), (b.textContent = label), name && b.setAttribute("aria-label", name), on(b, "click", fn)));
    const post = (b) => call(agent.url, path, { method: "POST", body: JSON.stringify({ id: v.id, ...b }) });
    async function put(...events) { // one request at a time keeps them in order; what comes meanwhile goes in the next
      q.push(...events);
      if (v.posting) return;
      v.posting = true;
      while (q.length && viewer === v) await post({ events: q.splice(0, 200) }).catch(() => {});
      v.posting = false;
    }
    async function close(why, done) {
      if (viewer !== v) return;
      viewer = null;
      sizes.disconnect(), clearTimeout(v.sizeT), clearTimeout(v.hold), v.kb?.();
      el.remove();
      if (why) note(why, true);
      const r = await post({ end: true, done: TAKE && !!done }).catch(() => null);
      v.ac.abort();
      if (TAKE) return show(host, false), void dispatchEvent(new CustomEvent("anymcp:takeover", { detail: { why: why || (done && !r?.ok ? "Couldn't tell your agent. Send it \"done\" in the chat." : "") } }));
      if (done) submit({ text: "I'm done with the page. Check where it stands." });
    }
    // The field at the bottom types into the page as the user types here: what changed goes as backspaces and new text.
    let was = "";
    const key = (k) => put({ t: "key", k }), clear = () => (input.value = was = "");
    const input = l("input", "", (i) => {
      Object.assign(i, { type: "text", placeholder: "Type into the page here", autocomplete: "off", spellcheck: false });
      for (const a of ["autocapitalize", "autocorrect"]) i.setAttribute(a, "off");
      i.setAttribute("aria-label", "Type into the page");
      on(i, "input", () => {
        const a = [...was], b = [...i.value];
        let n = 0;
        while (n < a.length && a[n] === b[n]) n++;
        put(...a.slice(n).map(() => ({ t: "key", k: "Backspace" })), ...(b.length > n ? [{ t: "text", s: b.slice(n).join("") }] : []));
        was = i.value;
      });
      on(i, "keydown", (e) => {
        if (e.isComposing || !(e.key === "Enter" || (!i.value && /^(Backspace|Arrow(Up|Down|Left|Right))$/.test(e.key)))) return;
        e.preventDefault(), key(e.key);
        if (e.key === "Enter") clear();
      });
      on(i, "focus", () => (v.kb ??= kbWatch()));
      on(i, "blur", () => (v.kb?.(), (v.kb = null)));
    });
    const next = opt("Next", () => (key("Tab"), clear()), "Next field in the page");
    on(next, "mousedown", (e) => e.preventDefault()); // the keyboard stays up
    const el = l("div", "ak-view", (d) => {
      d.setAttribute("role", "dialog"), d.setAttribute("aria-modal", "true"), d.setAttribute("aria-label", "Your agent's browser page");
      d.append(l("div", "ak-view-bar", (h) => h.append(where, opt("Close", () => close()), opt("Done", () => close("", true)))),
        l("p", "ak-view-hint", (p) => (p.textContent = "Your agent waits while you're here. Pass the check, then tap the page's own Submit, or go back and tap Send. Done asks your agent to look at the page and carry on.")),
        stage, l("div", "ak-view-bar", (b) => b.append(input, next)));
      on(d, "keydown", (e) => (e.stopPropagation(), e.key === "Escape" && close())); // not the panel's or the app's shortcuts
    });
    // Mouse: as it is. Touch: a tap clicks, a drag scrolls, and a finger held still presses (for "press and hold" and sliders).
    const at = (e) => { const r = canvas.getBoundingClientRect(); return { x: ((e.clientX - r.left) / r.width) * canvas.width, y: ((e.clientY - r.top) / r.height) * canvas.height }; };
    let fields = [], tap = null; // the page's text fields [left, top, right, bottom]; the last touch, if it was a tap
    on(stage, "click", () => { // a phone opens its keyboard only for a focus within the tap
      if (tap && fields.some(([x, y, r, b]) => tap.x >= x - 6 && tap.x <= r + 6 && tap.y >= y - 6 && tap.y <= b + 6)) input.focus({ preventScroll: true });
      tap = null;
    });
    let p = null; // the pointer that's down: { x, y (last), down: pressed in the page, scroll }
    const press = (o) => (clear(), (p.down = true), put({ t: "down", ...o }));
    on(stage, "mousedown", (e) => e.preventDefault()); // keeps the field's focus (and the keyboard)
    on(stage, "contextmenu", (e) => e.preventDefault());
    on(stage, "pointerdown", (e) => {
      if (!e.isPrimary || e.button || !canvas.width || e.target !== canvas) return;
      stage.setPointerCapture(e.pointerId);
      const o = at(e);
      tap = null;
      p = { x: e.clientX, y: e.clientY };
      if (e.pointerType === "mouse") press(o), input.focus();
      else v.hold = setTimeout(() => p && !p.scroll && press(o), 350);
    });
    on(stage, "pointermove", (e) => {
      if (!e.isPrimary || !canvas.width) return;
      if (!p || p.down) { // the latest place is enough
        const m = { t: "move", ...at(e), b: !!p }, last = q[q.length - 1];
        return void (last?.t === "move" && last.b === m.b ? Object.assign(last, m) : (p || e.pointerType === "mouse") && put(m));
      }
      if (!p.scroll && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 8) return;
      clearTimeout(v.hold);
      p.scroll = true;
      put({ t: "wheel", ...at(e), dx: p.x - e.clientX, dy: p.y - e.clientY });
      (p.x = e.clientX), (p.y = e.clientY);
    });
    for (const t of ["pointerup", "pointercancel"]) on(stage, t, (e) => {
      if (!e.isPrimary || !p) return;
      clearTimeout(v.hold);
      if (!p.down && !p.scroll && t === "pointerup") press((tap = at(e)));
      if (p.down) put({ t: "up", ...at(e) });
      p = null;
    });
    on(stage, "wheel", (e) => (e.preventDefault(), canvas.width && put({ t: "wheel", ...at(e), dx: e.deltaX, dy: e.deltaY })), { passive: false });
    const sheet = (fill) => (el.querySelector(".ak-view-pick")?.remove(), el.append(l("div", "ak-view-pick", fill)));
    root.activeElement?.blur?.();
    root.append(el);
    el.tabIndex = -1, el.focus();
    const size = () => { const r = stage.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; };
    const first = size(), sizes = new ResizeObserver(() => (clearTimeout(v.sizeT), (v.sizeT = setTimeout(() => v.open && put({ t: "size", ...size() }), 200))));
    sizes.observe(stage);
    (async () => {
      const r = await call(agent.url, `${path}?id=${v.id}&w=${first.w}&h=${first.h}`, { signal: v.ac.signal });
      if (!r.ok) await json(r);
      v.open = true;
      for await (const f of frames(r)) {
        if (viewer !== v) return;
        if (f.jpg) {
          const b = await createImageBitmap(new Blob([Uint8Array.from(atob(f.jpg), (c) => c.charCodeAt(0))])); // a canvas: the app's CSP may not allow data: images
          if (canvas.width !== b.width || canvas.height !== b.height) (canvas.width = b.width), (canvas.height = b.height);
          canvas.getContext("2d").drawImage(b, 0, 0), b.close();
        } else if (f.url) where.textContent = new URL(f.url).hostname;
        else if (f.fields) fields = f.fields;
        else if (f.dialog != null) sheet((d) => { // the page's own alert or confirm; ours, as a phone's in-app browser may not show one
          const say = (label, ok) => opt(label, () => (d.remove(), put({ t: "dialog", ok })));
          d.append(l("p", "", (p) => (p.textContent = f.dialog || "Leave this page?")), say("OK", true), ...(f.type === "alert" ? [] : [say("Cancel", false)]));
        });
        else if (f.pick) sheet((d) => d.append(...f.pick.options.map((o, i) => l("button", `ak-opt${i === f.pick.i ? " selected" : ""}`, (b) => ((b.type = "button"), (b.textContent = o || "\u2014"), on(b, "click", () => (d.remove(), put({ t: "pick", i })))))), opt("Cancel", () => d.remove())));
        else if (f.end != null) return close(f.end);
      }
      close("The page's view was cut off. Tap Take over to open it again.");
    })().catch((e) => close(e.message));
  }
  function finish(end) {
    busy = false;
    if (end.out) dispatchEvent(new CustomEvent("anymcp:out")); // an app-paid agent that has spent what the app covers
    job = end.type === "done" ? { phase: "done", summary: head(end.text) || "Done" } : { phase: "error", message: head(end.error) || "Something went wrong" };
    settle();
    drain();
  }
  function settle() {
    clearTimeout(doneT);
    const j = job;
    doneT = setTimeout(() => job === j && ((job = { phase: "idle" }), render()), 8000);
    render();
  }

  // ---- demo: a scene played through the same state a real turn fills ----
  let seen = true;
  async function demo(scene, o = {}) {
    if (typeof scene === "string") scene = await json(await fetch(new URL(scene, location.href)));
    const n = ++demoRun, still = reduced(); // reduced motion: straight to the finished conversation, once
    DEMO = true;
    clearTimeout(pollT), clearTimeout(doneT);
    (agent = { url: "demo", status: "demo" }), (flow = null), (loaded = true), (queue = []);
    host.classList.add("ak-demo"); // narrow: a bottom sheet, so the page it changes shows above
    host.inert = true;
    host.setAttribute("aria-hidden", "true");
    ta.readOnly = true;
    const wait = (ms) => new Promise((ok) => {
      if (still) return ok();
      const step = () => n === demoRun && (ms <= 0 ? ok() : setTimeout(() => ((ms -= (seen || !(o.offscreenPause ?? window === top)) && !document.hidden ? Math.min(100, ms) : 0), step()), Math.min(100, ms)));
      step();
    });
    const go = () => n === demoRun;
    do {
      (history = []), (start = 0), (busy = false), (job = { phase: "idle" }), (ta.value = ""), grow();
      expanded = true;
      render();
      await wait(800);
      for (const s of scene) {
        if (!go()) return;
        if (s.user != null) {
          const f = s.file && { file: { name: s.file }, url: "", status: "processing", chip: l("div", "ak-chip") }; // the attached file's chip, as a real attach shows it
          if (f) (chips.append(f.chip), (chips.style.display = "flex"), paintChip(f), await wait(700), (f.status = "done"), paintChip(f), await wait(300));
          for (const ch of String(s.user)) if ((ta.value += ch), grow(), await wait(28 + Math.random() * 40), !go()) return;
          await wait(400);
          (ta.value = ""), grow(), f && (f.chip.remove(), (chips.style.display = "none"));
          history.push({ role: "user", text: s.user, files: s.file });
          busy = true;
          job = { phase: "sending", startedAt: Date.now(), line: "", text: "", parts: [], tools: [] };
          render();
          await wait(500);
          job.phase = "streaming";
          render();
          await wait(900);
        } else if (s.tools) {
          for (const name of s.tools) {
            const last = job.parts?.[job.parts.length - 1];
            last?.type === "tools" ? last.tools.push(name) : job.parts?.push({ type: "tools", tools: [name] });
            job.parts &&= [...job.parts];
            job.tools?.push(name);
            Object.assign(job, { line: name, lineState: "tool" });
            render();
            await wait((s.ms ?? 1500) / s.tools.length);
          }
        } else if (s.change) dispatchEvent(new CustomEvent("anymcp:changed", { detail: s.change })); // the scene's own detail, {tool} like a real run plus anything the page wants
        else if (s.assistant != null) {
          for (const w of String(s.assistant).split(/(?<=\s)/)) if (job.phase === "streaming" && ((job.text += w), (job.line = tail(job.text)), (job.lineState = "assistant"), render(), await wait(45)), !go()) return;
          history.push({ role: "assistant", text: s.assistant, tools: job.tools ?? [] });
          finish({ type: "done", text: s.assistant });
        } else if (s.pause) await wait(s.pause);
      }
      await wait(o.pause ?? 5000);
    } while (o.loop && !still && go());
  }

  // ---- layout: mini / working pill / expanded panel, docking, agentbar.md ----
  const mq = matchMedia("(min-width: 1024px)"), wide = { get matches() { return mq.matches || (DEMO && innerWidth >= 600); } }; // a demo docks in its frame
  const view = () => (expanded ? "expanded" : job.phase === "sending" || job.phase === "streaming" ? "stream" : "mini");
  function miniText() {
    if (job.phase === "sending") return "Sending\u2026";
    if (job.phase === "streaming") return job.line || word(job.startedAt);
    if (job.phase === "done") return job.summary;
    if (job.phase === "error") return job.message;
    if (voice === "live") return "Listening\u2026";
    if (!agent && flow) return flow.step === "error" ? "Setup stopped" : "Setting up your agent\u2026";
    if (offering()) return offerText;
    return IDLE;
  }
  let lastView = null, tickT = null;
  function paintZone() {
    const v = view();
    show(mini, v === "mini");
    show(bar, v === "stream");
    show(pill, v === "stream");
    show(shimmer, v === "stream");
    miniCopy.textContent = flat(miniText());
    mini.title = miniCopy.textContent;
    mini.classList.toggle("done", job.phase === "done");
    mini.classList.toggle("error", job.phase === "error");
    mini.classList.toggle("unread", !!agent?.unread);
    mini.setAttribute("aria-label", agent?.unread ? "Open the agent: a new message" : "Open the agent");
    pill.className = "ak-pill";
    if (v === "stream") {
      if (lastView !== "stream") tickClear();
      if (job.phase === "sending") tickSet("Sending\u2026", "dim");
      else tickSet(job.line || word(job.startedAt), job.line ? job.lineState : "thinking");
      timer.textContent = clock(Date.now() - job.startedAt);
      qbadge.textContent = queue.length ? `+${queue.length}` : "";
      show(qbadge, queue.length > 0);
    }
    if (v === "expanded" && lastView !== "expanded") dispatchEvent(new CustomEvent("agentbar:open", { detail: { id: ID } }));
    else if (lastView === "expanded" && v !== "expanded") dispatchEvent(new CustomEvent("agentbar:close", { detail: { id: ID } })); // even if we hide: bars we covered show their pills again
    const target = v === "expanded" ? foot : stash;
    if (composer.parentNode !== target) {
      const had = root.activeElement && composer.contains(root.activeElement);
      target.append(composer);
      if (had) ta.focus();
    }
    lastView = v;
  }
  setInterval(() => {
    if (job.phase !== "sending" && job.phase !== "streaming") return;
    paintZone();
    if (expanded) renderLive();
  }, 1000);

  let isOpen = false, closeT = null;
  function openOverlay(v) {
    if (v === isOpen) return;
    isOpen = v;
    clearTimeout(closeT);
    if (v) return void (show(overlay, true), overlay.offsetHeight, (overlay.dataset.open = "true"));
    overlay.dataset.open = "false";
    const d = parseFloat(getComputedStyle(overlay).getPropertyValue("--panel-close-dur")) || 0;
    if (!d) return void show(overlay, false);
    closeT = setTimeout(() => isOpen || show(overlay, false), d * 1000);
  }
  // Docked on wide screens (the page moves over), full screen with the page locked on small ones.
  const html = document.documentElement.style;
  // On app-shell pages (no page scroll), fixed elements ignore the margin; a transform on <html> keeps them in.
  // Re-applied when the move ends, in case another bar's undock cleared it meanwhile.
  let docked = "", mine = false, dockT = null, lockY = null, shell = false;
  const hold = () => Object.assign(html, docked ? { width: "auto", ...(shell && { height: "100%", transform: "translateX(0)" }) } : html.marginRight ? {} : { width: "", height: "", transform: "" }); // another bar docked: leave it
  function dock(animate = true) {
    host.classList.toggle("ak-docked", wide.matches);
    const w = expanded && wide.matches ? `${overlay.offsetWidth}px` : "";
    if (docked !== w) {
      const cs = getComputedStyle(overlay), d = (animate && parseFloat(cs.getPropertyValue(expanded ? "--panel-open-dur" : "--panel-close-dur")) * 1000) || 0;
      clearTimeout(dockT);
      html.transition = d ? `margin-right ${d}ms ${cs.getPropertyValue("--panel-ease")}` : "";
      if (w && !docked) {
        const e = document.scrollingElement ?? document.documentElement, hidden = (el) => getComputedStyle(el).overflowY === "hidden";
        shell = !(e.scrollHeight > e.clientHeight) || hidden(document.documentElement) || hidden(document.body);
      }
      if (w || (mine && html.marginRight === docked)) html.marginRight = w;
      mine = !!w;
      docked = w;
      if (w) hold();
      dispatchEvent(new CustomEvent("agentbar:dock", { detail: { id: ID, width: w ? overlay.offsetWidth : 0 } }));
      dockT = setTimeout(() => ((html.transition = ""), hold()), d);
    }
    const s = document.body.style;
    if (expanded && !wide.matches) {
      if (lockY == null) (lockY = scrollY), Object.assign(s, { position: "fixed", top: `-${lockY}px`, left: "0", right: "0", width: "100%", overflow: "hidden" }), (html.overscrollBehaviorY = "none"); // pinned at the top, a drag on the header or composer pulled-to-refresh
    } else if (lockY != null) {
      Object.assign(s, { position: "", top: "", left: "", right: "", width: "", overflow: "" }), (html.overscrollBehaviorY = "");
      scrollTo(0, lockY);
      lockY = null;
    }
  }
  on(window, "resize", () => dock(false));

  function render() {
    show(bypassMark, !!tools?.bypass);
    const offered = offering();
    host.style.display = (agent || flow || offered) && !coveredBy ? "" : "none";
    if (!agent && !flow && !offered) expanded = false;
    openOverlay(expanded);
    dock();
    paintZone();
    show(settingsBtn, !!agent && !DEMO);
    const code = codeStep();
    show(camBtn, !code);
    show(clipBtn, !code);
    show(micBtn, !!Rec && !code);
    ta.placeholder = code ? "Paste Claude's code here" : "";
    ta.classList.toggle("ak-confirm", code);
    ta.classList.toggle("ak-mask", code); // the sign-in code shows as dots
    ta.setAttribute("autocomplete", "off");
    if (code && expanded && !codeFocused) (codeFocused = true), ta.focus({ preventScroll: true });
    if (!code) codeFocused = false;
    show(composer, !!agent || codeStep());
    if (menuOpen) paintMenu();
    if (!expanded) return void (menuOpen && setMenu(false));
    const was = nearBottom();
    renderList();
    renderLive();
    if (was || stick) toBottom();
  }
  setInterval(() => {
    const e = list.querySelector(".ak-expires");
    if (e) e.textContent = expires();
  }, 1000);

  function expand() {
    if (!(agent || flow || offering())) return;
    (expanded = true), (coveredBy = null);
    stick = true;
    render();
    if (agent && !busy) loadConversation();
    if (agent?.unread) (agent.unread = 0), status(), svc("/api/agent", { action: "read" }).catch(() => {});
    if (matchMedia("(pointer:fine)").matches) ta.focus();
  }
  function collapse() {
    root.activeElement?.blur?.();
    expanded = false;
    render();
  }
  on(mini, "click", expand);
  on(pill, "click", expand);
  on(collapseBtn, "click", collapse);
  on(window, "keydown", (e) => {
    if (lightboxOpen() && (e.key === "ArrowLeft" || e.key === "ArrowRight")) return lbStep(e.key === "ArrowLeft" ? -1 : 1);
    if (e.key !== "Escape") return;
    if (menuOpen) return setMenu(false);
    if (lightboxOpen()) return show(lightbox, false);
    if (expanded) collapse();
  });

  // Swipe the panel down to close it.
  let sx = 0, sy = 0, armed = false, dragging = false;
  const unDrag = () => {
    armed = dragging = false;
    overlay.classList.remove("ak-dragging");
    overlay.style.removeProperty("--ak-dismiss-y");
    overlay.style.removeProperty("--ak-dismiss-opacity");
  };
  on(overlay, "touchstart", (e) => {
    const t = e.touches[0];
    armed = !!t && scroller.scrollTop <= 1 && !lightboxOpen() && !menuOpen && !e.target?.closest?.("button, input, textarea, a, .ak-menu, .ak-lightbox");
    dragging = false;
    if (t) (sx = t.clientX), (sy = t.clientY);
  }, { passive: true });
  on(overlay, "touchmove", (e) => {
    const t = e.touches[0];
    if (!armed || !t) return;
    const dy = t.clientY - sy, dx = t.clientX - sx;
    if (!dragging) {
      if (dy < -8 || Math.abs(dx) > 14) return unDrag();
      if (dy < 10 || Math.abs(dy) < Math.abs(dx) * 1.5) return;
      dragging = true;
      overlay.classList.add("ak-dragging");
    }
    if (dy >= 82) return unDrag(), collapse();
    overlay.style.setProperty("--ak-dismiss-y", `${Math.min(54, dy * 0.5)}px`);
    overlay.style.setProperty("--ak-dismiss-opacity", String(Math.max(0.6, 1 - dy / 320)));
  }, { passive: true });
  on(overlay, "touchend", unDrag, { passive: true });
  on(overlay, "touchcancel", unDrag, { passive: true });

  // Drop files anywhere on the bar.
  let drags = 0;
  on(root, "dragenter", (e) => hasFiles(e.dataTransfer) && agent && (e.preventDefault(), drags++, host.classList.add("ak-dropping")));
  on(root, "dragover", (e) => hasFiles(e.dataTransfer) && agent && (e.preventDefault(), (e.dataTransfer.dropEffect = "copy")));
  on(root, "dragleave", (e) => hasFiles(e.dataTransfer) && --drags <= 0 && ((drags = 0), host.classList.remove("ak-dropping")));
  on(root, "drop", (e) => {
    const f = filesOf(e.dataTransfer);
    if (!f.length || !agent) return;
    e.preventDefault();
    drags = 0;
    host.classList.remove("ak-dropping");
    if (!expanded) expand();
    addPhotos(f);
    ta.focus();
  });

  // agentbar.md v0.1: stack above bars that were here first, move aside for docked panels.
  const below = new Map(), above = new Set();
  const pillHeight = () => Math.round(Math.max(mini.getBoundingClientRect().height, bar.getBoundingClientRect().height));
  let sentHeight = -1;
  const firePill = () => dispatchEvent(new CustomEvent("agentbar:pill", { detail: { id: ID, height: (sentHeight = host.style.display === "none" ? 0 : pillHeight()) } }));
  addEventListener("agentbar:hello", (e) => {
    const id = e.detail?.id;
    if (!id || id === ID) return;
    if (!below.has(id)) above.add(id);
    firePill();
    if (docked) dispatchEvent(new CustomEvent("agentbar:dock", { detail: { id: ID, width: overlay.offsetWidth } }));
    else if (expanded) dispatchEvent(new CustomEvent("agentbar:open", { detail: { id: ID } })); // our sheet is open: a bar that loads after it hides its pill
  });
  // Another bar's full-screen sheet: hide our pill until that bar's pill is back (or it docks instead).
  const docks = new Map();
  const uncover = (id, size) => id === coveredBy && +size > 0 && ((coveredBy = null), render(), firePill());
  addEventListener("agentbar:pill", (e) => {
    const d = e.detail;
    uncover(d?.id, d?.height);
    if (!d?.id || d.id === ID || above.has(d.id)) return;
    below.set(d.id, Math.max(0, +d.height || 0));
    host.style.setProperty("--ak-below", `${[...below.values()].reduce((s, h) => (h > 0 ? s + h + 12 : s), 0)}px`);
  });
  addEventListener("agentbar:close", (e) => uncover(e.detail?.id, 1));
  addEventListener("agentbar:dock", (e) => {
    if (!e.detail?.id || e.detail.id === ID) return;
    uncover(e.detail.id, e.detail.width);
    docks.set(e.detail.id, +e.detail.width || 0);
    host.style.setProperty("--ak-aside", +e.detail.width > 0 ? `${+e.detail.width}px` : "0px");
    if (+e.detail.width > 0) mine = false; // it docked after us: the page margin is its now, even at the same width
  });
  addEventListener("agentbar:open", (e) => {
    if (!e.detail?.id || e.detail.id === ID) return;
    if (expanded) collapse();
    if (docks.get(e.detail.id) > 0) return; // docked beside the page, not covering it
    coveredBy = e.detail.id;
    render();
    firePill();
  });
  const ro = new ResizeObserver(() => pillHeight() !== sentHeight && firePill());
  ro.observe(mini);
  ro.observe(bar);

  // ---- start ----
  const { light, accent } = theme();
  host.classList.toggle("ak-light", light);
  if (accent) host.style.setProperty("--ak-accent", accent);
  // data-accent="rainbow", as Agent Keyboard: accent text drifts a rainbow; registering --ak-accent lets icons and rings cycle too.
  host.classList.toggle("ak-rainbow", script.dataset.accent === "rainbow");
  if (script.dataset.accent === "rainbow") try { CSS.registerProperty({ name: "--ak-accent", syntax: "<color>", inherits: true, initialValue: "#3d93ff" }); } catch {}
  host.style.display = "none";
  paintMic();
  grow();
  document.body.append(host);
  if (host.showPopover) (host.popover = "manual"), host.showPopover();
  dispatchEvent(new CustomEvent("agentbar:hello", { detail: { id: ID } }));
  // A bar that docked before we loaded won't fire agentbar:dock again; its margin on <html> says how wide it is.
  if (parseFloat(html.marginRight) > 0) host.style.setProperty("--ak-aside", html.marginRight);
  on(window, "pagehide", () => {
    try {
      expanded ? localStorage.setItem(KEY("open"), "1") : localStorage.removeItem(KEY("open")); // the next visit opens it as it was left
    } catch {}
  });
  on(document, "visibilitychange", () => !document.hidden && expanded && agent && !busy && loadConversation());
  on(document, "visibilitychange", () => !document.hidden && flow && refresh()); // back in the tab: check the setup now
  if (script.dataset.demo) demo(script.dataset.demo, { loop: true }).catch((e) => console.warn("anymcp demo:", e.message));
  // Off screen (a frame scrolled away, a hidden tab), a demo waits.
  new IntersectionObserver(([e]) => (seen = e.isIntersecting)).observe(document.documentElement);
  if (TAKE) (agent = { url: location.origin }), show(host, true), takeOver();
  else if (!DEMO) refresh().then(() => {
    try {
      if (localStorage.getItem(KEY("open")) === "1") expand();
    } catch {}
  });
})();
