// The sculpted landing floor (docs/DEPTH.md section 37). tools/sculpt-floor.mjs read the painting once, decided what
// every painted shape is and how it is built, and left one height map: <dir>/floor.sculpt.webp. Here that map becomes
// the ground itself: few triangles where a top is flat, many along an outline, every edge exactly on the painted line.
import * as THREE from 'three';

const cache = new Map();
export const sculptUrl = (url) => url.replace(/\.(jpe?g|png|webp)(\?.*)?$/i, '.sculpt.webp');
/** The fine map of one painting: { size, px: Uint8Array, row 0 = image top } or null. `url` is the painting's. */
export function loadSculpt(url) {
  if (!cache.has(url)) cache.set(url, (async () => {
    const r = await fetch(sculptUrl(url)); if (!r.ok) throw new Error('no sculpt');
    const img = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }), S = img.width;
    if (img.height !== S) throw new Error('not a sculpt map');
    const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(S, S) : Object.assign(document.createElement('canvas'), { width: S, height: S });
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0); if (img.close) img.close();
    const d = new Uint32Array(g.getImageData(0, 0, S, S).data.buffer), px = new Uint8Array(S * S); for (let i = 0; i < px.length; i++) px[i] = d[i] & 255;
    return { size: S, px };
  })().catch((e) => { console.info('[headfirst] floor sculpt skipped', url, e && e.message); cache.delete(url); return null; }));
  return cache.get(url);
}

/** Height over the floor plane, in blocks, anywhere on the floor: s(x, z). Uses the fine map when it is there. */
export function sculptSampler(level) {
  const q = level.art && level.art.sculpt; if (!q) return null;
  const map = q.fine ? q.fine.px : q.h, S = q.fine ? q.fine.size : q.size, k = (q.hi - q.lo) / 255, lo = q.lo, sx = S / level.W, sz = S / level.D, top = S - 1.001;
  return (x, z) => {
    let u = x * sx - 0.5, v = z * sz - 0.5; u = u < 0 ? 0 : u > top ? top : u; v = v < 0 ? 0 : v > top ? top : v;
    const i = u | 0, j = v | 0, f = u - i, g = v - j, a = j * S + i;
    return lo + k * ((map[a] * (1 - f) + map[a + 1] * f) * (1 - g) + (map[a + S] * (1 - f) + map[a + S + 1] * f) * g);
  };
}

/** The map as a texture for the bake (red = height 0..1, v up like the painting). */
export function sculptTexture(q) {
  const { size: S, px } = q.fine, o = new Uint8Array(S * S); for (let y = 0; y < S; y++) o.set(px.subarray(y * S, y * S + S), (S - 1 - y) * S);
  const t = new THREE.DataTexture(o, S, S, THREE.RedFormat); t.unpackAlignment = 1; t.wrapS = t.wrapT = THREE.MirroredRepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true;
  return t;
}

/**
 * Triangles over a height field, cut only where the surface bends: right triangles halved again and again (the scheme of
 * Evans et al., "Right-Triangulated Irregular Networks", 2001), worked out one size at a time over the whole floor, so
 * neighbours always agree and there are no cracks.
 *   w, d     blocks     R   samples per block (a power of 2)     H   heights, (w * R + 1) x (d * R + 1)
 *   keep(x, z)          whether the block at (x, z) is drawn     budget   triangles to aim for
 * Returns { index: grid numbers, three per triangle }.
 */
export function triangulate(w, d, R, H, keep, budget, finest = 0.006) {
  const X = w * R + 1, Z = d * R + 1, E = new Float32Array(X * Z), abs = Math.abs;
  for (let s = 2; s <= R; s *= 2) {
    const h = s / 2, q = s / 4;
    // edge midpoints of every square of size s, with the centres of the four half-size squares round them
    for (let z = 0; z < Z; z += s) for (let x = h; x < X; x += s) {
      const i = x + z * X; let e = abs(H[i] - (H[i - h] + H[i + h]) / 2);
      if (q >= 1) { if (z) { e = Math.max(e, E[i - q - q * X], E[i + q - q * X]); } if (z + q < Z) { e = Math.max(e, E[i - q + q * X], E[i + q + q * X]); } }
      E[i] = e;
    }
    for (let z = h; z < Z; z += s) for (let x = 0; x < X; x += s) {
      const i = x + z * X; let e = abs(H[i] - (H[i - h * X] + H[i + h * X]) / 2);
      if (q >= 1) { if (x) { e = Math.max(e, E[i - q - q * X], E[i - q + q * X]); } if (x + q < X) { e = Math.max(e, E[i + q - q * X], E[i + q + q * X]); } }
      E[i] = e;
    }
    // centres: cut along the diagonal that points at the centre of the next size up (either one at the top)
    for (let z = h; z < Z; z += s) for (let x = h; x < X; x += s) {
      const i = x + z * X, fall = (((x - h) / s) + ((z - h) / s)) % 2 === 0;
      const a = fall || s === R ? i - h - h * X : i + h - h * X, b = fall || s === R ? i + h + h * X : i - h + h * X;
      E[i] = Math.max(abs(H[i] - (H[a] + H[b]) / 2), E[i - h], E[i + h], E[i - h * X], E[i + h * X]);
    }
  }
  // the bend that is too small to cut for: the smallest one that keeps to the budget (one kept point is two triangles)
  const bins = new Uint32Array(1024), k = 1023 / 0.5; for (let i = 0; i < E.length; i++) if (E[i] > finest) bins[Math.min(1023, (E[i] * k) | 0)]++;
  let n = w * d, limit = finest; for (let b = 1023; b >= 0; b--) { n += bins[b]; if (n * 2 > budget) { limit = Math.max(finest, (b + 1) / k); break; } }
  const out = [], rec = (a, b, c, legs) => {        // a-b the long side, c the right angle; legs in samples (0: no further)
    if (legs > 0) { const m = (a + b) / 2; if (E[m] > limit) { rec(c, a, m, legs - 1); rec(b, c, m, legs - 1); return; } }
    out.push(a, b, c);
  };
  const deep = Math.log2(R) * 2;
  for (let z = 0; z < d; z++) for (let x = 0; x < w; x++) {
    if (!keep(x, z)) continue;
    const a = x * R + z * R * X, b = a + R, c = a + R * X, e = c + R;
    rec(a, e, b, deep); rec(e, a, c, deep);
  }
  return { index: out, limit };
}
export const gridFor = (W, high) => (high ? (W <= 30 ? 32 : 16) : 16);
/** Models up to this many blocks wide are seated on the sculpted surface; under bigger ones the ground is levelled. */
export const SEAT = 3.1;
