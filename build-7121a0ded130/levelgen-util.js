// HEADFIRST level generator: small shared helpers (RNG, noise, math). Pure, no dependencies.

export const TAU = Math.PI * 2;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export function num(v, d) { return typeof v === 'number' && Number.isFinite(v) ? v : d; }
export function rangeParam(v, defLo, defHi) {
  if (Array.isArray(v)) return [Number(v[0] ?? defLo), Number(v[1] ?? v[0] ?? defHi)];
  if (typeof v === 'number') return [v, v];
  return [defLo, defHi];
}

export function hashStr(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export function mulberry32(a) {
  a >>>= 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function makeRand(seedNum) {
  const r = mulberry32(seedNum);
  r.range = (a, b) => a + (b - a) * r();
  r.int = (a, b) => Math.floor(a + (b - a + 1) * r()); // inclusive
  r.pick = (arr) => arr[Math.floor(r() * arr.length)];
  return r;
}
export function seedToInt(seed) {
  if (typeof seed === 'number' && Number.isFinite(seed)) return (Math.floor(seed) >>> 0);
  return hashStr(String(seed ?? 0));
}

// value noise
export function hash3(x, y, s) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
export function vnoise(x, y, s) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash3(xi, yi, s), b = hash3(xi + 1, yi, s), c = hash3(xi, yi + 1, s), d = hash3(xi + 1, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export const fbm = (x, y, s) => vnoise(x, y, s) * 0.65 + vnoise(x * 2.03 + 17.1, y * 2.03 + 3.7, s + 101) * 0.35;

/** Horizontal distance from the safe-path centre at layer iy to the closest point of cell (ix, iz). */
export function cellPathDist(path, ix, iy, iz) {
  const cx = path[iy * 2], cz = path[iy * 2 + 1];
  const qx = clamp(cx, ix, ix + 1) - cx, qz = clamp(cz, iz, iz + 1) - cz;
  return Math.sqrt(qx * qx + qz * qz);
}

/** Path centre at a fractional y (linear between layers, clamped). */
export function pathAt(path, H, y) {
  const yc = clamp(y, 0, H - 1), i = Math.floor(yc), f = yc - i, j = Math.min(H - 1, i + 1);
  return [path[i * 2] * (1 - f) + path[j * 2] * f, path[i * 2 + 1] * (1 - f) + path[j * 2 + 1] * f];
}

/** Smallest horizontal distance from the path centre line to an xz rectangle, over the y range [y0, y1] (sampled every 0.25). */
export function rectPathDist(path, H, x0, z0, x1, z1, y0, y1) {
  let best = 1e9;
  for (let y = y0; ; y += 0.25) {
    const yy = Math.min(y, y1);
    const [cx, cz] = pathAt(path, H, yy);
    const dx = cx < x0 ? x0 - cx : cx > x1 ? cx - x1 : 0, dz = cz < z0 ? z0 - cz : cz > z1 ? cz - z1 : 0;
    const d = Math.hypot(dx, dz);
    if (d < best) best = d;
    if (yy >= y1) break;
  }
  return best;
}

/** Same for a function minDist(px, pz) (moverReach). */
export function reachPathDist(path, H, reach, y0, y1) {
  let best = 1e9;
  for (let y = y0; ; y += 0.25) {
    const yy = Math.min(y, y1);
    const [cx, cz] = pathAt(path, H, yy);
    const d = reach.minDist(cx, cz);
    if (d < best) best = d;
    if (yy >= y1) break;
  }
  return best;
}

// base64 -> Uint8Array in the browser (atob) and in Node (atob exists in Node >= 16; Buffer as a fallback)
export function b64ToBytes(s) {
  if (typeof atob === 'function') {
    const bin = atob(s), out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  // eslint-disable-next-line no-undef
  return new Uint8Array(Buffer.from(s, 'base64'));
}

/** Sample a size x size brightness map (row 0 = image top) at texture coords (u, v) in 0..1, bilinear, returns 0..1. */
export function sampleMap(map, size, u, vTop) {
  const fx = clamp(u, 0, 1) * size - 0.5, fy = clamp(vTop, 0, 1) * size - 0.5;
  const x0 = clamp(Math.floor(fx), 0, size - 1), y0 = clamp(Math.floor(fy), 0, size - 1);
  const x1 = Math.min(size - 1, x0 + 1), y1 = Math.min(size - 1, y0 + 1);
  const tx = clamp(fx - x0, 0, 1), ty = clamp(fy - y0, 0, 1);
  const a = map[x0 + y0 * size], b = map[x1 + y0 * size], c = map[x0 + y1 * size], d = map[x1 + y1 * size];
  return ((a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty) / 255;
}
/** Mirrored repeat (THREE.MirroredRepeatWrapping) of a texture coordinate into 0..1. */
export function mirror01(t) { const f = ((t % 2) + 2) % 2; return f > 1 ? 2 - f : f; }
