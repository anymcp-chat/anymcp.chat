// Claude sign-in relayed from a web page (from vibhasjain/agent-keyboard-cloud src/claude.mjs, split into
// short calls for Cloudflare Functions). Claude Code's own `setup-token` runs inside the user's Sprite
// (in tmux), we show its sign-in URL, and the user pastes the code back. A background job on the Sprite
// then puts the token straight into a Custom API connector in the user's Fly account (policy: this
// Sprite only); the token never reaches our servers or the Sprite's disk.
import { Buffer } from "node:buffer";

const S = "ak-login";
const PANE = `tmux capture-pane -p -J -S - -t ${S}`; // -S -: with remain-on-exit the dead-pane notice pushes the screen into history
const OUT = "~/anymcp-connector.out";
const b64 = (s) => Buffer.from(s).toString("base64");
// Sprites pause when no exec or request is open, freezing background tmux work; each poll holds one open
// for up to 20s (until `test` passes) so the sign-in and install keep running between polls.
export const WAIT = (test) => `for _ in $(seq 20); do ${test} && break; sleep 1; done`;

/** Start the login on `name` (returns at once; claudeLoginUrl picks up the link). */
export async function claudeLoginStart(api, name) {
  await api.exec(
    name,
    `tmux kill-session -t ${S} 2>/dev/null; rm -f ${OUT}; ` +
      `tmux new-session -d -s ${S} -x 500 -y 60 "env -u ANTHROPIC_BASE_URL -u CLAUDE_CODE_OAUTH_TOKEN $(command -v claude || echo ~/.local/bin/claude) setup-token"; ` +
      // Keep its screen when it exits: it prints the token and quits, often before the job (polling each second) reads it.
      `tmux set-option -w -t ${S} remain-on-exit on`,
    { timeoutMs: 30_000 },
  );
}

/** The claude.ai sign-in URL once it has appeared, else null. */
export async function claudeLoginUrl(api, name) {
  const { out } = await api.exec(name, `${WAIT(`${PANE} 2>/dev/null | grep -q oauth/authorize`)}; ${PANE} 2>/dev/null | grep -o 'https://[^ ]*oauth/authorize[^ ]*' | head -1`, { timeoutMs: 30_000 });
  return out.split("\n").find((l) => l.startsWith("https://")) ?? null;
}

/** Why no link appeared: Claude missing, the login gone, or the last lines on its screen. */
export async function claudeLoginWhy(api, name) {
  const { out } = await api.exec(
    name,
    `command -v claude >/dev/null || [ -x ~/.local/bin/claude ] || { echo "Claude Code isn't installed on the Sprite."; exit 0; }; ` +
      `tmux has-session -t ${S} 2>/dev/null || { echo "Claude's sign-in exited before showing a link."; exit 0; }; ` +
      `echo "Claude's screen: $(${PANE} | grep -v '^\\s*$' | tail -3 | tr '\\n' ' ' | cut -c1-240)"`,
    { timeoutMs: 30_000 },
  ).catch((e) => ({ out: e.message.slice(0, 240) }));
  return out.trim();
}

// Runs on the Sprite: create the connector from the token in T, print its id.
const CREATE = `
const t = process.env.T, api = process.env.API, st = process.env.ST, name = process.env.NAME;
const h = { Authorization: "Bearer " + st, "Content-Type": "application/json", ...(process.env.LABEL && { "Sprites-Api-Beta": "2026-12-01" }) };
const r = await fetch(api + "/oauth/connections/custom_api", { method: "POST", headers: h, body: JSON.stringify({
  name: "anthropic-" + name, base_api_url: "https://api.anthropic.com", access_token: t, auth_method: "header", auth_header_prefix: "Bearer" }) });
const d = await r.json().catch(() => ({}));
if (!r.ok) { console.log("ERROR Couldn't save the Claude sign-in: " + r.status + " " + (d.error ?? d.message ?? "")); process.exit(0); }
const id = (d.connection ?? d).id;
const p = await fetch(api + "/oauth/connections/" + id, { method: "PUT", headers: h, body: JSON.stringify({ access_policy: process.env.LABEL ? { sprite_labels: [process.env.LABEL] } : { name_prefix: name } }) });
if (!p.ok) { console.log("ERROR Couldn't limit the Claude sign-in to this Sprite: " + p.status); process.exit(0); }
console.log("CONNECTION " + id);`;

// Runs on the Sprite in tmux: wait for the token in the login pane, then create the connector.
// The result lands in OUT (written whole, via mv) as "CONNECTION <id>" or "ERROR <message>".
const FINISH = `
S=${S}; OUT=${OUT}
T=; for i in $(seq 90); do sleep 1; T=$(${PANE} | tr -d ' ' | grep -o 'sk-ant-oat[A-Za-z0-9_-]*' | head -1); [ -n "$T" ] && break; done
TAIL=$(${PANE} | grep -v '^\\s*$' | tail -4 | grep -v sk-ant | tr '\\n' ' '); tmux kill-session -t $S
if [ -z "$T" ]; then echo "ERROR Claude sign-in did not finish: $TAIL" > $OUT.tmp
else T="$T" API=$(echo $API | base64 -d) ST=$(echo $ST | base64 -d) node --input-type=module -e "$(cat ~/anymcp-connect.mjs)" > $OUT.tmp 2>&1; fi
mv $OUT.tmp $OUT; rm -f ~/anymcp-connect.mjs ~/anymcp-connect.sh
`;

/** Paste `code` into the waiting login and start the background job that saves the token. */
// label: the playground's Sprites 2 org, where the connector is locked to the Sprite carrying that label instead of a name prefix.
export async function claudeLoginSubmit(api, name, code, { sprites_api, sprites_token, label }) {
  await api.exec(
    name,
    `tmux has-session -t ${S} 2>/dev/null || { echo "no Claude sign-in is waiting; start again" >&2; exit 1; }; ` +
      `tmux send-keys -t ${S} -l "$(echo ${b64(code.trim())} | base64 -d)"; tmux send-keys -t ${S} Enter; ` +
      `rm -f ${OUT}; umask 077; echo ${b64(CREATE)} | base64 -d > ~/anymcp-connect.mjs; echo ${b64(FINISH)} | base64 -d > ~/anymcp-connect.sh; ` +
      `tmux kill-session -t anymcp-connect 2>/dev/null; ` +
      `tmux new-session -d -s anymcp-connect "API=${b64(sprites_api)} ST=${b64(sprites_token)} NAME=${name}${label ? ` LABEL=${label}` : ""} bash ~/anymcp-connect.sh"`,
    { timeoutMs: 30_000 },
  );
}

/** null while the background job runs, then { id } or { error }. */
export async function claudeConnection(api, name) {
  const { out } = await api.exec(name, `${WAIT(`[ -f ${OUT} ]`)}; cat ${OUT} 2>/dev/null; true`, { timeoutMs: 30_000 });
  if (!out) return null;
  const id = out.match(/CONNECTION (\S+)/)?.[1];
  return id ? { id } : { error: out.replace(/^ERROR /, "").slice(0, 300) };
}
