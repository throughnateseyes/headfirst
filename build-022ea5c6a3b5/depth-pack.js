// The arithmetic behind src/depthmap.js: depth file (or painting) in, packed normals out. No three.js and no page in
// here, so the same file runs as a worker (normally) or on the main thread (where workers cannot draw images).
async function decode(src) {
  const r = await fetch(src); if (!r.ok) throw new Error('no image ' + src);
  const type = r.headers.get('content-type') || ''; if (type && !/^(image|application\/octet)/.test(type)) throw new Error('not an image ' + src);   // a host may answer a missing file with a page
  return createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
}
function pixels(img, w, h) {
  const c = typeof document === 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, w, h); if (img.close) img.close();
  return new Uint32Array(g.getImageData(0, 0, w, h).data.buffer);          // one read per pixel instead of four
}

/** { size, px, height, mark, derived } for a depth file, or from the painting itself when there is none. `load` turns a url into something drawable. */
export async function readDepth(file, art, load = decode) {
  let img = null;
  try { img = await load(file); } catch { /* not made yet: read the painting */ }
  if (img && img.width > 0 && img.height === img.width * 2) {
    const S = img.width, n = S * S, d = pixels(img, S, S * 2), height = new Uint8Array(n), mark = new Uint8Array(n);
    for (let i = 0; i < n; i++) height[i] = d[i] & 255;                    // grey, so the lowest byte (red) will do
    for (let i = 0; i < n; i++) mark[i] = d[n + i] & 255;
    return { size: S, px: pack(S, height, mark), height, mark, derived: false };
  }
  return fallback(await load(art));
}

/** No depth file yet (a painting made a minute ago): dark thin lines become grooves, the rest a soft swell. */
function fallback(img) {
  const S = 256, n = S * S, d = pixels(img, S, S), lum = new Float32Array(n), height = new Uint8Array(n), mark = new Uint8Array(n);
  for (let i = 0; i < n; i++) { const p = d[i]; lum[i] = Math.sqrt(((p & 255) * 0.299 + ((p >> 8) & 255) * 0.587 + ((p >> 16) & 255) * 0.114) / 255); }
  const soft = blur(blur(lum, S, 1), S, 1), near = blur(blur(soft, S, 4), S, 4), wide = blur(blur(soft, S, 14), S, 14);
  for (let i = 0; i < n; i++) {
    const line = Math.min(1, Math.max(0, (near[i] - soft[i] - 0.03) / 0.16)), hole = Math.min(1, Math.max(0, (0.34 - near[i]) / 0.2));      // darker than its surroundings; dark all around
    const h = (0.62 + (near[i] - wide[i]) * 0.5 + (soft[i] - near[i]) * 0.5) * (1 - 0.7 * line) * (1 - 0.75 * hole);
    height[i] = Math.min(255, Math.max(0, h * 255)); mark[i] = 128 - 128 * line * (1 - hole);
  }
  return { size: S, px: pack(S, height, mark), height, mark, derived: true };
}
/** Box blur of radius r, mirrored at the border. */
function blur(a, S, r) {
  const m = (k) => (k < 0 ? -k - 1 : k >= S ? 2 * S - 1 - k : k), k = 1 / (2 * r + 1); let src = a;
  for (const [step, line] of [[1, S], [S, 1]]) {
    const o = new Float32Array(a.length);
    for (let l = 0; l < S; l++) { let s = 0; for (let i = -r; i <= r; i++) s += src[l * line + m(i) * step]; for (let i = 0; i < S; i++) { o[l * line + i * step] = s * k; s += src[l * line + m(i + r + 1) * step] - src[l * line + m(i - r) * step]; } }
    src = o;
  }
  return src;
}

// Slopes come from height differences that are whole numbers (sixteenths of a grey level per texel), so the curve that
// turns them into a normal is a table. Where the surface is nearly flat one grey level is already a visible step, so
// there the slope is taken over 8 texels instead of 2: no contour lines on gentle swells, no blur on real edges.
const GENTLE = 24, SPAN = 4096, EASE = new Uint8Array(SPAN * 2 + 1);
for (let i = -SPAN; i <= SPAN; i++) EASE[i + SPAN] = Math.min(8, Math.max(0, (Math.abs(i) - 16) * 8 / GENTLE));

/**
 * height, mark: bytes, row 0 = image top. Returns RGBA bytes, row 0 = image BOTTOM (v = 0). `slope` is fixed (height 1 =
 * 0.06 of the image wide) so shaders can scale the normal themselves.
 */
function pack(S, height, mark) {
  const px = new Uint32Array(S * S), k = 0.06 * S / (16 * 255), last = S - 1, xs = new Int32Array(S + 8);
  for (let i = 0; i < S + 8; i++) xs[i] = i < 4 ? 3 - i : i > last + 4 ? 2 * S + 3 - i : i - 4;        // mirrored, as the texture repeats
  for (let y = 0; y < S; y++) {
    const r = y * S, u1 = xs[y + 3] * S, d1 = xs[y + 5] * S, u4 = xs[y] * S, d4 = xs[y + 8] * S, out = (last - y) * S;      // row 0 of a DataTexture is v = 0: the image bottom
    for (let x = 0; x < S; x++) {
      const inner = x > 3 && x < S - 4, i = r + x;
      const ax = inner ? (height[i + 1] - height[i - 1]) << 3 : (height[r + xs[x + 5]] - height[r + xs[x + 3]]) << 3, bx = inner ? (height[i + 4] - height[i - 4]) << 1 : (height[r + xs[x + 8]] - height[r + xs[x]]) << 1;
      const ay = (height[d1 + x] - height[u1 + x]) << 3, by = (height[d4 + x] - height[u4 + x]) << 1;
      const ex = EASE[ax + SPAN], fx = EASE[bx + SPAN], ey = EASE[ay + SPAN], fy = EASE[by + SPAN], wx = ex > fx ? ex : fx, wy = ey > fy ? ey : fy;
      const nx = (bx * 8 + (ax - bx) * wx) * 0.125 * -k, ny = (by * 8 + (ay - by) * wy) * 0.125 * k, l = 127.5 / Math.sqrt(nx * nx + ny * ny + 1);
      px[out + x] = (nx * l + 128) | ((ny * l + 128) << 8) | (height[i] << 16) | (mark[i] << 24);
    }
  }
  return new Uint8Array(px.buffer);
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = async ({ data: { id, file, art } }) => {
    try { const r = await readDepth(file, art); self.postMessage({ id, r }, [r.px.buffer, r.height.buffer, r.mark.buffer]); } catch (e) { self.postMessage({ id, error: String(e && e.message || e) }); }
  };
}
