// HEADFIRST level generator. Pure ES module, no dependencies outside src/; runs in browser and Node.
// See docs/CONTRACT.md, docs/DEPTH.md and levels/SCHEMA.md.
import { SHAPE, SHAPE_NAMES, rotateShape } from './shapes.js';
import { moverReach, fxHazardBox } from './movers.js';
import {
  TAU, clamp, num, rangeParam, hashStr, makeRand, seedToInt, hash3, vnoise, fbm, cellPathDist,
  b64ToBytes, sampleMap, mirror01,
} from './levelgen-util.js';
import { buildFloor, genMovers, genFx, finishFx, planExit, TIERS, CORE_MIN, MOVER_KINDS, FX_KINDS, MAX_TIER, TIMED_RULES, WIND_RULES, WIND_STYLES, genWind, windAt, timedWindow, sizeScale, levelLimits } from './levelgen-depth.js';
export { MAX_TIER, TIMED_RULES, WIND_RULES, WIND_STYLES, windAt, timedWindow, sizeScale, levelLimits };
import { makeModelCtx, genDressing, MODEL_BUDGET, modelBudget, isModel } from './levelgen-models.js';
export { MODEL_BUDGET, modelBudget, isModel };
import { planTrials, buildPathPlanned, applyTrials, writeWarpSlabs, planCeiling, TRIAL_RULES } from './levelgen-trials.js';
export { TRIAL_RULES };
import { scenePool, sceneExit, classifyScene, buildSceneFloor, genWallArt, genVeils, VEIL_STYLES, VEIL_LIMITS, SCATTER_KINDS } from './levelgen-scene.js';
export { TIERS, MOVER_KINDS, FX_KINDS, VEIL_STYLES, VEIL_LIMITS, SCATTER_KINDS };

export const WATER = 255;
export { SHAPE, SHAPE_NAMES };

const IS_NODE = typeof process !== 'undefined' && !!(process.versions && process.versions.node) &&
  typeof window === 'undefined';

async function readJSON(path) {
  if (IS_NODE) {
    const fs = await import('node:fs/promises');
    const p = await import('node:path');
    const txt = await fs.readFile(p.resolve(process.cwd(), path), 'utf8');
    return JSON.parse(txt);
  }
  // the text is kept for the visit: the menu, the generator and the preloader all ask for the same recipes. Every
  // caller gets its own object.
  if (!texts.has(path)) {
    const p = fetch(path).then((res) => { if (!res.ok) throw new Error(`Failed to load ${path}: ${res.status}`); return res.text(); });
    texts.set(path, p); p.catch(() => texts.delete(path));
  }
  return JSON.parse(await texts.get(path));
}
const texts = new Map();

function joinBase(base, file) {
  if (!base) return file;
  return base.endsWith('/') ? base + file : base + '/' + file;
}

export async function loadManifest(base = 'levels/') {
  return readJSON(joinBase(base, 'manifest.json'));
}

// '01-10' as 'january 10', and whether a seasonal stage is on right now
export const dayName = (md) => { const [m, d] = String(md).split('-').map(Number); return `${['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'][m - 1]} ${d}`; };
export const inSeason = (b, now = new Date()) => bonusStages({ bonus: [b] }, now).length > 0;

/**
 * Seasonal stages outside the ladder (manifest.bonus: { id, from: 'MM-DD', to: 'MM-DD', tag }), those in season on `now`.
 * `to` may lie in the next year (12-01 to 01-10). `also`: an id to include whatever the date (a direct link).
 */
export function bonusStages(man, now = new Date(), also = '') {
  const d = `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return ((man && man.bonus) || []).filter((b) => b && b.id && (b.id === also || (b.from <= b.to ? d >= b.from && d <= b.to : d >= b.from || d <= b.to)));
}

export async function loadRecipe(id, base = 'levels/') {
  return readJSON(joinBase(base, `${id}.json`));
}

/**
 * Art-driven relief maps (docs/DEPTH.md section 5): fetches <base><id>/relief.json and decodes it to
 * { size, wall, blocks, floor } (Uint8Array(size*size) each, row 0 = image top). Returns null, silently,
 * when the file is missing or malformed.
 */
export async function loadRelief(id, base = 'assets/levels/', depth = 0) {
  // a remix stage (levels/<id>.json with `reliefFrom`, or `remix.art.floor`) reuses its source level's relief.
  // Ask the recipe first, so a remix never requests a relief file of its own that does not exist (a 404 per load).
  let r = null;
  try { r = await loadRecipe(id); } catch { r = null; }
  const src = r && (typeof r.reliefFrom === 'string' ? r.reliefFrom
    : r.remix && r.remix.art && typeof r.remix.art.floor === 'string' ? r.remix.art.floor.split('/')[0] : null);
  if (src && src !== id && depth <= 1) return loadRelief(src, base, depth + 1);
  return loadReliefFile(id, base);
}
async function loadReliefFile(id, base) {
  let j;
  try {
    if (IS_NODE) {
      const fs = await import('node:fs/promises');
      const p = await import('node:path');
      j = JSON.parse(await fs.readFile(p.resolve(process.cwd(), joinBase(base, `${id}/relief.json`)), 'utf8'));
    } else {
      j = await readJSON(joinBase(base, `${id}/relief.json`));
    }
  } catch { return null; }
  return decodeRelief(j);
}
export function decodeRelief(j) {
  if (!j || typeof j !== 'object') return null;
  const size = Math.round(num(j.size, 0));
  if (size < 2 || size > 1024) return null;
  const out = { size };
  let any = false;
  for (const k of ['wall', 'blocks', 'floor']) {
    if (typeof j[k] !== 'string') continue;
    try { const b = b64ToBytes(j[k]); if (b.length === size * size) { out[k] = b; any = true; } } catch { /* skip */ }
  }
  // v2: colour maps (size * size * 3 bytes, sRGB, row 0 = image top)
  for (const k of ['wallRGB', 'floorRGB']) {
    if (typeof j[k] !== 'string') continue;
    try { const b = b64ToBytes(j[k]); if (b.length === size * size * 3) { out[k] = b; any = true; } } catch { /* skip */ }
  }
  // the sculpted floor (DEPTH.md 37): heights over the floor plane, 0..255 = lo..hi blocks, row 0 = image top
  const q = j.sculpt;
  if (q && typeof q.h === 'string' && Number.isFinite(q.lo) && Number.isFinite(q.hi)) {
    try { const b = b64ToBytes(q.h); if (b.length === q.size * q.size) out.sculpt = { size: q.size, lo: q.lo, hi: q.hi, h: b }; } catch { /* skip */ }
  }
  return any ? out : null;
}

// ---------------------------------------------------------------- constants
// DEPTH.md 27: layer counts are written for a 28 x 360 x 28 shaft and scale with the size. Default count per
// generator (when the layer gives none) and how it scales: h = length, w = length x width (wall-hugging), a = length x
// floor area (space-filling). At the base size nothing changes.
const LAYER_COUNT = { rings: [5, 'h'], beams: [12, 'w'], blobs: [8, 'a'], pillars: [10, 'a'], shelves: [10, 'w'], grid: [4, 'h'],
  props: [4, 'w'], plates: [3, 'h'], steps: [1, 'h'], fx: [4, 'h'], dressing: [6, 'w'], wind: [1, 'h'], veil: [1, 'h'] };
function scaleLayer(L, S, T) {
  if (S.sH === 1 && S.sW === 1 && S.sA === 1) return L;
  const gen = L && L.gen;
  let def, how;
  if (gen === 'movers') { def = L.timed === true ? 1 : T.movers || 2; how = 'h'; } else if (LAYER_COUNT[gen]) [def, how] = LAYER_COUNT[gen]; else return L;
  const k = how === 'h' ? S.sH : how === 'w' ? S.sH * S.sW : S.sH * S.sA;
  return { ...L, count: Math.max(1, Math.round(num(L.count, def) * k)) };
}

const TOP_CLEAR = 12;       // blocks below spawn kept completely clear
const BOTTOM_CLEAR = 10;    // blocks above pool kept free of layer output (the floor stage then builds terrain there)

// ---------------------------------------------------------------- safe path
// P = { maxDrift, segMin, segExtra, reach: [lo, hi] } (difficulty-driven, see TIERS)
function buildPath(H, W, D, clear, pool, rand, P) {
  const MAX_DRIFT = P.maxDrift;
  const path = new Float32Array(H * 2);
  const m = clear + 0.6;
  const loX = m, hiX = W - m, loZ = m, hiZ = D - m;
  const spawnY = H - 2;
  const topY = spawnY - TOP_CLEAR - 1;   // path is constant above this
  const botY = BOTTOM_CLEAR + 1;         // path is constant (pool centre) below this
  let cx = pool.cx, cz = pool.cz, y = botY;
  for (let iy = 0; iy <= botY && iy < H; iy++) { path[iy * 2] = cx; path[iy * 2 + 1] = cz; }
  const slopeK = Math.PI / 2; // cosine interpolation max slope factor
  while (y < topY) {
    // choose a target far-ish from current point
    let best = null, bestScore = -1;
    for (let k = 0; k < 8; k++) {
      const tx = rand.range(loX, hiX), tz = rand.range(loZ, hiZ);
      const d = Math.hypot(tx - cx, tz - cz);
      const score = Math.min(d, rand.range(P.reach[0], P.reach[1])) + rand() * 2;
      if (score > bestScore) { bestScore = score; best = [tx, tz, d]; }
    }
    let [tx, tz, d] = best;
    let L = Math.max(P.segMin, Math.ceil(d * slopeK / MAX_DRIFT) + rand.int(0, P.segExtra));
    const remaining = topY - y;
    if (L > remaining) {
      L = remaining;
      const allowed = L * MAX_DRIFT / slopeK;
      if (d > allowed && d > 0) { tx = cx + (tx - cx) * allowed / d; tz = cz + (tz - cz) * allowed / d; }
    }
    for (let j = 1; j <= L; j++) {
      const t = j / L, s = (1 - Math.cos(Math.PI * t)) / 2;
      const iy = y + j;
      path[iy * 2] = cx + (tx - cx) * s;
      path[iy * 2 + 1] = cz + (tz - cz) * s;
    }
    cx = tx; cz = tz; y += L;
  }
  for (let iy = topY; iy < H; iy++) { path[iy * 2] = cx; path[iy * 2 + 1] = cz; }
  return { path, spawn: { x: cx, y: spawnY, z: cz }, topY, botY };
}

// ---------------------------------------------------------------- generators
// ctx: { W, H, D, vox, set(ix,iy,iz,m), get, y0, y1, mats, rand, path, N }

function genSpiral(L, c) {
  const { W, D, y0, y1, mats, rand, set } = c;
  const arms = Math.max(1, Math.round(num(L.arms, 2)));
  const pitch = Math.max(4, num(L.pitch, 24));
  const width = Math.max(1, num(L.width, 8));
  const thick = Math.max(1, Math.round(num(L.thickness, 2)));
  const inner = Math.max(0, num(L.inner, 3));
  const steps = Math.max(4, Math.round(num(L.steps, 16)));
  const gaps = clamp(num(L.gaps, 0.15), 0, 0.9);
  const cx = W / 2, cz = D / 2;
  const outer = inner + width;
  const stepAng = TAU / steps;
  const phase0 = rand() * TAU;
  const dir = rand() < 0.5 ? 1 : -1;
  // precompute angle/radius per column
  const ang = new Float32Array(W * D), rad = new Float32Array(W * D);
  for (let iz = 0; iz < D; iz++) for (let ix = 0; ix < W; ix++) {
    const dx = ix + 0.5 - cx, dz = iz + 0.5 - cz;
    rad[ix + iz * W] = Math.hypot(dx, dz);
    let a = Math.atan2(dz, dx); if (a < 0) a += TAU;
    ang[ix + iz * W] = a;
  }
  const rise = pitch / steps;
  for (let a = 0; a < arms; a++) {
    for (let k = 0; ; k++) {
      const yk = Math.floor(y1 - 1 - k * rise);
      if (yk - thick + 1 < y0) break;
      if (rand() < gaps) continue;
      let start = (phase0 + a * TAU / arms + dir * k * stepAng) % TAU; if (start < 0) start += TAU;
      const span = stepAng * 1.08;
      for (let iz = 0; iz < D; iz++) for (let ix = 0; ix < W; ix++) {
        const ci = ix + iz * W, r = rad[ci];
        if (r < inner || r > outer) continue;
        let da = ang[ci] - start; if (da < 0) da += TAU;
        if (da > span) continue;
        // colour cycles with absolute angle -> rainbow wheel from above
        const m = mats[Math.floor(ang[ci] / TAU * mats.length) % mats.length];
        for (let t = 0; t < thick; t++) set(ix, yk - t, iz, m);
      }
    }
  }
}

function genRings(L, c) {
  const { W, D, y0, y1, mats, rand, set } = c;
  const count = Math.max(1, Math.round(num(L.count, 5)));
  const hole = Math.max(1, num(L.hole, 5));
  const thick = Math.max(1, Math.round(num(L.thickness, 1)));
  const span = y1 - y0;
  for (let i = 0; i < count; i++) {
    const iy = Math.floor(y0 + (i + 0.5) * span / count);
    const hx = rand.range(Math.min(hole + 1, W / 2), Math.max(W - hole - 1, W / 2));
    const hz = rand.range(Math.min(hole + 1, D / 2), Math.max(D - hole - 1, D / 2));
    const off = rand.int(0, mats.length - 1);
    for (let iz = 0; iz < D; iz++) for (let ix = 0; ix < W; ix++) {
      const d = Math.hypot(ix + 0.5 - hx, iz + 0.5 - hz);
      if (d < hole) continue;
      const m = mats[(Math.floor((d - hole) / 2) + off) % mats.length]; // target-like bands
      for (let t = 0; t < thick; t++) set(ix, iy - t, iz, m);
    }
  }
}

function genBeams(L, c) {
  if (L.string > 0) return genStrings(L, c);
  const { W, D, y0, y1, mats, rand, set } = c;
  const count = Math.max(1, Math.round(num(L.count, 12)));
  const thick = Math.max(1, Math.round(num(L.thickness, 2)));
  const posts = L.posts !== false;
  const lantern = typeof L.lantern === 'number' ? L.lantern : 0;
  const lanternChance = clamp(num(L.lanternChance, 0.5), 0, 1);
  for (let i = 0; i < count; i++) {
    const iy = rand.int(y0 + thick, y1 - 1);
    const alongX = rand() < 0.5;
    const len = alongX ? W : D, across = alongX ? D : W;
    const off = rand.int(1, across - thick - 1);
    const m = rand.pick(mats);
    const put = (a, b, y, mm) => (alongX ? set(a, y, b, mm) : set(b, y, a, mm));
    for (let a = 0; a < len; a++) for (let t = 0; t < thick; t++) for (let v = 0; v < thick; v++) put(a, off + t, iy - v, m);
    if (posts && rand() < 0.45) {
      const plen = rand.int(6, 16);
      for (const a of [1, len - 2]) for (let y = iy - thick; y > Math.max(y0, iy - thick - plen); y--) put(a, off, y, m);
    }
    if (lantern && rand() < lanternChance) {
      const a = rand.int(3, len - 4);
      put(a, off, iy - thick, lantern);
    }
  }
}

// beams with `string`: a thin line from wall to wall (mats[0]) with lanterns hung under it, one every `string` blocks (the
// other mats, in turn): 2 x 2 x 2 of light in a solid hanger and a solid base of the line's material. Cells the clouds or
// an earlier layer already fill stay as they are, and no lantern hangs where the safe path would cut it.
// `style: 'fairy'`: Christmas lights instead: the wire sags, runs at any angle, and carries a single bright bulb every
// `string` blocks. A wire that the safe path would cut in two is not hung there at all.
function genFairy(L, c) {
  const { W, D, y0, y1, mats, rand, set, get, path, clear } = c;
  const count = Math.max(1, Math.round(num(L.count, 12))), gap = Math.max(2, Math.round(L.string)), lit = mats.length > 1 ? mats.slice(1) : mats;
  const [smin, smax] = rangeParam(L.sag, 2, 5);
  for (let i = 0; i < count; i++) for (let t = 0; t < 12; t++) {
    const alongX = rand() < 0.5, len = alongX ? W : D, across = alongX ? D : W, sag = rand.range(smin, smax);
    const a = rand.range(1, across - 2), b = clamp(a + rand.range(-9, 9), 1, across - 2), yA = rand.range(y0 + sag + 1, y1 - 1), yB = clamp(yA + rand.range(-3, 3), y0 + sag + 1, y1 - 1);
    const cells = []; let near = Infinity, py = null, pb = null;
    for (let k = 0; k < len; k++) {
      const u = k / (len - 1), q = Math.floor(a + (b - a) * u), y = Math.round(yA + (yB - yA) * u - 4 * sag * u * (1 - u));
      const x = alongX ? k : q, z = alongX ? q : k; near = Math.min(near, Math.hypot(x + 0.5 - path[y * 2], z + 0.5 - path[y * 2 + 1]));
      if (py != null) for (let s = Math.min(py, y); s <= Math.max(py, y); s++) if (s !== y) cells.push([x, s, z, SHAPE.POST]);     // steps stay joined
      if (pb != null && pb !== q) cells.push([alongX ? k : pb, y, alongX ? pb : k, alongX ? SHAPE.BAR_X : SHAPE.BAR_Z]);
      const bulb = k % gap === 1 && k > 1 && k < len - 2;      // threaded on the wire, so they are seen from above
      cells.push(bulb ? [x, y, z, 0, lit[(Math.floor(k / gap) + i) % lit.length]] : [x, y, z, alongX ? SHAPE.BAR_X : SHAPE.BAR_Z]); py = y; pb = q;
    }
    if (near < clear + 1.2 || near > num(L.near, 7)) continue;
    for (const [x, y, z, sh, m] of cells) if (y > 1 && !get(x, y, z)) set(x, y, z, m || mats[0], sh);
    break;
  }
}
function genStrings(L, c) {
  if (L.style === 'fairy') return genFairy(L, c);
  const { W, D, y0, y1, mats, rand, set, get, path, clear } = c;
  const count = Math.max(1, Math.round(num(L.count, 12))), gap = Math.max(4, Math.round(L.string));
  const lit = mats.length > 1 ? mats.slice(1) : mats;
  for (let i = 0; i < count; i++) {
    const iy = rand.int(y0 + 5, y1 - 1), alongX = rand() < 0.5, len = alongX ? W : D;
    const off = rand.int(2, (alongX ? D : W) - 4), from = rand.int(2, gap), hue = rand.int(0, lit.length - 1);
    const put = (a, b, y, m, sh) => { const x = alongX ? a : b, z = alongX ? b : a; if (!get(x, y, z)) set(x, y, z, m, sh); };
    for (let a = 0; a < len; a++) put(a, off, iy, mats[0], alongX ? SHAPE.BAR_X : SHAPE.BAR_Z);
    for (let a = from, k = hue; a < len - 2; a += gap, k++) {
      const x = alongX ? a + 1 : off + 1, z = alongX ? off + 1 : a + 1;      // the middle of the lantern
      let near = Infinity; for (let y = iy - 4; y <= iy; y++) near = Math.min(near, Math.hypot(x - path[y * 2], z - path[y * 2 + 1]));
      if (near < clear + 1.5) continue;
      for (let p = 0; p < 2; p++) {
        put(a + p, off, iy - 1, mats[0], 0);
        for (let q = 0; q < 2; q++) { for (const y of [iy - 2, iy - 3]) put(a + p, off + q, y, lit[k % lit.length], 0); put(a + p, off + q, iy - 4, mats[0], SHAPE.SLAB_HI); }
      }
    }
  }
}

function fillEllipsoid(c, cx, cy, cz, rx, ry, rz, fn) {
  const { set } = c;
  const x0 = Math.floor(cx - rx), x1 = Math.ceil(cx + rx);
  const y0 = Math.floor(cy - ry), y1 = Math.ceil(cy + ry);
  const z0 = Math.floor(cz - rz), z1 = Math.ceil(cz + rz);
  for (let iy = y0; iy <= y1; iy++) for (let iz = z0; iz <= z1; iz++) for (let ix = x0; ix <= x1; ix++) {
    const dx = (ix + 0.5 - cx) / rx, dy = (iy + 0.5 - cy) / ry, dz = (iz + 0.5 - cz) / rz;
    const q = dx * dx + dy * dy + dz * dz;
    if (q > 1) continue;
    const m = fn(dx, dy, dz, q, ix, iy, iz);
    if (m) set(ix, iy, iz, m);
  }
}

function genBlobs(L, c) {
  const { W, D, y0, y1, mats, rand, set } = c;
  const count = Math.max(1, Math.round(num(L.count, 8)));
  const [rmin, rmax] = rangeParam(L.radius, 2.5, 5);
  const squash = num(L.squash, 1);
  const style = L.style || 'sphere';
  const M = (i) => mats[Math.min(i, mats.length - 1)];
  for (let i = 0; i < count; i++) {
    const r = rand.range(rmin, rmax);
    const ry = Math.max(1, r * squash);
    const cx = rand.range(1, W - 1), cz = rand.range(1, D - 1);
    const cy = rand.range(y0 + ry + (style === 'balloon' ? r + 4 : 0), Math.max(y0 + ry + 1, y1 - ry));
    if (style === 'balloon') {
      // striped envelope from two colours (random pair), basket = last mat
      const env = mats.length > 1 ? mats.slice(0, Math.max(1, mats.length - 1)) : mats;
      const a = rand.pick(env), b = rand.pick(env);
      const stripes = rand.int(3, 5);
      const rot = rand() * TAU;
      fillEllipsoid(c, cx, cy, cz, r, ry, r, (dx, dy, dz) => {
        const an = Math.atan2(dz, dx) + rot;
        return (Math.floor(((an / TAU) + 1) * stripes * 2) % 2) ? a : b;
      });
      const basket = mats[mats.length - 1];
      const by = Math.floor(cy - ry - 3);
      const bx = Math.floor(cx), bz = Math.floor(cz);
      for (let y = by + 1; y < Math.floor(cy - ry + 1); y++) { set(bx - 1, y, bz - 1, basket); set(bx + 1, y, bz + 1, basket); }
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) { set(bx + dx, by, bz + dz, basket); set(bx + dx, by - 1, bz + dz, basket); }
    } else if (style === 'eye') {
      // sclera mats[0], iris mats[1], pupil mats[2]; looks up (towards falling players) or sideways
      const dirs = [[0, 1, 0], [0, 1, 0], [1, 0.3, 0], [-1, 0.3, 0], [0, 0.3, 1], [0, 0.3, -1]];
      let [ex, ey, ez] = rand.pick(dirs); const n = Math.hypot(ex, ey, ez); ex /= n; ey /= n; ez /= n;
      fillEllipsoid(c, cx, cy, cz, r, ry, r, (dx, dy, dz, q) => {
        const l = Math.sqrt(q) || 1;
        const dot = (dx * ex + dy * ey + dz * ez) / l;
        if (q > 0.45 && dot > 0.93) return M(2);
        if (q > 0.45 && dot > 0.8) return M(1);
        return M(0);
      });
    } else if (style === 'cloud') {
      const puffs = rand.int(3, 6);
      const top = mats[0], under = M(1);
      for (let p = 0; p < puffs; p++) {
        const pr = r * rand.range(0.55, 1);
        const px = cx + rand.range(-r, r), pz = cz + rand.range(-r, r), py = cy + rand.range(-0.3, 0.3) * ry;
        fillEllipsoid(c, px, py, pz, pr, Math.max(1, pr * squash), pr, (dx, dy) => (dy < -0.35 ? under : top));
      }
    } else {
      const m = rand.pick(mats);
      const stripe = mats.length > 1 && rand() < 0.4 ? rand.pick(mats) : 0;
      fillEllipsoid(c, cx, cy, cz, r, ry, r, (dx, dy) => (stripe && Math.abs(dy) < 0.2 ? stripe : m));
    }
  }
}

function genPillars(L, c) {
  const { W, D, y0, y1, mats, rand, set } = c;
  const count = Math.max(1, Math.round(num(L.count, 10)));
  const [rmin, rmax] = rangeParam(L.radius, 1, 2);
  const [lmin, lmax] = rangeParam(L.length, 8, 30);
  const anchor = L.anchor || 'any';
  const shape = L.shape || 'column';
  const shapes = ['column', 'stalactite', 'stalagmite', 'crystal', 'coral'];
  for (let i = 0; i < count; i++) {
    const r = rand.range(rmin, rmax);
    const len = Math.max(2, Math.round(rand.range(lmin, lmax)));
    const sh = shape === 'mixed' ? rand.pick(shapes) : shape, sh0 = sh;
    let cx, cz;
    const an = anchor === 'any' ? (rand() < 0.5 ? 'wall' : 'free') : anchor;
    if (an === 'wall') {
      const side = rand.int(0, 3), t = rand();
      cx = side === 0 ? r * 0.6 : side === 1 ? W - r * 0.6 : t * W;
      cz = side === 2 ? r * 0.6 : side === 3 ? D - r * 0.6 : t * D;
      if (side < 2) cz = t * D; else cx = t * W;
    } else { cx = rand.range(r, W - r); cz = rand.range(r, D - r); }
    const top = rand.int(Math.min(y1 - 1, y0 + len), y1 - 1);
    const bot = Math.max(y0, top - len + 1);
    const m = rand.pick(mats);
    const tip = mats.length > 1 ? mats[(mats.indexOf(m) + 1) % mats.length] : m;
    const H = top - bot + 1;
    const disc = (y, rr, mm, ox = cx, oz = cz, sh = 0) => {
      const R = Math.max(0.5, rr);
      for (let iz = Math.floor(oz - R); iz <= Math.ceil(oz + R); iz++)
        for (let ix = Math.floor(ox - R); ix <= Math.ceil(ox + R); ix++)
          if (Math.hypot(ix + 0.5 - ox, iz + 0.5 - oz) <= R + 0.15) set(ix, y, iz, mm, sh);
    };
    for (let y = bot; y <= top; y++) {
      const t = (y - bot) / Math.max(1, H - 1); // 0 at bottom, 1 at top
      let rr = r, mm = m;
      if (sh === 'stalactite') { rr = r * (0.25 + 0.75 * t); if (t < 0.15) mm = tip; }
      else if (sh === 'stalagmite') { rr = r * (1 - 0.75 * t); if (t > 0.85) mm = tip; }
      else if (sh === 'crystal') { rr = r * (1 - Math.abs(2 * t - 1)) + 0.4; mm = (Math.abs(2 * t - 1) > 0.7) ? tip : m; }
      // pointed tips: the last layer of a stalactite / stalagmite / crystal is a taper shape
      let tipSh = 0;
      if (y === bot && (sh0 === 'stalactite' || sh0 === 'crystal')) tipSh = SHAPE.SPIKE_DN;
      else if (y === top && (sh0 === 'stalagmite' || sh0 === 'crystal')) tipSh = SHAPE.SPIKE_UP;
      disc(y, rr, mm, cx, cz, tipSh);
    }
    if (sh === 'coral') {
      const branches = rand.int(2, 4);
      for (let b = 0; b < branches; b++) {
        const a = rand() * TAU, sy = rand.int(bot, Math.max(bot, top - 3));
        const blen = rand.int(3, 7);
        for (let s = 1; s <= blen; s++) disc(sy + s, Math.max(0.5, r * 0.5), s === blen ? tip : m, cx + Math.cos(a) * s * 0.8, cz + Math.sin(a) * s * 0.8);
      }
      disc(top + 1, r * 0.6, tip);
    }
  }
}

function genShelves(L, c) {
  const { W, D, y0, y1, mats, rand, set } = c;
  const count = Math.max(1, Math.round(num(L.count, 10)));
  const [dmin, dmax] = rangeParam(L.depth, 3, 7);
  const [wmin, wmax] = rangeParam(L.width, 4, 10);
  const thick = Math.max(1, Math.round(num(L.thickness, 1)));
  const brackets = L.brackets !== false;
  for (let i = 0; i < count; i++) {
    const side = rand.int(0, 3);
    const depth = Math.round(rand.range(dmin, dmax));
    const width = Math.round(rand.range(wmin, wmax));
    const along = side < 2 ? D : W;
    const start = rand.int(0, Math.max(0, along - width));
    const iy = rand.int(y0 + thick + 2, y1 - 1);
    const m = rand.pick(mats);
    const put = (d, a, y) => {
      if (side === 0) set(d, y, a, m); else if (side === 1) set(W - 1 - d, y, a, m);
      else if (side === 2) set(a, y, d, m); else set(a, y, D - 1 - d, m);
    };
    for (let d = 0; d < depth; d++) for (let a = start; a < start + width; a++) for (let t = 0; t < thick; t++) put(d, a, iy - t);
    if (brackets) for (const a of [start, start + width - 1]) for (let d = 0; d < depth - 1; d++) put(d, a, iy - thick - (depth - 2 - d));
  }
}

function genGrid(L, c) {
  const { W, D, y0, y1, mats, rand, set } = c;
  const count = Math.max(1, Math.round(num(L.count, 4)));
  const cell = Math.max(2, Math.round(num(L.cell, 4)));
  const fill = clamp(num(L.fill, 0.4), 0, 0.95);
  const span = y1 - y0;
  for (let i = 0; i < count; i++) {
    const iy = Math.floor(y0 + (i + 0.5) * span / count);
    const m = rand.pick(mats);
    const pm = mats.length > 1 ? rand.pick(mats) : m;
    const ox = rand.int(0, cell - 1), oz = rand.int(0, cell - 1);
    const nCx = Math.ceil((W + cell) / cell), nCz = Math.ceil((D + cell) / cell);
    const filled = new Uint8Array(nCx * nCz);
    for (let k = 0; k < filled.length; k++) filled[k] = rand() < fill ? 1 : 0;
    for (let iz = 0; iz < D; iz++) for (let ix = 0; ix < W; ix++) {
      const gx = ix + ox, gz = iz + oz;
      const bar = gx % cell === 0 || gz % cell === 0;
      if (bar) set(ix, iy, iz, m);
      else if (filled[Math.floor(gx / cell) + Math.floor(gz / cell) * nCx]) set(ix, iy, iz, pm);
    }
  }
}

function genFunnel(L, c) {
  const { W, D, y0, y1, mats, set, path } = c;
  const throat = Math.max(3, num(L.throat, 6));
  const rmax = Math.hypot(W, D) / 2 + 1;
  const band = Math.max(1, Math.round(num(L.band, 3)));
  const span = Math.max(1, y1 - y0);
  for (let iy = y0; iy < y1; iy++) {
    const t = (iy - y0) / span;
    const R = throat + (rmax - throat) * Math.pow(Math.abs(2 * t - 1), 1.4);
    // follow the safe path so the throat is the route (clamped inside the shaft)
    const cx = clamp(path[iy * 2], 2, W - 2), cz = clamp(path[iy * 2 + 1], 2, D - 2);
    const m = mats[Math.floor(iy / band) % mats.length];
    for (let iz = 0; iz < D; iz++) for (let ix = 0; ix < W; ix++)
      if (Math.hypot(ix + 0.5 - cx, iz + 0.5 - cz) > R) set(ix, iy, iz, m);
  }
}

function genDebris(L, c) {
  const { W, D, y0, y1, mats, rand, set } = c;
  const density = clamp(num(L.density, 0.004), 0, 0.1);
  const [cmin, cmax] = rangeParam(L.cluster, 1, 3);
  const n = Math.round(W * D * (y1 - y0) * density);
  for (let i = 0; i < n; i++) {
    const x = rand.int(0, W - 1), y = rand.int(y0, y1 - 1), z = rand.int(0, D - 1);
    const m = rand.pick(mats);
    const sz = Math.round(rand.range(cmin, cmax));
    set(x, y, z, m);
    for (let k = 1; k < sz; k++) {
      const ax = rand.int(0, 2);
      set(x + (ax === 0 ? rand.int(-1, 1) : 0), y + (ax === 1 ? rand.int(-1, 1) : 0), z + (ax === 2 ? rand.int(-1, 1) : 0), m);
    }
  }
}

// ================================================================ SCENES: set pieces + wall relief
// Stamps are small parametric voxel models written in LOCAL coordinates (y up). Conventions:
//   free props: origin roughly at the visual centre;
//   wall props: the back of the model is its minimum local z (placement puts that face on the wall);
//   span props: built along local x from 0 to C.len-1 (wall to wall), width along +z.
// Placement rotates by 0/90/180/270 deg about y and translates; voxels outside the shaft are dropped.

function makePen(mats, rand, s, opts) {
  const xs = [], ys = [], zs = [], ms = [], ss = [], fxs = [];
  const M = (i) => mats[i % mats.length];
  // put(x, y, z, material, shape = cube). Later puts win (the last write of a cell is what gets stamped).
  const put = (x, y, z, m, sh = 0) => {
    if (!m) return;
    xs.push(Math.round(x)); ys.push(Math.round(y)); zs.push(Math.round(z)); ms.push(m); ss.push(sh | 0);
  };
  const box = (x0, y0, z0, x1, y1, z1, m, sh = 0) => {
    for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++)
      for (let z = Math.min(z0, z1); z <= Math.max(z0, z1); z++)
        for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) put(x, y, z, m, sh);
  };
  // vertical run of one shape (chains, ropes, posts); tip = optional shape for the lowest cell
  const vline = (x, ya, yb, z, m, sh = SHAPE.POST, tip = -1) => {
    const lo = Math.round(Math.min(ya, yb)), hi = Math.round(Math.max(ya, yb));
    for (let y = lo; y <= hi; y++) put(x, y, z, m, y === lo && tip >= 0 ? tip : sh);
  };
  // effect anchored at the base centre of local cell (x, y, z): e.g. a fire sitting on top of the cell below
  const addFx = (x, y, z, f) => fxs.push({ x: Math.round(x), y: Math.round(y), z: Math.round(z), f });
  const ball = (cx, cy, cz, r, m) => {
    const R = Math.ceil(r), bx = Math.round(cx), by = Math.round(cy), bz = Math.round(cz), rr = r * r + 0.3;
    for (let dy = -R; dy <= R; dy++) for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++)
      if (dx * dx + dy * dy + dz * dz <= rr) put(bx + dx, by + dy, bz + dz, m);
  };
  const line = (x0, y0, z0, x1, y1, z1, m, r = 0) => {
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0)) * 1.25));
    for (let i = 0; i <= n; i++) {
      const t = i / n, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t, z = z0 + (z1 - z0) * t;
      if (r > 0.5) ball(x, y, z, r, m); else put(x, y, z, m);
    }
  };
  // ellipsoid; m = material or fn(dx,dy,dz,q,ix,iy,iz) -> material|0 (dx.. normalised to radius)
  const ell = (cx, cy, cz, rx, ry, rz, m) => {
    for (let iy = Math.floor(cy - ry); iy <= Math.ceil(cy + ry); iy++)
      for (let iz = Math.floor(cz - rz); iz <= Math.ceil(cz + rz); iz++)
        for (let ix = Math.floor(cx - rx); ix <= Math.ceil(cx + rx); ix++) {
          const dx = (ix - cx) / rx, dy = (iy - cy) / ry, dz = (iz - cz) / rz, q = dx * dx + dy * dy + dz * dz;
          if (q > 1) continue;
          put(ix, iy, iz, typeof m === 'function' ? m(dx, dy, dz, q, ix, iy, iz) : m);
        }
  };
  const disc = (cx, y, cz, r, m) => {
    const R = Math.ceil(r);
    for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++)
      if (Math.hypot(dx + Math.round(cx) - cx, dz + Math.round(cz) - cz) <= r + 0.15) put(Math.round(cx) + dx, y, Math.round(cz) + dz, typeof m === 'function' ? m(dx, dz) : m);
  };
  const S = (v) => Math.max(1, Math.round(v * s));
  return { xs, ys, zs, ms, ss, fxs, M, put, box, vline, addFx, ball, line, ell, disc, S, s, r: rand, mats, SH: SHAPE, ...opts };
}

const norm3 = (x, y, z) => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };

// PROPS[kind] = { theme, anchors (first = default), slots (mats roles), desc, fn(C) }
const PROPS = {};
function defProp(kind, theme, anchors, slots, desc, fn, extra = {}) { PROPS[kind] = { kind, theme, anchors, slots, desc, fn, ...extra }; }

// ---------------- mine
defProp('minecart', 'mine', ['span'], ['timber stringers + trusses', 'sleepers', 'iron rails + wheels', 'cart body', 'ore load'],
  'rail bridge spanning the shaft wall to wall with 1-2 ore-filled minecarts and diagonal end trusses', (C) => {
    const { put, box, line, M, r, len: L } = C;
    const T = M(0), Sl = M(1), I = M(2), B = M(3), O = M(4);
    for (let x = 0; x < L; x++) {
      put(x, 0, 0, T); put(x, 0, 3, T);
      if (x % 2 === 0) { put(x, 0, 1, Sl); put(x, 0, 2, Sl); }
      put(x, 1, 1, I); put(x, 1, 2, I);
    }
    for (const z of [0, 3]) { line(0, -6, z, 5, -1, z, T); line(L - 1, -6, z, L - 6, -1, z, T); }
    const cl = Math.max(4, C.S(5));
    const carts = r() < 0.45 ? 2 : 1;
    for (let k = 0; k < carts; k++) {
      const cx = k === 0 ? r.int(3, Math.floor(L / 2) - cl) : r.int(Math.ceil(L / 2), L - 4 - cl);
      box(cx, 2, 0, cx + cl - 1, 2, 3, B);
      for (let y = 3; y <= 4; y++) for (let x = cx; x < cx + cl; x++) for (let z = 0; z <= 3; z++)
        if (x === cx || x === cx + cl - 1 || z === 0 || z === 3) put(x, y, z, B);
      box(cx + 1, 3, 1, cx + cl - 2, 4, 2, O);
      put(cx + (cl >> 1), 5, 1, O); put(cx + (cl >> 1), 5, 2, O);
      for (const x of [cx + 1, cx + cl - 2]) { put(x, 1, 0, I); put(x, 1, 3, I); }
    }
  });

defProp('lantern', 'mine', ['wall', 'free'], ['glow (emissive)', 'iron frame + chain', 'timber wall bracket'],
  'caged lantern hanging on a chain from a wall bracket (free: from a long chain)', (C) => {
    const { put, box, line, M, r } = C;
    const G = M(0), I = M(1), T = M(2);
    const big = C.s >= 1.1, hw = big ? 2 : 1, bh = big ? 5 : 4;
    const ch = C.wall ? r.int(3, 7) : r.int(8, 15);
    const arm = C.wall ? hw + 2 : 0;
    const top = bh + 1 + ch;
    const S = C.SH;
    if (C.wall) {
      box(-1, top - 2, 0, 1, top + 1, 0, T);
      for (let z = 1; z <= arm; z++) put(0, top, z, T, S.BAR_Z);
      line(0, top - 3, 0, 0, top - 1, arm - 1, T);
    } else box(-1, top, -1, 1, top, 1, I, S.SLAB_HI);
    C.vline(0, bh, top - 1, arm, I, S.POST);
    for (let y = 0; y < bh; y++) for (let x = -hw; x <= hw; x++) for (let z = -hw; z <= hw; z++) {
      const corner = (Math.abs(x) === hw) + (Math.abs(z) === hw) >= 2;
      if (y === 0) put(x, y, arm + z, I, S.SLAB_HI);
      else if (y === bh - 1) put(x, y, arm + z, I, corner ? S.SLAB_LO : S.SLAB_LO);
      else put(x, y, arm + z, corner ? I : G, corner ? S.POST : 0);
    }
    put(0, -1, arm, I, S.SPIKE_DN);
    C.addFx(0, 1, arm, { kind: 'glow', size: [6], color: C.colorOf(G) });
  });

defProp('winch', 'mine', ['wall', 'free'], ['timber frame', 'rope', 'iron drum + bucket', 'ore in bucket'],
  'wall crane: twin timber posts, a jib arm, rope drum, and an ore bucket hanging from the jib tip', (C) => {
    const { put, box, line, M, r } = C;
    const T = M(0), R = M(1), I = M(2), O = M(3);
    const h = C.S(11), jib = Math.max(5, C.S(8));
    for (const x of [-1, 1]) {
      box(x, 0, 0, x, h, 0, T);
      line(x, h, 0, x, h, jib, T);
      line(x, h - 5, 0, x, h - 1, Math.max(2, jib - 3), T);
    }
    for (let z = 0; z <= jib; z += 2) put(0, h, z, T);
    for (let x = -2; x <= 2; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) if (y * y + z * z <= 1) put(x, 2 + y, 2 + z, I);
    line(-3, 0, 0, -3, 2, 2, T); line(3, 0, 0, 3, 2, 2, T);
    line(0, 3, 3, 0, h - 1, jib - 1, R);
    put(0, h + 1, jib, I); put(-1, h + 1, jib, I); put(1, h + 1, jib, I);
    const rl = C.S(r.int(5, 10));
    C.vline(0, h - 1 - rl, h - 1, jib, R, C.SH.POST);
    const by = h - 2 - rl;
    for (let y = by - 2; y <= by; y++) for (let x = -1; x <= 1; x++) for (let z = jib - 1; z <= jib + 1; z++) {
      const wall = y === by - 2 || Math.abs(x) === 1 || Math.abs(z - jib) === 1;
      put(x, y, z, wall ? I : (y === by ? O : 0));
    }
    put(0, by + 1, jib, O);
  });

defProp('scaffold', 'mine', ['free', 'wall'], ['timber posts + braces', 'plank platforms', 'ladder'],
  'square timber scaffold tower (5-6 wide, 14-22 tall) with plank platforms every 5 blocks, X-braces and an outside ladder', (C) => {
    const { put, box, line, M, r } = C;
    const T = M(0), P = M(1), Ld = M(2);
    const f = C.s >= 1.2 ? 6 : 5, h = C.S(r.int(14, 20));
    for (const [x, z] of [[0, 0], [f - 1, 0], [0, f - 1], [f - 1, f - 1]]) box(x, 0, z, x, h, z, T);
    for (let y = h; y >= 2; y -= 5) {
      for (let x = 0; x < f; x++) for (let z = 0; z < f; z++) if (r() > 0.12) put(x, y, z, P, C.SH.SLAB_HI);
      if (y - 5 >= 0) { line(0, y - 5, 0, f - 1, y - 1, 0, T); line(0, y - 5, f - 1, 0, y - 1, 0, T); line(f - 1, y - 5, 0, f - 1, y - 1, f - 1, T); }
    }
    const mx = f >> 1;
    for (let y = 0; y <= h + 1; y++) { put(mx - 1, y, f, Ld, C.SH.POST); put(mx + 1, y, f, Ld, C.SH.POST); put(mx, y, f, Ld, C.SH.BAR_X); }
  });

defProp('barrels', 'mine', ['wall', 'free'], ['barrel staves', 'iron hoops', 'lids', 'pallet / shelf planks'],
  'pyramid of 3-5 hooped barrels on a plank pallet (wall: a bracketed shelf)', (C) => {
    const { put, box, line, M, r } = C;
    const Wd = M(0), Hp = M(1), Ld = M(2), Pl = M(3);
    const big = C.s >= 1.15, dia = big ? 5 : 3, hb = big ? 5 : 4, c = (dia - 1) / 2, rb = big ? 2.2 : 1.5;
    const barrel = (bx, by, bz) => {
      for (let y = 0; y < hb; y++) for (let x = 0; x < dia; x++) for (let z = 0; z < dia; z++) {
        const dx = x - c, dz = z - c;
        if (dx * dx + dz * dz > rb * rb) continue;
        const rim = Math.abs(dx) === c || Math.abs(dz) === c || dx * dx + dz * dz > (rb - 1) * (rb - 1);
        put(bx + x, by + y, bz + z, y === hb - 1 ? Ld : (rim && (y === 1 || y === hb - 2)) ? Hp : Wd);
      }
    };
    const n0 = r.int(2, 3), step = dia + 1;
    box(-1, -1, -1, n0 * step - 1, -1, dia, Pl);
    for (let i = 0; i < n0; i++) barrel(i * step, 0, 0);
    for (let i = 0; i < n0 - 1; i++) barrel(i * step + (step >> 1), hb, 0);
    if (n0 === 3 && r() < 0.6) barrel(step, hb * 2, 0);
    if (C.wall) for (const x of [0, n0 * step - 2]) line(x, -5, -1, x, -2, dia - 1, Pl);
  });

defProp('crystals', 'mine', ['free', 'wall'], ['crystal body (emissive)', 'crystal tips (brighter)', 'rock base'],
  'geode cluster: 4-7 thick glowing crystal spires bursting from a rock lump', (C) => {
    const { ball, ell, M, r } = C;
    const Cr = M(0), Tp = M(1), Rk = M(2);
    ell(0, 0, 0, 3 * C.s, 1.6, 3 * C.s, Rk);
    const n = r.int(4, 7);
    for (let k = 0; k < n; k++) {
      const [dx, dy, dz] = norm3(r.range(-0.8, 0.8), 1, C.wall ? r.range(0.2, 1) : r.range(-0.8, 0.8));
      const len = C.S(r.int(5, 11)), r0 = r.range(0.9, 1.6);
      const sx = r.range(-1.5, 1.5), sz = r.range(-1.5, 1.5);
      for (let j = 0; j <= len; j++) {
        const t = j / len, rad = t < 0.7 ? r0 : r0 * (1 - t) / 0.3;
        ball(sx + dx * j, dy * j, sz + dz * j, Math.max(0.4, rad), t > 0.7 ? Tp : Cr);
      }
    }
  });

// ---------------- sky
defProp('balloon', 'sky', ['free'], ['stripe colour A', 'stripe colour B', 'ropes', 'wicker basket', 'burner flame (emissive)', 'this slot and any after it: extra stripe colours (optional)'],
  'hot-air balloon: teardrop envelope with vertical gores, burner, 4 ropes and a 3x3 basket below', (C) => {
    const { put, box, line, M, r, mats } = C;
    const pool = [M(0), M(1), ...mats.slice(5)];
    const a = r.pick(pool); let b = r.pick(pool); for (let t = 0; t < 4 && b === a; t++) b = r.pick(pool);
    const Rope = M(2), Bk = M(3), Fl = M(4);
    const R = 4.5 * C.s, Hu = 5 * C.s, Hl = 4.5 * C.s, gores = r.pick([8, 10, 12]), rot = r() * TAU;
    for (let y = -Math.ceil(Hl); y <= Math.ceil(Hu); y++) {
      let rr;
      if (y >= 0) rr = R * Math.sqrt(Math.max(0, 1 - (y / (Hu + 0.6)) ** 2));
      else { const t = Math.min(1, -y / Hl); rr = 1.2 + (R - 1.2) * Math.cos(t * Math.PI / 2); }
      if (rr < 0.6) continue;
      const Ri = Math.ceil(rr);
      for (let z = -Ri; z <= Ri; z++) for (let x = -Ri; x <= Ri; x++) if (x * x + z * z <= rr * rr + 0.3) {
        const an = ((Math.atan2(z, x) + rot) / TAU % 1 + 1) % 1;
        put(x, y, z, Math.floor(an * gores) % 2 ? a : b);
      }
    }
    const sy = -Math.ceil(Hl), byTop = sy - Math.max(3, C.S(4));
    box(-1, byTop - 1, -1, 1, byTop, 1, Bk);
    put(0, sy - 1, 0, Fl);
    for (const [dx, dz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) C.vline(dx, byTop + 1, sy + 1, dz, Rope, C.SH.POST);
  });

defProp('island', 'sky', ['free'], ['grass top', 'dirt', 'rock underside', 'trunk + hanging roots', 'leaves'],
  'floating island: irregular grass disc over an inverted dirt/rock cone, one tree on top, roots dangling below', (C) => {
    const { put, box, ell, M, r } = C;
    const Gr = M(0), Di = M(1), Rk = M(2), Tr = M(3), Lv = M(4);
    const R = 5 * C.s, depth = Math.max(4, Math.round(6 * C.s)), p1 = r() * TAU, p2 = r() * TAU;
    const rr = (an) => R * (1 + 0.14 * Math.sin(3 * an + p1) + 0.09 * Math.sin(5 * an + p2));
    const Ri = Math.ceil(R * 1.25);
    for (let y = 0; y >= -depth; y--) {
      const t = -y / depth;
      for (let z = -Ri; z <= Ri; z++) for (let x = -Ri; x <= Ri; x++) {
        const lim = rr(Math.atan2(z, x)) * Math.pow(1 - t, 0.7);
        if (Math.hypot(x, z) <= lim) put(x, y, z, y === 0 ? Gr : t < 0.45 ? Di : Rk);
      }
    }
    const tx = r.int(-1, 1), tz = r.int(-1, 1), th = C.S(r.int(4, 6));
    box(tx, 1, tz, tx, th, tz, Tr);
    ell(tx, th + 1, tz, 2.6 * C.s, 2 * C.s, 2.6 * C.s, Lv);
    if (r() < 0.6) { const bx = r.pick([-3, 3]), bz = r.pick([-2, 2]); ell(bx, 1, bz, 1.4, 1, 1.4, Lv); }
    const nr = r.int(4, 6);
    for (let k = 0; k < nr; k++) {
      const an = r() * TAU, d = r() * R * 0.6, sx = Math.round(Math.cos(an) * d), sz = Math.round(Math.sin(an) * d);
      const yb = -Math.floor(depth * (1 - Math.pow(Math.min(0.99, d / R), 1 / 0.7)));
      const len = r.int(3, 6);
      for (let j = 0; j <= len; j++) put(sx + Math.round(Math.sin(j + k) * 0.6), yb - j, sz, Tr, C.SH.POST);
    }
  });

defProp('kite', 'sky', ['free'], ['sail quarter A', 'sail quarter B', 'spars + tail string', 'tail bows'],
  'diamond kite tilted ~27 deg, cross spars, two-colour quarters and a wavy tail of bows', (C) => {
    const { put, line, M, r } = C;
    const A = M(0), B = M(1), Sp = M(2), Bw = M(3);
    const Lk = Math.max(7, C.S(10)), a = Math.round(Lk * 0.35), b = Lk - a, wk = Math.max(3, C.S(4));
    for (let x = -a; x <= b; x++) for (let z = -wk; z <= wk; z++) {
      const f = x < 0 ? 1 + x / a : 1 - x / b;
      if (Math.abs(z) <= wk * f + 0.2) put(x, Math.round(x * 0.5), z, (x < 0) !== (z < 0) ? A : B);
    }
    for (let x = -a; x <= b; x++) put(x, Math.round(x * 0.5) + 1, 0, Sp);
    for (let z = -wk; z <= wk; z++) put(0, 1, z, Sp);
    let px = -a, py = Math.round(-a * 0.5), pz = 0;
    const tl = C.S(r.int(9, 13)), ph = r() * TAU;
    for (let k = 1; k <= tl; k++) {
      const nx = -a - k * 0.6, ny = Math.round(-a * 0.5) - k * 0.9, nz = Math.sin(k * 0.8 + ph) * 1.6;
      line(px, py, pz, nx, ny, nz, Sp);
      if (k % 3 === 0) { put(nx, ny, nz + 1, Bw); put(nx, ny, nz - 1, Bw); put(nx, ny, nz + 2, Bw); put(nx, ny, nz - 2, Bw); }
      px = nx; py = ny; pz = nz;
    }
  });

defProp('biplane', 'sky', ['free'], ['fuselage', 'wings + tailplane', 'struts + propeller', 'accent (fin, cockpit, stripe)'],
  'biplane: 3-wide fuselage, stacked upper/lower wings with struts, tailplane, fin and a propeller', (C) => {
    const { put, box, M, r } = C;
    const F = M(0), Wg = M(1), St = M(2), Ac = M(3);
    const Lf = Math.max(9, C.S(11)), hs = Math.max(5, C.S(7));
    for (let x = 0; x < Lf; x++) {
      const t = x / (Lf - 1), hw = t > 0.65 ? 0 : 1;
      box(x, 0, -hw, x, t > 0.8 ? 0 : 1, hw, F);
    }
    box(2, 0, -hs, 4, 0, hs, Wg); box(2, 3, -hs, 4, 3, hs, Wg);
    for (const z of [-hs + 1, -Math.round(hs / 2), Math.round(hs / 2), hs - 1]) box(3, 1, z, 3, 2, z, St);
    box(Lf - 2, 0, -3, Lf - 1, 0, 3, Wg);
    box(Lf - 2, 1, 0, Lf - 1, 3, 0, Ac);
    box(-1, 0, 0, -1, 1, 0, St);
    if (r() < 0.5) box(-1, -2, 0, -1, 3, 0, St); else box(-1, 1, -3, -1, 1, 3, St);
    box(5, 2, 0, 6, 2, 0, Ac);
    const sx = (Lf >> 1) + 1; box(sx, 0, -1, sx, 1, 1, Ac);
  });

defProp('birds', 'sky', ['free'], ['body + wings', 'wing tips', 'beak'],
  'V-formation (arrow) of 3-5 gulls with raised wings, each bird 9 wide and 14 voxels', (C) => {
    const { put, box, M, r } = C;
    const Bd = M(0), Tip = M(1), Bk = M(2);
    const n = r.pick([3, 5, 5]), sx = Math.max(4, Math.round(4 * C.s)), sz = 5;
    const bird = (bx, by, bz) => {
      box(bx, by, bz, bx + 2, by, bz, Bd); put(bx - 1, by, bz, Bd); put(bx - 2, by, bz, Bk); put(bx + 3, by, bz, Bd);
      const ys = [0, 1, 1, 0];
      for (let j = 1; j <= 4; j++) for (const sg of [-1, 1]) put(bx + 1, by + ys[j - 1], bz + sg * j, j === 4 ? Tip : Bd);
    };
    for (let k = 0; k < n; k++) {
      const rank = Math.ceil(k / 2), side = k === 0 ? 0 : (k % 2 ? 1 : -1);
      bird(rank * sx, k === 0 ? 0 : r.int(-1, 1), side * rank * sz);
    }
  });

defProp('windmill', 'sky', ['wall', 'free'], ['tower', 'sail cloth', 'roof', 'sail frame + hub'],
  'tapered windmill tower with a pyramid roof and four lattice sails facing out of the wall', (C) => {
    const { put, box, line, M, r } = C;
    const Tw = M(0), Sc = M(1), Rf = M(2), Fr = M(3);
    const h = Math.max(8, C.S(11)), c = 3;
    for (let y = 0; y <= h; y++) {
      const hw = y < h * 0.5 ? 3 : 2;
      for (let z = -hw; z <= hw; z++) for (let x = -hw; x <= hw; x++) if (y === 0 || Math.abs(x) === hw || Math.abs(z) === hw) put(x, y, c + z, Tw);
    }
    for (let k = 0; k <= 3; k++) box(-3 + k, h + 1 + k, c - 3 + k, 3 - k, h + 1 + k, c + 3 - k, Rf);
    const hy = h - 1, hz = c + 4;
    box(0, hy, c + 3, 0, hy, hz, Fr);
    const L = Math.max(5, C.S(7)), rot = r() * Math.PI / 2;
    for (let k = 0; k < 4; k++) {
      const an = rot + k * Math.PI / 2, ca = Math.cos(an), sa = Math.sin(an);
      line(0, hy, hz, ca * L, hy + sa * L, hz, Fr);
      for (let j = 2; j <= L; j++) for (let w = 1; w <= 2; w++) put(ca * j - sa * w, hy + sa * j + ca * w, hz, Sc);
    }
  });

// ---------------- christmas
defProp('snowhouse', 'christmas', ['wall', 'free'], ['timber walls', 'snow (roof, sills, ledge)', 'lit windows (emissive)', 'chimney stone', 'eaves + door'],
  'timbered house built out from the wall: snow on a steep roof, lit windows, a smoking chimney, corbels underneath', (C) => {
    const { put, box, M, r, SH } = C;
    const Wd = M(0), Sn = M(1), Gl = M(2), St = M(3), Ev = M(4);
    const hw = Math.max(3, C.S(3.4)), h = Math.max(5, C.S(5)), d = Math.max(6, C.S(7));
    box(-hw, 0, 0, hw, 0, d, Ev);
    for (let y = 1; y <= h; y++) for (let z = 0; z <= d; z++) for (let x = -hw; x <= hw; x++) if (Math.abs(x) === hw || z === d || z === 0) put(x, y, z, Wd);
    for (let k = 1; k <= 3; k++) for (const x of [-hw + 1, hw - 1]) box(x, -k, 0, x, -k, Math.max(1, d - k * 2), St);                   // corbels
    for (let k = 0; k <= hw + 1; k++) {                                                                                                 // the gable faces out
      const x = hw + 1 - k, y = h + 1 + k;
      for (const s of [-1, 1]) for (let z = 0; z <= d + 1; z++) { put(s * x, y, z, Sn, x === 0 ? 0 : 0); if (x > 0) put(s * x, y - 1, z, z > d ? Sn : Ev); }
      if (x > 0) box(-x + 1, y, d, x - 1, y, d, Wd);
    }
    const win = (x, y, z, ax) => { for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) put(ax ? x : x + i, y + j, ax ? z + i : z, Gl); };
    if (hw >= 4) { win(-3, 2, d, false); win(2, 2, d, false); box(0, 1, d, 0, 3, d, Ev); } else { win(-2, 2, d, false); box(1, 1, d, 1, 3, d, Ev); }
    win(0, h + 1, d, false);
    for (const x of [-hw, hw]) { win(x, 2, 2, true); if (d >= 7) win(x, 2, 5, true); }
    const cx = r() < 0.5 ? -hw + 1 : hw - 2, cz = r.int(2, d - 3), top = h + hw + 3;
    for (let y = h + 1; y <= top; y++) box(cx, y, cz, cx + 1, y, cz + 1, y === top ? Sn : St);
    C.addFx(cx + 1, top + 1, cz + 1, { kind: 'smoke', size: [1.3, 9], period: 1.7 });
    for (let x = -hw - 1; x <= hw + 1; x += 2) put(x, h - 1 + 0, d + 1, Math.abs(x) >= hw ? Sn : 0, SH.SPIKE_DN);
  });
defProp('candycane', 'christmas', ['wall', 'free'], ['stripe A (red)', 'stripe B (white)'],
  'giant candy cane sticking out of the wall, its crook hanging over the drop: stripes, so it hurts to land on', (C) => {
    const { put, M } = C, L = Math.max(5, C.S(7)), R = Math.max(2, C.S(2.4)), pts = [];
    for (let z = 0; z <= L; z += 0.5) pts.push([z, 0]);
    for (let a = 0; a <= Math.PI * 1.05; a += 0.18) pts.push([L + Math.sin(a) * R, -R + Math.cos(a) * R]);
    pts.forEach(([z, y], k) => { const m = M(Math.floor(k / 3) & 1); for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) put(i, y + j, z, m); });
  });
defProp('ornament', 'christmas', ['free'], ['cap + chain', 'ball colours: one is picked from this slot on'],
  'big glass ball hanging on a long chain', (C) => {
    const { put, ball, M, mats, r, SH } = C, R = Math.max(1.6, C.s * 2.3), m = mats[r.int(1, mats.length - 1)], top = Math.ceil(R);
    ball(0, 0, 0, R, m); put(0, top + 1, 0, M(0)); C.vline(0, top + 2, top + r.int(7, 13), 0, M(0), SH.POST);
  });
defProp('wreath', 'christmas', ['free'], ['fir', 'fir, lighter', 'berries (emissive)', 'bow'],
  'giant wreath lying flat, centred ON the safe path: you fall through it', (C) => {
    const { put, box, M, r } = C, R = Math.max(C.clear + 2.5, 5.2 * C.s), Ri = Math.ceil(R) + 3, bow = r() * TAU;
    for (let z = -Ri; z <= Ri; z++) for (let x = -Ri; x <= Ri; x++) {
      const fx = x + 0.5 - C.fx, fz = z + 0.5 - C.fz, dd = Math.hypot(fx, fz) - R, an = (Math.atan2(fz, fx) / TAU + 1) % 1;
      if (Math.abs(dd) > 1.7) continue;
      const m = (x * 3 + z * 5) % 7 < 3 ? M(1) : M(0); put(x, 0, z, m); if (Math.abs(dd) < 1.1) { put(x, 1, z, m); put(x, -1, z, m); }
      if (Math.abs(dd) < 0.5 && Math.floor(an * 24) % 3 === 0) put(x, 2, z, M(2));
    }
    const bx = Math.round(Math.cos(bow) * R + C.fx - 0.5), bz = Math.round(Math.sin(bow) * R + C.fz - 0.5);
    box(bx - 1, 2, bz - 1, bx + 1, 2, bz + 1, M(3)); put(bx, 3, bz, M(3)); for (const [i, k] of [[-2, 0], [2, 0], [0, -2], [0, 2]]) put(bx + i, 2, bz + k, M(3));
  }, { centerOnPath: true });
defProp('pineledge', 'christmas', ['wall'], ['fir', 'snow', 'trunk', 'rock ledge', 'lights (emissive)'],
  'snow-laden pine on a rock ledge, a few lights in it', (C) => {
    const { put, box, disc, M, r, SH } = C, h = Math.max(7, C.S(9)), c = 3;
    for (let k = 0; k < 3; k++) box(-3 + k, -1 - k, 0, 3 - k, -1 - k, 6 - k * 2, M(3)); box(-3, 0, 0, 3, 0, 6, M(1));
    box(0, 1, c, 0, 2, c, M(2));
    for (let y = 2; y <= h; y++) { const q = (y - 2) % 3, R = (1 - (y - 2) / h) * 3.9 - q * 0.7; if (y === h) { put(0, y, c, M(4)); continue; } disc(0, y, c, Math.max(0.6, R), (dx, dz) => (Math.hypot(dx, dz) < R - 0.9 ? M(0) : q === 0 && r() < 0.5 ? M(1) : r() < 0.14 ? M(4) : M(0))); }
  });
defProp('giftledge', 'christmas', ['wall'], ['snow ledge', 'rock', 'paper A', 'paper B', 'paper C', 'ribbon'],
  'presents piled on a snowy ledge', (C) => {
    const { box, M, r } = C; box(-4, 0, 0, 4, 0, 5, M(0)); box(-3, -1, 0, 3, -1, 4, M(1)); box(-2, -2, 0, 2, -2, 2, M(1));
    const gift = (x, y, z, s, m) => { box(x, y, z, x + s - 1, y + s - 1, z + s - 1, m); const k = s >> 1; box(x + k, y, z, x + k, y + s - 1, z + s - 1, M(5)); box(x, y, z + k, x + s - 1, y + s - 1, z + k, M(5)); box(x + k, y + s, z + k, x + k, y + s, z + k, M(5)); };
    gift(-4, 1, 0, 4, M(2)); gift(1, 1, 1, 3, M(3)); if (r() < 0.7) gift(-3, 6, 0, 2, M(4)); else gift(-1, 1, 3, 2, M(4));
  });

// ---------------- frost
defProp('eyebeast', 'frost', ['wall', 'free'], ['sclera', 'iris', 'pupil', 'skin: eyelid hood + tentacle stalks', 'tentacle tips (emissive)'],
  'giant eyeball looking up at the faller, half-hooded by a fleshy eyelid, with 4-6 curling tentacle stalks hanging below', (C) => {
    const { ell, line, ball, put, M, r } = C;
    const Sc = M(0), Ir = M(1), Pu = M(2), Sk = M(3), Tp = M(4);
    const R = 4 * C.s, cz = C.wall ? R + 2 : 0;
    const [gx, gy, gz] = norm3(r.range(-0.4, 0.4), 1, C.wall ? 0.9 : r.range(-0.6, 0.6));
    ell(0, 0, cz, R, R, R, (dx, dy, dz, q) => {
      if (q < 0.45) return Sc;
      const l = Math.sqrt(q), dot = (dx * gx + dy * gy + dz * gz) / l;
      return dot > 0.92 ? Pu : dot > 0.74 ? Ir : Sc;
    });
    // where the eye is and where it looks (two points, so the stamp turns them both): src/fx-eyes.js draws a
    // moving iris over the ball. Drawing only, no rand() used here, so the blocks come out exactly as before.
    C.addFx(0, 0, cz, { kind: "eye", r: R, mats: [Sc, Ir, Pu, Sk] });
    C.addFx(gx * R * 3, gy * R * 3, cz + gz * R * 3, { kind: "eyeL" });
    const Ro = R + 1.3, Ri = Math.ceil(Ro);
    for (let y = -Ri; y <= Ri; y++) for (let z = -Ri; z <= Ri; z++) for (let x = -Ri; x <= Ri; x++) {
      const d = Math.hypot(x, y, z);
      if (d <= R + 0.2 || d > Ro) continue;
      const dot = (x * gx + y * gy + z * gz) / d;
      if (dot < 0.5 && y / d > -0.1) put(x, y, cz + z, Sk);
    }
    const ns = r.int(4, 6);
    for (let k = 0; k < ns; k++) {
      const an = k / ns * TAU + r() * 0.5, dx = Math.cos(an) * 0.8, dz = Math.sin(an) * 0.8;
      let px = dx * R * 0.85, py = -R * 0.55, pz = cz + dz * R * 0.85;
      const len = C.S(r.int(8, 13)), ph = r() * TAU;
      for (let j = 1; j <= len; j++) {
        const nx = px + dx * 0.6 + Math.sin(j * 0.6 + ph) * 0.45, ny = py - 0.8, nz = pz + dz * 0.6 + Math.cos(j * 0.6 + ph) * 0.45;
        line(px, py, pz, nx, ny, nz, Sk, j < len * 0.45 ? 1 : 0);
        px = nx; py = ny; pz = nz;
      }
      ball(px, py, pz, 1, Tp);
    }
    if (C.wall) line(0, -1, cz, 0, -1, 0, Sk, 1.5);
  });

defProp('shiphull', 'frost', ['wall'], ['hull planks', 'deck + trim', 'mast + yard', 'tattered sail', 'ice crust + icicles'],
  'listing wooden ship hull frozen half into the wall (centreline on the wall), broken mast with a torn sail, ice crust and icicles', (C) => {
    const { put, box, line, ball, M, r } = C;
    const Hu = M(0), Dk = M(1), Ms = M(2), Sl = M(3), Ic = M(4);
    const L = Math.max(10, C.S(15)), B = Math.max(3, C.S(3.5)), Dp = Math.max(3, C.S(4));
    const slope = r.range(0.12, 0.28) * (r() < 0.5 ? -1 : 1);
    const yo = (x) => Math.round((x - L / 2) * slope);
    for (let x = 0; x < L; x++) {
      const t = x / (L - 1), w = B * Math.min(1, (1 - t) / 0.3) * Math.min(1, 0.55 + t * 2.5);
      for (let h = 0; h <= Dp; h++) {
        const hw = Math.round(w * Math.sqrt(h / Dp));
        for (let z = 0; z <= hw; z++) put(x, h + yo(x), z, h === Dp || (h === Dp - 1 && z === hw) ? Dk : Hu);
      }
    }
    for (let x = 0; x <= 2; x++) box(x, Dp + 1 + yo(x), 0, x, Dp + 2 + yo(x), Math.round(B * 0.6), Dk);
    const mx = Math.round(L * 0.45), b0 = [mx, Dp + 1 + yo(mx), 1];
    const tip = [mx + r.int(-2, 2), b0[1] + C.S(8), C.S(r.int(4, 6))];
    line(b0[0], b0[1], b0[2], tip[0], tip[1], tip[2], Ms);
    const yf = 0.8, yp = b0.map((v, i) => v + (tip[i] - v) * yf);
    line(yp[0] - 3, yp[1], yp[2], yp[0] + 3, yp[1], yp[2], Ms);
    for (let j = 1; j <= 4; j++) {
      const y = Math.round(yp[1]) - j, f = (y - b0[1]) / (tip[1] - b0[1]);
      const qx = b0[0] + (tip[0] - b0[0]) * f, qz = b0[2] + (tip[2] - b0[2]) * f;
      for (let dx = -3; dx <= 3; dx++) if (r() > 0.25) put(qx + dx, y, qz, Sl);
    }
    const nc = r.int(2, 4);
    for (let k = 0; k < nc; k++) { const x = r.int(0, L - 1); ball(x, r.int(0, Dp) + yo(x), r.int(1, B), r.range(1.2, 2), Ic); }
    for (let x = 1; x < L - 1; x += 2) if (r() < 0.6) C.vline(x, yo(x) - r.int(2, 4), yo(x) - 1, 0, Ic, 0, C.SH.SPIKE_DN);
  });

defProp('icebridge', 'frost', ['span'], ['ice deck', 'deep ice body', 'icicles'],
  'arched ice bridge from wall to wall with thick abutments and icicles hanging under the arch', (C) => {
    const { put, line, M, r, len: L } = C;
    const I = M(0), Dp = M(1), Ic = M(2);
    const ah = Math.max(3, C.S(r.int(5, 8))), wz = C.s >= 1.2 ? 4 : 3;
    for (let x = 0; x < L; x++) {
      const u = (x + 0.5) / L * 2 - 1, yc = Math.round(ah * (1 - u * u)), th = 2 + Math.round(4 * Math.pow(Math.abs(u), 6));
      for (let z = 0; z < wz; z++) for (let k = 0; k < th; k++) put(x, yc - k, z, k === 0 ? I : Dp);
      if (x % 3 === 1 && r() < 0.75) { const il = r.int(1, 4); C.vline(x, yc - th - il + 1, yc - th, 1, Ic, 0, C.SH.SPIKE_DN); }
      if (r() < 0.12) put(x, yc + 1, r.pick([0, wz - 1]), I);
    }
  });

defProp('chandelier', 'frost', ['free'], ['ice frame (rings + spokes)', 'icicles', 'chain', 'glow core (emissive)'],
  'hanging icicle chandelier: double ring with spokes, a fringe of icicles, glowing core, chain up', (C) => {
    const { put, line, ball, M, r } = C;
    const F = M(0), Ic = M(1), Ch = M(2), Gl = M(3);
    const R = Math.max(3.5, 5 * C.s), Ri = Math.ceil(R) + 1;
    for (let z = -Ri; z <= Ri; z++) for (let x = -Ri; x <= Ri; x++) {
      const d = Math.hypot(x, z);
      if (Math.abs(d - R) <= 0.6 || Math.abs(d - R * 0.5) <= 0.5) put(x, 0, z, F);
    }
    for (let k = 0; k < 6; k++) { const an = k / 6 * TAU; line(0, 0, 0, Math.cos(an) * R, 0, Math.sin(an) * R, F); }
    const m = 10, ph = r() * TAU;
    for (let k = 0; k < m; k++) {
      const an = ph + k / m * TAU, x = Math.round(Math.cos(an) * R), z = Math.round(Math.sin(an) * R);
      C.vline(x, -r.int(3, 7), -1, z, Ic, C.SH.POST, C.SH.SPIKE_DN);
    }
    for (let k = 0; k < 5; k++) {
      const an = ph + k / 5 * TAU, x = Math.round(Math.cos(an) * R * 0.5), z = Math.round(Math.sin(an) * R * 0.5);
      C.vline(x, -r.int(2, 4), -1, z, Ic, C.SH.POST, C.SH.SPIKE_DN);
    }
    C.vline(0, 1, C.S(8), 0, Ch, C.SH.POST);
    ball(0, -2, 0, 1.5, Gl); put(0, -4, 0, Gl, C.SH.SPIKE_DN);
    C.addFx(0, -3, 0, { kind: 'glow', size: [7], color: C.colorOf(Gl) });
  });

// ---------------- reef
defProp('coraltree', 'reef', ['free', 'wall'], ['branches', 'branch tips (emissive)', 'rock base'],
  'branching coral tree: thick trunk splitting 3 times into 2-3 branches, glowing knobs on every tip', (C) => {
    const { line, ball, ell, M, r } = C;
    const Br = M(0), Tp = M(1), Bs = M(2);
    const branch = (p, d, len, depth) => {
      const e = [p[0] + d[0] * len, p[1] + d[1] * len, p[2] + d[2] * len];
      line(p[0], p[1], p[2], e[0], e[1], e[2], Br, depth >= 2 ? 1 : 0);
      if (depth === 0) { ball(e[0], e[1], e[2], 1, Tp); return; }
      const n = r.int(2, 3);
      for (let i = 0; i < n; i++) branch(e, norm3(d[0] + r.range(-0.9, 0.9), d[1] + 0.35, d[2] + r.range(-0.9, 0.9)), len * 0.72, depth - 1);
    };
    ell(0, 0, 0, 2.5, 1.5, 2.5, Bs);
    const d0 = C.wall ? norm3(r.range(-0.3, 0.3), 1, 0.7) : norm3(r.range(-0.3, 0.3), 1, r.range(-0.3, 0.3));
    branch([0, 0, 0], d0, 5 * C.s, 3);
  });

defProp('jellyfish', 'reef', ['free'], ['bell (emissive)', 'rim + tentacles', 'core + oral arms'],
  'giant jellyfish: hollow domed bell, glowing core, 4 frilly oral arms and ~10 long wavy tentacle strands', (C) => {
    const { put, line, ell, disc, M, r } = C;
    const Bl = M(0), Tn = M(1), Co = M(2);
    const R = Math.max(3.5, 5 * C.s), Hb = Math.max(2.5, 3.5 * C.s);
    for (let y = 0; y <= Math.ceil(Hb); y++) {
      const rr = R * Math.sqrt(Math.max(0, 1 - (y / (Hb + 0.5)) ** 2));
      disc(0, y, 0, rr, (dx, dz) => { const d = Math.hypot(dx, dz); return (d >= rr - 1.6 || y >= Hb - 1) ? (y === 0 ? Tn : Bl) : 0; });
    }
    ell(0, Hb * 0.45, 0, R * 0.45, Hb * 0.4, R * 0.45, Co);
    for (const [ax, az] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      let px = ax, py = 0, pz = az; const len = C.S(r.int(7, 10)), ph = r() * TAU;
      for (let j = 1; j <= len; j++) {
        const nx = ax + Math.sin(j * 0.7 + ph) * 0.8, nz = az + Math.cos(j * 0.6 + ph) * 0.8;
        line(px, py, pz, nx, py - 1, nz, Co, j < len * 0.6 ? 1 : 0); px = nx; py -= 1; pz = nz;
      }
    }
    const nt = r.int(8, 12);
    for (let k = 0; k < nt; k++) {
      const an = k / nt * TAU; let px = Math.cos(an) * (R - 0.7), py = -1, pz = Math.sin(an) * (R - 0.7);
      put(px, 0, pz, Tn);
      const len = C.S(r.int(10, 16)), ph = r() * TAU;
      for (let j = 1; j <= len; j++) {
        const nx = px + Math.sin(j * 0.45 + ph) * 0.5, nz = pz + Math.cos(j * 0.4 + ph) * 0.5;
        line(px, py, pz, nx, py - 1, nz, Tn); px = nx; py -= 1; pz = nz;
      }
    }
  });

defProp('anchor', 'reef', ['wall', 'free'], ['iron (shank, stock, arms)', 'rust accent (flukes, stock ends)', 'chain'],
  'huge ship anchor: shank, ring, stock crossbar, curved arms with flukes; chain runs up to the wall (free: straight up)', (C) => {
    const { put, box, line, M, r } = C;
    const I = M(0), Ru = M(1), Ch = M(2);
    const h = Math.max(7, C.S(10)), ar = Math.max(3, C.S(4));
    box(0, 0, 0, 0, h, 0, I); if (C.s >= 1.2) box(1, 0, 0, 1, h, 0, I);
    for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) { const d = Math.hypot(x, y); if (Math.abs(d - 1.5) < 0.6) put(x, h + 2 + y, 0, I); }
    box(0, h - 1, -3, 0, h - 1, 3, I); put(0, h - 1, -4, Ru); put(0, h - 1, 4, Ru);
    let prev = null;
    for (let deg = 195; deg <= 345; deg += 6) {
      const a = deg * Math.PI / 180, p = [Math.cos(a) * ar, ar + Math.sin(a) * ar];
      if (prev) line(prev[0], prev[1], 0, p[0], p[1], 0, I);
      prev = p;
    }
    for (const sg of [-1, 1]) {
      const ex = sg * Math.cos(15 * Math.PI / 180) * ar, ey = ar - Math.sin(15 * Math.PI / 180) * ar;
      for (let k = 0; k <= 2; k++) box(ex - sg * k * 0, ey + k, -(2 - k), ex + sg * 1, ey + k, 2 - k, Ru);
    }
    const top = h + 4, cl = C.S(r.int(6, 10));
    for (let k = 0; k <= cl; k++) {
      const x = 0, y = top + k * 0.8, z = C.wall ? -k : 0;
      put(x, y, z, Ch, C.SH.POST); if (k % 2) put(x + 1, y, z, Ch, C.SH.BAR_X);
      if (C.wall) put(x, y + 0.5, z - 0.5, Ch, C.SH.POST);
    }
  });

defProp('clam', 'reef', ['wall', 'free'], ['shell', 'shell ribs', 'pearl (emissive)', 'mantle (inner flesh)'],
  'giant clam opened ~55 deg: ribbed bowl-shaped valves hinged at the back, pink mantle, big pearl inside', (C) => {
    const { put, ell, M } = C;
    const Sh = M(0), Rb = M(1), Pe = M(2), Mt = M(3);
    const R = Math.max(3.5, 5 * C.s), Ri = Math.ceil(R);
    const ribMat = (x, z) => Math.floor((Math.atan2(x, z) + Math.PI) / (Math.PI / 9)) % 2 ? Sh : Rb;
    for (let z = 0; z <= 2 * Ri; z++) for (let x = -Ri; x <= Ri; x++) {
      const d = Math.hypot(x, z - R); if (d > R) continue;
      const bowl = Math.round(2 * (1 - (d / R) ** 2));
      for (let y = -bowl; y <= 0; y++) put(x, y, z, y === 0 && d < R - 1.2 ? Mt : ribMat(x, z));
    }
    const an = 55 * Math.PI / 180, ca = Math.cos(an), sa = Math.sin(an);
    for (let z = 0; z <= 2 * R; z += 0.5) for (let x = -Ri; x <= Ri; x++) {
      const d = Math.hypot(x, z - R); if (d > R) continue;
      const bowl = 2 * (1 - (d / R) ** 2);
      for (let h = 0; h <= bowl; h += 0.5) put(x, z * sa + h * ca + 1, z * ca - h * sa, ribMat(x, z));
    }
    ell(0, 1.5, R * 0.85, Math.max(1.5, R * 0.3), Math.max(1.5, R * 0.3), Math.max(1.5, R * 0.3), Pe);
  });

defProp('kelp', 'reef', ['free', 'wall'], ['stalks', 'leaf blades', 'float bulbs', 'holdfast rock'],
  'clump of 3-5 tall wavy kelp stalks (14-24 high) with alternating leaf blades and float bulbs on a rock holdfast', (C) => {
    const { put, line, ell, M, r } = C;
    const St = M(0), Bl = M(1), Bu = M(2), Rk = M(3);
    ell(2, 0, 2, 3, 1.5, 3, Rk);
    const n = r.int(3, 5);
    for (let k = 0; k < n; k++) {
      const bx = r.int(0, 4), bz = r.int(C.wall ? 0 : 0, 4), h = C.S(r.int(14, 24)), ph = r() * TAU;
      let px = bx, pz = bz, py = 1;
      for (let y = 2; y <= h; y++) {
        const nx = bx + Math.sin(y * 0.25 + ph) * 1.3, nz = bz + Math.cos(y * 0.2 + ph) * 0.9;
        line(px, py, pz, nx, y, nz, St);
        if (y % 3 === 0) { const sg = (y / 3) % 2 ? 1 : -1; put(nx + sg, y, nz, Bl, C.SH.PANE_Z); put(nx + 2 * sg, y + 1, nz, Bl, C.SH.PANE_Z); put(nx + 2 * sg, y + 1, nz + 1, Bl, C.SH.PANE_Z); }
        if (y % 7 === 4) put(nx, y, nz - 1, Bu);
        px = nx; py = y; pz = nz;
      }
    }
  });

// ---------------- vortex
defProp('stairs', 'vortex', ['free'], ['tread colour A', 'stringer / underside', 'tread colour B', 'balustrade'],
  'floating fragment of a giant staircase: 5-9 two-colour steps on a stepped stringer, with posts and a handrail', (C) => {
    const { box, put, M, r, SH } = C;
    const A = M(0), Sg = M(1), B = M(2), Ba = M(3);
    const n = r.int(7, 12), w = Math.max(3, C.S(4));
    for (let i = 0; i < n; i++) {
      // stair blocks climbing toward +x, inverted stairs underneath: a smooth half-step ramp, not a block pile
      for (let z = 0; z < w; z++) { put(i, i, z, (i >> 1) % 2 ? A : B, SH.STAIR_PX); put(i, i - 1, z, Sg, SH.STAIR_INV_NX); }
      for (const z of [0, w - 1]) { put(i, i + 1, z, Ba, i % 2 === 0 ? SH.POST : SH.BAR_X); put(i, i + 2, z, Ba, SH.BAR_X); }
    }
    box(n, n - 1, 0, n + 2, n - 1, w - 1, Sg);                       // landing
    box(-2, -1, 0, -1, -1, w - 1, Sg, SH.SLAB_HI);                    // foot landing
    for (const z of [0, w - 1]) put(n + 2, n, z, Ba, SH.POST);
  });

defProp('portal', 'vortex', ['free'], ['ring colours: ALL mats cycled around the ring (colour wheel, 2 cycles)'],
  'big ring portal frame (radius > path clearance) centred ON the safe path, tilted 0-20 deg: you fall through it', (C) => {
    const { put, M, r, mats } = C;
    const R = Math.max(C.clear + 2.6, 6 * C.s), Ri = Math.ceil(R) + 2, tilt = r.range(0, 0.35), N = mats.length;
    for (let z = -Ri; z <= Ri; z++) for (let x = -Ri; x <= Ri; x++) {
      const fx = x + 0.5 - C.fx, fz = z + 0.5 - C.fz, d = Math.hypot(fx, fz);
      if (Math.abs(d - R) > 0.85) continue;
      const an = (Math.atan2(fz, fx) / TAU + 1) % 1, m = M(Math.floor(an * N * 2) % N), y = Math.round(fz * tilt);
      put(x, y, z, m); put(x, y - 1, z, m);
      if (Math.floor(an * 16) % 4 === 0 && Math.abs(d - R) < 0.5) put(x, y + 1, z, m);
    }
  }, { centerOnPath: true });

defProp('pinwheel', 'vortex', ['free'], ['blade 1', 'blade 2', 'blade 3', 'blade 4', 'hub', 'stick'],
  'flat four-blade pinwheel seen from above (10-16 across) with a hub and a stick hanging below', (C) => {
    const { put, box, line, M } = C;
    const L = Math.max(5, C.S(7));
    for (let k = 0; k < 4; k++) {
      const m = M(k);
      for (let u = 1; u <= L; u++) for (let v = 0; v <= Math.floor(u * 0.75); v++) {
        const y = v > u * 0.4 ? 1 : 0;
        const [x, z] = k === 0 ? [u, v] : k === 1 ? [-v, u] : k === 2 ? [-u, -v] : [v, -u];
        put(x, y, z, m);
      }
    }
    box(-1, 0, -1, 1, 1, 1, M(4));
    C.vline(0, -C.S(8), -1, 0, M(5), C.SH.POST);
  });

defProp('checker', 'vortex', ['free'], ['checker colour A', 'checker colour B', 'accent for the smaller cubes'],
  'cluster of 2-3 checkerboard cubes (big 4-7 side + smaller ones fused at an edge), like tumbling dice', (C) => {
    const { put, M, r } = C;
    const A = M(0), B = M(1), X = M(2);
    const cube = (ox, oy, oz, a, m1, m2) => {
      const cell = a >= 6 ? 2 : 1;
      for (let y = 0; y < a; y++) for (let z = 0; z < a; z++) for (let x = 0; x < a; x++)
        put(ox + x, oy + y, oz + z, (Math.floor(x / cell) + Math.floor(y / cell) + Math.floor(z / cell)) % 2 ? m1 : m2);
    };
    const a = Math.max(4, C.S(5)), b = Math.max(3, a - 2);
    cube(0, 0, 0, a, A, B);
    cube(a, r.int(0, a - 2), r.int(0, a - b), b, X, A);
    if (r() < 0.6) { const c = Math.max(3, b - 1); cube(r.int(0, a - c), a, -c + 1, c, B, X); }
  });

// ---------------- shaped stamps (only possible with block shapes; any theme)
const DIR_STAIR = (dx, dz) => (Math.abs(dx) >= Math.abs(dz) ? (dx >= 0 ? SHAPE.STAIR_PX : SHAPE.STAIR_NX) : (dz >= 0 ? SHAPE.STAIR_PZ : SHAPE.STAIR_NZ));

defProp('spiralstair', 'any', ['free', 'wall'], ['treads', 'newel column', 'railing posts'],
  'spiral staircase: a newel column with stair-block treads winding 1-2 turns around it and a post railing on the outside', (C) => {
    const { put, box, M, r, SH } = C;
    const Tr = M(0), Co = M(1), Ra = M(2);
    const h = C.S(r.int(12, 18)), R = C.s >= 1.15 ? 3 : 2, dir = r() < 0.5 ? 1 : -1, ph = r() * TAU;
    const cz = C.wall ? R + 1 : 0;
    box(0, -1, cz, 0, h + 1, cz, Co);
    for (let k = 0; k <= h; k++) {
      const a = ph + dir * k * TAU / 10, ca = Math.cos(a), sa = Math.sin(a);
      const climb = DIR_STAIR(-sa * dir, ca * dir);                 // tangent = direction of ascent
      for (let q = 1; q <= R; q++) put(Math.round(ca * q), k, cz + Math.round(sa * q), Tr, climb);
      put(Math.round(ca * (R + 1)), k + 1, cz + Math.round(sa * (R + 1)), Ra, SH.POST);
    }
    box(-1, h + 1, cz - 1, 1, h + 1, cz + 1, Co, SH.SLAB_LO);           // cap
  });

defProp('catwalk', 'any', ['span'], ['grating deck', 'railing posts + rails', 'knee braces', 'hanging lamp (emissive)'],
  'railed catwalk bridging the shaft wall to wall: slab grating, posts and bar rails both sides, knee braces and hanging lamps', (C) => {
    const { put, line, M, r, SH, len: L } = C;
    const Dk = M(0), Ra = M(1), Br = M(2), Lp = M(3);
    for (let x = 0; x < L; x++) {
      for (let z = 0; z <= 2; z++) put(x, 0, z, Dk, SH.SLAB_HI);
      for (const z of [0, 2]) { put(x, 1, z, Ra, x % 3 === 0 ? SH.POST : SH.BAR_X); put(x, 2, z, Ra, SH.BAR_X); }
    }
    for (const z of [0, 2]) { line(0, -4, z, 3, -1, z, Br); line(L - 1, -4, z, L - 4, -1, z, Br); }
    for (let x = r.int(4, 7); x < L - 3; x += r.int(6, 9)) {
      put(x, -1, 1, Ra, SH.POST); put(x, -2, 1, Lp, SH.SPIKE_DN);
      C.addFx(x, -3, 1, { kind: 'glow', size: [5], color: C.colorOf(Lp) });
    }
  });

defProp('portcullis', 'any', ['wall'], ['iron bars', 'stone frame (lintel + jambs)'],
  'barred portcullis gate set in a stone arch on the wall: thin posts and cross bars ending in spikes', (C) => {
    const { put, box, M, r, SH } = C;
    const I = M(0), St = M(1);
    const wd = Math.max(5, C.S(r.int(5, 8))), hg = Math.max(6, C.S(r.int(7, 10)));
    for (let x = 0; x < wd; x++) for (let y = 0; y <= hg; y++) {
      const v = x % 2 === 0, hb = y % 3 === 2;
      if (v && hb) put(x, y, 1, I, SH.POST);
      else if (v) put(x, y, 1, I, y === 0 ? SH.SPIKE_DN : SH.POST);
      else if (hb) put(x, y, 1, I, SH.BAR_X);
    }
    box(-1, hg + 1, 0, wd, hg + 2, 1, St);
    for (let y = hg + 1; y >= -1; y--) { put(-1, y, 0, St); put(-1, y, 1, St, y === -1 ? SH.STAIR_INV_PX : 0); put(wd, y, 0, St); put(wd, y, 1, St, y === -1 ? SH.STAIR_INV_NX : 0); }
    for (let x = 0; x < wd; x++) put(x, hg + 3, 0, St, SH.SLAB_LO);
  });

defProp('brazier', 'any', ['free', 'wall'], ['iron (column, bowl, bracket)', 'coals (emissive)', 'stone base'],
  'fire brazier: an iron bowl of glowing coals on a column (wall: a sconce on a bracket) with real animated fire on top', (C) => {
    const { put, box, M, r, SH } = C;
    const I = M(0), Co = M(1), St = M(2);
    const fire = { kind: 'fire', size: [1.2, 1.8], hazard: !!C.hazard, light: true, color: C.fireColor || '#ff8a2a' };
    if (C.wall) {
      const y = 0;
      box(0, y - 1, 0, 0, y + 1, 0, St);
      put(0, y, 1, I, SH.BAR_Z); put(0, y - 1, 1, I, SH.STAIR_INV_NZ);
      put(0, y, 2, Co, SH.SPIKE_UP);
      C.addFx(0, y + 1, 2, fire);
      C.addFx(0, y + 2, 2, { kind: 'embers', size: [1, 4], color: fire.color });
      return;
    }
    const ph = r.int(2, 4);
    box(-1, 0, -1, 1, 0, 1, St, SH.SLAB_LO);
    for (let y = 1; y <= ph; y++) put(0, y, 0, I, SH.POST);
    for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) put(x, ph + 1, z, x || z ? I : Co, x || z ? SH.SLAB_LO : 0);
    C.addFx(0, ph + 2, 0, fire);
    C.addFx(0, ph + 3, 0, { kind: 'embers', size: [1.5, 5], color: fire.color });
  });

export const PROP_KINDS = Object.keys(PROPS);
export const PROP_INFO = Object.fromEntries(Object.values(PROPS).map((p) => [p.kind, { theme: p.theme, anchors: p.anchors, slots: p.slots, desc: p.desc }]));

// rotation k about y: (x,z) -> k0 (x,z), k1 (-z,x), k2 (-x,-z), k3 (z,-x)
const rotXZ = (k, x, z) => (k === 0 ? [x, z] : k === 1 ? [-z, x] : k === 2 ? [-x, -z] : [z, -x]);


function genProps(L, c) {
  const { W, D, H, y0, y1, mats, rand, setT, get, path, clear, N, addProp } = c;
  const clearSc = c.clearScore || clear;
  const kinds = (Array.isArray(L.kinds) ? L.kinds : []).filter((k) => PROPS[k]);
  if (!kinds.length) { console.warn(`[levelgen] props layer without valid kinds skipped`); return; }
  const count = Math.max(1, Math.round(num(L.count, 4)));
  let [smin, smax] = rangeParam(L.scale, 0.9, 1.15);
  smin = clamp(smin, 0.5, 1.8); smax = clamp(Math.max(smin, smax), 0.5, 1.8);
  const kindMats = (k) => {
    const km = L.kindMats && Array.isArray(L.kindMats[k]) ? L.kindMats[k].map((m) => Math.round(m)).filter((m) => m >= 1 && m <= N) : [];
    return km.length ? km : mats;
  };
  const start = rand.int(0, kinds.length - 1);
  const TRIES = 10;
  for (let i = 0; i < count; i++) {
    const kind = kinds[(start + i) % kinds.length], P = PROPS[kind];
    const anchor = typeof L.anchor === 'string' && P.anchors.includes(L.anchor) ? L.anchor : P.anchors[0];
    const s = rand.range(smin, smax), instSeed = rand.int(1, 2 ** 30);
    const ya = y0 + (y1 - y0) * i / count, yb = y0 + (y1 - y0) * (i + 1) / count;
    let best = null;
    for (let t = 0; t < TRIES; t++) {
      let rot, side = -1;
      if (anchor === 'wall') { side = rand.int(0, 3); rot = [3, 1, 0, 2][side]; }
      else if (anchor === 'span') rot = rand.int(0, 3);
      else rot = rand.int(0, 3);
      const len = rot % 2 === 0 ? W : D;
      // pick y first (centre-on-path stamps need it)
      const fy = rand.range(ya, yb);
      let fx = 0.5, fz = 0.5;
      if (P.centerOnPath) { const iy = clamp(Math.round(fy), 1, H - 1); fx = path[iy * 2]; fz = path[iy * 2 + 1]; }
      const pen = makePen(kindMats(kind), makeRand(instSeed), s, {
        len, wall: anchor === 'wall', anchor, clear, fx: fx - Math.floor(fx), fz: fz - Math.floor(fz),
        colorOf: c.colorOf, hazard: L.hazard != null ? !!L.hazard : c.tier >= 3, fireColor: typeof L.fireColor === 'string' ? L.fireColor : undefined,
      });
      P.fn(pen);
      const n = pen.xs.length; if (!n) break;
      // rotated bbox
      let mnx = 1e9, mxx = -1e9, mny = 1e9, mxy = -1e9, mnz = 1e9, mxz = -1e9;
      const rx = new Int32Array(n), rz = new Int32Array(n);
      for (let k = 0; k < n; k++) {
        const [a, b] = rotXZ(rot, pen.xs[k], pen.zs[k]); rx[k] = a; rz[k] = b;
        if (a < mnx) mnx = a; if (a > mxx) mxx = a; if (b < mnz) mnz = b; if (b > mxz) mxz = b;
        const y = pen.ys[k]; if (y < mny) mny = y; if (y > mxy) mxy = y;
      }
      const fitX = () => (mxx - mnx <= W - 1 ? rand.int(-mnx, W - 1 - mxx) : Math.round((W - 1 - mxx - mnx) / 2));
      const fitZ = () => (mxz - mnz <= D - 1 ? rand.int(-mnz, D - 1 - mxz) : Math.round((D - 1 - mxz - mnz) / 2));
      let tx, tz;
      if (P.centerOnPath) {
        tx = Math.floor(fx); tz = Math.floor(fz);
        if (rot % 2) { /* ring is symmetric; rotation only swaps the colour phase */ }
      } else if (anchor === 'wall') {
        if (side === 0) { tx = -mnx; tz = fitZ(); } else if (side === 1) { tx = W - 1 - mxx; tz = fitZ(); }
        else if (side === 2) { tz = -mnz; tx = fitX(); } else { tz = D - 1 - mxz; tx = fitX(); }
      } else if (anchor === 'span') {
        if (rot % 2 === 0) { tx = -mnx; tz = fitZ(); } else { tz = -mnz; tx = fitX(); }
      } else { tx = fitX(); tz = fitZ(); }
      let ty;
      const lo = Math.ceil(ya) - mny, hi = Math.floor(yb) - mxy;
      if (P.centerOnPath) ty = Math.round(fy);
      else if (lo <= hi) ty = rand.int(lo, hi);
      else {
        const lo2 = y0 - mny, hi2 = y1 - mxy;
        ty = lo2 <= hi2 ? clamp(Math.round(fy - (mny + mxy) / 2), lo2, hi2) : Math.round((y0 + y1) / 2 - (mny + mxy) / 2);
      }
      // score: path hits, overlap, clipping
      let score = rand() * 2;
      for (let k = 0; k < n; k++) {
        const x = rx[k] + tx, y = pen.ys[k] + ty, z = rz[k] + tz;
        if (x < 0 || z < 0 || x >= W || z >= D || y < 1 || y >= H) { score += 0.3; continue; }
        if (cellPathDist(path, x, y, z) < clearSc + 0.6) score += 3;
        else if (get(x, y, z)) score += 1;
      }
      score /= Math.sqrt(n);
      if (!best || score < best.score) best = { score, pen, rx, rz, tx, ty, tz, n, rot, side };
      if (P.centerOnPath && t >= 2) break;
    }
    if (!best) continue;
    const { pen, rx, rz, tx, ty, tz, n } = best;
    let cx = 0, cy = 0, cz = 0;
    const pid = addProp({ kind, anchor, rot: best.rot, side: best.side, scale: Math.round(s * 100) / 100, act: c.act });
    for (let k = 0; k < n; k++) {
      const x = rx[k] + tx, y = pen.ys[k] + ty, z = rz[k] + tz;
      cx += x; cy += y; cz += z;
      setT(x, y, z, pen.ms[k], 2, pid, rotateShape(pen.ss[k], best.rot));
    }
    for (const e of pen.fxs) {
      const [a, b] = rotXZ(best.rot, e.x, e.z);
      c.propFx.push({ ...e.f, at: [a + tx + 0.5, e.y + ty, b + tz + 0.5], pid });
    }
    c.props[pid - 1].at = [Math.round(cx / n), Math.round(cy / n), Math.round(cz / n)];
  }
}

const RELIEF_STYLES = {
  rock: { depth: [1, 4], scale: 7, coverage: 0.6, ledges: 18, alcoves: 0.3, band: 5 },
  ice: { depth: [1, 4], scale: 9, coverage: 0.55, ledges: 22, alcoves: 0.2, band: 6 },
  coral: { depth: [1, 4], scale: 4, coverage: 0.6, ledges: 0, alcoves: 0.35, band: 4 },
  cloud: { depth: [1, 5], scale: 11, coverage: 0.5, ledges: 0, alcoves: 0.15, band: 6 },
  bands: { depth: [1, 4], scale: 10, coverage: 0.7, ledges: 0, alcoves: 0.1, band: 4 },
};
export const RELIEF_STYLE_NAMES = Object.keys(RELIEF_STYLES);

// Toward-the-wall direction per side (side 0 = wall at x=0, ...): stair codes whose high half faces the wall.
const WALL_STAIR = [SHAPE.STAIR_NX, SHAPE.STAIR_PX, SHAPE.STAIR_NZ, SHAPE.STAIR_PZ];
const WALL_STAIR_INV = [SHAPE.STAIR_INV_NX, SHAPE.STAIR_INV_PX, SHAPE.STAIR_INV_NZ, SHAPE.STAIR_INV_PZ];
const STYLE_SPIKES = { rock: 0.1, ice: 0.45, coral: 0.04, cloud: 0, bands: 0.03 };

// Engine wall mapping (game.js _buildWalls): each wall is one plane spanning the wall width once (u) and
// repeating every W blocks vertically with MirroredRepeat; image row 0 is the top (flipY).
function wallMapUV(side, u, y, W, D) {
  const a = side < 2 ? (u + 0.5) / D : (u + 0.5) / W;
  // side 0 = '-x' wall (u runs 1 - z/D), 1 = '+x' (z/D), 2 = '-z' (x/W), 3 = '+z' (1 - x/W)
  const tu = side === 0 || side === 3 ? 1 - a : a;
  const tv = mirror01((y + 0.5) / W);
  return [tu, 1 - tv];
}

function genRelief(L, c) {
  const { W, D, y0, y1, mats, rand, setT, path, clear, N } = c;
  const style = RELIEF_STYLES[L.style] ? L.style : 'rock', st = RELIEF_STYLES[style];
  let [dmin, dmax] = rangeParam(L.depth, st.depth[0], st.depth[1]);
  // a wider shaft gets deeper relief (DEPTH.md 27), so the walls fill the same share of the cross-section
  const sw = c.sW || 1, dcap = Math.max(5, Math.round(5 * sw));
  dmin = clamp(Math.round(dmin * sw), 1, dcap); dmax = clamp(Math.round(Math.max(dmin, dmax * sw)), 1, dcap);
  const coverage = clamp(num(L.coverage, st.coverage), 0.05, 1);
  const scale = Math.max(2, num(L.scale, st.scale));
  const band = Math.max(1, Math.round(num(L.band, st.band)));
  const ledges = Math.max(0, Math.round(num(L.ledges, st.ledges)));
  const alcoves = clamp(num(L.alcoves, st.alcoves), 0, 1);
  const vein = Number.isInteger(L.vein) && L.vein >= 1 && L.vein <= N ? L.vein : 0;
  const veinChance = clamp(num(L.veinChance, 0.04), 0, 0.5);
  const bevel = clamp(num(L.bevel, 0.65), 0, 1);
  const spikes = clamp(num(L.spikes, STYLE_SPIKES[style]), 0, 1);
  const spikeMat = Number.isInteger(L.spikeMat) && L.spikeMat >= 1 && L.spikeMat <= N ? L.spikeMat : 0;
  const sides = Array.isArray(L.sides) ? L.sides.filter((s) => s >= 0 && s <= 3) : [0, 1, 2, 3];
  const seed = rand.int(1, 2 ** 30);
  const M = (i) => mats[Math.min(i, mats.length - 1)];
  const thr = clamp(0.5 + (0.5 - coverage) * 0.7, 0.05, 0.95);
  const minDist = (c.reliefGap != null ? c.reliefGap : clear + 0.9);
  const lenOf = (side) => (side < 2 ? D : W);
  const cellOf = (side, u, k) => (side === 0 ? [k, u] : side === 1 ? [W - 1 - k, u] : side === 2 ? [u, k] : [u, D - 1 - k]);
  const ledgeOff = rand.int(0, 50);
  // art-driven relief: blend the wall texture brightness into the noise (dark cracks sink, bright stones rise)
  const art = c.art && c.art.wall && L.art !== false ? c.art : null;
  const artMix = art ? clamp(num(L.artMix, num(c.artMix, 0.45)), 0, 1) : 0;
  const skip = c.skipCell || null;
  const depthAt = (side, u, y) => {
    const ss = seed + side * 7919;
    let n;
    if (style === 'bands') { const bi = Math.floor(y / band); n = fbm(u / scale, bi * 0.61, ss) * 0.8 + hash3(bi, side, ss) * 0.3; }
    else n = fbm(u / scale, y / (scale * (style === 'cloud' ? 0.8 : 1.4)), ss);
    if (artMix > 0) {
      const [tu, tv] = wallMapUV(side, u, y, W, D);
      const b = sampleMap(art.wall, art.size, tu, tv);
      // centre the brightness on the threshold so mid-grey keeps the noise's coverage
      n = n * (1 - artMix) + (thr + (b - 0.5) * 1.1) * artMix;
    }
    let d = 0;
    if (n > thr) d = Math.round(dmin + (dmax - dmin) * Math.pow(clamp((n - thr) / (1 - thr) * 1.3, 0, 1), 1.4));
    if (ledges > 0) {
      const ly = ((y + ledgeOff) % ledges + ledges) % ledges;
      if (ly < 2 && fbm(u / 5, Math.floor((y + ledgeOff) / ledges) * 3.1, ss + 50) > 0.45) d = Math.min(dmax + 2, Math.max(d, dmin) + (ly === 1 ? 2 : 1));
    }
    if (alcoves > 0 && d > 1 && vnoise(u / 2.5, y / 3, ss + 77) > 1 - alcoves * 0.45) d = 1;
    return d;
  };
  const ok = (x, y, z) => cellPathDist(c.path, x, y, z) >= minDist && !(skip && skip(x, y, z));
  for (const side of sides) {
    const len = lenOf(side);
    for (let u = 0; u < len; u++) {
      let dBelow = depthAt(side, u, y0 - 1), d = depthAt(side, u, y0);
      for (let y = y0; y < y1; y++) {
        const dAbove = depthAt(side, u, y + 1);
        if (d) {
          let placed = 0;
          for (let k = 0; k < d; k++) {
            const [x, z] = cellOf(side, u, k);
            if (!ok(x, y, z)) break;
            let m;
            const outer = k === d - 1;
            if (style === 'rock') m = mats[((Math.floor((y + fbm(u / 6, y / 6, seed + 3) * 4) / band) % mats.length) + mats.length) % mats.length];
            else if (style === 'bands') m = mats[((Math.floor(y / band) + side) % mats.length + mats.length) % mats.length];
            else if (style === 'ice') m = outer ? M(1) : M(0);
            else if (style === 'coral') m = mats[Math.floor(vnoise(u / 2, y / 2, seed + 5 + side) * mats.length * 0.999)];
            else m = dBelow <= k ? M(1) : M(0); // cloud: shaded underside
            if (vein && hash3(u * 31 + k, y, seed + side) < veinChance) m = vein;
            // bevels: the exposed lip of a ledge becomes a stair, the lip of an overhang an upside-down stair
            let sh = 0;
            const upOpen = dAbove <= k, dnOpen = dBelow <= k;
            if (bevel > 0 && style !== 'cloud' && hash3(u * 7 + k, y, seed + 31 + side) < bevel) {
              if (upOpen && !dnOpen) sh = WALL_STAIR[side];
              else if (dnOpen && !upOpen) sh = WALL_STAIR_INV[side];
              else if (upOpen && dnOpen && d >= 2) sh = hash3(u, y, seed + 37) < 0.5 ? SHAPE.SLAB_LO : SHAPE.SLAB_HI;
            }
            setT(x, y, z, m, 1, 0, sh); placed++;
            if (outer && placed === d) {
              const hs = hash3(u, y, seed + 9 + side);
              if (style === 'ice' && mats.length >= 3 && dnOpen && hs < spikes) {
                // icicles: 1-4 blocks, thin, ending in a point
                const il = 1 + Math.floor(hash3(u, y, seed + 13) * 4);
                for (let j = 1; j <= il; j++) {
                  if (!ok(x, y - j, z) || y - j < y0) break;
                  setT(x, y - j, z, spikeMat || M(2), 1, 0, j === il ? SHAPE.SPIKE_DN : j === 1 ? 0 : SHAPE.POST);
                }
              } else if (style !== 'ice' && dnOpen && d >= 2 && hs < spikes) {
                // stalactite: 1-2 blocks with a point
                const il = 1 + Math.floor(hash3(u, y, seed + 17) * 2);
                for (let j = 1; j <= il; j++) {
                  if (!ok(x, y - j, z) || y - j < y0) break;
                  setT(x, y - j, z, spikeMat || m, 1, 0, j === il ? SHAPE.SPIKE_DN : 0);
                }
              } else if (upOpen && d >= 2 && hash3(u, y, seed + 19 + side) < spikes * 0.5 && ok(x, y + 1, z) && y + 1 < y1) {
                setT(x, y + 1, z, spikeMat || m, 1, 0, SHAPE.SPIKE_UP);   // stalagmite tooth on a ledge
              } else if (style === 'coral' && mats.length >= 2 && hash3(u, y, seed + 21 + side) < 0.07 && k + 1 < 6) {
                const [x2, z2] = cellOf(side, u, k + 1);
                if (ok(x2, y, z2)) setT(x2, y, z2, mats[mats.length - 1], 1, 0, SHAPE.SPIKE_UP);
              }
            }
          }
        }
        dBelow = d; d = dAbove;
      }
    }
  }
}

// ---------------- plates: full-shaft plates (slabs) with one small hole around the safe path
function genPlates(L, c) {
  const { W, D, y0, y1, mats, rand, setT, path, clear } = c;
  const count = Math.max(1, Math.round(num(L.count, 3)));
  const [emin, emax] = rangeParam(L.hole, 0.3, 1.0);       // extra hole radius beyond `clear`
  const slab = L.slab !== false;
  const rimMat = Number.isInteger(L.rim) ? L.rim : 0;
  const span = y1 - y0;
  for (let i = 0; i < count; i++) {
    const iy = Math.floor(y0 + (i + 0.5) * span / count);
    const extra = rand.range(emin, emax);
    const R = clear + extra;
    const ang = rand() * TAU, off = rand() * extra * 0.8;
    const hx = path[iy * 2] + Math.cos(ang) * off, hz = path[iy * 2 + 1] + Math.sin(ang) * off;
    const sh = slab ? (i % 2 ? SHAPE.SLAB_LO : SHAPE.SLAB_HI) : 0;
    const off2 = rand.int(0, mats.length - 1);
    for (let iz = 0; iz < D; iz++) for (let ix = 0; ix < W; ix++) {
      const qx = clamp(hx, ix, ix + 1) - hx, qz = clamp(hz, iz, iz + 1) - hz;
      const d = Math.hypot(qx, qz);
      if (d < R) continue;
      let m = mats[(Math.floor((d - R) / 2) + off2) % mats.length];
      if (rimMat && d < R + 1) m = rimMat;
      setT(ix, iy, iz, m, 0, 0, sh);
    }
  }
}

// ---------------- steps: stair-stepped ledges winding down around the four walls
function genSteps(L, c) {
  const { W, D, y0, y1, mats, rand, setT } = c;
  const count = Math.max(1, Math.round(num(L.count, 1)));
  const depth = clamp(Math.round(num(L.depth, 3)), 1, 6);
  const run = clamp(Math.round(num(L.run, 1)), 1, 3);
  const thick = clamp(Math.round(num(L.thickness, 2)), 1, 3);
  const gaps = clamp(num(L.gaps, 0.12), 0, 0.6);
  // perimeter walk: -z wall (+x), +x wall (+z), +z wall (-x), -x wall (-z)
  const per = [];
  for (let x = 0; x < W; x++) per.push([2, x, 1, 0]);
  for (let z = 0; z < D; z++) per.push([1, z, 0, 1]);
  for (let x = W - 1; x >= 0; x--) per.push([3, x, -1, 0]);
  for (let z = D - 1; z >= 0; z--) per.push([0, z, 0, -1]);
  const P = per.length;
  const cellOf = (side, u, k) => (side === 0 ? [k, u] : side === 1 ? [W - 1 - k, u] : side === 2 ? [u, k] : [u, D - 1 - k]);
  for (let n = 0; n < count; n++) {
    let s = rand.int(0, P - 1), y = y1 - 1 - Math.floor(n * (y1 - y0) / count / 3);
    const dir = rand() < 0.5 ? 1 : -1;
    const m = mats[n % mats.length], under = mats[(n + 1) % mats.length];
    let gapRun = 0;
    for (let k = 0; y - thick >= y0; k++) {
      const [side, u, tx, tz] = per[((s % P) + P) % P];
      // going "down" along the walk: climbing back the other way
      const climb = (tx * dir) > 0 ? SHAPE.STAIR_NX : (tx * dir) < 0 ? SHAPE.STAIR_PX : (tz * dir) > 0 ? SHAPE.STAIR_NZ : SHAPE.STAIR_PZ;
      if (gapRun > 0) gapRun--;
      else if (rand() < gaps * 0.25) gapRun = rand.int(2, 4);
      if (!gapRun) for (let q = 0; q < depth; q++) {
        const [x, z] = cellOf(side, u, q);
        setT(x, y, z, m, 1, 0, climb);
        for (let t = 1; t < thick; t++) setT(x, y - t, z, under, 1, 0, t === thick - 1 ? WALL_STAIR_INV[side] : 0);
      }
      s += dir;
      if ((k + 1) % run === 0) y--;
    }
  }
}

const GENERATORS = {
  spiral: genSpiral, rings: genRings, beams: genBeams, blobs: genBlobs, pillars: genPillars,
  shelves: genShelves, grid: genGrid, funnel: genFunnel, debris: genDebris,
  props: genProps, relief: genRelief, plates: genPlates, steps: genSteps, wallart: genWallArt,
  movers: null, fx: null, veil: null, wind: null, dressing: null,   // deferred: run after the carve (levelgen-depth.js, levelgen-scene.js)
};
export const GEN_NAMES = Object.keys(GENERATORS);
const TAGGED = new Set(['props', 'relief', 'steps', 'wallart']);
const DEFERRED = new Set(['movers', 'fx', 'veil', 'wind', 'dressing']);

// ---------------------------------------------------------------- fragment cleanup
// 26-connected components of solid voxels above the floor. A component is deleted if it holds prop
// voxels, has < minSize voxels, and either does not touch a wall or consists only of prop voxels
// (dust left by the safe-path carve). Returns voxels removed.
export function solidComponents(vox, W, H, D, visit) {
  const WD = W * D, seen = new Uint8Array(vox.length), stack = new Int32Array(vox.length), comp = [];
  for (let s0 = WD; s0 < vox.length; s0++) {
    if (!vox[s0] || seen[s0]) continue;
    let sp = 0; stack[sp++] = s0; seen[s0] = 1; comp.length = 0;
    while (sp) {
      const i = stack[--sp]; comp.push(i);
      const iy = Math.floor(i / WD), r = i - iy * WD, iz = Math.floor(r / W), ix = r - iz * W;
      for (let dy = -1; dy <= 1; dy++) {
        const y = iy + dy; if (y < 1 || y >= H) continue;
        for (let dz = -1; dz <= 1; dz++) {
          const z = iz + dz; if (z < 0 || z >= D) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const x = ix + dx; if (x < 0 || x >= W) continue;
            const j = x + z * W + y * WD;
            if (vox[j] && !seen[j]) { seen[j] = 1; stack[sp++] = j; }
          }
        }
      }
    }
    visit(comp);
  }
}
function touchesWall(i, W, D) {
  const r = i % (W * D), iz = Math.floor(r / W), ix = r - iz * W;
  return ix === 0 || iz === 0 || ix === W - 1 || iz === D - 1;
}

// ---------------------------------------------------------------- build
export const MIN_PROP_FRAGMENT = 12;
const ANIMS = new Set(['lava', 'water', 'pulse', 'flicker']);
// small props that look right standing on the floor (used when recipe.floor.props is not given)
const GROUND_PROPS = new Set(['barrels', 'crystals', 'brazier', 'kelp', 'coraltree', 'clam', 'checker', 'anchor', 'scaffold', 'lantern', 'winch', 'spiralstair', 'portcullis', 'windmill', 'pinwheel', 'eyebeast']);

export function buildLevel(recipe, seed, opts = {}) {
  const size = Array.isArray(recipe.size) ? recipe.size : [28, 360, 28];
  const W = Math.max(12, Math.round(size[0] || 28));
  const H = Math.max(64, Math.round(size[1] || 360));
  const D = Math.max(12, Math.round(size[2] || 28));
  const palette = Array.isArray(recipe.palette) && recipe.palette.length ? recipe.palette : ['#888888'];
  const N = Math.min(254, palette.length);
  const materials = [null];
  for (let i = 0; i < N; i++) {
    const o = (Array.isArray(recipe.materials) && recipe.materials[i]) || {};
    const mt = { color: palette[i], emissive: clamp(num(o.emissive, 0), 0, 1), tex: o.tex === 'none' ? 'none' : 'blocks', hazard: o.hazard === true };
    if (o.bulb === true) mt.bulb = true;      // a Christmas light (src/fx-xmas.js gives it its halo)
    if (ANIMS.has(o.anim)) mt.anim = o.anim;
    materials.push(mt);
  }
  const colorOf = (m) => (materials[m] && materials[m].color) || '#ffffff';
  // difficulty tier (DEPTH.md section 4): explicit recipe values win over the tier defaults
  const tier = clamp(Math.round(num(recipe.difficulty, 1)), 1, MAX_TIER), T = TIERS[tier];
  const clear = clamp(num(recipe.clear, T.clear), 1.7, 6);
  const maxDrift = clamp(num(recipe.drift, T.drift), 0.04, 0.19);
  const core = clamp(num(recipe.core, CORE_MIN), CORE_MIN, Math.max(CORE_MIN, clear));
  const RP = recipe.path || {};
  const pathP = {
    maxDrift,
    segMin: Math.max(4, Math.round(num(RP.segMin, T.segMin))),
    segExtra: Math.max(0, Math.round(num(RP.segExtra, T.segExtra))),
    reach: rangeParam(RP.reach, T.reach[0], T.reach[1]),
  };
  // DEPTH.md 27: the path wanders over the whole width of a wider shaft
  const SZ = sizeScale(W, H, D);
  if (SZ.sW !== 1) pathP.reach = pathP.reach.map((v) => v * SZ.sW);
  const baseSeed = (seedToInt(seed) ^ hashStr(String(recipe.id || ''))) >>> 0;
  const rand = makeRand(baseSeed);
  const art = recipe.reliefArt === false ? null : (opts && opts.relief) || null;
  const artMix = typeof recipe.reliefArt === 'number' ? clamp(recipe.reliefArt, 0, 1) : 0.45;

  const vox = new Uint8Array(W * H * D);
  const shp = new Uint8Array(W * H * D);       // block shape per cell (src/shapes.js), 0 = cube
  const tags = new Uint8Array(W * H * D);      // 0 = generic layer, 1 = relief, 2 = prop, 3 = ground, 4 = mover / effect anchor
  const propIds = new Uint16Array(W * H * D);  // 1-based index into props, 0 = none
  const skn = new Uint8Array(W * H * D);       // art skin per cell (DEPTH.md 7): 0 material, 1 floor art, 2..5 wall art of side 0..3
  const WD = W * D;
  const clearIdx = (i) => { vox[i] = 0; shp[i] = 0; tags[i] = 0; propIds[i] = 0; skn[i] = 0; };
  const sceneDef = recipe.scene && typeof recipe.scene === 'object' ? recipe.scene : null;

  // pool (at least 4 cells from walls)
  // (scene.pool: on the painted pool)
  const SP = scenePool(sceneDef, W, D);
  const px0 = SP ? SP.px0 : rand.int(4, W - 6), pz0 = SP ? SP.pz0 : rand.int(4, D - 6);
  const pool = { cx: px0 + 1, cz: pz0 + 1 };
  // round 6 trials (DEPTH.md 28-31) are planned before the path, which is then built around them
  const trialItems = planTrials(recipe, { H, spawnY: H - 2 }, makeRand((baseSeed ^ 0x7E1A15) >>> 0));
  const { path, spawn, topY, botY } = trialItems ? buildPathPlanned(H, W, D, clear, pool, rand, pathP, trialItems) : buildPath(H, W, D, clear, pool, rand, pathP);
  const water = { x0: px0, z0: pz0, x1: px0 + 1, z1: pz0 + 1 };
  const exit = sceneExit(sceneDef, W, D) || planExit(W, D, water);
  const plateY = new Uint8Array(H);   // rows holding plates (veil fairness)

  const yMin = BOTTOM_CLEAR + 1, yMax = spawn.y - TOP_CLEAR - 1;
  // acts (optional): named vertical sections of the journey
  const acts = (Array.isArray(recipe.acts) ? recipe.acts : []).map((a, i) => {
    const [lo, hi] = rangeParam(a && a.y, 0, 1);
    return {
      id: String((a && a.id) || `act${i + 1}`), name: String((a && a.name) || (a && a.id) || `Act ${i + 1}`),
      y0: clamp(Math.floor(Math.min(lo, hi) * H), yMin, yMax), y1: clamp(Math.floor(Math.max(lo, hi) * H), yMin, yMax),
    };
  });
  const actById = new Map(acts.map((a) => [a.id, a]));
  const actAtY = (y) => { for (const a of acts) if (y >= a.y0 && y < a.y1) return a.id; return null; };

  // layers
  const layers = Array.isArray(recipe.layers) ? recipe.layers : [];
  const layerCounts = [];
  const props = [];
  const propFx = [];
  const deferred = [];
  let lowRelief = null;           // the lowest relief layer, continued down to the floor later
  let lowWallArt = null;          // the lowest wall-art layer, likewise
  const propMatsByKind = {};       // for ground props: the mats each kind uses in the lowest act that has it
  const layerRand = (li) => makeRand((baseSeed + Math.imul(li + 1, 0x9E3779B1)) >>> 0);
  const layerMats = (L) => {
    let mats = (Array.isArray(L.mats) ? L.mats : []).map((m) => Math.round(m)).filter((m) => m >= 1 && m <= N);
    if (!mats.length) mats = [1];
    return mats;
  };
  layers.forEach((L0, li) => {
    const L = scaleLayer(L0, SZ, T);
    const gen = L && L.gen;
    if (!(gen in GENERATORS)) { console.warn(`[levelgen] unknown generator "${gen}" skipped`); layerCounts.push(0); return; }
    const act = L.act != null ? actById.get(String(L.act)) : null;
    let lo, hi;
    if (L.y == null && act) { lo = act.y0 / H; hi = act.y1 / H; } else [lo, hi] = rangeParam(L.y, 0.1, 0.9);
    const y0 = clamp(Math.floor(Math.min(lo, hi) * H), yMin, yMax);
    const y1 = clamp(Math.floor(Math.max(lo, hi) * H), yMin, yMax);
    if (y1 - y0 < 2) { layerCounts.push(0); return; }
    const mats = layerMats(L);
    if (DEFERRED.has(gen)) { deferred.push({ L, li, y0, y1, mats }); layerCounts.push(0); return; }
    if (gen === 'relief' && (!lowRelief || y0 < lowRelief.y0)) lowRelief = { L, li, y0, y1, mats };
    if (gen === 'wallart' && (!lowWallArt || y0 < lowWallArt.y0)) lowWallArt = { L, li, y0, y1, mats };
    if (gen === 'props') for (const k of L.kinds || []) {
      const km = L.kindMats && Array.isArray(L.kindMats[k]) ? L.kindMats[k] : L.mats;
      if (!propMatsByKind[k] || y0 < propMatsByKind[k].y0) propMatsByKind[k] = { y0, mats: km };
    }
    let count = 0;
    const tagged = TAGGED.has(gen);
    const tol = tagged ? 4 : 2;
    const setT = (ix, iy, iz, m, tag = 0, pid = 0, sh = 0, sk = 0) => {
      if (iy < y0 - tol || iy > y1 + tol) return; // small tolerance for baskets / tips
      if (ix < 0 || iz < 0 || iy < 1 || ix >= W || iz >= D || iy >= H) return;
      const i = ix + iz * W + iy * WD;
      if (!vox[i]) count++;
      vox[i] = m; tags[i] = tag; propIds[i] = pid; shp[i] = sh; skn[i] = sk;
      if (gen === 'plates') plateY[iy] = 1;
    };
    const lset = (ix, iy, iz, m, sh = 0) => setT(ix, iy, iz, m, 0, 0, sh);
    const get = (ix, iy, iz) => (ix < 0 || iz < 0 || iy < 0 || ix >= W || iz >= D || iy >= H ? 0 : vox[ix + iz * W + iy * WD]);
    const actId = act ? act.id : null;
    const addProp = (rec) => { props.push({ ...rec, act: actId, layer: li }); return props.length; };
    GENERATORS[gen](L, {
      W, H, D, vox, set: lset, setT, get, y0, y1, mats, rand: layerRand(li), path, N, clear, props, addProp, act: actId,
      colorOf, tier, propFx, art, artMix, sW: SZ.sW,
    });
    layerCounts.push(count);
  });

  // keep top and bottom of the shaft fully clear (the floor stage below builds the bottom again)
  for (let iy = 1; iy < H; iy++) {
    if (iy <= BOTTOM_CLEAR || iy >= spawn.y - TOP_CLEAR) for (let i = iy * WD; i < (iy + 1) * WD; i++) clearIdx(i);
  }
  // a mirror band (DEPTH.md 30) is carved roomier: inverted controls should disorient, not pin you to a wall
  const rowR = trialItems && trialItems.some((f) => f.type === 'mirror') ? new Float32Array(H).fill(clear) : null;
  if (rowR) for (const f of trialItems) if (f.type === 'mirror') for (let y = Math.max(1, f.lo); y <= Math.min(H - 1, f.hi); y++) rowR[y] = clear + TRIAL_RULES.mirror.room;
  const carve = () => {
    for (let iy = 1; iy < H; iy++) {
      const r = rowR ? rowR[iy] : clear, rr = r * r;
      const cx = path[iy * 2], cz = path[iy * 2 + 1];
      for (let iz = Math.max(0, Math.floor(cz - r - 1)); iz <= Math.min(D - 1, Math.ceil(cz + r + 1)); iz++)
        for (let ix = Math.max(0, Math.floor(cx - r - 1)); ix <= Math.min(W - 1, Math.ceil(cx + r + 1)); ix++) {
          // closest point of the cell square to the path centre
          const qx = clamp(cx, ix, ix + 1) - cx, qz = clamp(cz, iz, iz + 1) - cz;
          if (qx * qx + qz * qz < rr) { const i = ix + iz * W + iy * WD; if (vox[i]) clearIdx(i); }
        }
    }
    // below the last key the column over the pool and its rim is open (DEPTH.md 34): the pool is seen opening, and a
    // player who leaves the path late is not stopped by a ledge right above it
    for (let iy = 1; iy < poolOpen; iy++) for (let iz = pz0 - 1; iz <= pz0 + 2; iz++) for (let ix = px0 - 1; ix <= px0 + 2; ix++) { const i = ix + iz * W + iy * WD; if (vox[i]) clearIdx(i); }
  };
  const keyRows = (trialItems || []).filter((f) => f.type === 'key').map((f) => f.ky), poolOpen = keyRows.length ? Math.min(...keyRows) : 0;
  carve();

  // floor layer (y = 0) + pool
  const floorMat = Number.isInteger(recipe.floorMat) && recipe.floorMat >= 1 && recipe.floorMat <= N ? recipe.floorMat : N;
  vox.fill(floorMat, 0, WD);
  for (const [dx, dz] of [[0, 0], [1, 0], [0, 1], [1, 1]]) vox[(px0 + dx) + (pz0 + dz) * W] = WATER;

  // ---- depth pass context (levelgen-depth.js)
  const movers = [], fx = [], moverBoxes = [];
  const X = {
    W, H, D, WD, N, vox, shp, tags, path, clear, core, tier, T, spawn, exit, art, artMix,
    lim: levelLimits(W, H, D), budget: modelBudget(W, H, D),
    pool, movers, fx, moverBoxes, propFx, zones: [], models: [], art: (opts && opts.relief) || null, plateY, materials, dark: !!(recipe.theme && recipe.theme.visibility),
    yLo: 14, yHi: spawn.y - 14,
    clearIdx,
    setCell(x, y, z, m, tag = 4, sh = 0, sk = 0) {
      if (x < 0 || z < 0 || y < 1 || x >= W || z >= D || y >= H) return;
      const i = x + z * W + y * WD; vox[i] = m; shp[i] = sh; tags[i] = tag; propIds[i] = 0; skn[i] = sk;
    },
    solid: (x, y, z) => x >= 0 && z >= 0 && y >= 0 && x < W && z < D && y < H && vox[x + z * W + y * WD] > 0 && vox[x + z * W + y * WD] !== WATER,
    shapeAt: (x, y, z) => shp[x + z * W + y * WD],
    propAlive: (pid) => {
      if (!X._alive) { X._alive = new Uint8Array(props.length + 2); for (let i = WD; i < vox.length; i++) if (propIds[i] && vox[i]) X._alive[propIds[i]] = 1; }
      return !!X._alive[pid];
    },
    hasProp: (k) => !!PROPS[k] && !PROPS[k].anchors.every((a) => a === 'span'),
  };
  X.water = water;
  const TRI = applyTrials(X, trialItems, recipe);
  X.warps = TRI.warps;

  // ---- floor terrain (recipe.floor, with defaults from the lowest act)
  const F = recipe.floor === false ? null : (recipe.floor && typeof recipe.floor === 'object' ? recipe.floor : {});
  let ground = { top: 1 };
  if (F) {
    const lrM = lowRelief ? lowRelief.mats : [floorMat];
    X.floorStyle = lowRelief && RELIEF_STYLES[lowRelief.L.style] ? lowRelief.L.style : 'rock';
    const lowKinds = Object.entries(propMatsByKind).filter(([k]) => GROUND_PROPS.has(k)).sort((a, b) => a[1].y0 - b[1].y0).map(([k]) => k).slice(0, 3);
    X.floorDefaults = [lrM[0], lrM[1] || lrM[0], lrM[2] || lrM[1] || lrM[0]];
    X.floorDefaults.props = lowKinds;
    X.bottomRelief = (skip) => { for (const lr of [lowRelief, lowWallArt]) if (lr) bottomOne(lr, skip); };
    const bottomOne = (low, skip) => {
      const { L, li, mats } = low;
      const yTop = low.y0;
      const setT = (ix, iy, iz, m, tag = 1, pid = 0, sh = 0, sk = 0) => {
        if (iy < 1 || iy >= yTop || ix < 0 || iz < 0 || ix >= W || iz >= D) return;
        if (L.gen === 'wallart' && skip && skip(ix, iy, iz)) return;
        const i = ix + iz * W + iy * WD;
        if (vox[i] && tags[i] === 3) return;          // terrain wins over wall relief
        vox[i] = m; tags[i] = tag; propIds[i] = pid; shp[i] = sh; skn[i] = sk;
      };
      if (L.gen === 'wallart') genWallArt(L, { W, H, D, y0: 1, y1: yTop, mats, setT, art: opts && opts.relief });
      else genRelief(L, { W, H, D, y0: 1, y1: yTop, mats, rand: layerRand(li), setT, path, clear, N, art, artMix, skipCell: skip, sW: SZ.sW });
    };
    X.groundProp = (kind, km, prand, okCell, groundTop, site) => {
      const P = PROPS[kind];
      if (!P) return false;
      const mats0 = (Array.isArray(km) && km.length ? km : (propMatsByKind[kind] && propMatsByKind[kind].mats) || lrM)
        .map((m) => Math.round(m)).filter((m) => m >= 1 && m <= N);
      const mats = mats0.length ? mats0 : [1];
      const anchor = P.anchors.includes('free') ? 'free' : P.anchors[0];
      if (anchor === 'span') return false;
      for (let t = 0; t < 14; t++) {
        const rot = prand.int(0, 3), s = prand.range(0.8, 1.0);
        const pen = makePen(mats, makeRand(prand.int(1, 2 ** 30)), s, { len: W, wall: anchor === 'wall', anchor, clear, fx: 0.5, fz: 0.5, colorOf, hazard: false });
        P.fn(pen);
        const n = pen.xs.length; if (!n) return false;
        let mnx = 1e9, mxx = -1e9, mny = 1e9, mnz = 1e9, mxz = -1e9;
        const rx = new Int32Array(n), rz = new Int32Array(n);
        for (let k = 0; k < n; k++) {
          const [a, b] = rotXZ(rot, pen.xs[k], pen.zs[k]); rx[k] = a; rz[k] = b;
          if (a < mnx) mnx = a; if (a > mxx) mxx = a; if (b < mnz) mnz = b; if (b > mxz) mxz = b; if (pen.ys[k] < mny) mny = pen.ys[k];
        }
        if (mxx - mnx > W - 1 || mxz - mnz > D - 1) return false;
        let tx, tz;
        if (anchor === 'wall') {
          const side = [3, 1, 0, 2].indexOf(rot);   // rot -> side, as in genProps
          if (side === 0) { tx = -mnx; tz = prand.int(-mnz, D - 1 - mxz); } else if (side === 1) { tx = W - 1 - mxx; tz = prand.int(-mnz, D - 1 - mxz); }
          else if (side === 2) { tz = -mnz; tx = prand.int(-mnx, W - 1 - mxx); } else { tz = D - 1 - mxz; tx = prand.int(-mnx, W - 1 - mxx); }
        } else if (site) { tx = site.x - Math.round((mnx + mxx) / 2); tz = site.z - Math.round((mnz + mxz) / 2); }
        else { tx = prand.int(-mnx, W - 1 - mxx); tz = prand.int(-mnz, D - 1 - mxz); }
        let gt = 0, bad = false;
        for (let k = 0; k < n && !bad; k++) {
          const x = rx[k] + tx, z = rz[k] + tz;
          if (!okCell(x, z)) bad = true;
          else if (pen.ys[k] === mny) gt = Math.max(gt, groundTop(x, z));
        }
        if (bad) continue;
        const ty = gt + 1 - mny;
        let over = 0;
        for (let k = 0; k < n && !bad; k++) {
          const x = rx[k] + tx, y = pen.ys[k] + ty, z = rz[k] + tz;
          if (y < 1 || y >= H) { bad = true; break; }
          if (cellPathDist(path, x, y, z) < clear + 0.3) bad = true;
          else if (vox[x + z * W + y * WD]) over++;
        }
        if (bad || over > n * 0.15) continue;
        props.push({ kind, anchor, rot, side: -1, scale: Math.round(s * 100) / 100, act: null, layer: -1, ground: true });
        const pid = props.length;
        let cx = 0, cy = 0, cz = 0;
        for (let k = 0; k < n; k++) {
          const x = rx[k] + tx, y = pen.ys[k] + ty, z = rz[k] + tz, i = x + z * W + y * WD;
          vox[i] = pen.ms[k]; shp[i] = rotateShape(pen.ss[k], rot); tags[i] = 2; propIds[i] = pid; skn[i] = 0;
          cx += x; cy += y; cz += z;
        }
        props[pid - 1].at = [Math.round(cx / n), Math.round(cy / n), Math.round(cz / n)];
        for (const e of pen.fxs) { const [a, b] = rotXZ(rot, e.x, e.z); propFx.push({ ...e.f, hazard: false, at: [a + tx + 0.5, e.y + ty, b + tz + 0.5], pid }); }
        return true;
      }
      return false;
    };
    if (sceneDef) {
      X.sceneDef = sceneDef;
      X.scene = classifyScene(sceneDef, opts && opts.relief, W, D, pool);
      ground = buildSceneFloor(X, F, makeRand((baseSeed ^ 0x5CE7E) >>> 0));
    } else ground = buildFloor(X, F, makeRand((baseSeed ^ 0x5F1007) >>> 0));
  }

  // ---- movers and effects (deferred layers), then effects carried by props
  // timed movers first (their approach must stay clear of other movers), then movers / fx, then wind
  const order = (d) => (d.L.gen === 'movers' && d.L.timed === true ? 0 : d.L.gen === 'wind' ? 2 : 1);
  for (const { L, li, y0, y1, mats } of [...deferred].sort((a, b) => order(a) - order(b) || a.li - b.li)) {
    if (L.gen === 'veil' || L.gen === 'dressing') continue;
    const lr = layerRand(li);
    const n = L.gen === 'movers' ? genMovers(L, X, lr, y0, y1, mats) : L.gen === 'wind' ? genWind(L, X, lr, y0, y1) : genFx(L, X, lr, y0, y1, mats);
    layerCounts[li] = n;
  }
  finishFx(X);

  // ---- invariants (safety net: these passes only remove blocks or swap materials)
  carve();
  // invariant 3: the column above the pool stays open while the path is still at the pool
  const R0 = clear + 0.5;
  for (let iy = 1; iy <= botY + 4; iy++) for (let iz = 0; iz < D; iz++) for (let ix = 0; ix < W; ix++) {
    const qx = clamp(pool.cx, ix, ix + 1) - pool.cx, qz = clamp(pool.cz, iz, iz + 1) - pool.cz;
    if (qx * qx + qz * qz < R0 * R0) clearIdx(ix + iz * W + iy * WD);
  }
  // nothing kills below y = 14 or near the spawn: hazard materials there become their `alt` material
  const altOf = (m) => {
    const o = (Array.isArray(recipe.materials) && recipe.materials[m - 1]) || {};
    const a = Math.round(num(o.alt, 0));
    return a >= 1 && a <= N && !materials[a].hazard ? a : floorMat;
  };
  if (materials.some((m) => m && m.hazard)) {
    for (let i = WD; i < vox.length; i++) {
      const m = vox[i];
      if (!m || m === WATER || !materials[m].hazard) continue;
      const y = Math.floor(i / WD);
      if (y < X.yLo || y > X.yHi) vox[i] = altOf(m);
    }
  }
  // cleanup: prop fragments (< 12 voxels, floating or pure prop dust) and relief cut off from its wall
  // (and bits of a lantern string the safe path cut off at both ends)
  let cleaned = 0;
  const strings = (recipe.layers || []).some((L) => L && L.string > 0);
  solidComponents(vox, W, H, D, (comp) => {
    let hasProp = false, allProp = true, wall = false, hasRelief = false, ground3 = false;
    for (const i of comp) {
      const t = tags[i];
      if (t === 2) hasProp = true; else allProp = false;
      if (t === 1) hasRelief = true;
      if (t === 3 || i < WD * 2) ground3 = true;
      if (!wall && touchesWall(i, W, D)) wall = true;
    }
    const dust = hasProp && comp.length < MIN_PROP_FRAGMENT && (!wall || allProp) && !(ground3 && !allProp);
    const loose = hasRelief && !wall && !ground3;
    const snipped = strings && !wall && !ground3 && comp.length < 24 && comp.some((i) => shp[i] === SHAPE.BAR_X || shp[i] === SHAPE.BAR_Z);
    if (!dust && !loose && !snipped) return;
    for (const i of comp) { clearIdx(i); cleaned++; }
  });
  // edge glow: exposed blocks at the tube's edge take an emissive material (dark levels: hard but fair)
  const EG = recipe.edgeGlow;
  if (EG && Number.isInteger(EG.mat) && EG.mat >= 1 && EG.mat <= N) {
    const band = clamp(num(EG.band, 1.2), 0.3, 4), chance = clamp(num(EG.chance, 0.5), 0, 1), egSeed = hashStr('edge' + baseSeed);
    for (let iy = X.yLo; iy <= X.yHi; iy++) {
      const cx = path[iy * 2], cz = path[iy * 2 + 1], R = clear + band;
      for (let iz = Math.max(0, Math.floor(cz - R - 1)); iz <= Math.min(D - 1, Math.ceil(cz + R)); iz++)
        for (let ix = Math.max(0, Math.floor(cx - R - 1)); ix <= Math.min(W - 1, Math.ceil(cx + R)); ix++) {
          const i = ix + iz * W + iy * WD;
          if (!vox[i] || materials[vox[i]].emissive >= 0.5 || materials[vox[i]].hazard) continue;
          if (cellPathDist(path, ix, iy, iz) >= R) continue;
          if (hash3(ix * 131 + iz, iy, egSeed) < chance) { vox[i] = EG.mat; skn[i] = 0; }
        }
    }
  }

  // ---- warp slabs (DEPTH.md 31): a full layer with no gap, written after every pass that removes blocks
  if (TRI.warps) {
    const wm = Number.isInteger(recipe.warps.mat) && recipe.warps.mat >= 1 && recipe.warps.mat <= N && !materials[recipe.warps.mat].hazard ? recipe.warps.mat : floorMat;
    writeWarpSlabs(X, TRI.warps, wm);
  }

  // ---- shaft dressing (DEPTH.md 11): small non-solid models on walls and under ledges, after every pass that
  // removes blocks so what backs them stays
  const dressLayers = deferred.filter((d) => d.L.gen === 'dressing');
  if (dressLayers.length) {
    const M = X.modelCtx || makeModelCtx({ budget: X.budget, W, D, H, WD, vox, path, clear, list: X.models, surf: () => 1, blocked: () => true, poolC: [pool.cx, pool.cz] });
    M.vox = vox; M.counts.shaft += X.models.filter((m) => m.figure).length;      // figures the movers brought use the same budget
    for (const { L, li, y0, y1 } of dressLayers) layerCounts[li] = genDressing(L, M, layerRand(li), y0, y1);
  }
  // ---- veils (DEPTH.md 9): after everything that can kill is placed, so fairness can be checked
  const veils = [];
  const veilLayers = deferred.filter((d) => d.L.gen === 'veil');
  if (veilLayers.length) {
    const danger = new Uint8Array(H);
    for (let y = 0; y < H; y++) if (plateY[y]) danger[y] = 1;
    for (const [a, b] of X.trialDanger || []) for (let y = Math.max(0, a); y <= Math.min(H - 1, b); y++) danger[y] = 1;   // keys and rings stay readable
    for (const m of movers) { const r = moverReach(m); for (let y = Math.max(0, Math.floor(r.y0)); y <= Math.min(H - 1, Math.ceil(r.y1)); y++) danger[y] = 1; }
    for (const f of fx) { const b = fxHazardBox(f); if (b) for (let y = Math.max(0, Math.floor(b[1])); y <= Math.min(H - 1, Math.ceil(b[4])); y++) danger[y] = 1; }
    if (materials.some((m) => m && m.hazard)) for (let i = WD; i < vox.length; i++) if (vox[i] && vox[i] !== WATER && materials[vox[i]].hazard) danger[Math.floor(i / WD)] = 1;
    const isDanger = (a, b) => { for (let y = Math.max(0, a); y <= Math.min(H - 1, b); y++) if (danger[y]) return true; return false; };
    for (const { L, li, y0, y1 } of veilLayers) layerCounts[li] = genVeils(L, y0, y1, layerRand(li), spawn.y, veils, isDanger, X.lim.veils);
    veils.sort((a, b) => a.y0 - b.y0);
    // a timed mover is visible from 70 blocks above: veils in its approach stay below density 0.5
    for (const v of veils) for (const [a, b] of X.timedBands || []) if (v.y1 > a && v.y0 < b && v.density >= TIMED_RULES.veilMax) v.density = 0.45;
  }
  // ---- the ceiling (DEPTH.md 32), from the careful bot's slowest run through the finished level
  const ceiling = recipe.ceiling ? planCeiling(X, recipe.ceiling, TIMED_RULES.approach) : null;
  const floorMask = ground.floorMask || new Uint8Array(WD);
  for (let z = water.z0; z <= water.z1; z++) for (let x = water.x0; x <= water.x1; x++) floorMask[x + z * W] = 0;   // the real pool is its own mesh
  delete ground.floorMask;
  // skins only on solid voxels
  for (let i = 0; i < vox.length; i++) if (skn[i] && (!vox[i] || vox[i] === WATER)) skn[i] = 0;

  // ---- stats
  const surv = new Int32Array(props.length + 1);
  let reliefVox = 0;
  const shapeCounts = {};
  for (let i = WD; i < vox.length; i++) {
    if (!vox[i]) continue;
    if (propIds[i]) surv[propIds[i]]++;
    if (tags[i] === 1) reliefVox++;
    if (shp[i]) { const nm = SHAPE_NAMES[shp[i]] || String(shp[i]); shapeCounts[nm] = (shapeCounts[nm] || 0) + 1; }
  }
  const propCounts = {};
  props.forEach((p, k) => {
    p.voxels = surv[k + 1];
    p.placed = p.voxels >= MIN_PROP_FRAGMENT;
    if (!p.act && p.at && !p.ground) p.act = actAtY(p.at[1]);
    if (p.placed) propCounts[p.kind] = (propCounts[p.kind] || 0) + 1;
  });
  const moverCounts = {}, fxCounts = {};
  for (const m of movers) { const k = m.style || m.kind; moverCounts[k] = (moverCounts[k] || 0) + 1; }
  for (const f of fx) { const k = f.kind + (f.hazard ? '!' : ''); fxCounts[k] = (fxCounts[k] || 0) + 1; }

  return {
    id: recipe.id, name: recipe.name, seed, W, H, D,
    voxels: vox, shapes: shp, skin: skn, materials,
    veils, // [{ y0, y1, style, color, density, drift: [dx, dz] }]
    zones: X.zones, // [{ kind: 'wind', y0, y1, push: [vx, vz], style, color }]
    models: X.models, // [{ model, at: [x, y, z] min corner of the rotated box, rot, colors?, variant?, seed?, solid? }]
    art: { size: (X.art && X.art.size) || 64, floorRGB: (X.art && X.art.floorRGB) || null, sculpt: (X.art && X.art.sculpt) || null, wallRGB: (X.art && X.art.wallRGB) || null },
    floorMask, // Uint8Array(W*D), x + z * W: 0 none, 1 water, 2 lava / molten, 3 ice / glass (painted class, for animation)
    spawn: { x: spawn.x, y: spawn.y, z: spawn.z },
    water,
    safePath: path,
    theme: recipe.theme,
    recipe,
    acts, // [{ id, name, y0, y1 }] in blocks (empty if the recipe has no acts)
    movers, fx,
    eyes: X.eyes || [], // [{ at: [x, y, z] middle of the ball, r, look: [x, y, z] unit, colors: [sclera, iris, pupil, lid] }] (fx-eyes.js)
    difficulty: tier, core, clear, maxDrift,
    exit,
    ground, // { top, h: Float32Array(W*D) terrain surface y per column (1 = floor plane), walk: Uint8Array(W*D) route mask }
    ...(TRI.keys ? { keys: TRI.keys, lid: TRI.lid } : {}), // DEPTH.md 28: [{ x, y, z, r }], { y, x0, x1, z0, z1 }
    ...(TRI.warps ? { warps: TRI.warps } : {}),              // DEPTH.md 31: [{ y, from: [x, z], to: [x, z], r, drop }]
    ...(ceiling ? { ceiling } : {}),                          // DEPTH.md 32: { delay, speed }
    stats: { ...(trialItems ? { trialsAsked: trialItems.asked } : {}), plateRows: Array.from(plateY.keys()).filter((y) => plateY[y]), layerCounts, topY, botY, props, propCounts, reliefVoxels: reliefVox, cleaned, tags, propIds, shapeCounts, moverCounts, fxCounts },
  };
}
