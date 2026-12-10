// The Pop Art Studio's canvas, shared by its page (studio.html), the landing page's scripted demo (demo.html) and its MCP (runtime/studio.mjs).
const PAPER = [251, 250, 247], INK = [20, 18, 30];

// A photo's grey levels (RGBA in, n pixels), stretched so the darkest and lightest 1% go to 0 and 255: what the print is made of.
export function grey(px, n) {
  const lum = new Uint8Array(n), hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) hist[((lum[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]), lum[i])]++; // the stored byte, not the float
  let lo = 0, hi = 255, k = 0;
  while ((k += hist[lo]) < n * 0.01) lo++;
  for (k = 0; (k += hist[hi]) < n * 0.01; ) hi--;
  for (let i = 0; i < n; i++) lum[i] = Math.min(255, Math.max(0, ((lum[i] - lo) * 255) / Math.max(1, hi - lo)));
  return lum;
}

// ---- a photo as a black halftone print over flat colour patches ----
// The agent art-directs with a style; the same code renders it here, in the page at full size and for the agent's preview.
// style: crop [x, y, side] (the square's top-left as a fraction of the photo's width and height, side as a fraction of its
// shorter side), contrast, brightness, dots (screen rows across a panel), ink and paper (the background) as #rrggbb, patches
// [{color, poly: [[x, y], …]} or {color, ellipse: [cx, cy, rx, ry]}] in the panel's 0-1 coordinates (later ones on top), and
// panels: 4 × {paper, colors: [one per patch]} for a 2×2 grid, each panel recoloured. keep: a polygon around the subject, no
// dots outside it (the background goes), and border: {color, width}: a sticker border around it (width a fraction of the
// panel); a patch with clean: true wipes the dots under it, and opacity (0.1-1, default 1) lets what's under it show through. (caption: drawn by the page.) photo: which photo the print is
// of. pieces: a collage instead, cut-outs over the paper and the patches, later ones on top: [{photo, crop, keep, border,
// patches, contrast, brightness, at: [x, y] (its centre), size (its side, of the canvas'), angle (degrees)}].
export const STYLE = { crop: [0, 0, 1], contrast: 1.3, brightness: 0, dots: 72, ink: "#16141f", paper: "#ffd23f", patches: [] };
const rgb = (h, d) => (/^#[0-9a-f]{6}$/i.test(h ?? "") ? [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) : d);

// lum: the photo's grey levels (lw × lh bytes). Returns size × size RGBA.
export function popart(lum, lw, lh, style, size) {
  const s = { ...STYLE, ...style }, panels = s.panels?.length === 4 ? s.panels : null, ps = panels ? size >> 1 : size;
  const side = Math.min(lw, lh) * Math.min(1, Math.max(0.05, +s.crop?.[2] || 1)), sc = side / ps;
  const ox = Math.min(lw - side, Math.max(0, (+s.crop?.[0] || 0) * lw)), oy = Math.min(lh - side, Math.max(0, (+s.crop?.[1] || 0) * lh));
  const L = (x, y) => { // bilinear grey at a panel pixel, 0-1
    const fx = Math.min(lw - 1.001, Math.max(0, ox + x * sc - 0.5)), fy = Math.min(lh - 1.001, Math.max(0, oy + y * sc - 0.5)), i = fx | 0, j = fy | 0, u = fx - i, v = fy - j, k = j * lw + i;
    return (lum[k] * (1 - u) * (1 - v) + lum[k + 1] * u * (1 - v) + lum[k + lw] * (1 - u) * v + lum[k + lw + 1] * u * v) / 255;
  };
  // the patches, and the keep shape, scanline-filled (set(i) for each pixel inside)
  const fill = (pts, set) => {
    for (let y = 0; y < ps; y++) {
      const yc = (y + 0.5) / ps, xs = [];
      for (let a = 0; a < pts.length; a++) {
        const [x1, y1] = pts[a], [x2, y2] = pts[(a + 1) % pts.length];
        if ((y1 <= yc) !== (y2 <= yc)) xs.push((x1 + ((yc - y1) / (y2 - y1)) * (x2 - x1)) * ps);
      }
      xs.sort((a, b) => a - b);
      for (let m = 0; m + 1 < xs.length; m += 2) for (let x = Math.max(0, Math.round(xs[m])); x < Math.min(ps, Math.round(xs[m + 1])); x++) set(y * ps + x);
    }
  };
  const idx = new Uint8Array(ps * ps), patches = (s.patches ?? []).slice(0, 64); // 16 in a style; a painted photo's shapes, up to 64
  const shapes = patches.map((p) => (p.visible === false ? [] : p.ellipse ? Array.from({ length: 48 }, (_, t) => [p.ellipse[0] + p.ellipse[2] * Math.cos((t * Math.PI) / 24), p.ellipse[1] + p.ellipse[3] * Math.sin((t * Math.PI) / 24)]) : p.poly ?? []));
  shapes.forEach((pts, k) => pts.length >= 3 && fill(pts, (i) => (idx[i] = k + 1))); // the top patch per pixel (0 = paper), for clean
  const keep = s.keep?.length >= 3 ? new Uint8Array(ps * ps) : null;
  if (keep) fill(s.keep, (i) => (keep[i] = 1));
  // the sticker border: outside keep, within its width of the outline, over the paper and patches
  const bw = keep && s.border?.width > 0 ? s.border.width * ps : 0, band = bw ? new Uint8Array(ps * ps) : null;
  if (bw) {
    const P = s.keep.map(([x, y]) => [x * ps, y * ps]), xs = P.map((p) => p[0]), ys = P.map((p) => p[1]);
    const seg = (x, y, [ax, ay], [bx, by]) => { const dx = bx - ax, dy = by - ay, t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(x - ax - t * dx, y - ay - t * dy); };
    for (let y = Math.max(0, Math.floor(Math.min(...ys) - bw)); y < Math.min(ps, Math.ceil(Math.max(...ys) + bw)); y++)
      for (let x = Math.max(0, Math.floor(Math.min(...xs) - bw)); x < Math.min(ps, Math.ceil(Math.max(...xs) + bw)); x++)
        if (!keep[y * ps + x] && P.some((p, k) => seg(x + 0.5, y + 0.5, p, P[(k + 1) % P.length]) <= bw)) band[y * ps + x] = 1;
  }
  // the ink: a 45° dot screen, each dot's area from the grey under its centre, edges anti-aliased
  const ink = new Float32Array(ps * ps), pitch = ps / Math.min(160, Math.max(24, +s.dots || 72)), c = Math.SQRT1_2, con = +s.contrast || 1, bri = +s.brightness || 0;
  for (let y = 0; y < ps; y++) for (let x = 0; x < ps; x++) {
    const u = ((x + y + 1) * c) / pitch, v = ((y - x) * c) / pitch, gu = Math.round(u), gv = Math.round(v);
    const at = Math.min(ps - 1, Math.max(0, Math.round((gu + gv) * c * pitch))) * ps + Math.min(ps - 1, Math.max(0, Math.round((gu - gv) * c * pitch))); // the dot's centre: whole dots stay or go
    const d = s.plain || (keep && !keep[at]) || patches[idx[at] - 1]?.clean ? 0 : Math.min(1, Math.max(0, 1 - ((L((gu - gv) * c * pitch, (gu + gv) * c * pitch) - 0.5) * con + 0.5 + bri)));
    const r = d < 0.1 ? 0 : Math.sqrt(0.45 * d); // dot radius in pitches: the darkest just touch, highlights stay clean paper
    ink[y * ps + x] = Math.min(1, Math.max(0, 0.5 - (Math.hypot(u - gu, v - gv) - r) * pitch));
  }
  const out = new Uint8ClampedArray(size * size * 4), INKC = rgb(s.ink, INK), BC = rgb(s.border?.color, [255, 255, 255]);
  (panels ?? [{}]).forEach((pn, n) => {
    const X = (n % 2) * ps, Y = (n >> 1) * ps, P = rgb(pn.paper ?? s.paper, PAPER), col = new Float32Array(ps * ps * 3);
    for (let i = 0; i < ps * ps; i++) col.set(P, i * 3);
    shapes.forEach((pts, k) => { // each patch laid over what's there, mixed by its opacity
      if (pts.length < 3) return;
      const c = rgb(pn.colors?.[k] ?? patches[k].color, PAPER), al = Math.min(1, Math.max(0, patches[k].opacity ?? 1));
      fill(pts, (i) => { for (let j = 0; j < 3; j++) col[i * 3 + j] += (c[j] - col[i * 3 + j]) * al; });
    });
    for (let y = 0; y < ps; y++) for (let x = 0; x < ps; x++) {
      const i = y * ps + x, a = ink[i], b = band?.[i] ? BC : col.subarray(i * 3, i * 3 + 3), o = ((Y + y) * size + X + x) * 4;
      out[o] = b[0] + (INKC[0] - b[0]) * a, out[o + 1] = b[1] + (INKC[1] - b[1]) * a, out[o + 2] = b[2] + (INKC[2] - b[2]) * a;
      out[o + 3] = !s.cut || !keep || keep[i] || band?.[i] ? 255 : a * 255; // a cut-out: clear round it, but its edge dots whole
    }
  });
  return out;
}

// photos: [{lum, w, h}]. The print (of style.photo), or the collage: the paper and patches, then each piece rendered at its
// own size (the dots scaled with it, so the screen stays even) and laid on rotated.
export function render(photos, style, size) {
  const s = { ...STYLE, ...style }, ph = (k) => photos[k] ?? photos[0];
  if (!s.pieces?.length) { const p = ph(s.photo ?? 0); return popart(p.lum, p.w, p.h, s, size); }
  const out = popart(photos[0].lum, photos[0].w, photos[0].h, { ...s, panels: undefined, keep: undefined, plain: true }, size);
  for (const pc of s.pieces) {
    if (pc.visible === false) continue;
    const P = Math.max(16, Math.round(Math.min(1.5, pc.size ?? 0.5) * size)), p = ph(pc.photo ?? 0);
    const px = popart(p.lum, p.w, p.h, { ink: s.ink, paper: s.paper, contrast: s.contrast, brightness: s.brightness, ...pc, panels: undefined, dots: (s.dots ?? STYLE.dots) * Math.min(1.5, pc.size ?? 0.5), patches: pc.patches ?? [], cut: true }, P);
    const cx = (pc.at?.[0] ?? 0.5) * size, cy = (pc.at?.[1] ?? 0.5) * size, a = ((pc.angle ?? 0) * Math.PI) / 180, co = Math.cos(a), si = Math.sin(a), R = P * 0.71;
    for (let y = Math.max(0, Math.floor(cy - R)); y < Math.min(size, Math.ceil(cy + R)); y++) for (let x = Math.max(0, Math.floor(cx - R)); x < Math.min(size, Math.ceil(cx + R)); x++) {
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy, u = Math.floor(dx * co + dy * si + P / 2), v = Math.floor(-dx * si + dy * co + P / 2); // into the piece, unrotated
      if (u < 0 || v < 0 || u >= P || v >= P) continue;
      const i = (v * P + u) * 4, al = px[i + 3] / 255, o = (y * size + x) * 4;
      if (al) for (let k = 0; k < 3; k++) out[o + k] += (px[i + k] - out[o + k]) * al;
    }
  }
  return out;
}

// Motion: the frames' styles. flicker: the grid's palettes one at a time (else the colours swapped round); wobble: the
// patches drift in a small circle off the dots; pulse: the dots breathe. And a collage's pieces with move: each eases to its
// move.to, angle and size and back over the loop (12 frames), starting phase (0-1) of the way in, and with show (0.1-0.9) only there that part of the loop, round the far end. speed: 0.25-3 times as fast.
export const MS = { flicker: 400, wobble: 90, pulse: 110 };
// And animation, a keyframe timeline: {duration (s), fps, tracks: [{target ("pieces[1]", "patches[0]", "stickers[2]", "caption",
// or none for the print's own paper, ink, dots, contrast, brightness), prop, keys: [{t (0-1 of the loop), value, ease}]}]}.
// Before its first key a track holds that value, after its last the last one; ease is the curve into a key. Numbers, points,
// shapes (the same number of points) and #rrggbb colours tween; anything else (visible) switches on arriving at the key.
// A patch's offset [dx, dy] shifts its shape. Frames: duration × fps, up to 24.
const bez = (x1, y1, x2, y2) => (x) => { // CSS cubic-bezier: solve for the curve's t at x, then its y
  const B = (a, b, t) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  let lo = 0, hi = 1;
  for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; B(x1, x2, m) < x ? (lo = m) : (hi = m); }
  return B(y1, y2, (lo + hi) / 2);
};
const bounce = (x) => { const n = 7.5625, d = 2.75; return x < 1 / d ? n * x * x : x < 2 / d ? n * (x -= 1.5 / d) * x + 0.75 : x < 2.5 / d ? n * (x -= 2.25 / d) * x + 0.9375 : n * (x -= 2.625 / d) * x + 0.984375; };
export const EASES = { linear: (x) => x, ease: bez(0.25, 0.1, 0.25, 1), "ease-in": bez(0.42, 0, 1, 1), "ease-out": bez(0, 0, 0.58, 1), "ease-in-out": bez(0.42, 0, 0.58, 1),
  back: (x) => 1 + 2.70158 * (x - 1) ** 3 + 1.70158 * (x - 1) ** 2, bounce, elastic: (x) => (x <= 0 || x >= 1 ? x : 2 ** (-10 * x) * Math.sin(((x * 10 - 0.75) * 2 * Math.PI) / 3) + 1) };
export const easeOf = (e = "linear") => {
  const st = /^steps\((\d+)\)$/.exec(e), cb = /^cubic-bezier\(([^)]*)\)$/.exec(e), n = cb?.[1].split(",").map(Number);
  return EASES[e] ?? (st && +st[1] >= 1 ? (x) => Math.floor(x * +st[1]) / +st[1] : n?.length === 4 && n.every(Number.isFinite) && [n[0], n[2]].every((v) => v >= 0 && v <= 1) ? bez(...n) : null);
};
const tween = (a, b, e) => typeof a === "number" && typeof b === "number" ? a + (b - a) * e
  : Array.isArray(a) && Array.isArray(b) && a.length === b.length ? a.map((v, i) => tween(v, b[i], e))
  : /^#[0-9a-f]{6}$/i.test(a) && /^#[0-9a-f]{6}$/i.test(b) ? "#" + [1, 3, 5].map((i) => Math.round(tween(parseInt(a.slice(i, i + 2), 16), parseInt(b.slice(i, i + 2), 16), e)).toString(16).padStart(2, "0")).join("")
  : e < 1 ? a : b;
const sample = (keys, u) => {
  const i = keys.findIndex((k) => k.t >= u);
  if (i < 0) return keys.at(-1).value;
  if (i === 0) return keys[0].value;
  const a = keys[i - 1], b = keys[i];
  return tween(a.value, b.value, easeOf(b.ease)((u - a.t) / (b.t - a.t || 1)));
};
const nFrames = (s) => (s.animation ? Math.min(24, Math.max(2, Math.round((s.animation.duration ?? 2) * (s.animation.fps ?? 10)))) : s.pieces?.some((p) => p.move) ? 12 : 0);
export const frameMs = (s) => Math.round((s.animation ? 1000 / (s.animation.fps ?? 10) : s.pieces?.some((p) => p.move) ? 100 : MS[s.motion] ?? 100) / (s.speed ?? 1));
export function frameStyles(s) {
  const fr = baseFrames(s), n = nFrames(s);
  if (!n) return fr;
  const mix = (a, b, e) => a + (b - a) * e;
  return [...Array(n).keys()].map((k) => {
    const f = { ...fr[Math.floor((k * fr.length) / n)], animation: undefined };
    if (f.pieces) f.pieces = f.pieces.map((p) => {
      if (!p.move) return p;
      const m = p.move, u = (k / n + (m.phase ?? 0)) % 1, e = (1 - Math.cos(2 * Math.PI * u)) / 2, at = p.at ?? [0.5, 0.5];
      return { ...p, at: m.to ? [mix(at[0], m.to[0], e), mix(at[1], m.to[1], e)] : at, angle: mix(p.angle ?? 0, m.angle ?? p.angle ?? 0, e), size: mix(p.size ?? 0.5, m.size ?? p.size ?? 0.5, e), ...(m.show && Math.abs(u - 0.5) >= m.show / 2 && { visible: false }) };
    });
    for (const tr of s.animation?.tracks ?? []) {
      let v = sample(tr.keys, k / n), [, list, i] = /^(\w+)\[(\d+)\]$/.exec(tr.target ?? "") ?? [];
      if (tr.prop === "angle" && typeof v === "number") v = ((((v + 180) % 360) + 360) % 360) - 180; // a full turn or more, as -180 to 180
      if (!list) { tr.target === "caption" ? (f.caption = { ...f.caption, [tr.prop]: v }) : (f[tr.prop] = v); continue; }
      const o = ((f[list] = [...f[list]])[i] = { ...f[list][i] });
      if (tr.prop !== "offset") o[tr.prop] = v;
      else if (o.ellipse) o.ellipse = [o.ellipse[0] + v[0], o.ellipse[1] + v[1], o.ellipse[2], o.ellipse[3]];
      else o.poly = o.poly.map(([x, y]) => [x + v[0], y + v[1]]);
    }
    return f;
  });
}
function baseFrames(s) {
  const t = (k, n) => (k * 2 * Math.PI) / n, ps = s.patches ?? [];
  if (s.motion === "flicker") {
    const C = [s.paper ?? STYLE.paper, ...ps.map((p) => p.color)], pals = s.panels?.length === 4 ? s.panels : [...Array(Math.min(4, C.length)).keys()].map((r) => ({ paper: C[r % C.length], colors: ps.map((_, k) => C[(k + 1 + r) % C.length]) }));
    return pals.map((p) => ({ ...s, panels: undefined, paper: p.paper ?? s.paper, patches: ps.map((q, k) => ({ ...q, color: p.colors?.[k] ?? q.color })) }));
  }
  if (s.motion === "wobble") return [...Array(8).keys()].map((k) => {
    const dx = 0.012 * Math.cos(t(k, 8)), dy = 0.012 * Math.sin(t(k, 8));
    return { ...s, patches: ps.map((p) => (p.ellipse ? { ...p, ellipse: [p.ellipse[0] + dx, p.ellipse[1] + dy, p.ellipse[2], p.ellipse[3]] } : { ...p, poly: p.poly.map(([x, y]) => [x + dx, y + dy]) })) };
  });
  if (s.motion === "pulse") return [...Array(8).keys()].map((k) => ({ ...s, brightness: Math.min(0.5, Math.max(-0.5, (s.brightness ?? 0) + 0.1 * Math.sin(t(k, 8)))) }));
  return [s];
}
// Our sticker, bottom right: "POP ART STUDIO" in comic letters (the wordmark's rainbow), then "by anymcp.chat", small, as the site's wordmark.
const RAINBOW = ["#ff5b7f", "#ffb347", "#3ddc97", "#3fa7ff", "#a77bff"];
export function mark(g) {
  const S = g.canvas.width; // the print is square
  const P = "POP ART STUDIO", POP = "900 42px Impact, 'Arial Black', sans-serif", WM = (w) => `${w} 22px Inter, system-ui, sans-serif`;
  g.save(), (g.textAlign = "left"), (g.textBaseline = "alphabetic"), (g.lineJoin = "round");
  const wd = (t, f) => ((g.font = f), g.measureText(t).width), pw = wd(P, POP) + 10, bw = wd("by ", WM(500)), aw = wd("anymcp", WM(600)), cw = wd(".chat", WM(500));
  const w = 24 + pw + 14 + bw + aw + cw + 16 + 20, h = 64, x = S - w - 40, y = S - h - 36, base = y + 46;
  g.fillStyle = "#17171c", g.beginPath(), g.roundRect(x + 5, y + 5, w, h, h / 2), g.fill(); // a comic drop shadow
  (g.fillStyle = "#fff"), (g.strokeStyle = "#17171c"), (g.lineWidth = 3), g.beginPath(), g.roundRect(x, y, w, h, h / 2), g.fill(), g.stroke();
  let cx = x + 24;
  g.font = POP;
  [...P].forEach((ch, i) => {
    if (ch === " ") return void (cx += g.measureText(ch).width);
    const dy = i % 2 ? -3 : 2;
    (g.lineWidth = 6), (g.strokeStyle = "#17171c"), g.strokeText(ch, cx, base + dy);
    (g.fillStyle = RAINBOW[i % RAINBOW.length]), g.fillText(ch, cx, base + dy);
    cx += g.measureText(ch).width + 1;
  });
  cx += 14;
  (g.font = WM(500)), (g.fillStyle = "#767676"), g.fillText("by ", cx, base - 4), (cx += bw);
  (g.font = WM(600)), (g.fillStyle = "#111"), g.fillText("anymcp", cx, base - 4), (cx += aw);
  (g.font = WM(500)), (g.fillStyle = "#767676"), g.fillText(".chat", cx, base - 4), (cx += cw + 2);
  const bar = g.createLinearGradient(cx, 0, cx + 12, 0);
  RAINBOW.forEach((c, i) => bar.addColorStop(i / (RAINBOW.length - 1), c));
  (g.fillStyle = bar), g.fillRect(cx, base - 7, 12, 3);
  g.restore();
}
