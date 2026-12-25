// HEADFIRST level generator: scene rules (docs/SCENE-RULES.md, levels/SCHEMA.md "scene").
// The floor painting is the blueprint: its colours are classified into named classes by
// hue / saturation / brightness rules, the regions are cleaned up, and each class says what it
// becomes (height, edge, skin, walkability) and what stands on it (scatter). Pure data, no
// per-level code. Also: wall-art extrusion (layer gen 'wallart') and veils (layer gen 'veil').
import { SHAPE } from './shapes.js';
import { clamp, num, rangeParam, fbm, hash3, makeRand, cellPathDist, mirror01 } from './levelgen-util.js';
import { exitInfo, MAX_FX } from './levelgen-depth.js';
const fxCap = (X) => (X.lim ? X.lim.fx : MAX_FX);
import { placeFloorModel, rotFacing, makeModelCtx, placeFeatures, placeBlobs, medianColor, scatterModels, edgeModels, rotatedSize } from './levelgen-models.js';

// ---------------------------------------------------------------- colour helpers
/** sRGB bytes -> [h 0..360, s 0..1, v 0..1] */
export function hsv(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d > 0) {
    if (mx === r) h = 60 * (((g - b) / d) % 6);
    else if (mx === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
    if (h < 0) h += 360;
  }
  return [h, mx ? d / mx : 0, mx / 255];
}
const inRange = (v, r, wrap) => {
  if (!Array.isArray(r)) return true;
  const lo = num(r[0], -Infinity), hi = num(r[1], Infinity);
  if (wrap && lo > hi) return v >= lo || v <= hi;   // hue wraps through 0 (reds)
  return v >= lo && v <= hi;
};
/** `when`: { h: [lo, hi] (degrees, lo > hi wraps), s: [lo, hi], v: [lo, hi] } or an array of them (any). */
export function matchWhen(when, c) {
  if (!when) return true;
  if (Array.isArray(when)) return when.some((w) => matchWhen(w, c));
  return inRange(c[0], when.h, true) && inRange(c[1], when.s) && inRange(c[2], when.v);
}
/**
 * `where`: node fields of a cell: { pool, wall, centre, edge: [lo, hi] in cells, u, v: [lo, hi] image fractions
 * of the cell centre (u = x / W, v = z / D, row 0 = image top) }, or an array of them (any).
 */
function matchWhere(where, f) {
  if (!where) return true;
  if (Array.isArray(where)) return where.some((w) => matchWhere(w, f));
  for (const k of Object.keys(where)) if (k in f && !inRange(f[k], where[k])) return false;
  return true;
}
const DEFAULT_COLORS = ['#e6194b', '#3cb44b', '#ffe119', '#4363d8', '#f58231', '#911eb4', '#46f0f0', '#f032e6',
  '#bcf60c', '#fabebe', '#008080', '#e6beff', '#9a6324', '#fffac8', '#800000', '#aaffc3', '#808000', '#000075'];
const hexRGB = (s) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(s || ''));
  if (!m) return [128, 128, 128];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
export { hexRGB };

// ---------------------------------------------------------------- pool and exit from the painting
/** The 2x2 pool's low corner cell from scene.pool.at = [u, vTop] (image fractions), >= 4 cells from walls. */
export function scenePool(scene, W, D) {
  const P = scene && scene.pool;
  if (!P || !Array.isArray(P.at)) return null;
  const u = clamp(num(P.at[0], 0.5), 0, 1), v = clamp(num(P.at[1], 0.5), 0, 1);
  // the pool centre is the grid corner nearest the painted centre; cells px0..px0+1
  const px0 = clamp(Math.round(u * W) - 1, 4, W - 6), pz0 = clamp(Math.round(v * D) - 1, 4, D - 6);
  return { px0, pz0, painted: [u * W, v * D] };
}
/** scene.exit = { wall: '-x' | '+x' | '-z' | '+z', at: 0..1 along the wall (z / D or x / W) } */
export function sceneExit(scene, W, D) {
  const E = scene && scene.exit;
  if (!E || typeof E.wall !== 'string') return null;
  const axis = E.wall[1] === 'z' ? 'z' : 'x', sign = E.wall[0] === '+' ? 1 : -1;
  const span = axis === 'x' ? D : W;
  return { axis, sign, c: clamp(Math.round(clamp(num(E.at, 0.5), 0, 1) * span), 3, span - 3) };
}

// ---------------------------------------------------------------- classification
/**
 * Classify the floor colour map into the scene's classes at cell resolution.
 * Returns { defs, names, cls: Int16Array(W*D) class index, area: {name: cells}, dPool, dWall, dEdge,
 *           region: Int32Array(W*D), regions: [{ cls, cells: [i...], cx, cz }] }
 */
export function classifyScene(scene, art, W, D, pool) {
  const defs = (Array.isArray(scene.classes) ? scene.classes : []).filter((c) => c && c.name);
  if (!defs.length) defs.push({ name: 'ground' });
  const names = defs.map((c) => String(c.name));
  const nC = defs.length;
  // the fallback class: the one marked `default: true`, else the last class with no colour rule and no `force`
  let fallback = defs.findIndex((c) => c.default === true);
  if (fallback < 0) fallback = defs.findLastIndex((c) => !c.when && !c.force);
  if (fallback < 0) fallback = nC - 1;
  const n = W * D;
  const cls = new Int16Array(n);
  const dPool = new Float32Array(n), dWall = new Float32Array(n), dCentre = new Float32Array(n);
  const pcx = pool.cx, pcz = pool.cz;
  for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) {
    const i = x + z * W;
    const qx = clamp(pcx, x, x + 1) - pcx, qz = clamp(pcz, z, z + 1) - pcz;
    dPool[i] = Math.hypot(qx, qz);
    dWall[i] = Math.min(x, z, W - 1 - x, D - 1 - z);
    dCentre[i] = Math.hypot(x + 0.5 - W / 2, z + 0.5 - D / 2);
  }
  const rgb = art && art.floorRGB, size = art ? art.size : 0;
  const votes = new Float32Array(nC);
  for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) {
    const i = x + z * W;
    const f = { pool: dPool[i], wall: dWall[i], centre: dCentre[i], u: (x + 0.5) / W, v: (z + 0.5) / D };
    votes.fill(0);
    if (rgb) {
      // every map pixel whose centre lies in the cell (at least the nearest one) votes for its class
      const px0 = Math.floor((x / W) * size), px1 = Math.max(px0, Math.ceil(((x + 1) / W) * size) - 1);
      const pz0 = Math.floor((z / D) * size), pz1 = Math.max(pz0, Math.ceil(((z + 1) / D) * size) - 1);
      for (let py = pz0; py <= pz1; py++) for (let px = px0; px <= px1; px++) {
        const k = (clamp(py, 0, size - 1) * size + clamp(px, 0, size - 1)) * 3;
        const c = hsv(rgb[k], rgb[k + 1], rgb[k + 2]);
        let ci = fallback;
        for (let q = 0; q < nC; q++) if (defs[q].when && matchWhen(defs[q].when, c) && matchWhere(defs[q].where, f)) { ci = q; break; }
        votes[ci] += num(defs[ci].weight, 1);
      }
    } else votes[fallback] = 1;
    // a class's `where` also restricts the fallback vote
    let best = fallback, bv = -1;
    for (let q = 0; q < nC; q++) if (votes[q] > bv) { bv = votes[q]; best = q; }
    cls[i] = best;
  }
  // forced classes: `force: { pool: [lo, hi], ... }` (e.g. the painted pool basin is always 'water')
  for (let q = 0; q < nC; q++) {
    const fo = defs[q].force; if (!fo) continue;
    for (let i = 0; i < n; i++) if (matchWhere(fo, { pool: dPool[i], wall: dWall[i], centre: dCentre[i], u: ((i % W) + 0.5) / W, v: (((i / W) | 0) + 0.5) / D })) cls[i] = q;
  }
  // cleanup: majority filter, then merge small regions into their most common neighbour
  const C = scene.clean || {};
  const passes = clamp(Math.round(num(C.passes, 2)), 0, 6);
  const need = clamp(Math.round(num(C.majority, 5)), 3, 8);
  const N8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  const cnt = new Int16Array(nC);
  for (let p = 0; p < passes; p++) {
    const next = new Int16Array(cls);
    for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) {
      const i = x + z * W;
      if (defs[cls[i]].keep) continue;            // `keep: true`: thin painted lines (paths, rails) survive the filter
      cnt.fill(0);
      let tot = 0;
      for (const [dx, dz] of N8) {
        const jx = x + dx, jz = z + dz; if (jx < 0 || jz < 0 || jx >= W || jz >= D) continue;
        cnt[cls[jx + jz * W]]++; tot++;
      }
      let bq = cls[i], bc = cnt[cls[i]];
      for (let q = 0; q < nC; q++) if (cnt[q] > bc) { bc = cnt[q]; bq = q; }
      if (bq !== cls[i] && bc >= Math.min(need, tot - 1)) next[i] = bq;
    }
    cls.set(next);
  }
  const minRegion = Math.max(1, Math.round(num(C.minRegion, 3)));
  let { region, regions } = labelRegions(cls, W, D);
  for (let it = 0; it < 3; it++) {
    let changed = false;
    for (const R of regions) {
      const mr = Math.max(1, Math.round(num(defs[R.cls].minRegion, minRegion)));
      if (R.cells.length >= mr) continue;
      cnt.fill(0);
      for (const i of R.cells) {
        const x = i % W, z = (i / W) | 0;
        for (const [dx, dz] of N8.slice(0, 4)) {
          const jx = x + dx, jz = z + dz; if (jx < 0 || jz < 0 || jx >= W || jz >= D) continue;
          const j = jx + jz * W; if (region[j] !== region[i]) cnt[cls[j]]++;
        }
      }
      let bq = -1, bc = 0;
      for (let q = 0; q < nC; q++) if (cnt[q] > bc) { bc = cnt[q]; bq = q; }
      if (bq >= 0) { for (const i of R.cells) cls[i] = bq; changed = true; }
    }
    if (!changed) break;
    ({ region, regions } = labelRegions(cls, W, D));
  }
  // distance to the region's edge (0 = touches another class), 4-connected
  const dEdge = new Float32Array(n).fill(1e9);
  const q = [];
  for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) {
    const i = x + z * W;
    for (const [dx, dz] of N8.slice(0, 4)) {
      const jx = x + dx, jz = z + dz; if (jx < 0 || jz < 0 || jx >= W || jz >= D) continue;
      if (cls[jx + jz * W] !== cls[i]) { dEdge[i] = 0; q.push(i); break; }
    }
  }
  for (let h = 0; h < q.length; h++) {
    const i = q[h], x = i % W, z = (i / W) | 0;
    for (const [dx, dz] of N8.slice(0, 4)) {
      const jx = x + dx, jz = z + dz; if (jx < 0 || jz < 0 || jx >= W || jz >= D) continue;
      const j = jx + jz * W;
      if (cls[j] === cls[i] && dEdge[j] > dEdge[i] + 1) { dEdge[j] = dEdge[i] + 1; q.push(j); }
    }
  }
  for (let i = 0; i < n; i++) if (dEdge[i] > 1e8) dEdge[i] = 99;
  const area = {};
  for (let i = 0; i < n; i++) area[names[cls[i]]] = (area[names[cls[i]]] || 0) + 1;
  const colors = defs.map((c, k) => hexRGB(c.color || DEFAULT_COLORS[k % DEFAULT_COLORS.length]));
  return { defs, names, colors, cls, area, dPool, dWall, dCentre, dEdge, region, regions };
}
/**
 * Feature detection at map-pixel resolution (DEPTH.md 11): connected blobs of pixels matching `when` (pixels within
 * `merge` pixels of each other join). Returns [{ pixels, x0, z0, x1, z1 (cell units, floats), cx, cz, cells: [i] }]
 * largest first. A painted cabin is ~3 map pixels, too small for the per-cell class vote, so features look here.
 */
export function detectBlobs(art, when, W, D, o = {}) {
  if (!art || !art.floorRGB) return [];
  const size = art.size, rgb = art.floorRGB, N = size * size;
  const hit = new Uint8Array(N);
  for (let k = 0; k < N; k++) if (matchWhen(when, hsv(rgb[k * 3], rgb[k * 3 + 1], rgb[k * 3 + 2]))) hit[k] = 1;
  const lab = new Int32Array(N).fill(-1), blobs = [], m = Math.max(1, Math.round(num(o.merge, 1)));
  for (let s0 = 0; s0 < N; s0++) {
    if (!hit[s0] || lab[s0] >= 0) continue;
    const id = blobs.length, st = [s0], px = [];
    lab[s0] = id;
    while (st.length) {
      const k = st.pop(); px.push(k);
      const x = k % size, y = (k / size) | 0;
      for (let dy = -m; dy <= m; dy++) for (let dx = -m; dx <= m; dx++) {
        const jx = x + dx, jy = y + dy; if (jx < 0 || jy < 0 || jx >= size || jy >= size) continue;
        const j = jx + jy * size; if (hit[j] && lab[j] < 0) { lab[j] = id; st.push(j); }
      }
    }
    if (px.length < num(o.minPixels, 2) || px.length > num(o.maxPixels, 1e9)) { blobs.push(null); continue; }
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, sx = 0, sz = 0;
    const cells = new Set();
    for (const k of px) {
      const x = k % size, y = (k / size) | 0;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1); z0 = Math.min(z0, y); z1 = Math.max(z1, y + 1); sx += x + 0.5; sz += y + 0.5;
      cells.add(Math.min(W - 1, Math.floor(((x + 0.5) / size) * W)) + Math.min(D - 1, Math.floor(((y + 0.5) / size) * D)) * W);
    }
    const fx = W / size, fz = D / size;
    blobs.push({ pix: px, pixels: px.length, x0: x0 * fx, x1: x1 * fx, z0: z0 * fz, z1: z1 * fz, cx: (sx / px.length) * fx, cz: (sz / px.length) * fz, cells: [...cells] });
  }
  return blobs.filter(Boolean).sort((a, b) => b.pixels - a.pixels);
}
function labelRegions(cls, W, D) {
  const n = W * D, region = new Int32Array(n).fill(-1), regions = [];
  const st = [];
  for (let s = 0; s < n; s++) {
    if (region[s] >= 0) continue;
    const id = regions.length, R = { cls: cls[s], cells: [], cx: 0, cz: 0 };
    regions.push(R);
    region[s] = id; st.push(s);
    while (st.length) {
      const i = st.pop(), x = i % W, z = (i / W) | 0;
      R.cells.push(i); R.cx += x + 0.5; R.cz += z + 0.5;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const jx = x + dx, jz = z + dz; if (jx < 0 || jz < 0 || jx >= W || jz >= D) continue;
        const j = jx + jz * W;
        if (region[j] < 0 && cls[j] === R.cls) { region[j] = id; st.push(j); }
      }
    }
    R.cx /= R.cells.length; R.cz /= R.cells.length;
  }
  return { region, regions };
}

// ---------------------------------------------------------------- heights
/**
 * Height field in half blocks from the classes. Each class `height` is a number (constant) or
 * { base, step, every, max } (stepped inward from the region edge: base + min(max, floor(dEdge / every) * step)).
 * `jitter` (half blocks) adds deterministic noise as a tie-breaker only. `edge` reshapes the region's border:
 * 'bevel' (one half step lower, written as a stair), 'lip' (+1), 'rim' (+2); 'fence' / 'hedge' are built later.
 */
/** With a sculpted floor (DEPTH.md 37) the ground you stand on is the nearest half block to it, cell by cell. */
export function sculptHeights(q, W, D, maxH2) {
  const h2 = new Int8Array(W * D), N = 4, k = (q.hi - q.lo) / 255;
  for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) {
    let s = 0; for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) s += q.h[Math.min(q.size - 1, ((z + (j + 0.5) / N) / D * q.size) | 0) * q.size + Math.min(q.size - 1, ((x + (i + 0.5) / N) / W * q.size) | 0)];
    h2[x + z * W] = clamp(Math.round((q.lo + s / N / N * k) * 2), 0, maxH2);
  }
  return h2;
}
export function sceneHeights(S, W, D, seed, maxH2) {
  const n = W * D, h2 = new Int8Array(n);
  for (let i = 0; i < n; i++) {
    const d = S.defs[S.cls[i]], H = d.height;
    let h;
    if (H && typeof H === 'object') {
      const every = Math.max(1, num(H.every, 1));
      h = num(H.base, 0) + Math.min(num(H.max, 4), Math.floor(S.dEdge[i] / every) * num(H.step, 1));
    } else h = num(H, 0);
    const j = num(d.jitter, 0);
    if (j > 0) {
      const x = i % W, z = (i / W) | 0;
      h += Math.round((fbm(x / 3.5, z / 3.5, seed + S.cls[i] * 7) - 0.5) * 2 * j);
    }
    if (S.dEdge[i] === 0 && d.edge) {
      if (d.edge === 'bevel') h -= 1;
      else if (d.edge === 'lip') h += 1;
      else if (d.edge === 'rim') h += 2;
    }
    h2[i] = clamp(Math.round(h), 0, maxH2);
  }
  return h2;
}

// ---------------------------------------------------------------- walkway route
/** Cheapest 8-connected route from the pool to `goal`, preferring walkable classes and low ground. */
export function sceneRoute(S, h2, W, D, from, goal) {
  const n = W * D, cost = new Float32Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1), done = new Uint8Array(n);
  const step = (i) => {
    const d = S.defs[S.cls[i]];
    return 1 + (d.walk ? 0 : num(d.walkCost, 4)) + h2[i] * 0.35;
  };
  const gi = clamp(Math.floor(goal[0]), 0, W - 1) + clamp(Math.floor(goal[1]), 0, D - 1) * W;
  for (const i of from) cost[i] = 0;
  // simple O(n^2) Dijkstra: n = W * D is small (784 for 28 x 28)
  for (;;) {
    let bi = -1, bc = Infinity;
    for (let i = 0; i < n; i++) if (!done[i] && cost[i] < bc) { bc = cost[i]; bi = i; }
    if (bi < 0 || bi === gi) break;
    done[bi] = 1;
    const x = bi % W, z = (bi / W) | 0;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dz) continue;
      const jx = x + dx, jz = z + dz; if (jx < 0 || jz < 0 || jx >= W || jz >= D) continue;
      const j = jx + jz * W; if (done[j]) continue;
      const c = bc + step(j) * (dx && dz ? Math.SQRT2 : 1);
      if (c < cost[j]) { cost[j] = c; prev[j] = bi; }
    }
  }
  const route = [];
  for (let i = gi; i >= 0; i = prev[i]) route.push(i);
  return route.reverse();
}

// ---------------------------------------------------------------- scatter
// what: bush | tree | rock | crystal | lamp | pillar | sink | raise | glow | prop
export const SCATTER_KINDS = ['bush', 'tree', 'rock', 'crystal', 'lamp', 'pillar', 'sink', 'raise', 'glow', 'prop', 'model'];

/**
 * Picks scatter sites for one rule on one class. Returns [{ x, z, region }].
 * Rule: { what, density (per cell) | count | perRegion, spacing, minPool, onEdge, interior, where }
 */
export function scatterSites(S, rule, ci, ok, rand, W, D) {
  const sites = [];
  const spacing = num(rule.spacing, 3);
  const far = (x, z) => sites.every((s) => Math.hypot(s.x - x, s.z - z) >= spacing);
  const cellOk = (i) => {
    if (S.cls[i] !== ci || !ok(i)) return false;
    if (rule.onEdge && S.dEdge[i] !== 0) return false;
    if (rule.interior && S.dEdge[i] < num(rule.interior, 1)) return false;
    return matchWhere(rule.where, { pool: S.dPool[i], wall: S.dWall[i], edge: S.dEdge[i], centre: S.dCentre[i], u: ((i % W) + 0.5) / W, v: (((i / W) | 0) + 0.5) / D });
  };
  if (rule.perRegion) {
    const per = Math.max(1, Math.round(num(rule.perRegion, 1)));
    for (const R of S.regions) {
      if (R.cls !== ci) continue;
      if (R.cells.length < num(rule.minRegion, 1)) continue;
      // the cell nearest the region centroid first, then spread
      const cells = R.cells.filter(cellOk).sort((a, b) => {
        const ax = (a % W) + 0.5 - R.cx, az = ((a / W) | 0) + 0.5 - R.cz, bx = (b % W) + 0.5 - R.cx, bz = ((b / W) | 0) + 0.5 - R.cz;
        return ax * ax + az * az - bx * bx - bz * bz || a - b;
      });
      let k = 0;
      for (const i of cells) {
        if (k >= per) break;
        const x = i % W, z = (i / W) | 0;
        if (!far(x, z)) continue;
        sites.push({ x, z, region: S.region[i] }); k++;
      }
    }
    return sites;
  }
  const cand = [];
  for (let i = 0; i < W * D; i++) if (cellOk(i)) cand.push(i);
  const want = rule.count != null ? Math.round(num(rule.count, 0)) : Math.round(cand.length * num(rule.density, 0.05));
  const max = Math.round(num(rule.max, 40));
  // density >= 1: every candidate cell in order (a continuous line such as rails)
  if (num(rule.density, 0) >= 1) {
    for (const i of cand) { if (sites.length >= max) break; const x = i % W, z = (i / W) | 0; if (far(x, z)) sites.push({ x, z, region: S.region[i] }); }
    return sites;
  }
  for (let t = 0; t < cand.length * 3 && sites.length < Math.min(want, max) && cand.length; t++) {
    const i = cand[Math.floor(rand() * cand.length)], x = i % W, z = (i / W) | 0;
    if (far(x, z)) sites.push({ x, z, region: S.region[i] });
  }
  return sites;
}

// ---------------------------------------------------------------- wall art extrusion (layer gen 'wallart')
/**
 * Extrudes painted wall features into relief that wears the wall art (skin 2 + side).
 * Layer: { gen: 'wallart', act|y, classes: [{ name, when, depth: [a, b], mat, every, sides? }], clean: { passes, minRegion } }
 * The wall image maps as the engine maps it: one repeat across each wall, mirrored vertically every W blocks.
 */
export function genWallArt(L, c) {
  const { W, D, y0, y1, mats, setT, art } = c;
  if (!art || !art.wallRGB) return 0;
  const rgb = art.wallRGB, size = art.size;
  const defs = (Array.isArray(L.classes) ? L.classes : []).filter((k) => k && (k.when || k.where));
  if (!defs.length) return 0;
  const C = L.clean || {};
  const passes = clamp(Math.round(num(C.passes, 1)), 0, 4), minRegion = Math.max(1, Math.round(num(C.minRegion, 3)));
  const sidesAll = Array.isArray(L.sides) ? L.sides : [0, 1, 2, 3];
  let placed = 0;
  for (const side of sidesAll) {
    const span = side < 2 ? D : W, rows = y1 - y0 + 1;
    const grid = new Int16Array(span * rows).fill(-1);
    for (let yy = 0; yy < rows; yy++) for (let u = 0; u < span; u++) {
      const y = y0 + yy;
      // same mapping as the engine (see wallMapUV in levelgen.js)
      const a = (u + 0.5) / span;
      const tu = side === 0 || side === 3 ? 1 - a : a;
      const tv = 1 - mirror01((y + 0.5) / W);
      const px = clamp(Math.floor(tu * size), 0, size - 1), py = clamp(Math.floor(tv * size), 0, size - 1);
      const k = (py * size + px) * 3;
      const col = hsv(rgb[k], rgb[k + 1], rgb[k + 2]);
      // a class matches by colour (`when`) and / or by painted position (`where`: { u, v } image fractions, row 0 = top)
      for (let q = 0; q < defs.length; q++) if (matchWhen(defs[q].when, col) && matchWhere(defs[q].where, { u: tu, v: tv })) { grid[u + yy * span] = q; break; }
    }
    // majority filter (in the wall plane) and small-region removal
    for (let p = 0; p < passes; p++) {
      const next = new Int16Array(grid);
      for (let yy = 0; yy < rows; yy++) for (let u = 0; u < span; u++) {
        const counts = new Map(); let tot = 0;
        for (let dy = -1; dy <= 1; dy++) for (let du = -1; du <= 1; du++) {
          if (!du && !dy) continue;
          const uu = u + du, y2 = yy + dy; if (uu < 0 || y2 < 0 || uu >= span || y2 >= rows) continue;
          const g = grid[uu + y2 * span]; counts.set(g, (counts.get(g) || 0) + 1); tot++;
        }
        let bg = grid[u + yy * span], bc = counts.get(bg) || 0;
        for (const [g, cN] of counts) if (cN > bc) { bc = cN; bg = g; }
        if (bc >= Math.min(5, tot - 1)) next[u + yy * span] = bg;
      }
      grid.set(next);
    }
    const seen = new Uint8Array(span * rows);
    for (let s = 0; s < span * rows; s++) {
      if (seen[s] || grid[s] < 0) continue;
      const comp = [s]; seen[s] = 1;
      for (let h = 0; h < comp.length; h++) {
        const i = comp[h], u = i % span, yy = (i / span) | 0;
        for (const [du, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const uu = u + du, y2 = yy + dy; if (uu < 0 || y2 < 0 || uu >= span || y2 >= rows) continue;
          const j = uu + y2 * span; if (!seen[j] && grid[j] === grid[s]) { seen[j] = 1; comp.push(j); }
        }
      }
      if (comp.length < minRegion) for (const i of comp) grid[i] = -1;
    }
    // depth: thicker toward the inside of each painted feature (distance to its edge in the wall plane)
    const dIn = new Int16Array(span * rows);
    for (let i = 0; i < span * rows; i++) {
      if (grid[i] < 0) continue;
      const u = i % span, yy = (i / span) | 0;
      let d = 0;
      for (let r = 1; r <= 4; r++) {
        let all = true;
        for (const [du, dy] of [[r, 0], [-r, 0], [0, r], [0, -r]]) {
          const uu = u + du, y2 = yy + dy;
          if (uu < 0 || uu >= span) continue;
          if (y2 < 0 || y2 >= rows || grid[uu + y2 * span] !== grid[i]) { all = false; break; }
        }
        if (!all) break; d = r;
      }
      dIn[i] = d;
    }
    for (let yy = 0; yy < rows; yy++) for (let u = 0; u < span; u++) {
      const g = grid[u + yy * span]; if (g < 0) continue;
      const def = defs[g];
      if (Array.isArray(def.sides) && !def.sides.includes(side)) continue;
      const [dmin, dmax] = rangeParam(def.depth, 1, 2);
      const every = Math.max(1, num(def.every, 1));
      const dep = clamp(Math.round(dmin + Math.floor(dIn[u + yy * span] / every)), 1, Math.max(1, Math.round(dmax)));
      const m = Number.isInteger(def.mat) ? def.mat : mats[g % mats.length];
      const y = y0 + yy;
      // a feature's lower edge gets an inverted stair so it reads as a carved overhang
      const below = yy > 0 ? grid[u + (yy - 1) * span] : -1;
      for (let k = 0; k < dep; k++) {
        const [x, z] = side === 0 ? [k, u] : side === 1 ? [W - 1 - k, u] : side === 2 ? [u, k] : [u, D - 1 - k];
        const sh = k === dep - 1 && below !== g && def.overhang !== false ? WALL_STAIR_INV[side] : 0;
        setT(x, y, z, m, 1, 0, sh, 2 + side);
        placed++;
      }
    }
  }
  return placed;
}
// inverted stairs whose high side is against the wall (same as levelgen.js WALL_STAIR_INV)
const WALL_STAIR_INV = [SHAPE.STAIR_INV_NX, SHAPE.STAIR_INV_PX, SHAPE.STAIR_INV_NZ, SHAPE.STAIR_INV_PZ];

// ---------------------------------------------------------------- veils (layer gen 'veil')
export const VEIL_STYLES = ['cloud', 'mist', 'smoke', 'ink', 'steam', 'snow'];
// engine guidance: thickness 8-14, density 0.35-0.8 (to 0.9 for ink / smoke), 30+ blocks apart, y >= 24 and out
// of the last 40 blocks above the pool, drift speed 0.2-1.0
export const VEIL_LIMITS = { max: 6, minY: 41, topGap: 20, thick: [8, 14], dense: 0.6, below: 12, gap: 30,
  density: [0.35, 0.8], denseStyles: ['ink', 'smoke'], denseMax: 0.9, drift: [0.2, 1.0] };
/**
 * Places veils for one layer: { gen: 'veil', act|y, style, color, density, drift: [dx, dz], count, thickness: [a, b] }.
 * `danger(y0, y1)` says whether the band y0..y1 has plates or a hazard (movers kill, hazard fx, hazard blocks).
 * Dense veils (>= 0.6) are only placed where the band and the 12 blocks below it are safe; when no such
 * slot exists the veil is thinned to 0.55 instead.
 */
export function genVeils(L, y0, y1, rand, spawnY, veils, danger, maxVeils) {
  const V = maxVeils ? { ...VEIL_LIMITS, max: maxVeils } : VEIL_LIMITS;
  const style = VEIL_STYLES.includes(L.style) ? L.style : 'mist';
  const color = typeof L.color === 'string' ? L.color : '#ffffff';
  const count = clamp(Math.round(num(L.count, 1)), 1, V.max);
  const [tlo, thi] = rangeParam(L.thickness, 8, 14);
  const lo = Math.max(y0, V.minY), hi = Math.min(y1, spawnY - V.topGap);
  let n = 0;
  for (let k = 0; k < count && veils.length < V.max; k++) {
    let density = clamp(num(L.density, 0.5), V.density[0], V.denseStyles.includes(style) ? V.denseMax : V.density[1]);
    const th = clamp(Math.round(rand.range(Math.min(tlo, thi), Math.max(tlo, thi))), V.thick[0], V.thick[1]);
    if (hi - lo < th) break;
    const slots = [];
    for (let a = lo; a + th <= hi; a++) {
      if (veils.some((v) => a <= v.y1 + V.gap && a + th >= v.y0 - V.gap)) continue;
      slots.push(a);
    }
    if (!slots.length) break;
    let pick = null;
    if (density >= V.dense) {
      const safe = slots.filter((a) => !danger(a - V.below, a + th));
      if (safe.length) pick = safe[Math.floor(rand() * safe.length)];
      else density = 0.55;
    }
    if (pick == null) pick = slots[Math.floor(rand() * slots.length)];
    let dr = Array.isArray(L.drift) ? [num(L.drift[0], 0), num(L.drift[1], 0)] : [rand.range(-0.6, 0.6), rand.range(-0.6, 0.6)];
    const sp = Math.hypot(dr[0], dr[1]);
    if (sp < 1e-6) dr = [V.drift[0], 0];
    else if (sp < V.drift[0] || sp > V.drift[1]) { const k = clamp(sp, V.drift[0], V.drift[1]) / sp; dr = [dr[0] * k, dr[1] * k]; }
    veils.push({ y0: pick, y1: pick + th, style, color, density: Math.round(density * 100) / 100,
      drift: [Math.round(dr[0] * 100) / 100, Math.round(dr[1] * 100) / 100] });
    n++;
  }
  return n;
}

// ---------------------------------------------------------------- the floor, built from the scene
const N4S = [[1, 0, SHAPE.STAIR_PX], [-1, 0, SHAPE.STAIR_NX], [0, 1, SHAPE.STAIR_PZ], [0, -1, SHAPE.STAIR_NZ]];
/**
 * Replaces the noise floor (buildFloor) when the recipe has `scene`. X.scene = classifyScene(...).
 * Returns the same { top, h, walk } plus `scene` stats: { classes: [{ name, cells, share, became }], scatter }.
 */
export function buildSceneFloor(X, F, rand) {
  const S = X.scene, { W, D, WD } = X;
  const n = W * D;
  const R0 = X.clear + 0.5;
  const maxH2 = clamp(Math.round(num(X.sceneDef.maxHeight, 4) * 2), 0, 16);
  const seed = rand.int(1, 2 ** 30);
  const cut = X.art && X.art.sculpt, h2 = cut ? sculptHeights(cut, W, D, maxH2) : sceneHeights(S, W, D, seed, maxH2);
  const { dPool } = S;
  const defOf = (i) => S.defs[S.cls[i]];
  const scat = {};   // class -> what -> count
  const bump = (ci, what, nm) => { const k = ci < 0 ? `feature ${nm}` : S.names[ci]; (scat[k] = scat[k] || {})[what] = (scat[k][what] || 0) + 1; };

  // 1. terrain modifiers from scatter rules (sink / raise), before the pool and walkway constraints
  const nearPoolMin = (r) => Math.max(5.2, num(r.minPool, 5.2));
  S.defs.forEach((d, ci) => {
    for (const r of Array.isArray(d.scatter) ? d.scatter : []) {
      if (r.what !== 'sink' && r.what !== 'raise') continue;
      const sites = scatterSites(S, r, ci, (i) => dPool[i] >= nearPoolMin(r), rand, W, D);
      const by = Math.max(1, Math.round(num(r.by, 1)));
      if (cut) continue;                // the sculptor has decided already
      for (const s of sites) {
        const i = s.x + s.z * W;
        h2[i] = clamp(h2[i] + (r.what === 'sink' ? -by : by), 0, maxH2);
        bump(ci, r.what);
      }
    }
  });
  // 2. the pool: invariant-3 radius flat, low terrain within 5 (<= 2 blocks), banks at floor level
  for (let i = 0; i < n; i++) {
    const dp = dPool[i];
    if (dp < R0) h2[i] = 0;
    else if (dp < 5) h2[i] = Math.min(h2[i], Math.round(2 * Math.min(2, 0.5 + (dp - R0) * 0.9)));
    if (dp < 1.5) h2[i] = 0;
  }
  // 3. walkway: cheapest route from the pool to the door over walkable classes, widened
  const { side: doorSide, door } = exitInfo(X.exit, W, D);
  const inward = [[1, 0], [-1, 0], [0, 1], [0, -1]][doorSide];
  const front = [door[0] + inward[0] * 2.5, door[1] + inward[1] * 2.5];
  const poolCells = [];
  for (let i = 0; i < n; i++) if (dPool[i] < 1.2) poolCells.push(i);
  const route = sceneRoute(S, h2, W, D, poolCells, front);
  const hw = clamp(num(F.walkWidth, 4.6), 3, 7) / 2;
  const walk = new Uint8Array(n);
  for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) {
    const i = x + z * W;
    let near = false;
    for (const r of route) { const rx = (r % W) + 0.5, rz = ((r / W) | 0) + 0.5; if (Math.hypot(rx - x - 0.5, rz - z - 0.5) <= hw) { near = true; break; } }
    const across = X.exit.axis === 'x' ? z : x, depth = [x, W - 1 - x, z, D - 1 - z][doorSide];
    const inDoor = depth <= 3 && across >= X.exit.c - 3 && across <= X.exit.c + 2;
    if (near || inDoor) walk[i] = 1;
    if (inDoor) h2[i] = 0;
  }
  // walkway heights: walkable classes keep their (low) height, others are cut down to the floor plane;
  // then no step between walkway neighbours is more than half a block
  for (let i = 0; i < n; i++) if (walk[i]) {
    const d = defOf(i);
    const cap = cut ? 99 : d.walk ? Math.round(num(d.walkHeight, 2)) : 0;
    h2[i] = Math.min(h2[i], cap);
  }
  for (let it = 0, ch = true; ch && it < 64; it++) {
    ch = false;
    for (let i = 0; i < n; i++) {
      if (!walk[i]) continue;
      const x = i % W, z = (i / W) | 0;
      for (const [dx, dz] of N4S) {
        const jx = x + dx, jz = z + dz; if (jx < 0 || jz < 0 || jx >= W || jz >= D) continue;
        const j = jx + jz * W;
        if (!walk[j] && dPool[j] >= 1.5) continue;
        if (h2[i] > h2[j] + 1) { h2[i] = h2[j] + 1; ch = true; }
      }
    }
  }
  // 3b. models standing on painted features (DEPTH.md 11): decided before the terrain is written so the footprint
  // can be levelled (a cabin sits flat on its painted yard); the cells under them keep their class and skin.
  const features = [];
  let missed = 0;
  const M = X.models ? makeModelCtx({ budget: X.budget, W, D, H: X.H, WD, vox: X.vox, path: X.path, clear: X.clear, list: X.models,
    surf: (x, z) => 1 + h2[x + z * W] / 2, blocked: (i) => !!walk[i] || dPool[i] < R0 + 1, poolC: [X.pool.cx, X.pool.cz], walk }) : null;
  // the map pixels of some cells that match class ci's colour rule (all of them when it has none / none match)
  const pixOfClass = (ci) => (cells) => {
    const art = X.art; if (!art || !art.floorRGB) return [];
    const s = art.size, rgb = art.floorRGB, when = S.defs[ci].when, all = [], hit = [];
    for (const i of cells) {
      const x = i % W, z = (i / W) | 0;
      const px0 = Math.floor((x / W) * s), px1 = Math.max(px0, Math.ceil(((x + 1) / W) * s) - 1);
      const pz0 = Math.floor((z / D) * s), pz1 = Math.max(pz0, Math.ceil(((z + 1) / D) * s) - 1);
      for (let py = pz0; py <= pz1; py++) for (let qx = px0; qx <= px1; qx++) {
        const k = Math.min(s - 1, py) * s + Math.min(s - 1, qx);
        all.push(k);
        if (when && matchWhen(when, hsv(rgb[k * 3], rgb[k * 3 + 1], rgb[k * 3 + 2]))) hit.push(k);
      }
    }
    return hit.length ? hit : all;
  };
  if (M) {
    X.modelCtx = M;
    // only water plants (tag 'water') stand on painted water (or lava / ice glass: `as` set)
    M.cellOk = (i, info) => !defOf(i).as || defOf(i).as === 'ice' || info.tags.includes('water');
    const level = (inst) => {
      // level the footprint to its highest cell (never on the walkway: those are blocked)
      const [sx, , sz] = rotatedSize(inst.model, inst.rot);
      const x0 = Math.floor(inst.at[0]), x1 = Math.ceil(inst.at[0] + sx) - 1, z0 = Math.floor(inst.at[2]), z1 = Math.ceil(inst.at[2] + sz) - 1;
      const top = Math.round((inst.at[1] - 1) * 2);
      for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) h2[x + z * W] = top;
    };
    // scene.fixed: set pieces with a place of their own, stood before anything else: { model, at: [u, v] (image fractions of
    // the footprint's centre), rot (0..3 or 'face-pool'), colors, variant, tall: true (may rise past the usual height limit) }
    for (const f of Array.isArray(X.sceneDef.fixed) ? X.sceneDef.fixed : []) {
      const inst = Array.isArray(f.at) && placeFloorModel(M, String(f.model), num(f.at[0], 0.5) * W, num(f.at[1], 0.5) * D, { rot: f.rot === 'face-pool' ? rotFacing(X.pool.cx - num(f.at[0], 0.5) * W, X.pool.cz - num(f.at[1], 0.5) * D) : f.rot, colors: f.colors, variant: f.variant, maxStep: 8, tall: f.tall === true });
      if (inst) { level(inst); bump(-1, `model:${inst.model}`, 'fixed'); } else missed++;
    }
    for (const F of Array.isArray(X.sceneDef.features) ? X.sceneDef.features : []) {
      const blobs = detectBlobs(X.art, F.when, W, D, F);
      // a feature's `where` is tested at the blob centre: pool, wall, centre distances (cells), u / v image fractions
      const whereOk = (B, ci) => matchWhere(F.where, { pool: dPool[ci], wall: S.dWall[ci], centre: S.dCentre[ci], u: B.cx / W, v: B.cz / D });
      const r = placeBlobs(M, blobs, F, S, rand, X.art, { dPool, whereOk });
      for (const p of r.placed) { features.push({ ...p, cls: String(F.name || 'feature') }); level(p.inst); bump(-1, `model:${p.name}`, F.name); }
      missed += r.missed;
    }
    S.defs.forEach((d, ci) => {
      if (!d.feature) return;
      const r = placeFeatures(M, S, ci, d.feature, rand, X.art, pixOfClass(ci));
      for (const p of r.placed) { features.push(p); level(p.inst); bump(ci, `model:${p.name}`); }
      missed += r.missed;
    });
  }
  // 4. write the terrain: full blocks + a slab or a stair for half steps, wearing the floor art
  const floorDef = X.floorDefaults;
  let maxH = 0;
  const matOf = (d, topOne) => {
    const m = topOne ? (d.topMat ?? d.mat) : d.mat;
    return Number.isInteger(m) && m >= 1 && m <= X.N ? m : (topOne ? floorDef[1] : floorDef[0]);
  };
  const skinOf = (d, k) => (k === 'mat' ? 0 : 1);
  for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) {
    const i = x + z * W, h = h2[i];
    if (!h) continue;
    const d = defOf(i), sk = skinOf(d, d.skin);
    if (h / 2 > maxH) maxH = h / 2;
    const full = h >> 1, half = h & 1;
    for (let y = 1; y <= full; y++) X.setCell(x, y, z, matOf(d, y === full && !half), 3, 0, sk);
    if (half) {
      let sh = SHAPE.SLAB_LO;
      if (!walk[i] && d.edgeShape !== 'slab') {
        let best = h;
        for (const [dx, dz, code] of N4S) {
          const jx = x + dx, jz = z + dz; if (jx < 0 || jz < 0 || jx >= W || jz >= D) continue;
          const hj = h2[jx + jz * W]; if (hj > best) { best = hj; sh = code; }
        }
      }
      X.setCell(x, full + 1, z, matOf(d, true), 3, sh, sk);
    }
  }
  const groundTop = (x, z) => (h2[x + z * W] + 1) >> 1;   // highest occupied terrain cell y (0 = none)
  const nearWalk = (x, z, r) => {
    for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      const jx = x + dx, jz = z + dz; if (jx < 0 || jz < 0 || jx >= W || jz >= D) continue;
      if (walk[jx + jz * W]) return true;
    }
    return false;
  };
  // 5. edges: fences and hedges along a class's painted border (never on the walkway or near the pool)
  const fence = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const d = defOf(i);
    if ((d.edge !== 'fence' && d.edge !== 'hedge') || S.dEdge[i] !== 0 || walk[i] || dPool[i] < 5.5 || (h2[i] & 1) || (M && M.occ[i])) continue;
    if (d.edge === 'fence' && M && d.edgeModel) continue;   // fence models instead (7b)
    const x = i % W, z = (i / W) | 0;
    if (Array.isArray(d.edgeAgainst)) {
      let hit = false;
      for (const [dx, dz] of N4S) {
        const jx = x + dx, jz = z + dz; if (jx < 0 || jz < 0 || jx >= W || jz >= D) continue;
        if (d.edgeAgainst.includes(S.names[S.cls[jx + jz * W]])) hit = true;
      }
      if (!hit) continue;
    }
    fence[i] = d.edge === 'fence' ? 1 : 2;
  }
  for (let i = 0; i < n; i++) {
    if (!fence[i]) continue;
    const d = defOf(i), x = i % W, z = (i / W) | 0, y = (h2[i] >> 1) + 1;
    const em = Number.isInteger(d.edgeMat) ? d.edgeMat : matOf(d, true);
    if (fence[i] === 2) {
      const hh = Math.max(1, Math.round(num(d.edgeHeight, 1)));
      for (let k = 0; k < hh; k++) X.setCell(x, y + k, z, em, 3, 0, skinOf(d, d.edgeSkin));
      bump(S.cls[i], 'hedge');
    } else {
      const fx = (x > 0 && fence[i - 1] === 1) || (x < W - 1 && fence[i + 1] === 1);
      const fz = (z > 0 && fence[i - W] === 1) || (z < D - 1 && fence[i + W] === 1);
      const post = (fx && fz) || (!fx && !fz) || (x + z) % 4 === 0;
      X.setCell(x, y, z, em, 3, post ? SHAPE.POST : fx ? SHAPE.BAR_X : SHAPE.BAR_Z, 0);
      bump(S.cls[i], 'fence');
    }
  }
  // 6. scatter: what stands on each class
  const occupied = new Uint8Array(n);
  const okBase = (r) => (i) => {
    const x = i % W, z = (i / W) | 0;
    return !walk[i] && !fence[i] && !occupied[i] && !(M && M.occ[i]) && dPool[i] >= nearPoolMin(r) && !nearWalk(x, z, num(r.walkGap, 1));
  };
  const matsOf = (r, d) => {
    const ms = (Array.isArray(r.mats) ? r.mats : []).map((m) => Math.round(m)).filter((m) => m >= 1 && m <= X.N);
    return ms.length ? ms : [matOf(d, true), matOf(d, false)];
  };
  const pathOk = (x, y, z) => cellPathDist(X.path, x, y, z) >= X.clear + 0.3;
  const put = (x, y, z, m, sh, sk) => {
    if (x < 0 || z < 0 || x >= W || z >= D || y < 1 || y >= X.H || !pathOk(x, y, z)) return false;
    X.setCell(x, y, z, m, 3, sh, sk); return true;
  };
  S.defs.forEach((d, ci) => {
    for (const r of Array.isArray(d.scatter) ? d.scatter : []) {
      const what = r.what;
      if (what === 'sink' || what === 'raise' || what === 'model' || !SCATTER_KINDS.includes(what)) continue;
      const sites = scatterSites(S, r, ci, okBase(r), rand, W, D);
      const ms = matsOf(r, d);
      const sk = skinOf(d, r.skin);
      for (const s of sites) {
        const { x, z } = s, i = x + z * W;
        let y = groundTop(x, z) + 1;
        if (h2[i] & 1) { if (what === 'glow') y = groundTop(x, z); else continue; }   // never stand on a half slab
        let ok = false;
        if (what === 'bush' || what === 'tree') {
          const tree = what === 'tree';
          const [tl, th] = rangeParam(r.trunk, 1, 2);
          const trunk = tree ? rand.int(Math.round(tl), Math.round(th)) : 0;
          if (tree) for (let k = 0; k < trunk; k++) put(x, y + k, z, ms[1] || ms[0], SHAPE.POST, 0);
          const [rl, rh] = rangeParam(r.radius, tree ? 1.2 : 0.9, tree ? 1.7 : 1.5);
          const rad = rand.range(rl, rh);
          const [hl, hh] = rangeParam(r.height, tree ? 2 : 1, 2);
          const hgt = rand.int(Math.round(hl), Math.round(hh));
          const cy = y + trunk;
          for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
            const jx = x + dx, jz = z + dz; if (jx < 0 || jz < 0 || jx >= W || jz >= D) continue;
            const j = jx + jz * W, dd = Math.hypot(dx, dz);
            if (dd > rad || walk[j] || fence[j] || (M && M.occ[j])) continue;
            const base = tree ? cy : groundTop(jx, jz) + 1;
            if (!tree && (h2[j] & 1)) continue;
            // rounded: the outer ring is a block lower and ends in a slab
            const top = hgt - (dd > rad * 0.6 ? 1 : 0);
            for (let k = 0; k < Math.max(1, top); k++) put(jx, base + k, jz, ms[0], k === top - 1 && dd > rad * 0.6 && top > 0 ? SHAPE.SLAB_LO : 0, sk);
            if (top <= 0) put(jx, base, jz, ms[0], SHAPE.SLAB_LO, sk);
            occupied[j] = 1;
          }
          ok = true;
        } else if (what === 'rock') {
          const rad = rand.range(...rangeParam(r.radius, 0.8, 1.6));
          const [hl, hh] = rangeParam(r.height, 1, 2);
          const hgt = rand.int(Math.round(hl), Math.round(hh));
          for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
            const jx = x + dx, jz = z + dz; if (jx < 0 || jz < 0 || jx >= W || jz >= D) continue;
            const j = jx + jz * W, dd = Math.hypot(dx, dz);
            if (dd > rad || walk[j] || fence[j] || (h2[j] & 1) || (M && M.occ[j])) continue;
            const base = groundTop(jx, jz) + 1, top = dd < 0.5 ? hgt : Math.max(1, hgt - 1);
            for (let k = 0; k < top; k++) {
              let sh = 0;
              if (k === top - 1 && dd >= 0.5) for (const [ex, ez, code] of N4S) if (ex === -Math.sign(dx) && ez === -Math.sign(dz) && (dx === 0 || dz === 0)) sh = code;
              put(jx, base + k, jz, ms[(dx + dz + 8) % ms.length], sh, sk);
            }
            occupied[j] = 1;
          }
          ok = true;
        } else if (what === 'crystal' || what === 'lamp' || what === 'pillar') {
          const [hl, hh] = rangeParam(r.height, what === 'pillar' ? 3 : 1, what === 'pillar' ? 6 : 3);
          const hgt = rand.int(Math.round(hl), Math.round(hh));
          for (let k = 0; k < hgt; k++) {
            const last = k === hgt - 1;
            const sh = what === 'pillar' ? 0 : what === 'crystal' ? (last ? SHAPE.SPIKE_UP : SHAPE.POST) : (last ? 0 : SHAPE.POST);
            put(x, y + k, z, last && ms[1] && what !== 'pillar' ? ms[1] : ms[0], sh, what === 'pillar' && hgt + h2[i] / 2 <= 4 ? sk : 0);
          }
          if (what === 'pillar' && r.top) put(x, y + hgt, z, Math.round(r.top), SHAPE.SLAB_LO, 0);
          if ((what === 'crystal' || what === 'lamp') && r.glow !== false && X.fx.length < fxCap(X)) {
            X.fx.push({ kind: 'glow', at: [x + 0.5, y + hgt - 0.3, z + 0.5], size: [num(r.glowSize, 2.5)], color: typeof r.glow === 'string' ? r.glow : '#ffffff' });
          }
          occupied[i] = 1;
          ok = true;
        } else if (what === 'glow') {
          if (X.fx.length < fxCap(X)) { X.fx.push({ kind: 'glow', at: [x + 0.5, y + 0.2, z + 0.5], size: [num(r.glowSize, 3)], color: typeof r.color === 'string' ? r.color : '#ffffff' }); ok = true; }
        } else if (what === 'prop') {
          const inCls = (px, pz) => px >= 0 && pz >= 0 && px < W && pz < D && !walk[px + pz * W] && !fence[px + pz * W] && dPool[px + pz * W] >= 5.2;
          ok = X.groundProp(String(r.kind), Array.isArray(r.mats) ? r.mats : null, rand, inCls, groundTop, s);
          if (ok) occupied[i] = 1;
        }
        if (ok) bump(ci, what === 'prop' ? `prop:${r.kind}` : what);
      }
    }
  });
  // 7. bottom wall relief (the lowest relief layer continued down), unless the scene turns it off
  const inDoorCol = (x, z) => walk[x + z * W] && ([x, W - 1 - x, z, D - 1 - z][doorSide] <= 3);
  if (F.relief !== false && X.sceneDef.bottomRelief !== false && X.bottomRelief) {
    X.bottomRelief((x, y, z) => (y <= 6 && (walk[x + z * W] && (inDoorCol(x, z) || Math.min(x, z, W - 1 - x, D - 1 - z) <= 4))) || (y <= 2 && walk[x + z * W]) || dPool[x + z * W] < R0
      || y <= groundTop(x, z) || (M && M.occ[x + z * W] && y <= 10));
  }
  // 7b. edge models (fences along a painted border) and small scattered models, on the finished terrain
  if (M) {
    M.blocked = (i, soft) => (!soft && !!walk[i]) || dPool[i] < R0 + 1 || !!fence[i] || !!occupied[i];
    S.defs.forEach((d, ci) => { if (d.edgeModel) for (const nm of edgeModels(M, S, ci, { against: d.edgeAgainst, ...d.edgeModel }, rand, X.art)) bump(ci, `model:${nm}`); });
    S.defs.forEach((d, ci) => {
      for (const r of Array.isArray(d.scatter) ? d.scatter : []) {
        if (r.what !== 'model') continue;
        const gap = Math.round(num(r.walkGap, 1));
        // oversample: a site whose footprint does not fit is skipped, the next one is tried (scatterModels stops at count)
        const rr = r.count != null ? { ...r, count: Math.round(num(r.count, 1)) * 4 } : r;
        const sites = scatterSites(S, rr, ci, (i) => {
          const x = i % W, z = (i / W) | 0;
          if (r.onWalk) return !fence[i] && !occupied[i] && !M.occ[i] && dPool[i] >= R0 + 1;
          return !walk[i] && !fence[i] && !occupied[i] && !M.occ[i] && dPool[i] >= Math.max(R0 + 1, num(r.minPool, 5.2)) && (!gap || !nearWalk(x, z, gap));
        }, rand, W, D);
        for (const nm of scatterModels(M, sites, r, rand, X.art, S, ci, pixOfClass(ci))) bump(ci, `model:${nm}`);
      }
    });
  }
  // 8. keep the walkway clear (headroom), and report
  for (let i = 0; i < n; i++) if (walk[i]) {
    const x = i % W, z = (i / W) | 0, g = groundTop(x, z);
    for (let y = g + 1; y <= g + 4; y++) X.clearIdx(x + z * W + y * WD);
    if (h2[i] & 1) X.clearIdx(x + z * W + (g + 1) * WD);
  }
  const surf = new Float32Array(n);
  for (let i = 0; i < n; i++) surf[i] = 1 + h2[i] / 2;
  // floor animation mask (LevelData.floorMask): 0 none, 1 water, 2 lava / molten, 3 ice / glass
  const MASK = { water: 1, lava: 2, molten: 2, ice: 3, glass: 3 };
  const floorMask = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const d = defOf(i);
    floorMask[i] = MASK[d.as] || (d.shimmer ? 1 : 0);
  }
  const classes = S.names.map((nm, ci) => {
    const d = S.defs[ci], cells = S.area[nm] || 0;
    const H = d.height;
    const hs = H && typeof H === 'object' ? `stepped ${num(H.base, 0) / 2}+${num(H.step, 1) / 2}/${num(H.every, 1)}` : `${num(H, 0) / 2}`;
    const became = `h ${hs}${d.edge ? ' ' + d.edge : ''}${d.walk ? ' walk' : ''}${d.skin === 'mat' ? ' mat' : ' art'}`;
    return { name: nm, cells, share: Math.round((cells / n) * 1000) / 10, became };
  });
  return { top: 1 + maxH, h: surf, walk, floorMask, scene: { classes, scatter: scat, features, featuresMissed: missed, modelRejects: M ? M.why : null, cls: S.cls, names: S.names, colors: S.colors, route } };
}

export { makeRand, hash3, cellPathDist };
