// HEADFIRST level generator: model instances (docs/DEPTH.md 11, docs/SCENE-RULES.md "Models").
// Floor models stand on the painted feature they replace (a cabin on a painted cabin), shaft models are small
// non-solid dressing against walls and under ledges. Sizes, anchors and solidity always come from modelInfo.
import { modelNames, modelInfo, rotatedSize, placedBoxes } from './models.js';
import { clamp, num, rangeParam, rectPathDist } from './levelgen-util.js';

export const MODEL_BUDGET = { floor: 70, shaft: 60, combos: 90, floorY: 12, shaftMax: 2 };
/** The budget for a shaft of W x H x D (DEPTH.md 27): floor models scale with the floor area, shaft models with the wall area. */
export function modelBudget(W, H, D) {
  const sA = (W * D) / 784, sWall = (H / 360) * ((W + D) / 56);
  return { ...MODEL_BUDGET, floor: Math.max(MODEL_BUDGET.floor, Math.round(MODEL_BUDGET.floor * sA)), shaft: Math.max(MODEL_BUDGET.shaft, Math.round(MODEL_BUDGET.shaft * sWall)) };
}
const KNOWN = new Set(modelNames());
export const isModel = (n) => KNOWN.has(n);
export { placedBoxes, modelInfo, rotatedSize };

// front of a model faces +z at rot 0; rot 1 maps +x -> +z and +z -> -x. Front direction per rot:
const FRONT = [[0, 1], [-1, 0], [0, -1], [1, 0]];
/** rot whose front faces (dx, dz) best. */
export function rotFacing(dx, dz) {
  let best = 0, bv = -Infinity;
  for (let r = 0; r < 4; r++) { const v = FRONT[r][0] * dx + FRONT[r][1] * dz; if (v > bv) { bv = v; best = r; } }
  return best;
}
// wall-anchored models have their back (z = 0) on the wall: the rot that turns their front into the shaft
const WALL_ROT = [3, 1, 0, 2];   // side 0 (x = 0) faces +x, 1 faces -x, 2 (z = 0) faces +z, 3 faces -z

const q16 = (v) => clamp(Math.round(v / 24) * 24, 0, 255);
const hex = (r, g, b) => '#' + [r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
/** Mean painted colour over floor cells (quantised so instances share meshes), or null without art. */
export function paintColor(art, cells, W, D, mul = 1) {
  if (!art || !art.floorRGB || !cells.length) return null;
  const s = art.size, rgb = art.floorRGB;
  let r = 0, g = 0, b = 0, n = 0;
  for (const i of cells) {
    const x = i % W, z = (i / W) | 0;
    const px0 = Math.floor((x / W) * s), px1 = Math.max(px0, Math.ceil(((x + 1) / W) * s) - 1);
    const pz0 = Math.floor((z / D) * s), pz1 = Math.max(pz0, Math.ceil(((z + 1) / D) * s) - 1);
    for (let py = pz0; py <= pz1; py++) for (let px = px0; px <= px1; px++) {
      const k = (clamp(py, 0, s - 1) * s + clamp(px, 0, s - 1)) * 3; r += rgb[k]; g += rgb[k + 1]; b += rgb[k + 2]; n++;
    }
  }
  return hex(q16((r / n) * mul), q16((g / n) * mul), q16((b / n) * mul));
}
/**
 * Colour of the THING (DEPTH.md 11): the per-channel median of the map pixels that matched the feature (a blob's own
 * pixels, or the pixels of a region that pass its class colour rule), quantised to 16 levels so instances share
 * meshes. Null without art or pixels.
 */
export function medianColor(art, pix) {
  if (!art || !art.floorRGB || !pix || !pix.length) return null;
  const rgb = art.floorRGB, ch = [[], [], []];
  // the 64 x 64 map blurs a small painted object into its surroundings: keep the more saturated half of its pixels
  const sat = (k) => { const r = rgb[k * 3], g = rgb[k * 3 + 1], b = rgb[k * 3 + 2], mx = Math.max(r, g, b); return mx ? (mx - Math.min(r, g, b)) / mx : 0; };
  const keep = pix.length > 2 ? [...pix].sort((a, b) => sat(b) - sat(a) || a - b).slice(0, Math.ceil(pix.length / 2)) : pix;
  for (const k of keep) for (let c = 0; c < 3; c++) ch[c].push(rgb[k * 3 + c]);
  const med = ch.map((a) => { a.sort((p, q) => p - q); return a[a.length >> 1]; });
  const q = (v) => clamp(Math.round(v / 16) * 16, 0, 255);
  return hex(q(med[0]), q(med[1]), q(med[2]));
}
const hsvOf = (h) => {
  const n = parseInt(h.slice(1), 16), r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let hh = 0;
  if (d > 0) hh = mx === r ? 60 * (((g - b) / d) % 6) : mx === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4);
  return [(hh + 360) % 360, mx ? d / mx : 0, mx];
};
const inR = (v, r, hue) => !r || (hue && r[0] > r[1] ? v >= r[0] || v <= r[1] : v >= r[0] && v <= r[1]);
/** A feature's `pick` rules: [{ when: { h, s, v } of the sampled colour, minPixels, maxPixels, models }] -> models or null. */
function pickModels(F, paint, pixels) {
  for (const p of Array.isArray(F.pick) ? F.pick : []) {
    if (p.minPixels != null && pixels < p.minPixels) continue;
    if (p.maxPixels != null && pixels > p.maxPixels) continue;
    if (p.when) { if (!paint) continue; const [h, sa, v] = hsvOf(paint); if (!(inR(h, p.when.h, true) && inR(sa, p.when.s) && inR(v, p.when.v))) continue; }
    const ms = (Array.isArray(p.models) ? p.models : [p.models]).filter(isModel);
    if (ms.length) return ms;
  }
  return null;
}
/** Resolve a rule's `colors`: values are '#rrggbb', 'paint' (painted colour under it), 'paint-dark', 'paint-light'. */
function resolveColors(spec, paint) {
  if (!spec || typeof spec !== 'object') return undefined;
  const out = {};
  for (const [k, v] of Object.entries(spec)) {
    if (typeof v !== 'string') continue;
    if (v.startsWith('#')) out[k] = v;
    else if (paint && v === 'paint') out[k] = paint;
    else if (paint && v === 'paint-vivid') {
      // the map is a 16x box average: undo some of the blur (saturation x1.3, value x1.3) for small painted things
      const [h, sa, va] = hsvOf(paint), S2 = Math.min(1, sa * 1.3), V2 = Math.min(1, va * 1.3);
      const c = V2 * S2, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = V2 - c;
      const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
      const q = (u) => clamp(Math.round(((u + m) * 255) / 16) * 16, 0, 255);
      out[k] = hex(q(r), q(g), q(b));
    }
    else if (paint && v.startsWith('paint')) {
      const f = v === 'paint-dark' ? 0.7 : v === 'paint-light' ? 1.3 : 1;
      const n = parseInt(paint.slice(1), 16);
      out[k] = hex(q16(((n >> 16) & 255) * f), q16(((n >> 8) & 255) * f), q16((n & 255) * f));
    }
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * Model placement context. M = { W, D, H, WD, vox, path, clear, surf: fn(x, z) terrain surface y, blocked: fn(i) floor
 * cell unusable (walkway, pool), occ: Uint8Array(W*D), list: LevelData.models, combos: Set, counts }
 */
export function makeModelCtx(base) {
  return { ...base, occ: new Uint8Array(base.W * base.D), list: base.list || [], combos: new Set(), counts: { floor: 0, shaft: 0 }, byName: {}, why: {} };
}
function comboKey(inst) { return `${inst.model}|${JSON.stringify(inst.colors || {})}|${inst.variant || 0}|${inst.rot}`; }
function admit(M, inst, shaft) {
  const B = M.budget || MODEL_BUDGET;
  if (shaft ? M.counts.shaft >= B.shaft : M.counts.floor >= B.floor) return false;
  const k = comboKey(inst);
  if (!M.combos.has(k) && M.combos.size >= B.combos) return false;
  M.combos.add(k);
  M.counts[shaft ? 'shaft' : 'floor']++;
  M.byName[inst.model] = (M.byName[inst.model] || 0) + 1;
  M.list.push(inst);
  return true;
}

/**
 * Stand a floor model with its footprint centred on (cx, cz) (world blocks). Fails (null) when the footprint leaves
 * the floor, touches a blocked or occupied cell, sits on terrain that varies by more than `maxStep` blocks, or
 * intersects a voxel. opts: { rot, colors, variant, seed, solid, maxStep, gap }.
 */
/** Count why a placement failed (M.why, reported by the checker / preview). */
function fail(M, why) { M.why[why] = (M.why[why] || 0) + 1; return null; }
export function placeFloorModel(M, name, cx, cz, o = {}) {
  if (!isModel(name)) return null;
  const info = modelInfo(name);
  if (info.anchor !== 'floor') return null;
  const rot = ((o.rot | 0) % 4 + 4) % 4;
  const [sx, sy, sz] = rotatedSize(name, rot);
  // snap the min corner to half blocks
  // a site against a wall: slide the footprint inside the shaft rather than give up
  const ax = clamp(Math.round((cx - sx / 2) * 2) / 2, 0, M.W - sx), az = clamp(Math.round((cz - sz / 2) * 2) / 2, 0, M.D - sz);
  if (ax < 0 || az < 0 || ax + sx > M.W || az + sz > M.D) return fail(M, 'edge');
  const x0 = Math.floor(ax), x1 = Math.ceil(ax + sx) - 1, z0 = Math.floor(az), z1 = Math.ceil(az + sz) - 1;
  let lo = Infinity, hi = -Infinity;
  const gap = Math.max(0, o.gap | 0);
  // a non-solid model (rail, flowers) may lie on the walkway when the rule says so: it never blocks walking
  const soft = !!o.onWalk && !(o.solid ?? info.solid);
  for (let z = z0 - gap; z <= z1 + gap; z++) for (let x = x0 - gap; x <= x1 + gap; x++) {
    if (x < 0 || z < 0 || x >= M.W || z >= M.D) continue;
    if (M.blocked(x + z * M.W, soft)) return fail(M, 'walkway/pool/fence');
  }
  for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
    const i = x + z * M.W;
    if (M.occ[i]) return fail(M, 'occupied');
    if (M.cellOk && !M.cellOk(i, info)) return fail(M, 'painted water');
    const s = M.surf(x, z); lo = Math.min(lo, s); hi = Math.max(hi, s);
  }
  if (hi - lo > num(o.maxStep, 1)) return fail(M, 'uneven');
  const y = hi;
  if (y + sy > MODEL_BUDGET.floorY + 0.01 && !o.tall) return fail(M, 'tall');
  for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) for (let yy = Math.ceil(y - 1e-6); yy < y + sy; yy++) {
    // walkway headroom is cleared after all placement, so a model lying on the walkway ignores blocks there
    if (soft && M.walk && M.walk[x + z * M.W]) continue;
    if (yy >= 1 && yy < M.H && M.vox[x + z * M.W + yy * M.WD]) return fail(M, 'blocks');
  }
  if (rectPathDist(M.path, M.H, ax, az, ax + sx, az + sz, y, y + sy) < M.clear + 0.3) return fail(M, 'path');
  const inst = { model: name, at: [ax, y, az], rot };
  if (o.colors) {
    // only this model's own slots (a rule may name slots of several candidate models)
    const c = {};
    for (const [k, v] of Object.entries(o.colors)) if (k in info.slots) c[k] = v;
    if (Object.keys(c).length) inst.colors = c;
  }
  if (o.variant) inst.variant = o.variant;
  if (o.seed != null) inst.seed = o.seed;
  if (o.solid != null && o.solid !== info.solid) inst.solid = o.solid;
  if (!admit(M, inst, false)) return fail(M, 'budget');
  for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) M.occ[x + z * M.W] = 1;
  return inst;
}

/** Pick the candidate model whose rotated footprint best matches a w x d region (rot follows the long axis). */
function bestFit(names, w, d, rand) {
  let best = null, bs = Infinity;
  for (const n of names) {
    if (!isModel(n)) continue;
    const s = modelInfo(n).size;
    for (const rot of [0, 1]) {
      const fx = rot ? s[2] : s[0], fz = rot ? s[0] : s[2];
      const sc = Math.abs(fx - w) + Math.abs(fz - d) + (fx > w + 2 || fz > d + 2 ? 4 : 0) + rand() * 0.3;
      if (sc < bs) { bs = sc; best = { name: n, rot }; }
    }
  }
  return best;
}

/**
 * Feature detection: every region of a class with `feature` becomes one model standing on it, sized and turned to
 * the region (long axis), its front toward the nearest cell of the `face` classes (a painted path), its slot colours
 * from the painting under it. feature: { models: [...], colors, face: [class names], minCells, max, maxStep }
 * Returns { placed: [{ name, cls, cells, at }], missed: n }.
 */
export function placeFeatures(M, S, ci, F, rand, art, pixOf = null) {
  const res = { placed: [], missed: 0 };
  const { W, D } = M;
  const names = (Array.isArray(F.models) ? F.models : [F.models]).filter(isModel);
  if (!names.length) return res;
  const faceSet = new Set((Array.isArray(F.face) ? F.face : F.face ? [F.face] : []).map(String));
  const faceWalk = faceSet.has('walk');   // 'walk': toward the walkway (the route from the pool to the door)
  const regs = S.regions.filter((R) => R.cls === ci && R.cells.length >= num(F.minCells, 1)).sort((a, b) => b.cells.length - a.cells.length);
  const max = Math.round(num(F.max, 40));
  for (const R of regs) {
    if (res.placed.length >= max) break;
    let mnx = 1e9, mxx = -1e9, mnz = 1e9, mxz = -1e9;
    for (const i of R.cells) { const x = i % W, z = (i / W) | 0; mnx = Math.min(mnx, x); mxx = Math.max(mxx, x); mnz = Math.min(mnz, z); mxz = Math.max(mxz, z); }
    const w = mxx - mnx + 1, d = mxz - mnz + 1;
    const fit = bestFit(names, w, d, rand);
    if (!fit) { res.missed++; continue; }
    // front toward the nearest face-class cell, as a quarter turn consistent with the long axis
    let rot = fit.rot;
    if (faceSet.size) {
      let bd = 1e9, fdx = 0, fdz = 0;
      for (let i = 0; i < W * D; i++) {
        if (faceWalk ? !(M.walk && M.walk[i]) : !faceSet.has(S.names[S.cls[i]])) continue;
        const dx = (i % W) + 0.5 - R.cx, dz = ((i / W) | 0) + 0.5 - R.cz, dd = dx * dx + dz * dz;
        if (dd < bd) { bd = dd; fdx = dx; fdz = dz; }
      }
      if (bd < 1e9) {
        // an elongated region fixes the long axis (rot parity); otherwise any quarter turn
        const cands = Math.abs(w - d) >= 2 ? [fit.rot % 2, (fit.rot % 2) + 2] : [0, 1, 2, 3];
        let bv = -Infinity;
        for (const r of cands) { const v = FRONT[r][0] * fdx + FRONT[r][1] * fdz; if (v > bv) { bv = v; rot = r; } }
      }
    }
    const paint = (pixOf && medianColor(art, pixOf(R.cells))) || paintColor(art, R.cells, W, D);
    const colors = resolveColors(F.colors, paint);
    let inst = null;
    // try the region centre, then nudge (the painted feature can sit against a walkway or another model)
    const offs = [[0, 0], [0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5], [1, 0], [-1, 0], [0, 1], [0, -1]];
    for (const nm of [fit.name, ...names.filter((n) => n !== fit.name)]) {
      for (const [ox, oz] of offs) {
        inst = placeFloorModel(M, nm, R.cx + ox, R.cz + oz, { rot, colors, variant: (R.cells[0] % Math.max(1, modelInfo(nm).variants)) || 0, maxStep: num(F.maxStep, 1) });
        if (inst) break;
      }
      if (inst) break;
    }
    if (inst) res.placed.push({ name: inst.model, cls: S.names[ci], cells: R.cells.length, at: inst.at, paint, colors: inst.colors, inst });
    else res.missed++;
  }
  return res;
}

/**
 * Models on pixel blobs (scene.features[]): F = { name, when, models, colors, face: [class names], minPixels,
 * maxPixels, merge, max, where: { pool: [lo, hi] }, maxStep }. Each blob gets the best-fitting model turned to its
 * long axis with its front toward the nearest `face` class cell (a painted path), coloured from the painting.
 */
export function placeBlobs(M, blobs, F, S, rand, art, o = {}) {
  const res = { placed: [], missed: 0 };
  const { W, D } = M;
  const names = (Array.isArray(F.models) ? F.models : [F.models]).filter(isModel);
  if (!names.length) return res;
  const faceSet = new Set((Array.isArray(F.face) ? F.face : F.face ? [F.face] : []).map(String));
  const faceWalk = faceSet.has('walk');   // 'walk': toward the walkway (the route from the pool to the door)
  const max = Math.round(num(F.max, 20));
  const [plo, phi] = o.wherePool || [0, 1e9];
  for (const B of blobs) {
    if (res.placed.length >= max) break;
    const ci = Math.min(W - 1, Math.max(0, Math.floor(B.cx))) + Math.min(D - 1, Math.max(0, Math.floor(B.cz))) * W;
    if (o.dPool && (o.dPool[ci] < plo || o.dPool[ci] > phi)) continue;
    if (o.whereOk && !o.whereOk(B, ci)) continue;
    const w = B.x1 - B.x0, d = B.z1 - B.z0;
    // `tile: true`: a long painted strip (a row of benches drawn edge to edge) gets as many models as fit along it,
    // evenly spaced, long axis along the strip, fronts toward the pool
    if (F.tile) {
      const nm = names[0], sz0 = modelInfo(nm).size, along = w >= d, len = along ? w : d;
      const n = Math.max(1, Math.round(len / (sz0[0] * 1.08)));
      const par = along ? 0 : 1, toPool = along ? (M.poolC[1] > B.cz ? 0 : 2) : (M.poolC[0] > B.cx ? 3 : 1);
      const rot = (toPool % 2) === par ? toPool : par;
      const paint = medianColor(art, B.pix) || paintColor(art, B.cells, W, D), colors = resolveColors(F.colors, paint);
      for (let k = 0; k < n && res.placed.length < max; k++) {
        const t = (k + 0.5) / n;
        const cx = along ? B.x0 + t * w : B.cx, cz = along ? B.cz : B.z0 + t * d;
        const inst = placeFloorModel(M, nm, cx, cz, { rot, colors, maxStep: num(F.maxStep, 1) });
        if (inst) res.placed.push({ name: nm, cells: B.cells.length, pixels: B.pixels, at: inst.at, paint, colors: inst.colors, inst });
        else res.missed++;
      }
      continue;
    }
    // the colour of the thing: median of the blob's own pixels; it (and the blob size) can pick the model
    const paint = medianColor(art, B.pix) || paintColor(art, B.cells, W, D);
    const picked = pickModels(F, paint, B.pixels);
    const pool = picked || names;
    const fit = bestFit(pool, w, d, rand);
    if (!fit) { res.missed++; continue; }
    let rot = fit.rot;
    if (faceSet.size) {
      let bd = 1e9, fdx = 0, fdz = 0;
      for (let i = 0; i < W * D; i++) {
        if (faceWalk ? !(M.walk && M.walk[i]) : !faceSet.has(S.names[S.cls[i]])) continue;
        const dx = (i % W) + 0.5 - B.cx, dz = ((i / W) | 0) + 0.5 - B.cz, dd = dx * dx + dz * dz;
        if (dd > 0.5 && dd < bd) { bd = dd; fdx = dx; fdz = dz; }
      }
      if (bd < 1e9) {
        const cands = Math.abs(w - d) >= 2 ? [fit.rot % 2, (fit.rot % 2) + 2] : [0, 1, 2, 3];
        let bv = -Infinity;
        for (const r of cands) { const v = FRONT[r][0] * fdx + FRONT[r][1] * fdz; if (v > bv) { bv = v; rot = r; } }
      }
    }
    let colors = resolveColors(F.colors, paint);
    let inst = null;
    const offs = [[0, 0], [0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]];
    // then the other candidates, then the smaller fallbacks (a cluster with no room for a building)
    const fb = (Array.isArray(F.fallback) ? F.fallback : []).filter(isModel);
    const order = [fit.name, ...pool.filter((n) => n !== fit.name), ...names.filter((n) => !pool.includes(n)), ...fb];
    for (const nm of order) {
      if (fb.includes(nm) && !names.includes(nm)) colors = resolveColors(F.fallbackColors, paint);
      for (const rr of [rot, (rot + 2) % 4, (rot + 1) % 4, (rot + 3) % 4]) {
        for (const [ox, oz] of offs) {
          const info = modelInfo(nm);
          inst = placeFloorModel(M, nm, B.cx + ox, B.cz + oz, { rot: rr, colors, variant: info.variants > 1 ? B.pixels % info.variants : 0, maxStep: num(F.maxStep, 1.5), gap: num(F.gap, 0) });
          if (inst) break;
        }
        if (inst) break;
      }
      if (inst) break;
    }
    if (inst) res.placed.push({ name: inst.model, cells: B.cells.length, pixels: B.pixels, at: inst.at, paint, colors: inst.colors, inst });
    else res.missed++;
  }
  return res;
}

/**
 * Small models scattered on a class: rule { what: 'model', models: [...] | model, density | count | perRegion,
 * spacing, minPool, where, colors, rot: 'random' | 'face-pool' | 0..3, edge: true (only region border cells) }.
 * `sites` come from scatterSites. Returns the names placed.
 */
export function scatterModels(M, sites, rule, rand, art, S, ci, pixOf = null) {
  const names = (Array.isArray(rule.models) ? rule.models : [rule.model]).filter(isModel);
  const out = [];
  if (!names.length) return out;
  const clsCells = [];
  for (let i = 0; i < S.cls.length; i++) if (S.cls[i] === ci) clsCells.push(i);
  const paint = rule.colors ? (pixOf && medianColor(art, pixOf(clsCells))) || paintColor(art, clsCells, M.W, M.D) : null;
  const colors = resolveColors(rule.colors, paint);
  const want = rule.count != null ? Math.round(num(rule.count, 1)) : Infinity;
  for (const s of sites) {
    if (out.length >= want) break;
    const nm = names[Math.floor(rand() * names.length)];
    const info = modelInfo(nm);
    let rot = rand.int(0, 3);
    if (rule.rot === 'face-pool') rot = rotFacing(M.poolC[0] - s.x - 0.5, M.poolC[1] - s.z - 0.5);
    else if (Number.isInteger(rule.rot)) rot = rule.rot & 3;
    // few rotations keep the distinct-mesh count down
    if (rule.rot == null && rule.rots !== 4) rot = rot & 1;
    const variant = info.variants > 1 ? rand.int(0, info.variants - 1) : 0;
    const inst = placeFloorModel(M, nm, s.x + 0.5, s.z + 0.5, { rot, colors, variant, maxStep: num(rule.maxStep, 0.5), onWalk: rule.onWalk });
    if (inst) out.push(nm);
  }
  return out;
}

/**
 * Models along a class border: every `every` border cells (dEdge 0, not walkway), turned along the border.
 * rule: { model: 'fence' | 'reeds' | ..., every, colors, against: [class names] }
 */
export function edgeModels(M, S, ci, rule, rand, art) {
  const name = isModel(rule.model) ? rule.model : null;
  const out = [];
  if (!name) return out;
  const { W, D } = M, every = Math.max(1, Math.round(num(rule.every, 1)));
  const against = Array.isArray(rule.against) ? new Set(rule.against) : null;
  const colors = resolveColors(rule.colors, null);
  const max = Math.round(num(rule.max, 1e9));
  let k = 0;
  for (let i = 0; i < W * D && out.length < max; i++) {
    if (S.cls[i] !== ci || S.dEdge[i] !== 0) continue;
    const x = i % W, z = (i / W) | 0;
    let nx = 0, nz = 0, hit = false;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const jx = x + dx, jz = z + dz; if (jx < 0 || jz < 0 || jx >= W || jz >= D) continue;
      const j = jx + jz * W;
      if (S.cls[j] !== ci && (!against || against.has(S.names[S.cls[j]]))) { hit = true; nx += dx; nz += dz; }
    }
    if (!hit || (k++ % every)) continue;
    // a fence runs ALONG the border: its long axis (x at rot 0) perpendicular to the outward normal
    const rot = Math.abs(nx) > Math.abs(nz) ? 1 : 0;
    if (placeFloorModel(M, name, x + 0.5, z + 0.5, { rot, colors, maxStep: 0.5 })) out.push(name);
  }
  return out;
}

// ---------------------------------------------------------------- shaft dressing (layer gen 'dressing')
// Layer: { gen: 'dressing', act|y, models: [...], count, colors? }. Wall models hang on the wall (or on the face of
// relief), ceiling models under a solid block; at most 2 blocks in any dimension, never solid, every point at least
// clear + 0.5 from the path centre.
export function genDressing(L, M, rand, y0, y1) {
  const names = (Array.isArray(L.models) ? L.models : []).filter(isModel)
    .filter((n) => { const s = modelInfo(n).size; return Math.max(...s) <= MODEL_BUDGET.shaftMax && modelInfo(n).anchor !== 'floor'; });
  if (!names.length) return 0;
  const count = Math.round(num(L.count, 6));
  const lo = Math.max(MODEL_BUDGET.floorY + 1, y0), hi = y1;
  const colors = resolveColors(L.colors, null);
  const { W, D, H, WD, vox } = M;
  const solid = (x, y, z) => x >= 0 && z >= 0 && y >= 0 && x < W && z < D && y < H && vox[x + z * W + y * WD] > 0 && vox[x + z * W + y * WD] !== 255;
  const freeBox = (ax, ay, az, sx, sy, sz) => {
    for (let y = Math.floor(ay); y < Math.ceil(ay + sy - 1e-6); y++) for (let z = Math.floor(az); z < Math.ceil(az + sz - 1e-6); z++) for (let x = Math.floor(ax); x < Math.ceil(ax + sx - 1e-6); x++) {
      if (x < 0 || z < 0 || x >= W || z >= D || y < 1 || y >= H || solid(x, y, z)) return false;
    }
    return !M.list.some((o) => {
      if (o.at[1] <= MODEL_BUDGET.floorY) return false;
      const s = rotatedSize(o.model, o.rot);
      return ax < o.at[0] + s[0] && ax + sx > o.at[0] && ay < o.at[1] + s[1] && ay + sy > o.at[1] && az < o.at[2] + s[2] && az + sz > o.at[2];
    });
  };
  let n = 0;
  for (let k = 0, tries = 0; k < count && tries < count * 40; tries++) {
    const name = names[Math.floor(rand() * names.length)], info = modelInfo(name);
    const y = rand.int(Math.ceil(lo), Math.max(Math.ceil(lo), Math.floor(hi) - 2));
    let inst = null;
    if (info.anchor === 'wall') {
      const side = rand.int(0, 3), rot = WALL_ROT[side];
      const [sx, sy, sz] = rotatedSize(name, rot);
      const span = side < 2 ? D : W;
      const u = rand.range(0.5, span - 0.5 - (side < 2 ? sz : sx));
      // depth from the wall: first free spot in front of the wall or the relief on it
      for (let dep = 0; dep < 6 && !inst; dep++) {
        const ax = side === 0 ? dep : side === 1 ? W - dep - sx : u, az = side === 2 ? dep : side === 3 ? D - dep - sz : u;
        const ix = side === 0 ? Math.floor(ax) - 1 : side === 1 ? Math.ceil(ax + sx) : Math.floor(ax + sx / 2);
        const iz = side === 2 ? Math.floor(az) - 1 : side === 3 ? Math.ceil(az + sz) : Math.floor(az + sz / 2);
        const backed = dep === 0 || solid(ix, Math.floor(y + sy / 2), iz);
        if (!freeBox(ax, y, az, sx, sy, sz)) continue;
        if (!backed) continue;
        inst = { model: name, at: [Math.round(ax * 2) / 2, y, Math.round(az * 2) / 2], rot };
      }
    } else if (info.anchor === 'ceiling') {
      const x = rand.int(0, W - 1), z = rand.int(0, D - 1);
      // the underside of a solid block in this band
      for (let yy = Math.min(H - 2, Math.floor(hi)); yy > lo + 2; yy--) {
        if (!solid(x, yy, z) || solid(x, yy - 1, z)) continue;
        const rot = rand.int(0, 1);
        const [sx, sy, sz] = rotatedSize(name, rot);
        const ax = x + 0.5 - sx / 2, az = z + 0.5 - sz / 2, ay = yy - sy;
        if (ax >= 0 && az >= 0 && ax + sx <= W && az + sz <= D && freeBox(ax, ay, az, sx, sy, sz)) inst = { model: name, at: [ax, ay, az], rot };
        break;
      }
    }
    if (!inst) continue;
    const [sx, sy, sz] = rotatedSize(name, inst.rot);
    if (rectPathDist(M.path, H, inst.at[0], inst.at[2], inst.at[0] + sx, inst.at[2] + sz, inst.at[1], inst.at[1] + sy) < M.clear + 0.5) continue;
    if (info.solid) inst.solid = false;
    if (colors) inst.colors = colors;
    if (info.variants > 1) inst.variant = rand.int(0, info.variants - 1);
    if (admit(M, inst, true)) { n++; k++; }
  }
  return n;
}

export { rangeParam };
