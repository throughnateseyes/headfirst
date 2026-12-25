// HEADFIRST model library core: the voxel builder, the slot palette and the registry.
// Pure ES module (no three.js, no DOM, no Node imports): runs in Node and in the browser.
// Models are defined in src/models-*.js with def(); src/models.js is the public API.
//
// Coordinates inside a builder are micro-voxels: x across, y up, z toward the viewer.
// At rot 0 a model's FRONT faces +z (doors, faces, sails). Wall-anchored models have their
// BACK on the -z face (z = 0 touches the wall). Ceiling-anchored models hang from their top face.

export const REGISTRY = new Map();

/**
 * Register a model.
 * meta: { tags, size: [bx, by, bz], res, slots, anchor = 'floor', solid = true, variants = 1,
 *         light?, boxes?: [[x0,y0,z0,x1,y1,z1], ...] | (variant) => boxes  (block units, rot 0) }
 * build(ctx): sculpts into ctx.b using palette ctx.P; see makeCtx below.
 */
export function def(name, meta, build) {
  if (REGISTRY.has(name)) throw new Error('duplicate model ' + name);
  const m = {
    name, tags: meta.tags || [], size: meta.size, res: meta.res || 16, slots: meta.slots || {},
    anchor: meta.anchor || 'floor', solid: meta.solid !== false, variants: meta.variants || 1,
    light: meta.light || null, boxes: meta.boxes || null, build,
  };
  for (const s of m.size) if (Math.round(s * m.res) !== s * m.res) throw new Error(name + ': size not on the voxel grid');
  REGISTRY.set(name, m);
  return m;
}

// ---------------------------------------------------------------- colour

export function hexToRgb(hex) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function rgbToHex(r, g, b) {
  const c = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return '#' + c(r) + c(g) + c(b);
}
/**
 * One shade step of a colour. k < 0 darkens (and cools slightly, pixel-art style), k > 0 lightens
 * (and warms slightly). Steps are about 14% each, so -2..+2 gives a usable ramp from any base.
 */
export function tone(hex, k) {
  if (!k) return hex.toLowerCase();
  let [r, g, b] = hexToRgb(hex);
  if (k < 0) {
    const f = Math.pow(0.84, -k);
    r *= f * 0.97; g *= f; b = b * f * 1.02 + 4 * -k;
  } else {
    const f = 1 - Math.pow(0.85, k);
    r += (255 - r) * f; g += (248 - g) * f * 0.98; b += (228 - b) * f * 0.9;
  }
  return rgbToHex(r, g, b);
}
export function mixHex(a, b, t) {
  const A = hexToRgb(a), B = hexToRgb(b);
  return rgbToHex(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t);
}

/** Palette that derives every colour from slot base colours. Index 0 is empty. */
export class Palette {
  constructor(slots) {
    this.slots = slots;
    this.list = [null];
    this.map = new Map();
  }
  _add(color, emissive) {
    const key = color + '|' + (emissive || 0);
    let i = this.map.get(key);
    if (i === undefined) {
      i = this.list.length;
      if (i > 255) throw new Error('palette overflow');
      this.list.push(emissive ? { color, emissive } : { color });
      this.map.set(key, i);
    }
    return i;
  }
  /** Slot colour at shade step k (negative darker, positive lighter), optionally emissive 0..1. */
  c(slot, k = 0, emissive = 0) {
    const base = this.slots[slot];
    if (!base) throw new Error('unknown slot ' + slot);
    return this._add(tone(base, k), emissive);
  }
  /** A mix of two slots (t = 0 -> a, 1 -> b), then shade step k. */
  mix(a, b, t, k = 0, emissive = 0) {
    return this._add(tone(mixHex(this.slots[a], this.slots[b], t), k), emissive);
  }
  /** A fixed colour that does not follow any slot (use sparingly: window darkness, eyes). */
  hex(color, emissive = 0) { return this._add(color.toLowerCase(), emissive); }
}

// ---------------------------------------------------------------- noise

export function hash3(x, y, z, s) {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647 + s * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
export function rng(seed) {
  let a = (seed | 0) + 0x6d2b79f5;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- builder

/**
 * Voxel grid with sculpting helpers. Every helper takes a colour argument c which is either a palette
 * index (0 erases), a function (x, y, z) => index | null (null leaves the voxel alone), or null (skip).
 * Integer box ranges are half-open: box(0,0,0, 2,1,2) fills x 0..1, y 0, z 0..1.
 * Round shapes test voxel CENTRES (x + 0.5) against continuous centres and radii.
 */
export class Grid {
  constructor(nx, ny, nz) {
    this.nx = nx; this.ny = ny; this.nz = nz;
    this.v = new Uint8Array(nx * ny * nz);
  }
  idx(x, y, z) { return x + z * this.nx + y * this.nx * this.nz; }
  in(x, y, z) { return x >= 0 && y >= 0 && z >= 0 && x < this.nx && y < this.ny && z < this.nz; }
  get(x, y, z) { return this.in(x, y, z) ? this.v[this.idx(x, y, z)] : 0; }
  set(x, y, z, c) {
    x = Math.floor(x); y = Math.floor(y); z = Math.floor(z);
    if (!this.in(x, y, z) || c == null) return;
    if (typeof c === 'function') { c = c(x, y, z, this.v[this.idx(x, y, z)]); if (c == null) return; }
    this.v[this.idx(x, y, z)] = c;
  }
  box(x0, y0, z0, x1, y1, z1, c) {
    x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0)); z0 = Math.max(0, Math.floor(z0));
    x1 = Math.min(this.nx, Math.ceil(x1)); y1 = Math.min(this.ny, Math.ceil(y1)); z1 = Math.min(this.nz, Math.ceil(z1));
    for (let y = y0; y < y1; y++) for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) this.set(x, y, z, c);
    return this;
  }
  /** Hollow box: only the walls of thickness t (top and bottom included unless open). */
  shell(x0, y0, z0, x1, y1, z1, t, c, openTop = false, openBottom = false) {
    for (let y = y0; y < y1; y++) for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) {
      const edge = x < x0 + t || x >= x1 - t || z < z0 + t || z >= z1 - t ||
        (!openBottom && y < y0 + t) || (!openTop && y >= y1 - t);
      if (edge) this.set(x, y, z, c);
    }
    return this;
  }
  ellipsoid(cx, cy, cz, rx, ry, rz, c) {
    const x0 = Math.floor(cx - rx), x1 = Math.ceil(cx + rx), y0 = Math.floor(cy - ry), y1 = Math.ceil(cy + ry);
    const z0 = Math.floor(cz - rz), z1 = Math.ceil(cz + rz);
    for (let y = y0; y < y1; y++) for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) {
      const dx = (x + 0.5 - cx) / rx, dy = (y + 0.5 - cy) / ry, dz = (z + 0.5 - cz) / rz;
      if (dx * dx + dy * dy + dz * dz <= 1) this.set(x, y, z, c);
    }
    return this;
  }
  sphere(cx, cy, cz, r, c) { return this.ellipsoid(cx, cy, cz, r, r, r, c); }
  /**
   * Cylinder or cone frustum along an axis. axis 'y': centre (a, b) = (x, z), spans t0..t1 in y,
   * radius r0 at t0 and r1 at t1. axis 'x': (a, b) = (y, z). axis 'z': (a, b) = (x, y).
   * Optional inner radius (as a fraction of the outer) makes a tube.
   */
  cyl(axis, a, b, t0, t1, r0, r1 = r0, c, hollow = 0) {
    const rm = Math.max(r0, r1);
    for (let t = Math.floor(t0); t < Math.ceil(t1); t++) {
      const f = t1 - t0 > 1 ? (t + 0.5 - t0) / (t1 - t0) : 0;
      const r = r0 + (r1 - r0) * Math.max(0, Math.min(1, f));
      const ri = r * hollow;
      for (let p = Math.floor(a - rm); p < Math.ceil(a + rm); p++) for (let q = Math.floor(b - rm); q < Math.ceil(b + rm); q++) {
        const d = Math.hypot(p + 0.5 - a, q + 0.5 - b);
        if (d > r || (hollow && d < ri)) continue;
        if (axis === 'y') this.set(p, t, q, c);
        else if (axis === 'x') this.set(t, p, q, c);
        else this.set(p, q, t, c);
      }
    }
    return this;
  }
  /** Thick line segment between continuous points, radius r (0 = one voxel thick). */
  line(x0, y0, z0, x1, y1, z1, r, c) {
    const len = Math.hypot(x1 - x0, y1 - y0, z1 - z0);
    const n = Math.max(1, Math.ceil(len * 2));
    for (let i = 0; i <= n; i++) {
      const t = i / n, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t, z = z0 + (z1 - z0) * t;
      if (r <= 0.5) this.set(x, y, z, c); else this.sphere(x, y, z, r, c);
    }
    return this;
  }
  /**
   * Gable roof over x0..x1 by z0..z1 starting at y0, ridge along `axis` ('x' or 'z'), one voxel rise per
   * `run` voxels in. Fills the full prism; c receives (x, y, z) so patterns can draw shingle rows.
   * Returns the ridge height (first y above the roof).
   */
  gable(x0, z0, x1, z1, y0, axis, c, run = 1) {
    const w = axis === 'x' ? z1 - z0 : x1 - x0;
    let y = y0;
    for (let k = 0; 2 * k < w; k += run, y++) {
      if (axis === 'x') this.box(x0, y, z0 + k, x1, y + 1, z1 - k, c);
      else this.box(x0 + k, y, z0, x1 - k, y + 1, z1, c);
    }
    return y;
  }
  /** Mirror the -x half onto the +x half (x -> nx - 1 - x), only where the source is filled. */
  mirrorX() {
    const { nx, ny, nz } = this;
    for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx >> 1; x++) {
      const v = this.v[this.idx(x, y, z)];
      if (v) this.v[this.idx(nx - 1 - x, y, z)] = v;
    }
    return this;
  }
  /** Re-colour filled voxels: fn(x, y, z, current) => new index | null. */
  paint(fn) {
    const { nx, ny, nz, v } = this;
    for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
      const i = this.idx(x, y, z);
      if (!v[i]) continue;
      const c = fn(x, y, z, v[i]);
      if (c != null) v[i] = c;
    }
    return this;
  }
  /** True when the voxel is filled and at least one neighbour is empty or outside. */
  exposed(x, y, z) {
    if (!this.get(x, y, z)) return false;
    return !this.get(x + 1, y, z) || !this.get(x - 1, y, z) || !this.get(x, y + 1, z) ||
      !this.get(x, y - 1, z) || !this.get(x, y, z + 1) || !this.get(x, y, z - 1);
  }
}

// ---------------------------------------------------------------- build / rotate

const cache = new Map();

export function info(name) {
  const m = REGISTRY.get(name);
  if (!m) throw new Error('unknown model ' + name);
  return m;
}

/** Declared collision boxes (flat, block units, rot 0) whether or not the model is solid by default. */
export function boxesOf(name, variant = 0) {
  const m = info(name);
  return rawBoxes(m, (((variant | 0) % m.variants) + m.variants) % m.variants);
}

function rawBoxes(m, variant) {
  let bx = typeof m.boxes === 'function' ? m.boxes(variant) : m.boxes;
  if (!bx) bx = [[0, 0, 0, ...m.size]];
  return bx.flat();
}

export function build(name, opts = {}) {
  const m = info(name);
  const variant = (((opts.variant | 0) % m.variants) + m.variants) % m.variants;
  const seed = opts.seed | 0;
  const colors = opts.colors || null;
  const ckey = colors ? Object.keys(colors).sort().map((k) => k + colors[k]).join(',') : '';
  const key = name + '|' + variant + '|' + seed + '|' + ckey;
  const hit = cache.get(key);
  if (hit) return hit;

  const slots = { ...m.slots };
  if (colors) for (const k in colors) if (k in slots && colors[k]) slots[k] = String(colors[k]).toLowerCase();
  const nx = m.size[0] * m.res, ny = m.size[1] * m.res, nz = m.size[2] * m.res;
  const b = new Grid(nx, ny, nz);
  const P = new Palette(slots);
  const r = rng(seed * 7919 + variant * 104729 + 17);
  const ctx = {
    b, P, v: variant, seed, r, nx, ny, nz, res: m.res,
    h: (x, y, z, s = 0) => hash3(x, y, z, seed * 31 + s),
  };
  m.build(ctx);

  // compact the palette to the indices actually used
  const used = new Uint8Array(P.list.length);
  for (let i = 0; i < b.v.length; i++) used[b.v[i]] = 1;
  const remap = new Uint8Array(P.list.length);
  const palette = [null];
  for (let i = 1; i < P.list.length; i++) if (used[i]) { remap[i] = palette.length; palette.push(P.list[i]); }
  for (let i = 0; i < b.v.length; i++) if (b.v[i]) b.v[i] = remap[b.v[i]];

  const out = {
    name, res: m.res, nx, ny, nz, vox: b.v, palette,
    boxes: m.solid ? rawBoxes(m, variant) : [],
    variant,
  };
  Object.defineProperty(out, '_allBoxes', { value: rawBoxes(m, variant), enumerable: false });
  if (cache.size > 2000) cache.clear();
  cache.set(key, out);
  return out;
}

/** Rotate flat block-space boxes by rot quarter turns inside a footprint of bx by bz blocks. */
export function rotateBoxes(boxes, rot, bx, bz) {
  rot = ((rot % 4) + 4) % 4;
  const out = new Array(boxes.length);
  for (let i = 0; i < boxes.length; i += 6) {
    const [x0, y0, z0, x1, y1, z1] = boxes.slice(i, i + 6);
    let a, b, c, d;
    if (rot === 0) { a = x0; b = z0; c = x1; d = z1; }
    else if (rot === 1) { a = bz - z1; b = x0; c = bz - z0; d = x1; }
    else if (rot === 2) { a = bx - x1; b = bz - z1; c = bx - x0; d = bz - z0; }
    else { a = z0; b = bx - x1; c = z1; d = bx - x0; }
    out[i] = a; out[i + 1] = y0; out[i + 2] = b; out[i + 3] = c; out[i + 4] = y1; out[i + 5] = d;
  }
  return out;
}

const rotCache = new WeakMap();

/** Quarter turns about +Y; rot 1 maps model +x to world +z (and model +z to world -x). */
export function rotate(built, rot) {
  rot = ((rot % 4) + 4) % 4;
  if (rot === 0) return built;
  let per = rotCache.get(built);
  if (!per) { per = []; rotCache.set(built, per); }
  if (per[rot]) return per[rot];
  const { nx, ny, nz, vox } = built;
  const NX = rot & 1 ? nz : nx, NZ = rot & 1 ? nx : nz;
  const out = new Uint8Array(vox.length);
  for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
    const v = vox[x + z * nx + y * nx * nz];
    if (!v) continue;
    let X, Z;
    if (rot === 1) { X = nz - 1 - z; Z = x; }
    else if (rot === 2) { X = nx - 1 - x; Z = nz - 1 - z; }
    else { X = z; Z = nx - 1 - x; }
    out[X + Z * NX + y * NX * NZ] = v;
  }
  const bx = nx / built.res, bz = nz / built.res;
  const r = {
    name: built.name, res: built.res, nx: NX, ny, nz: NZ, vox: out, palette: built.palette,
    boxes: rotateBoxes(built.boxes, rot, bx, bz), variant: built.variant, rot,
  };
  Object.defineProperty(r, '_allBoxes', { value: rotateBoxes(built._allBoxes || built.boxes, rot, bx, bz), enumerable: false });
  per[rot] = r;
  return r;
}
