// Browser tests of anymcp.chat's pages and the bar, at phone and desktop sizes, with an axe-core scan in each.
// Run: cd e2e && npm install && npm test   (SHOTS=dir also saves a screenshot per test there)
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { mkdirSync } from "node:fs";
import { extname, join } from "node:path";
import { chromium } from "playwright";

const ROOT = new URL("../public/", import.meta.url).pathname;
const AXE = "https://cdn.jsdelivr.net/npm/axe-core@4.10.3/axe.min.js";
const SIZES = { phone: { width: 390, height: 844 }, desktop: { width: 1280, height: 800 } };
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".md": "text/markdown", ".txt": "text/plain" };
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

// Serves public/ like Pages: /demo is demo.html, anything missing is 404.html.
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  for (const [file, status] of [[path.endsWith("/") ? path + "index.html" : path, 200], [path + ".html", 200], ["/404.html", 404]]) {
    if (file.includes("..")) break;
    try {
      const body = await readFile(join(ROOT, file));
      return res.writeHead(status, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(body);
    } catch {}
  }
  res.writeHead(404).end();
});
let browser, base, axeSource;
const found = []; // every axe violation, for the final test
before(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
  axeSource = await (await fetch(AXE)).text();
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  server.close();
});

// A page at one size. Other sites (Agent Keyboard's own widget on the landing page) are blocked: we test this site.
async function open(size, path) {
  const context = await browser.newContext({ viewport: SIZES[size], reducedMotion: "reduce" });
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const res = await page.goto(base + path);
  return { context, page, res, errors };
}
async function finish({ context, page, errors }, name, scope) {
  await page.addScriptTag({ content: axeSource });
  const { violations } = await page.evaluate((s) => axe.run(s ? { include: [[s]] } : document, { iframes: false, resultTypes: ["violations"] }), scope);
  for (const v of violations) found.push({ where: name, id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.map((n) => n.target.join(" ")).slice(0, 4) });
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
  await context.close();
  assert.deepEqual(errors, [], "page errors");
}
const noSideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

for (const size of Object.keys(SIZES)) {
  test(`${size}: landing page`, async () => {
    const t = await open(size, "/");
    const { page } = t;
    assert.equal(t.res.status(), 200);
    await page.getByRole("heading", { level: 1 }).waitFor();
    assert.ok(await noSideScroll(page), "no sideways scroll");
    await t.context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.locator("#copy").click();
    await page.getByRole("button", { name: "Copied" }).waitFor();
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /anymcp\.chat\/skill\.md/);
    const q = page.locator("details").first();
    await q.locator("summary").click();
    assert.equal(await q.getAttribute("open"), "");
    await finish(t, `${size}-landing`);
  });

  test(`${size}: the bar's scripted demo makes a print`, async () => {
    const t = await open(size, "/demo?frame");
    const { page } = t;
    // the demo opens its panel itself: open it only if it stays shut
    await page.locator(".ak-overlay[data-open=true]").waitFor({ timeout: 3000 }).catch(() => page.locator(".ak-mini, .ak-pill").first().click());
    await page.locator(".ak-overlay[data-open=true]").getByText("Make my dog a pop-art print").waitFor();
    await page.locator(".ak-overlay[data-open=true]").getByText(/^Done\. I cut him out/).waitFor({ timeout: 30e3 });
    // the demo's steps painted the print: the paper's yellow (#ffd23f) at the corner, where the cut-out left no dots
    assert.deepEqual(await page.evaluate(() => [...document.getElementById("c").getContext("2d").getImageData(4, 4, 1, 1).data]), [255, 210, 63, 255]);
    await finish(t, `${size}-demo`);
  });

  test(`${size}: demo page frames the demo`, async () => {
    const t = await open(size, "/demo");
    await t.page.locator('iframe[title^="Demo"]').waitFor();
    assert.ok(await noSideScroll(t.page), "no sideways scroll");
    await finish(t, `${size}-demo-page`);
  });

  test(`${size}: the pop art studio opens`, async () => {
    const t = await open(size, "/studio");
    await t.page.getByRole("heading", { name: /Pop Art Studio/ }).waitFor();
    assert.ok(await noSideScroll(t.page), "no sideways scroll");
    await finish(t, `${size}-studio`);
  });

  test(`${size}: unknown pages are a 404 with a way home`, async () => {
    const t = await open(size, "/nope");
    assert.equal(t.res.status(), 404);
    await t.page.getByRole("link", { name: "Go to anymcp.chat" }).waitFor();
    await finish(t, `${size}-404`);
  });
}

test("accessibility", () => {
  const bad = found.filter((v) => v.impact === "serious" || v.impact === "critical");
  for (const v of found) console.log(`${v.impact.padEnd(8)} ${v.where}: ${v.id}: ${v.help}\n         ${v.nodes.join("\n         ")}`);
  assert.equal(bad.length, 0, `${bad.length} serious or critical axe violations (listed above)`);
});
