// The Pop Art Studio's MCP (the playground tenant), on the visitor's own Sprite: the photos and the style stay here, in
// ~/anymcp/studio, and every print and guide is drawn here (canvas.mjs), not on the service. Run by server.mjs as a stdio
// MCP when tools.json has studio: true; server.mjs also imports it for the page's GET /studio and POST /studio/photo.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import zlib from "node:zlib";
import { STYLE, grey, popart, render, frameStyles, frameMs, easeOf } from "./canvas.mjs";

const DIR = path.join(process.env.ANYMCP_HOME || path.join(os.homedir(), "anymcp"), "studio"), MAX = 8;
const read = (f) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8")); } catch { return null; } };
const write = (f, o) => { fs.mkdirSync(DIR, { recursive: true, mode: 0o700 }); fs.writeFileSync(path.join(DIR, f + ".tmp"), JSON.stringify(o), { mode: 0o600 }); fs.renameSync(path.join(DIR, f + ".tmp"), path.join(DIR, f)); };
// art.json: {n, style, history, rounds}; photo-<k>.json: {photo (a JPEG, or a PNG for a painted one, the agent sees; mime), lum (the grey levels the print is made of), w, h}.
const photosOf = (art) => [...Array(art.n).keys()].map((k) => read(`photo-${k}.json`)).filter(Boolean);
export const studio = () => { const art = read("art.json"); return art ? { photos: photosOf(art).map((p) => ({ photo: p.photo, mime: p.mime, lum: p.lum, w: p.w, h: p.h })), style: art.style } : {}; };
const B64 = /^[A-Za-z0-9+/]+=*$/;
const badPhoto = (b, max = 4e5) => ![b?.w, b?.h].every((n) => Number.isInteger(n) && n >= 64 && n <= 512) || typeof b.lum !== "string" || !B64.test(b.lum) || Buffer.from(b.lum, "base64").length !== b.w * b.h || typeof b.photo !== "string" || !B64.test(b.photo) || b.photo.length > max;
// A photo attached in the chat, prepared by the page (the Sprite can't decode images): it waits in the inbox
// (inbox-<slot>.json) until the agent loads it with upload_photo. Slot 0 starts a new inbox; 1-7 join it.
export function addPhoto(b) {
  const { w, h } = b, slot = b.slot ?? 0;
  if (badPhoto(b)) throw new Error("A photo: up to 512 px a side, its grey levels and a JPEG.");
  if (!Number.isInteger(slot) || slot < 0 || slot >= MAX) throw new Error(`slot: 0 for a new photo, 1-${MAX - 1} for one more with it`);
  if (!slot) for (let k = 0; k < MAX; k++) fs.rmSync(path.join(DIR, `inbox-${k}.json`), { force: true });
  write(`inbox-${slot}.json`, { photo: b.photo, lum: b.lum, w, h });
}
// The page's copy of a studio (GET /studio) into a new Sprite's empty one: the visitor's work, carried over when their free session ended.
export function restore(b) {
  if (read("art.json")) throw new Error("This studio already has a print.");
  const ps = Array.isArray(b?.photos) ? b.photos : [];
  if (!ps.length || ps.length > MAX || ps.some((p) => badPhoto(p, 2e6) || !["image/jpeg", "image/png", undefined].includes(p.mime)) || badStyle(b.style, ps.length))
    throw new Error("photos: 1-8 as GET /studio gives them, and their style");
  ps.forEach((p, k) => write(`photo-${k}.json`, { photo: p.photo, mime: p.mime, lum: p.lum, w: p.w, h: p.h }));
  write("art.json", { n: ps.length, style: b.style });
}
// upload_photo: the inbox into the studio, as a new set (its style starts over) or added to the current one. The page
// may still be preparing them when the agent asks, so it waits up to 15 s.
async function upload(add) {
  let inbox = [];
  for (let t = 0; t < 15 && !(inbox = [...Array(MAX).keys()].map((k) => read(`inbox-${k}.json`)).filter(Boolean)).length; t++) await new Promise((r) => setTimeout(r, 1000));
  if (!inbox.length) return text("No new photo: ask the user to attach one in the chat (a photo from an earlier message that's already in the studio, or was replaced, can't be loaded again).", true);
  const art = add && read("art.json"), at = art ? art.n : 0, n = Math.min(MAX, at + inbox.length);
  inbox.slice(0, n - at).forEach((p, i) => write(`photo-${at + i}.json`, p));
  for (let k = 0; k < MAX; k++) fs.rmSync(path.join(DIR, `inbox-${k}.json`), { force: true });
  write("art.json", art ? { ...art, n } : { n, style: STYLE });
  return artTool("get_art");
}
// paint_photo: no photo needed. The agent paints a base in greys (shapes over a background, softened by blur), which goes in
// like an uploaded photo, so every step after it is the same. Drawn with popart's own fill (plain: no dots), then grey().
function paint(a) {
  const g = (v) => (Number.isInteger(v) && v >= 0 && v <= 255 ? "#" + v.toString(16).padStart(2, "0").repeat(3) : null), N = 384;
  const shapes = Array.isArray(a.shapes) ? a.shapes : [], blur = a.blur ?? 4;
  let why = !g(a.background ?? 255) || !(Number.isInteger(blur) && blur >= 0 && blur <= 16) || shapes.some((p) => !g(p?.grey)) ? "background and each shape's grey: 0 (black) to 255 (white); blur 0-16"
    : shapes.length > 64 ? "shapes: up to 64" : null;
  for (let i = 0; i < shapes.length && !why; i += 16) why = badStyle({ patches: shapes.slice(i, i + 16).map((p) => ({ poly: p.poly, ellipse: p.ellipse, color: g(p.grey) })) }); // badStyle takes 16 at a time
  if (why || !shapes.length) return text(why?.replace("patches: up to 16 of", "shapes: each") ?? "shapes: at least one", true);
  const px = popart(new Uint8Array(4), 2, 2, { plain: true, paper: g(a.background ?? 255), patches: shapes.map((p) => ({ poly: p.poly, ellipse: p.ellipse, color: g(p.grey) })) }, N);
  let lum = grey(px, N * N);
  for (let pass = 0; pass < 2 && blur; pass++) for (const [dx, dy] of [[1, 0], [0, 1]]) { // a box blur, twice: soft tones for the dots to follow
    const o = new Uint8Array(N * N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      let t = 0;
      for (let k = -blur; k <= blur; k++) t += lum[Math.min(N - 1, Math.max(0, y + k * dy)) * N + Math.min(N - 1, Math.max(0, x + k * dx))];
      o[y * N + x] = t / (2 * blur + 1);
    }
    lum = o;
  }
  const rgba = new Uint8Array(N * N * 4);
  lum.forEach((v, i) => rgba.set([v, v, v, 255], i * 4));
  const art = a.add === true && read("art.json"), at = art ? Math.min(art.n, MAX - 1) : 0;
  write(`photo-${at}.json`, { photo: png(rgba, N), mime: "image/png", lum: Buffer.from(lum).toString("base64"), w: N, h: N });
  write("art.json", art ? { ...art, n: at + 1 } : { n: 1, style: STYLE });
  return artTool("get_art");
}
const unb64 = (s) => new Uint8Array(Buffer.from(s, "base64"));
const HEXC = { type: "string", pattern: "^#[0-9a-fA-F]{6}$" }, PT = { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 };
const STYLE_SCHEMA = { type: "object", properties: {
  crop: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3, description: "[x, y, side]: the square's top-left as a fraction of the photo's width and height, its side as a fraction of the photo's shorter side" },
  contrast: { type: "number", minimum: 0.5, maximum: 4, description: "1 as is; 1.3-2 for punchy, graphic prints" }, brightness: { type: "number", minimum: -0.5, maximum: 0.5 },
  dots: { type: "integer", minimum: 24, maximum: 160, description: "screen rows across a panel: ~45 bold comic dots, ~70 classic, ~110 fine" },
  ink: HEXC, paper: { ...HEXC, description: "the background colour, everywhere no patch covers" },
  patches: { type: "array", maxItems: 16, description: "flat colour shapes under the ink, in the panel's 0-1 coordinates, later ones on top", items: { type: "object", properties: { color: HEXC, poly: { type: "array", items: PT, minItems: 3, maxItems: 48 }, clean: { type: "boolean", description: "wipe the dots under it: a flat block of colour that hides what's there" }, opacity: { type: "number", minimum: 0.1, maximum: 1, description: "1 (the default) is solid; lower lets the paper and the patches under it show through, so overlaps mix like layered inks" }, ellipse: { type: "array", items: { type: "number" }, minItems: 4, maxItems: 4, description: "[cx, cy, rx, ry]" } }, required: ["color"] } },
  keep: { type: "array", items: PT, maxItems: 64, description: "a polygon around the subject (head, hair, shoulders): no dots outside it, so a busy background becomes clean paper" },
  border: { type: "object", description: "a sticker border around the kept subject (with keep): its colour, and its width as a fraction of the panel (0.005 thin, 0.02 bold, 0 removes it)", properties: { color: HEXC, width: { type: "number", minimum: 0, maximum: 0.06 } } },
  motion: { type: "string", enum: ["flicker", "wobble", "pulse", "none"], description: "the print moves on the page, and Save makes a looping GIF: flicker cycles the palettes (the grid's, else the colours swapped round), wobble drifts the colour patches off the dots like a misregistered screen, pulse makes the dots breathe; none stops it. A collage's pieces can also move on their own (a piece's move)" },
  speed: { type: "number", minimum: 0.25, maximum: 3, description: "how fast the motion plays: 1 as is, 0.5 half as fast, 2 twice" },
  animation: { type: "object", description: "a keyframe timeline you choreograph, like CSS @keyframes, looping (with or without a motion and pieces' moves; none: null). Each track keyframes one prop of one thing; between keys it tweens (numbers, [x, y], shapes with the same number of points, #rrggbb colours) along the ease into the next key; before its first key a track holds that value, after its last the last. Hold a pose by repeating a value; stagger tracks' times so things happen in turn", properties: {
    duration: { type: "number", minimum: 0.5, maximum: 6, description: "the loop in seconds (default 2)" }, fps: { type: "integer", minimum: 4, maximum: 12, description: "frames a second (default 10); duration × fps is at most 24 frames" },
    tracks: { type: "array", minItems: 1, maxItems: 24, items: { type: "object", properties: {
      target: { type: "string", description: '"pieces[i]" (props at, angle, size, visible), "patches[i]" (color, opacity, offset [dx, dy], poly, ellipse, visible), "stickers[i]" (at, size, angle, visible), "caption" (at, scale 0.2-2, angle, color, bg, visible), or none: the print (paper, ink, dots, contrast, brightness)' },
      prop: { type: "string" },
      keys: { type: "array", minItems: 1, maxItems: 12, items: { type: "object", properties: { t: { type: "number", minimum: 0, maximum: 1, description: "when, as a fraction of the loop, in order" }, value: { description: "the prop's value at t (visible: true or false)" }, ease: { type: "string", description: "the curve into this key: linear (default), ease, ease-in, ease-out, ease-in-out, back (overshoots and settles), bounce (lands, bounces), elastic (springs), steps(n) (jumps), cubic-bezier(x1, y1, x2, y2)" } }, required: ["t", "value"] } },
    }, required: ["prop", "keys"] } } }, required: ["tracks"] },
  panels: { type: "array", maxItems: 4, description: "a 2×2 grid: each panel's paper and its patch colours (colors[k] for patches[k])", items: { type: "object", properties: { paper: HEXC, colors: { type: "array", items: HEXC } } } },
  caption: { type: "object", description: "a comic burst over the print, drawn by the page (not in your preview); at is its centre, and the bottom-right corner (x over 0.4 and y over 0.88) stays clear: the anymcp.chat mark goes there when the user saves", properties: { text: { type: "string", maxLength: 24 }, color: HEXC, bg: HEXC, at: PT } },
  stickers: { type: "array", maxItems: 8, description: "emoji stickers over the print, die-cut with a white edge and a drop shadow, drawn by the page (not in your preview); the bottom-right corner (x over 0.4 and y over 0.88) stays clear: the anymcp.chat mark goes there when the user saves", items: { type: "object", properties: { emoji: { type: "string", description: "one emoji: 🌈 ☀️ ⭐ 💖 ✨ 🌸 ⚡ 🍒 🦋 👑 💋 🔥 🍭 …" }, at: { ...PT, description: "its centre, 0-1" }, size: { type: "number", minimum: 0.06, maximum: 0.35, description: "its width as a fraction of the print" }, angle: { type: "number", minimum: -180, maximum: 180, description: "degrees, clockwise" } }, required: ["emoji", "at", "size"] } },
  photo: { type: "integer", minimum: 0, maximum: 7, description: "which photo the print is of (0 the first), when the user attached several" },
  pieces: { type: "array", maxItems: 8, description: "a collage instead of one print: cut-outs of the photos over the paper and the patches (the background), later ones on top. Vary their sizes and angles and let them overlap, like a hand-made collage; give each its own patches over its features. A piece with keep and a border is a die-cut sticker: the user's photos or things you painted (paint_photo add: true)", items: { type: "object", properties: {
    photo: { type: "integer", minimum: 0, maximum: 7 }, at: { ...PT, description: "its centre on the canvas, 0-1" }, size: { type: "number", minimum: 0.1, maximum: 1.5, description: "its side as a fraction of the canvas'" }, angle: { type: "number", minimum: -180, maximum: 180, description: "degrees, clockwise" },
    crop: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3, description: "as for the print: [x, y, side] of its photo" }, keep: { type: "array", items: PT, maxItems: 64, description: "the cut-out, in its crop's 0-1 coordinates (its guide); none: the whole square" },
    border: { type: "object", description: "a sticker border round its keep", properties: { color: HEXC, width: { type: "number", minimum: 0, maximum: 0.06 } } }, patches: { type: "array", maxItems: 16, description: "its own patches, in its crop's coordinates", items: { type: "object" } },
    contrast: { type: "number", minimum: 0.5, maximum: 4 }, brightness: { type: "number", minimum: -0.5, maximum: 0.5 },
    move: { type: "object", description: "make this piece move, on its own (drawn by the page, not in your preview): it eases from its at, angle and size to these and back, over and over (a surfer riding along a wave, a sun rising, a head bobbing, a sticker spinning). Moves of 0.05-0.3 read best; give pieces different phases so they don't move in step", properties: { to: { ...PT, description: "where its centre goes" }, angle: { type: "number", minimum: -720, maximum: 720, description: "the angle it turns to" }, size: { type: "number", minimum: 0.1, maximum: 1.5, description: "the size it grows or shrinks to" }, phase: { type: "number", minimum: 0, maximum: 1, description: "how far into the loop it starts (0.5: opposite to a piece at 0)" }, show: { type: "number", minimum: 0.1, maximum: 0.9, description: "makes it appear and disappear: it's there only this part of the loop, round the far end of its move (0.5: half the time). Alone, it blinks on and off in place (sunglasses popping onto a face, a heart flashing); with to, angle or size it drops, spins or grows in, then vanishes" } } },
  }, required: ["photo", "at", "size"] } },
} };
// Art direction in steps, each its own tool, so the visitor sees the print change as the agent works. Each merges into the style.
STYLE_SCHEMA.properties.pieces.items.properties.patches.items = STYLE_SCHEMA.properties.patches.items;
const P = STYLE_SCHEMA.properties, part = (keys, extra = {}) => ({ type: "object", properties: Object.fromEntries(keys.map((k) => [k, P[k]])), ...extra });
const STEPS = {
  crop_photo: { keys: ["photo", "crop", "contrast", "brightness", "dots"], description: "Step 1: frame the photo (which one, when there are several): the crop, the contrast and brightness, and the dot size." },
  remove_background: { keys: ["keep", "border"], description: "Step 2, when the background distracts: a polygon around the subject; no dots outside it, and optionally a sticker border around it. An empty list brings the background back." },
  add_colours: { keys: ["paper", "ink", "patches"], description: "Step 3: the colours: the paper (the background), the ink, and the flat patches (all of them: this replaces the last set). Choose the paper for this photo (yellow, blue, green, orange, red, purple or pink, whichever clashes best with the subject); don't reach for pink by default." },
  make_collage: { keys: ["pieces"], description: "Instead of one print, when there are several photos, one deserves it, or the subject needs a setting (paint one with paint_photo add: true): a collage of cut-outs (all of them: this replaces the last set). The paper, ink, patches (the background now), contrast and dots still apply. An empty list goes back to one print." },
  make_grid: { keys: ["panels"], description: "Optional: a 2×2 grid, each panel recoloured. An empty list goes back to one print." },
  add_motion: { keys: ["motion", "speed", "animation"], description: "Optional, last: make the print move, and how fast. A motion is a ready-made loop; an animation is yours to choreograph, keyframe by keyframe: anything can move, turn, grow, change colour, appear or disappear, with its own easing and timing, one thing after another (sunglasses dropping onto a face with a bounce, then a DEAL WITH IT burst popping in with back, a hold, and they lift off to loop). One idea, one main move, the rest in support. For a collage piece, a move in make_collage is the shortcut for a simple there-and-back. You see the motion as a filmstrip of frames (stickers as white discs, the caption as its oval)." },
  add_caption: { keys: ["caption"], description: "Optional: a comic burst with a short caption, drawn by the page (not in your preview). No text removes it." },
  add_stickers: { keys: ["stickers"], description: "Optional: emoji stickers (a rainbow, a sun, hearts, sparkles…), 1-4 picked to suit the subject and placed off the face, like stickers slapped on a print (all of them: this replaces the last set; an empty list removes them). Drawn by the page, not in your preview." },
};
export const TOOLS = [
  { name: "upload_photo", description: `Loads the photos the user just attached in the chat (up to ${MAX}) into the studio: the only way a photo gets there. Call it when they attach one. By default they're a new set and the style starts over; add: true puts them with the current photos (for a collage). Returns them like get_art.`, inputSchema: { type: "object", properties: { add: { type: "boolean" } } } },
  { name: "paint_photo", description: "When the user has no photo (or asks you to make one up), or to add to theirs (a backdrop like a sunset or waves, a prop, a sidekick, a cut-out sticker of anything for a collage, not only emoji): paint the base yourself, in greys, and it goes into the studio like an uploaded photo, so the usual steps follow. A square, 0-1 coordinates; shapes are drawn in order over the background, later ones on top, then softened by blur (0 hard-edged, ~4 soft, 12 dreamy) into tones the dots follow. Paint like a poster: a bold subject that fills the frame (a face, an animal, an object), dark shadows and bright highlights as separate shapes (24-60 of them), its features readable at a glance. By default it replaces the photos and the style starts over; add: true puts it with them (for a collage: a painted backdrop as the first piece, size 1.5 and no keep, fills the frame behind the user's cut-outs; a sticker is a piece with keep round the painted thing and a white border).", inputSchema: { type: "object", properties: {
    background: { type: "integer", minimum: 0, maximum: 255, description: "grey, 0 black to 255 white (default 255)" }, blur: { type: "integer", minimum: 0, maximum: 16 }, add: { type: "boolean" },
    shapes: { type: "array", minItems: 1, maxItems: 64, items: { type: "object", properties: { grey: { type: "integer", minimum: 0, maximum: 255 }, poly: P.patches.items.properties.poly, ellipse: P.patches.items.properties.ellipse }, required: ["grey"] } } }, required: ["shapes"] } },
  { name: "get_art", description: "The user's photo (in colour, as they uploaded it), the current style, and the print it makes, so you can see how it looks, and a guide: the cropped photo in grey with a line every 0.1, for placing shapes.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
  ...Object.entries(STEPS).map(([name, t]) => ({ name, description: `${t.description} Returns the new print and the guide.`, inputSchema: part(t.keys) })),
  { name: "edit_patch", description: "One patch at a time, leaving the others as they are: change patches[index] (its colour, shape, clean or opacity), add one (index = the number of patches), or remove it (remove: true). Returns the new print and the guide.", inputSchema: { type: "object", properties: { index: { type: "integer", minimum: 0, maximum: 16 }, patch: P.patches.items, remove: { type: "boolean" } }, required: ["index"] } },
  { name: "critique", description: "A critique round, after a pass of steps: the photo, the print and the guide, through a different lens each round (describe and analyse, interpret, judge, then a studio crit). Do at least 3 rounds: after each, fix the weakest thing with a step tool, or undo a step that made it worse.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
  { name: "start_over", description: "When the print is beyond saving (a low critique score, fixes that keep failing, an idea that doesn't work): back to the bare photos (the style as they came in), to redo it from the crop with a different idea. Undo brings the old one back. Returns the print and the guide.", inputSchema: { type: "object", properties: {} } },
  { name: "undo", description: "Takes back the last step (up to 5), as it was before it. Returns the print and the guide.", inputSchema: { type: "object", properties: {} } },
  { name: "share_link", description: "Makes a public link to the finished print (not the photo), shown under the print on the page; the user can delete it.", inputSchema: { type: "object", properties: {} } },
];
const text = (s, isError) => ({ content: [{ type: "text", text: s }], ...(isError && { isError: true }) });
// RGBA as a PNG for the agent: no dependencies.
const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc32 = (b) => { let c = ~0; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
function png(px, W, H = W) {
  const raw = new Uint8Array(H * (W * 3 + 1));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) raw.set(px.subarray((y * W + x) * 4, (y * W + x) * 4 + 3), y * (W * 3 + 1) + 1 + x * 3);
  const z = zlib.deflateSync(raw);
  const chunk = (type, data) => {
    const b = new Uint8Array(12 + data.length), v = new DataView(b.buffer);
    v.setUint32(0, data.length);
    b.set(new TextEncoder().encode(type), 4), b.set(data, 8);
    v.setUint32(8 + data.length, crc32(b.subarray(4, 8 + data.length)));
    return b;
  };
  const ihdr = new Uint8Array(13), hv = new DataView(ihdr.buffer);
  hv.setUint32(0, W), hv.setUint32(4, H), ihdr.set([8, 2, 0, 0, 0], 8); // 8-bit RGB
  return Buffer.concat([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk("IHDR", ihdr), chunk("IDAT", z), chunk("IEND", new Uint8Array())]).toString("base64");
}
const W = 384, grid = (x, y) => { // the guide's lines: every 0.1, a heavier one at 0.5
  const t = (v) => (Math.abs((v / W) * 10 - Math.round((v / W) * 10)) * W) / 10 < 0.6 ? (Math.round((v / W) * 10) === 5 ? 2 : 1) : 0, l = Math.max(t(x), t(y));
  return l && (l === 2 ? [255, 0, 140] : [0, 170, 255]);
};
// What the agent sees after each step: the print and the guide, or for a collage, the collage over the guide (for placing)
// and each piece's crop with the guide (for cutting).
function views(photos, style) {
  const ph = photos.map((p) => ({ lum: unb64(p.lum), w: p.w, h: p.h })), px = render(ph, style, W), img = (data) => ({ type: "image", data, mimeType: "image/png" });
  if (!style.pieces?.length) return [{ type: "text", text: "The print, then the guide:" }, img(png(px, W)), img(guidePng({ ...(photos[style.photo ?? 0] ?? photos[0]), style })), ...strip(ph, style)];
  const over = px.slice();
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) { const c = grid(x, y); if (c) over.set(c, (y * W + x) * 4); }
  const out = [{ type: "text", text: "The collage, then over the guide (for at and size):" }, img(png(px, W)), img(png(over, W))];
  for (const [i, pc] of style.pieces.entries()) out.push({ type: "text", text: `Piece ${i} (photo ${pc.photo}), its crop over the guide (for keep and its patches):` }, img(guidePng({ ...(photos[pc.photo] ?? photos[0]), style: { crop: pc.crop } })));
  return [...out, ...strip(ph, style)];
}
// A moving print as a filmstrip: 8 frames across the loop, 4 a row, the page's stickers as white discs and its caption as its
// oval (so the choreography shows), on a dark gutter.
function strip(ph, style) {
  const fr = frameStyles(style), T = 192, G = 4, Wd = 4 * T + 5 * G, Ht = 2 * T + 3 * G, out = new Uint8ClampedArray(Wd * Ht * 4).fill(40);
  if (fr.length < 2) return [];
  const pick = [...Array(Math.min(8, fr.length)).keys()].map((i) => Math.floor((i * fr.length) / Math.min(8, fr.length)));
  pick.forEach((f, i) => {
    const st = fr[f], px = render(ph, st, T), X = G + (i % 4) * (T + G), Y = G + (i >> 2) * (T + G);
    const oval = (cx, cy, rx, ry, c) => { for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) { const d = ((x / T - cx) / rx) ** 2 + ((y / T - cy) / ry) ** 2; if (d <= 1) px.set(d > 0.8 ? [23, 23, 28] : c, (y * T + x) * 4); } };
    for (const t of st.stickers ?? []) if (t.visible !== false) oval(t.at[0], t.at[1], t.size / 2, t.size / 2, [255, 255, 255]);
    const cap = st.caption;
    if (cap?.text && cap.visible !== false) oval(...(cap.at ?? [0.26, 0.16]), 0.28 * (cap.scale ?? 1), 0.17 * (cap.scale ?? 1), [1, 3, 5].map((k) => parseInt((cap.bg ?? "#ffd23f").slice(k, k + 2), 16)));
    for (let y = 0; y < T; y++) out.set(px.subarray(y * T * 4, (y + 1) * T * 4), ((Y + y) * Wd + X) * 4);
  });
  const ms = frameMs(style);
  return [{ type: "text", text: `The motion, a filmstrip: ${pick.length} of its ${fr.length} frames (${ms} ms each, a ${((fr.length * ms) / 1000).toFixed(1)} s loop), left to right, then the next row; frame ${pick.map((f) => f).join(", ")}:` }, { type: "image", data: png(out, Wd, Ht), mimeType: "image/png" }];
}
function guidePng(a) { // the crop in grey (contrast 0: no dots, just the photo), with a line every 0.1 and a heavier one at 0.5
  const px = popart(unb64(a.lum), a.w, a.h, { crop: a.style.crop, contrast: 0.0001, paper: "#ffffff" }, W), lum = unb64(a.lum);
  const side = Math.min(a.w, a.h) * Math.min(1, Math.max(0.05, +a.style.crop?.[2] || 1)), sc = side / W;
  const ox = Math.min(a.w - side, Math.max(0, (+a.style.crop?.[0] || 0) * a.w)), oy = Math.min(a.h - side, Math.max(0, (+a.style.crop?.[1] || 0) * a.h));
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const g = lum[Math.min(a.h - 1, (oy + y * sc) | 0) * a.w + Math.min(a.w - 1, (ox + x * sc) | 0)], o = (y * W + x) * 4;
    px.set(grid(x, y) || [g, g, g], o);
  }
  return png(px, W);
}
function badStyle(s, n = 1) {
  const num = (v, lo, hi) => v === undefined || (typeof v === "number" && v >= lo && v <= hi), col = (v) => v === undefined || /^#[0-9a-f]{6}$/i.test(v), pt = (p) => Array.isArray(p) && p.length === 2 && p.every((v) => num(v, -1, 2));
  if (typeof s !== "object" || !s || JSON.stringify(s).length > 2e4) return "the style is an object, under 20 kB";
  if (s.crop !== undefined && !(Array.isArray(s.crop) && s.crop.length === 3 && s.crop.every((v) => num(v, 0, 1)))) return "crop: [x, y, side], each 0 to 1";
  if (!num(s.contrast, 0.5, 4) || !num(s.brightness, -0.5, 0.5) || !num(s.dots, 24, 160) || !col(s.ink) || !col(s.paper)) return "contrast 0.5-4, brightness -0.5-0.5, dots 24-160, ink and paper #rrggbb";
  if (s.patches !== undefined && !(Array.isArray(s.patches) && s.patches.length <= 16 && s.patches.every((p) => p && /^#[0-9a-f]{6}$/i.test(p.color) && (p.ellipse ? Array.isArray(p.ellipse) && p.ellipse.length === 4 && p.ellipse.every((v) => num(v, -1, 2)) : Array.isArray(p.poly) && p.poly.length >= 3 && p.poly.length <= 48 && p.poly.every(pt))))) return "patches: up to 16 of {color: #rrggbb, poly: 3-48 [x, y]} or {color, ellipse: [cx, cy, rx, ry]}";
  if (s.keep !== undefined && !(Array.isArray(s.keep) && s.keep.length >= 3 && s.keep.length <= 64 && s.keep.every(pt))) return "keep: 3-64 [x, y] around the subject";
  if (s.patches?.some((p) => p.clean !== undefined && typeof p.clean !== "boolean")) return "a patch's clean is true or false";
  if (s.patches?.some((p) => p.opacity !== undefined && !num(p.opacity, 0.1, 1))) return "a patch's opacity is 0.1-1";
  if (s.photo !== undefined && !(Number.isInteger(s.photo) && s.photo >= 0 && s.photo < n)) return `photo: 0 to ${n - 1}`;
  if (s.pieces !== undefined && !(Array.isArray(s.pieces) && s.pieces.length <= 8)) return "pieces: up to 8";
  for (const p of s.pieces ?? []) {
    if (!p || !Number.isInteger(p.photo) || p.photo < 0 || p.photo >= n || !pt(p.at) || typeof p.size !== "number" || !num(p.size, 0.1, 1.5) || !num(p.angle, -180, 180)) return `a piece: {photo: 0 to ${n - 1}, at: [x, y], size 0.1-1.5, angle -180-180, crop, keep, border, patches, contrast, brightness}`;
    if (p.move !== undefined && !(p.move && typeof p.move === "object" && (p.move.to === undefined || pt(p.move.to)) && num(p.move.angle, -720, 720) && num(p.move.size, 0.1, 1.5) && num(p.move.phase, 0, 1) && num(p.move.show, 0.1, 0.9))) return "a piece's move: {to: [x, y], angle -720-720, size 0.1-1.5, phase 0-1, show 0.1-0.9}";
    const why = badStyle({ crop: p.crop, keep: p.keep, border: p.border, patches: p.patches, contrast: p.contrast, brightness: p.brightness });
    if (why) return `a piece's ${why}`;
  }
  if (s.motion !== undefined && !["flicker", "wobble", "pulse"].includes(s.motion)) return "motion: flicker, wobble, pulse or none";
  if (!num(s.speed, 0.25, 3)) return "speed: 0.25-3";
  if (s.animation !== undefined) {
    const an = s.animation, PROPS = { pieces: ["at", "angle", "size", "visible"], patches: ["color", "opacity", "offset", "poly", "ellipse", "visible"], stickers: ["at", "size", "angle", "visible"], caption: ["at", "scale", "angle", "color", "bg", "visible"], "": ["paper", "ink", "dots", "contrast", "brightness"] };
    if (!an || typeof an !== "object" || !num(an.duration, 0.5, 6) || !(an.fps === undefined || (Number.isInteger(an.fps) && an.fps >= 4 && an.fps <= 12)) || !Array.isArray(an.tracks) || !an.tracks.length || an.tracks.length > 24) return "animation: {duration 0.5-6 s, fps 4-12, tracks: 1-24}";
    for (const tr of an.tracks) {
      const [, list, i] = /^(pieces|patches|stickers)\[(\d+)\]$/.exec(tr?.target ?? "") ?? [], where = list ?? tr?.target ?? "";
      if (!PROPS[where] || (list && !s[list]?.[i]) || (where === "caption" && !s.caption)) return `a track's target: ${tr?.target} isn't there (pieces[i], patches[i], stickers[i] or caption, as they are now, or none for the print)`;
      if (!PROPS[where].includes(tr.prop)) return `${tr.target ?? "the print"}'s props: ${PROPS[where].join(", ")}`;
      if (!Array.isArray(tr.keys) || !tr.keys.length || tr.keys.length > 12 || tr.keys.some((k, j) => !k || !num(k.t, 0, 1) || typeof k.t !== "number" || k.value === undefined || (j && k.t < tr.keys[j - 1].t) || (k.ease !== undefined && !easeOf(k.ease)))) return `${tr.target ?? "the print"} ${tr.prop}: 1-12 keys of {t 0-1 in order, value, ease: linear, ease, ease-in, ease-out, ease-in-out, back, bounce, elastic, steps(n) or cubic-bezier(x1, y1, x2, y2)}`;
      if (tr.prop === "visible" ? tr.keys.some((k) => typeof k.value !== "boolean") : tr.prop === "offset" ? tr.keys.some((k) => !pt(k.value)) : tr.prop === "scale" && tr.keys.some((k) => typeof k.value !== "number" || !num(k.value, 0.2, 2))) return `${tr.target} ${tr.prop}: ${tr.prop === "visible" ? "true or false" : tr.prop === "offset" ? "[dx, dy]" : "0.2-2"}`;
    }
    for (const [k, f] of frameStyles(s).entries()) { const why = badStyle({ ...f, motion: undefined, panels: s.panels }, n); if (why) return `animation, frame ${k}: ${why}`; } // every frame a valid style, the mark's corner clear
  }
  if (s.border !== undefined && !(s.border && /^#[0-9a-f]{6}$/i.test(s.border.color) && num(s.border.width, 0, 0.06))) return "border: {color: #rrggbb, width 0-0.06}";
  if (s.panels !== undefined && !(Array.isArray(s.panels) && s.panels.length === 4 && s.panels.every((p) => p && col(p.paper) && (p.colors === undefined || (Array.isArray(p.colors) && p.colors.every(col)))))) return "panels: 4 of {paper, colors: [#rrggbb per patch]}";
  if (s.caption !== undefined && !(s.caption && typeof s.caption.text === "string" && s.caption.text.length <= 24 && col(s.caption.color) && col(s.caption.bg) && (s.caption.at === undefined || pt(s.caption.at)))) return "caption: {text (up to 24 characters), color, bg, at: [x, y]}";
  const EMOJI = /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|\u200d|\ufe0f|\u20e3)+$/u;
  if (s.stickers !== undefined && !(Array.isArray(s.stickers) && s.stickers.length <= 8 && s.stickers.every((t) => t && typeof t.emoji === "string" && t.emoji.length <= 16 && EMOJI.test(t.emoji) && pt(t.at) && typeof t.size === "number" && num(t.size, 0.06, 0.35) && num(t.angle, -180, 180)))) return "stickers: up to 8 of {emoji: one emoji, at: [x, y], size 0.06-0.35, angle}";
  // The mark's corner (studio.html's mark(), added on Save): a sticker's square, or the caption burst's reach, stays out of it.
  const inCorner = (x, y, rx, ry) => x + rx > 0.4 && y + ry > 0.88;
  if (s.stickers?.some((t) => t.visible !== false && inCorner(t.at[0], t.at[1], t.size / 2, t.size / 2)) || (s.caption?.text && s.caption.visible !== false && inCorner(...(s.caption.at ?? [0.26, 0.16]), 0.3 * (s.caption.scale ?? 1), 0.2 * (s.caption.scale ?? 1)))) return "keep the bottom-right corner (x over 0.4 and y over 0.88) clear, sticker edges and the caption burst included: the anymcp.chat mark goes there when the user saves. Move it up or left.";
  return null;
}
// Critique rounds, a different lens each: the classic four steps (describe, analyse, interpret, judge), read as pop art, the second through the colour (paper, palette, opacity), then a studio crit.
const CRIT = [
  "Describe and analyse. Say plainly what's there, then how it's built: where the eye lands first, figure against ground (does the head read as one bold shape on the paper?), the balance of solid black, dots and flat colour, the rhythm of the dot field. A pop print is read in a second, flat and graphic: what blurs that read?",
  "Interpret, through the colour. What does the print say about this person: their attitude, their moment? Pop art takes the everyday and makes it an icon: does this feel like a poster, a magazine cover, a comic panel, or like a filtered photo? Then the colour, patch by patch: does the paper suit this subject, or is it a habit (pink again)? Do the colours carry a mood (glamour, irony, joy) and clash on purpose, or just sit there? Where patches overlap, would opacity below 1 mix them into a third colour, like layered inks, or would solid read bolder? Is a translucent patch muddying a face that a solid one would hold?",
  "Judge. Would it hold up across a room, and as a thumbnail in a feed? Is anything timid (a colour that doesn't clash, a crop that hedges, dots too fine to read as a screen) or fussy (outlines that trace too carefully, too many patches)? Anything you painted: does it share the photo's dot screen and palette, so it all reads as one print, or does it look like clip-art pasted on? Is the user's subject still the hero, with the painted things and stickers framing it, not competing? Is it an idea (a sunset that makes them a movie star, waves they surf on) or decoration? Would they save it and share it?",
  "Studio crit: what's working (keep it), what isn't, and one bold what-if you haven't tried: a painted setting or a cut-out sticker you painted, a stranger crop, a palette nobody would expect.",
];
// When the print moves (from the judge round on): the motion, read from the filmstrip.
const MOTION = "Then the motion, frame by frame in the filmstrip: does it carry the idea (the surfer rides the wave, the sunglasses land on the face) or is it decoration? Choreography: one main move with the rest still or in support, things happening in turn, not all at once. Timing: does each beat get time to read, and is there a hold before it loops? Easing: does a landing bounce or settle (back, bounce), a drop accelerate (ease-in), or is it all linear and mechanical? Does every moving thing stay in the frame, on its setting (not sliding off the wave), off the faces and clear of the bottom-right corner, all the way? Would a smaller move, a different ease, or none be stronger?";
function artTool(name, a = {}) {
  if (name === "upload_photo") return upload(a.add === true);
  if (name === "paint_photo") return paint(a);
  const art = read("art.json");
  if (!art) return text("No photo in the studio yet: ask the user to attach one in the chat, then call upload_photo, or paint one with paint_photo.", true);
  const photos = photosOf(art), n = photos.length, shown = (style) => views(photos, style);
  const desc = `${n === 1 ? "The photo is" : `${n} photos, attached together:`} ${photos.map((p) => `${p.w}×${p.h}`).join(", ")}. Style: ${JSON.stringify(art.style)}`;
  const colour = photos.flatMap((p, k) => [...(n > 1 ? [{ type: "text", text: `Photo ${k}:` }] : []), { type: "image", data: p.photo, mimeType: p.mime ?? "image/jpeg" }]);
  if (name === "get_art") return { content: [...colour, { type: "text", text: desc }, ...shown(art.style)] };
  if (STEPS[name] || name === "edit_patch") {
    const style = { ...art.style };
    if (name === "edit_patch") {
      const ps = [...(style.patches ?? [])], i = a.index;
      if (!Number.isInteger(i) || i < 0 || i > ps.length - !!a.remove) return text(`index: 0 to ${ps.length - 1} for a patch there is, ${ps.length} to add one`, true);
      if (a.remove) ps.splice(i, 1), style.panels &&= style.panels.map((p) => ({ ...p, colors: p.colors?.filter((_, k) => k !== i) }));
      else if (!a.patch) return text("patch: {color, poly or ellipse, clean?}, or remove: true", true);
      else ps[i] = a.patch;
      style.patches = ps;
    } else for (const k of STEPS[name].keys) if (a[k] !== undefined) style[k] = a[k];
    if (style.keep?.length === 0) delete style.keep;
    if (!style.keep || !(style.border?.width > 0)) delete style.border;
    if (style.panels?.length === 0) delete style.panels;
    if (style.caption && !style.caption.text) delete style.caption;
    if (style.stickers?.length === 0) delete style.stickers;
    if (style.motion === "none") delete style.motion;
    if (style.animation === null) delete style.animation;
    if (style.pieces?.length === 0) delete style.pieces;
    const why = badStyle(style, n);
    if (why) return text(why, true);
    art.history = [...(art.history ?? []), art.style].slice(-5), art.style = style, (art.edits = (art.edits ?? 0) + 1);
    write("art.json", art);
    return { content: [{ type: "text", text: "Done. Check it against what you set out to fix: if that still fails, go again or undo." }, ...shown(style)] };
  }
  if (name === "start_over") {
    art.history = [...(art.history ?? []), art.style].slice(-5), art.style = STYLE, (art.edits = (art.edits ?? 0) + 1);
    write("art.json", art);
    return { content: [{ type: "text", text: "Started over: the bare photos. Redo it from the crop, with a different idea from the one that failed." }, ...shown(art.style)] };
  }
  if (name === "undo") {
    if (!art.history?.length) return text("Nothing to undo: this is the print as the photo came in, or 5 steps back.", true);
    art.style = art.history.pop(), (art.edits = (art.edits ?? 0) + 1);
    write("art.json", art);
    return { content: [{ type: "text", text: `Undone. Style: ${JSON.stringify(art.style)}` }, ...shown(art.style)] };
  }
  if (name === "critique") {
    const turn = (() => { try { return fs.readFileSync(path.join(DIR, "turn"), "utf8"); } catch { return ""; } })(); // the user's latest message (server.mjs): a new request, a new set of rounds
    if (art.turn !== turn) (art.rounds = 0), (art.turn = turn);
    else if (art.rounds && art.critEdits === (art.edits ?? 0)) return text(`Nothing has changed since round ${art.rounds}: act on that critique first (every fix it called for, each checked), then critique again.`, true);
    art.rounds = (art.rounds ?? 0) + 1, (art.critEdits = art.edits ?? 0);
    write("art.json", art);
    const moving = art.rounds >= 3 && frameStyles(art.style).length > 1;
    const lens = CRIT[Math.min(art.rounds, CRIT.length) - 1] + (moving ? ` ${MOTION}` : ""), next = art.rounds < 3 ? `At least ${3 - art.rounds} more round${art.rounds === 2 ? "" : "s"} to go.` : "Stop when nothing would make it better.";
    return { content: [{ type: "text", text: `Critique, round ${art.rounds}. ${desc}\n\n${lens} First compare it with the photos: would someone who knows them recognise them at a glance? Be as hard on it as a tutor at an art-school crit: name what fails, not what is fine. Tell the user your critique in a sentence or two, as one artist to another, then score it out of 10 as a print someone would save and share, and act to match: 8 or more, polish the one weakest thing (or stop, past round 3); 5-7, fix every failing thing you named, not just one, a step each; below 5, or when the idea itself doesn't work (the person unrecognisable, the crop wrong, a collage that's a mess, a motion that fights the picture), start_over and rebuild it with a different idea, rather than patching. After each step, look at the new print: did it fix what you named? If not, go again another way, or undo; a fix that didn't land isn't done. A nudge that changes nothing visible doesn't count. ${next} The photo${n > 1 ? "s" : ""}, then the work:` }, ...colour, ...shown(art.style)] };
  }
  if (name === "share_link") return text("The page is making the link now; it shows under the print.");
  return text(`unknown tool ${name}`, true);
}

// Run as the agent's stdio MCP (server.mjs imports it too, for the page's routes: then this stays off).
if (process.argv[1] === new URL(import.meta.url).pathname) {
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
      if (m.method === "initialize") out({ id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "pop-art-studio", version: "1" } } });
      else if (m.method === "ping") out({ id: m.id, result: {} });
      else if (m.method === "tools/list") out({ id: m.id, result: { tools: TOOLS } });
      else if (m.method === "tools/call") {
        Promise.resolve().then(() => artTool(m.params?.name, m.params?.arguments ?? {})).catch((e) => text(`The studio failed: ${e.message}`, true)).then((result) => out({ id: m.id, result }));
      } else out({ id: m.id, error: { code: -32601, message: "method not found" } });
    }
  });
}
