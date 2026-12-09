// The playground's canvas, shared by its page (demo.html) and its MCP (service/api.mjs): the palette and the halftone print.
export const PALETTE = { 0: "#1b1b1f", 1: "#ffffff", 2: "#8a8f98", 3: "#e23b3b", 4: "#ff8a3d", 5: "#ffd23f", 6: "#3ddc84", 7: "#1f7a4d", 8: "#3fa7ff", 9: "#1d3b8f", a: "#a77bff", b: "#ff6fb5", c: "#8b5a2b", d: "#f2c9a0", e: "#6ee7e7", f: "#5a2d82",
  g: "#ffe3c8", h: "#d99a6c", i: "#a8653f", j: "#6b3d24", k: "#4a4e57", l: "#c8ccd4", m: "#8f1f2b", n: "#ffc4c4", o: "#fff4c2",
  p: "#4f5f1f", q: "#a8efb9", r: "#1f8a8a", s: "#b5dcff", t: "#4f6fd0", u: "#d8b27a", v: "#3e2414" };
const RGB = Object.fromEntries(Object.entries(PALETTE).map(([k, h]) => [k, [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))]));
const PAPER = [251, 250, 247], INK = [20, 18, 30];

// Pop-art halftone, as size × size RGBA: the rows' flat colours (64 strings, "." is paper) under a 45° screen of ink dots
// that grow with the shade (64 strings of 0-9). The shade is smoothed between pixel centres, so a few steps read as a gradient.
export function halftone(rows, shade, size) {
  const n = rows.length, cell = size / n, pitch = size / 46, c = Math.SQRT1_2, out = new Uint8ClampedArray(size * size * 4);
  const at = (i, j) => (+shade?.[j]?.[i] || 0) / 9;
  const shadeAt = (px, py) => {
    const fx = Math.min(n - 1, Math.max(0, px / cell - 0.5)), fy = Math.min(n - 1, Math.max(0, py / cell - 0.5));
    const i = Math.min(n - 2, fx | 0), j = Math.min(n - 2, fy | 0), u = fx - i, v = fy - j;
    return at(i, j) * (1 - u) * (1 - v) + at(i + 1, j) * u * (1 - v) + at(i, j + 1) * (1 - u) * v + at(i + 1, j + 1) * u * v;
  };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = ((x + y + 1) * c) / pitch, v = ((y - x) * c) / pitch, gu = Math.round(u), gv = Math.round(v); // the nearest dot, in screen units
    const s = shadeAt((gu - gv) * c * pitch, (gu + gv) * c * pitch);
    const col = s && (u - gu) ** 2 + (v - gv) ** 2 < 0.5625 * s ? INK : RGB[rows[(y / cell) | 0]?.[(x / cell) | 0]] ?? PAPER; // dot area grows with the shade: r = 0.75·√s
    out.set(col, (y * size + x) * 4), (out[(y * size + x) * 4 + 3] = 255);
  }
  return out;
}
