// HEADFIRST level generator, depth pass (docs/DEPTH.md): difficulty tiers, the floor terrain stage,
// moving obstacles and animated effects. Pure ES module; runs in browser and Node.
// Everything here runs AFTER the safe-path carve, so every placement checks the path itself.
import { SHAPE } from './shapes.js';
import { moverReach, fxHazardBox, moverBoxes as moverBoxesAt } from './movers.js';
import {
  TAU, clamp, num, rangeParam, makeRand, fbm, hash3, cellPathDist, pathAt, rectPathDist, reachPathDist, sampleMap,
} from './levelgen-util.js';

// ---------------------------------------------------------------- difficulty tiers (DEPTH.md section 4)
// clear / drift: safe tube radius and max path drift per block. segMin / segExtra / reach: how often the
// path turns (shorter segments and closer targets = more turns). movers: default count per movers layer.
// mode: where movers may reach by default ('outside' = beyond `clear`, 'tube' = down to `core`).
export const TIERS = {
  1: { clear: 3.0, drift: 0.13, segMin: 18, segExtra: 12, reach: [9, 17], movers: 0, hazard: false, mode: 'outside', speed: 0.8 },
  2: { clear: 2.6, drift: 0.15, segMin: 14, segExtra: 12, reach: [9, 17], movers: 3, hazard: false, mode: 'outside', speed: 0.9 },
  3: { clear: 2.3, drift: 0.17, segMin: 12, segExtra: 8, reach: [7, 15], movers: 5, hazard: true, mode: 'tube', speed: 1.0 },
  4: { clear: 2.0, drift: 0.18, segMin: 10, segExtra: 6, reach: [6, 14], movers: 7, hazard: true, mode: 'tube', speed: 1.15 },
  5: { clear: 1.8, drift: 0.19, segMin: 8, segExtra: 4, reach: [5, 13], movers: 9, hazard: true, mode: 'tube', speed: 1.3 },
  // round 3 (DEPTH.md 16): meant to take many attempts. Tighter, more crooked, more movers; timed movers and wind
  // come from the recipe's layers (2-4 timed, 2-5 wind zones).
  6: { clear: 1.8, drift: 0.19, segMin: 7, segExtra: 4, reach: [5, 12], movers: 10, hazard: true, mode: 'tube', speed: 1.4 },
  7: { clear: 1.75, drift: 0.19, segMin: 6, segExtra: 4, reach: [5, 12], movers: 11, hazard: true, mode: 'tube', speed: 1.5 },
  8: { clear: 1.7, drift: 0.19, segMin: 6, segExtra: 3, reach: [4, 11], movers: 12, hazard: true, mode: 'tube', speed: 1.6 },
  // round 6 (DEPTH.md 33): past the old ceiling. The tube cannot get tighter (invariant 5), so these add movers and
  // speed; the new mechanics (keys, slipstreams, mirror bands, warps, the ceiling) come from the recipe.
  9: { clear: 1.7, drift: 0.19, segMin: 6, segExtra: 3, reach: [4, 11], movers: 13, hazard: true, mode: 'tube', speed: 1.65 },
  10: { clear: 1.7, drift: 0.19, segMin: 5, segExtra: 3, reach: [4, 11], movers: 14, hazard: true, mode: 'tube', speed: 1.7 },
  11: { clear: 1.7, drift: 0.19, segMin: 5, segExtra: 2, reach: [4, 10], movers: 15, hazard: true, mode: 'tube', speed: 1.75 },
};
export const MAX_TIER = 11;
// timed movers (DEPTH.md 14) and wind zones (15): the fairness numbers, shared with the checker
export const TIMED_RULES = { open: 1.1, blocked: 1.0, period: [2.0, 3.2], approach: 70, veilMax: 0.5, gap: 80, minY: 40, topGap: 90, max: 4, tier: 4 };
export const WIND_RULES = { push: 4.5, ease: 3, thick: [14, 32], max: 5, minY: 30, topGap: 30, tier: 3 };
const PLAYER_HW = 0.3, PLAYER_HH = 0.9;
/** Wind push [vx, vz] (blocks/s) at height y: each zone's push eased in and out over its first and last 3 blocks. */
export function windAt(zones, y) {
  let vx = 0, vz = 0;
  for (const z of zones || []) {
    if (z.kind !== 'wind' || y <= z.y0 || y >= z.y1) continue;
    const k = Math.min(1, (y - z.y0) / WIND_RULES.ease, (z.y1 - y) / WIND_RULES.ease);
    vx += z.push[0] * k; vz += z.push[1] * k;
  }
  return [vx, vz];
}
/**
 * Timing of a timed mover against the core tube (radius core + player half width around the path centre, over the
 * mover's height range +- the player's half height): { period, blocked: longest blocked run (s), open: longest
 * continuous open window (s) } sampled at 1/200 of the period. `boxesAt(t)` = moverBoxes.
 */
export function timedWindow(m, path, H, core, boxesAt) {
  const R = moverReach(m), P = m.period > 0 ? m.period : 4, N = 200;
  const ys = [];
  for (let y = R.y0 - PLAYER_HH; y <= R.y1 + PLAYER_HH + 1e-9; y += 0.25) ys.push(pathAt(path, H, y));
  const rad = core + PLAYER_HW;
  const blk = new Uint8Array(N), boxes = [];
  for (let k = 0; k < N; k++) {
    boxes.length = 0; boxesAt(m, (k / N) * P, boxes);
    let hit = false;
    for (let b = 0; b < boxes.length && !hit; b += 6) for (const [cx, cz] of ys) {
      const dx = cx < boxes[b] ? boxes[b] - cx : cx > boxes[b + 3] ? cx - boxes[b + 3] : 0;
      const dz = cz < boxes[b + 2] ? boxes[b + 2] - cz : cz > boxes[b + 5] ? cz - boxes[b + 5] : 0;
      if (dx * dx + dz * dz < rad * rad) { hit = true; break; }
    }
    blk[k] = hit ? 1 : 0;
  }
  const run = (v) => { let best = 0, cur = 0; for (let k = 0; k < 2 * N; k++) { if (blk[k % N] === v) { cur++; best = Math.max(best, cur); } else cur = 0; } return Math.min(N, best); };
  return { period: P, blocked: (run(1) / N) * P, open: (run(0) / N) * P, crosses: blk.some((b) => b) };
}
export const MAX_MOVERS = 40, MAX_FX = 80;
// DEPTH.md 27: a longer or wider shaft is as dense as a 28 x 360 x 28 one, so the per-level caps grow with it.
// sH = length / 360, sW = width / 28, sA = floor area / 784. At the base size every value is the old constant.
export const BASE_SIZE = [28, 360, 28];
export function sizeScale(W, H, D) { return { sH: H / BASE_SIZE[1], sW: W / BASE_SIZE[0], sA: (W * D) / (BASE_SIZE[0] * BASE_SIZE[2]) }; }
export function levelLimits(W, H, D) {
  const { sH } = sizeScale(W, H, D), up = (v) => Math.max(v, Math.round(v * sH));
  return { movers: up(MAX_MOVERS), fx: up(MAX_FX), timed: up(TIMED_RULES.max), wind: up(WIND_RULES.max), veils: up(6) };
}
const limOf = (X) => X.lim || { movers: MAX_MOVERS, fx: MAX_FX, timed: TIMED_RULES.max, wind: WIND_RULES.max };
export const CORE_MIN = 1.25;
const LIGHTS_PER_25 = 4;
const SAFE_MARGIN = 0.15;   // extra distance kept beyond `core` (path is sampled every 0.25 blocks)

// ---------------------------------------------------------------- side frames
// side 0 = wall x=0, 1 = wall x=W, 2 = wall z=0, 3 = wall z=D. Local (depth from the wall, along the wall).
function frame(side, W, D) {
  const len = side < 2 ? D : W;
  return {
    side, len,
    toWorld: (d, a) => (side === 0 ? [d, a] : side === 1 ? [W - d, a] : side === 2 ? [a, d] : [a, D - d]),
    cell: (k, u) => (side === 0 ? [k, u] : side === 1 ? [W - 1 - k, u] : side === 2 ? [u, k] : [u, D - 1 - k]),
    toLocal: (x, z) => (side === 0 ? [x, z] : side === 1 ? [W - x, z] : side === 2 ? [z, x] : [D - z, x]),
    // world size [sx, sy, sz] from local (depth size, height, along size)
    size: (sd, sh, sa) => (side < 2 ? [sd, sh, sa] : [sa, sh, sd]),
    normalBar: side < 2 ? SHAPE.BAR_X : SHAPE.BAR_Z,
    alongBar: side < 2 ? SHAPE.BAR_Z : SHAPE.BAR_X,
  };
}

const r2 = (v) => Math.round(v * 100) / 100;
const r2a = (a) => a.map(r2);

// ---------------------------------------------------------------- movers
// Layer: { gen: 'movers', act|y, kinds: [...], count, mats: [mover, anchor/housing, rails], speed, reach: 'tube'|'outside', style }
// kinds: piston | gate | pendulum | cart | cloud | floe | bob | blade | gear | sails
export const MOVER_KINDS = ['piston', 'gate', 'pendulum', 'cart', 'cloud', 'floe', 'bob', 'blade', 'gear', 'sails', 'shutter', 'sweeper', 'flyby', 'jaw'];
// timed kinds (layer `timed: true`): shutter = a slab sliding out of a wall across the tube (blast door, gate);
// sweeper = a bar swinging through the tube on a pendulum track; flyby = a long body crossing the whole shaft one way, wall to
// wall (Santa's sleigh); jaw = a shutter shooting out of the mouth of a figure on the wall (the nutcracker).
// All of them may cross the core in their closed phase.

export function genMovers(L, X, rand, y0, y1, mats) {
  const kinds = (Array.isArray(L.kinds) ? L.kinds : ['piston']).filter((k) => MOVER_KINDS.includes(k));
  if (!kinds.length) return 0;
  const T = X.T;
  const timed = L.timed === true;
  if (timed && X.tier < TIMED_RULES.tier) return 0;
  const count = Math.max(0, Math.round(num(L.count, timed ? 1 : T.movers || 2)));
  const mode = L.reach === 'tube' || L.reach === 'outside' ? L.reach : T.mode;
  const req = mode === 'tube' ? X.core + SAFE_MARGIN : X.clear + 0.35;
  const speed = clamp(num(L.speed, 1), 0.2, 4) * T.speed;
  const mat = mats[0], anchorMat = mats[1] || mats[0], railMat = mats[2] || anchorMat;
  const lo = Math.max(y0, X.yLo + 2), hi = Math.min(y1, X.yHi - 3);
  if (hi - lo < 3) return 0;
  let placed = 0;
  const start = rand.int(0, kinds.length - 1);
  // ordinary movers are spread over the stretches BETWEEN timed movers' reserved approaches, so a stage with
  // timed movers is not emptier than its source
  let free = [[lo, hi]];
  // a timed mover needs its whole approach clear of the trials, not only its own rows
  const up = TIMED_RULES.approach + 5;
  for (const [a, b] of timed ? (X.noTimed && X.noTimed.length ? [...X.noTimed, ...[...X.plateY.keys()].filter((y) => X.plateY[y]).map((y) => [y, y + 1])] : []).map(([p, q]) => [p - up, q + 2]) : [...(X.noMove || []), ...(X.timedBands || [])]) {
    free = free.flatMap(([p, q]) => (b + 1 <= p || a - 1 >= q ? [[p, q]] : [[p, a - 1], [b + 1, q]]).filter(([u, v]) => v - u >= 3));
  }
  const total = free.reduce((t, [p, q]) => t + (q - p), 0);
  if (total < 3) return 0;
  const at = (f) => { let r = f * total; for (const [p, q] of free) { if (r <= q - p) return p + r; r -= q - p; } return hi; };
  for (let i = 0; i < count && X.movers.length < limOf(X).movers; i++) {
    const kind = kinds[(start + i) % kinds.length];
    let ya = at(i / count), yb = at((i + 1) / count);
    if (yb < ya + 3) yb = Math.min(hi, ya + 3);
    for (let t = 0; t < 16; t++) {
      const iy = rand.int(Math.ceil(ya), Math.max(Math.ceil(ya), Math.floor(yb) - 1));
      const cand = (timed ? TIMED_FNS[kind] || TIMED_FNS.shutter : MOVER_FNS[kind])(X, rand, iy, { req, speed, mat, anchorMat, railMat, mode, style: L.style, kind, size: L.size, long: L.long });
      if (!cand) continue;
      if (L.rope) cand.m.rope = String(L.rope);
      if (L.model && !cand.m.model) { cand.m.model = String(L.model); if (L.colors) cand.m.colors = L.colors; }
      if (timed ? commitTimed(X, cand) : commitMover(X, cand, req)) { placed++; break; }
    }
  }
  return placed;
}

function moverBBox(m) {
  if (m.kind === 'rotor') {
    const th = (m.thick > 0 ? m.thick : 1) / 2, hh = (m.height > 0 ? m.height : 1) / 2;
    const R = Math.hypot(m.len + th, th);
    return [m.c[0] - R, m.c[1] - hh, m.c[2] - R, m.c[0] + R, m.c[1] + hh, m.c[2] + R];
  }
  const sx = m.size[0] / 2, sy = m.size[1] / 2, sz = m.size[2] / 2;
  return [Math.min(m.a[0], m.b[0]) - sx, Math.min(m.a[1], m.b[1]) - sy, Math.min(m.a[2], m.b[2]) - sz,
    Math.max(m.a[0], m.b[0]) + sx, Math.max(m.a[1], m.b[1]) + sy, Math.max(m.a[2], m.b[2]) + sz];
}

// cells swept by a mover (inside the shaft), for the "make room" carve
function sweptCells(X, m, bb) {
  const out = [];
  const x0 = Math.max(0, Math.floor(bb[0])), x1 = Math.min(X.W - 1, Math.ceil(bb[3]) - 1);
  const y0 = Math.max(1, Math.floor(bb[1])), y1 = Math.min(X.H - 1, Math.ceil(bb[4]) - 1);
  const z0 = Math.max(0, Math.floor(bb[2])), z1 = Math.min(X.D - 1, Math.ceil(bb[5]) - 1);
  for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
    if (m.kind === 'rotor') {
      const qx = clamp(m.c[0], x, x + 1) - m.c[0], qz = clamp(m.c[2], z, z + 1) - m.c[2];
      if (Math.hypot(qx, qz) > Math.hypot(m.len + (m.thick || 1) / 2, (m.thick || 1) / 2)) continue;
    }
    out.push(x + z * X.W + y * X.WD);
  }
  return out;
}

function commitMover(X, cand, req, timed = false) {
  const { m, statics = [], keep = [] } = cand;
  const R = moverReach(m);
  if (R.y0 < X.yLo || R.y1 > X.yHi) return false;
  // no movers in a warp's straight runs (DEPTH.md 31)
  if ((X.noMove || []).some(([a, b]) => R.y1 + 1 > a && R.y0 - 1 < b)) return false;
  // nothing else in a timed mover's approach (it must be readable from 70 blocks above)
  if (!timed && (X.timedBands || []).some(([a, b]) => R.y1 + 1 > a && R.y0 - 1 < b)) return false;
  if (timed) return commitTail(X, m, R, statics, keep, cand);
  // invariant 2: never within `core` (or `clear` for outside movers) of the centre line, at any y the
  // player's body can share with the mover (mover span +- the player's half height)
  if (reachPathDist(X.path, X.H, R, R.y0 - 0.9, R.y1 + 0.9) < req) return false;
  return commitTail(X, m, R, statics, keep, cand);
}
function commitTail(X, m, R, statics, keep, cand) {
  const bb = moverBBox(m);
  for (const o of X.moverBoxes) {
    if (bb[0] < o[3] + 0.6 && bb[3] > o[0] - 0.6 && bb[1] < o[4] + 1 && bb[4] > o[1] - 1 && bb[2] < o[5] + 0.6 && bb[5] > o[2] - 0.6) return false;
  }
  const cells = sweptCells(X, m, bb), keepSet = new Set(keep);
  let solid = 0;
  for (const i of cells) if (X.vox[i] && !keepSet.has(i)) solid++;
  if (cells.length && solid / cells.length > 0.4) return false;
  // anchors must survive: at least one static anchor cell outside the tube (clouds / bobs need none)
  const okStatics = statics.filter(([x, y, z]) => x >= 0 && z >= 0 && x < X.W && z < X.D && y >= 1 && y < X.H && cellPathDist(X.path, x, y, z) >= X.clear);
  if (cand.needsAnchor && !okStatics.length) return false;
  for (const i of cells) if (!keepSet.has(i)) X.clearIdx(i);
  for (const q of cand.figures || []) {                 // a figure on the wall that the mover belongs to: room for it, then itself
    const [sx, sy, sz] = q.box;
    for (let y = q.at[1]; y < q.at[1] + sy; y++) for (let z = Math.floor(q.at[2]); z < q.at[2] + sz; z++) for (let x = Math.floor(q.at[0]); x < q.at[0] + sx; x++) if (x >= 0 && z >= 0 && x < X.W && z < X.D && y >= 1 && y < X.H) X.clearIdx(x + z * X.W + y * X.WD);
    X.models.push({ model: q.model, at: q.at, rot: q.rot, solid: false, figure: true });
  }
  for (const [x, y, z, mm, sh] of okStatics) X.setCell(x, y, z, mm, 4, sh || 0);
  m.id = `m${X.movers.length}`;
  X.movers.push(m);
  X.moverBoxes.push(bb);
  return true;
}

// largest value in [lo, hi] for which ok(v) holds, assuming ok is monotone (true below some threshold)
function maxOk(lo, hi, ok, steps = 12) {
  if (!ok(lo)) return null;
  if (ok(hi)) return hi;
  for (let k = 0; k < steps; k++) { const mid = (lo + hi) / 2; if (ok(mid)) lo = mid; else hi = mid; }
  return lo;
}

function pickSide(X, rand, iy) {
  // prefer the wall nearest to the path so pistons / pendulums actually reach the tube
  const cx = X.path[iy * 2], cz = X.path[iy * 2 + 1];
  const d = [cx, X.W - cx, cz, X.D - cz];
  const w = d.map((v) => 1 / Math.max(1, v - X.clear) ** 2);
  let s = rand() * w.reduce((a, b) => a + b, 0);
  for (let k = 0; k < 4; k++) { s -= w[k]; if (s <= 0) return k; }
  return 3;
}

const MOVER_FNS = {
  // a box shooting out of a wall housing ('snap') or a sliding drawer ('gate', sine)
  piston: (X, rand, iy, o) => wallSlider(X, rand, iy, o, true),
  gate: (X, rand, iy, o) => wallSlider(X, rand, iy, o, false),
  pendulum(X, rand, iy, o) {
    const F = frame(pickSide(X, rand, iy), X.W, X.D);
    const [pd, pa] = F.toLocal(X.path[iy * 2], X.path[iy * 2 + 1]);
    const A = rand.range(2.5, 4.5), bs = clamp(num(o.size, 1.4), 1, 2.4), len = rand.int(4, 7);
    const a0 = clamp(pa - A, 1, F.len - 1), a1 = clamp(pa + A, 1, F.len - 1);
    if (a1 - a0 < 3) return null;
    const yc = iy + 0.7;
    const mk = (dep) => ({ kind: 'slider', mat: o.mat, size: r2a(F.size(bs, bs, bs)),
      a: r2a(lift(F.toWorld(dep, a0), yc)), b: r2a(lift(F.toWorld(dep, a1), yc)),
      period: r2(rand.range(2.6, 4.2) / o.speed), phase: r2(rand()), ease: 'sine', style: o.style || 'pendulum' });
    const dep = maxOk(0.75, Math.max(0.8, pd), (v) => reachPathDist(X.path, X.H, moverReach(mk(v)), yc - bs / 2 - 0.9, yc + bs / 2 + 0.9) >= o.req);
    if (dep == null) return null;
    const m = mk(r2(dep));
    const pc = Math.floor((a0 + a1) / 2);
    m.pivot = r2a(lift(F.toWorld(dep, (a0 + a1) / 2), iy + len + 0.5));    // render hint: rod from here to the bob
    const statics = [];
    for (let k = 0; k <= Math.floor(dep); k++) { const [x, z] = F.cell(k, pc); statics.push([x, iy + len, z, o.anchorMat, k === 0 ? 0 : F.normalBar]); }
    return { m, statics, needsAnchor: true };
  },
  cart: (X, rand, iy, o) => drifter(X, rand, iy, o, 'cart'),
  cloud: (X, rand, iy, o) => drifter(X, rand, iy, o, 'cloud'),
  floe: (X, rand, iy, o) => drifter(X, rand, iy, o, 'floe'),
  bob(X, rand, iy, o) {
    // a creature bobbing up and down at the tube edge (jellyfish, lantern fish, bubble)
    const amp = rand.range(2.5, 5), s = rand.range(1.3, 1.9);
    const ang = rand() * TAU, rho = o.req + s / 2 + rand.range(0.3, 1.6);
    const cx = X.path[iy * 2] + Math.cos(ang) * rho, cz = X.path[iy * 2 + 1] + Math.sin(ang) * rho;
    if (cx < s || cz < s || cx > X.W - s || cz > X.D - s) return null;
    const m = { kind: 'slider', mat: o.mat, size: r2a([s, s, s]), a: r2a([cx, iy + 0.5, cz]), b: r2a([cx, iy + 0.5 + amp, cz]),
      period: r2(rand.range(3, 5.5) / o.speed), phase: r2(rand()), ease: 'sine', style: o.style || 'bob' };
    return { m, statics: [] };
  },
  blade: (X, rand, iy, o) => rotor(X, rand, iy, o, { arms: 2, thick: 0.5, height: 0.5, lenMax: 3.6, sp: [2.4, 3.4], style: 'blade' }),
  gear: (X, rand, iy, o) => rotor(X, rand, iy, o, { arms: rand.pick([4, 6]), thick: 0.9, height: 1, lenMax: 2.6, sp: [0.8, 1.4], style: 'gear' }),
  sails: (X, rand, iy, o) => rotor(X, rand, iy, o, { arms: 4, thick: 0.8, height: 0.5, lenMax: 6, sp: [0.5, 0.9], style: 'sails' }),
};
const lift = ([x, z], y) => [x, y, z];

// ---------------------------------------------------------------- timed movers (DEPTH.md 14)
function commitTimed(X, cand) {
  const TR = TIMED_RULES, m = cand.m, R = moverReach(m);
  if (R.y0 < TR.minY || R.y1 > X.spawn.y - TR.topGap) return false;
  const timedNow = X.movers.filter((o) => o.timed);
  if (timedNow.length >= limOf(X).timed) return false;
  if (timedNow.some((o) => { const r = moverReach(o); return Math.abs((r.y0 + r.y1) / 2 - (R.y0 + R.y1) / 2) < TR.gap; })) return false;
  const a0 = R.y0 - 2, a1 = R.y1 + TR.approach + 2;
  // never in a slipstream, a mirror band or a warp's straight runs (DEPTH.md 29-31)
  if ((X.noTimed || []).some(([a, b]) => a1 > a && a0 < b)) return false;
  // its approach holds no other mover and no plates, and no wind
  if (X.movers.some((o) => { const r = moverReach(o); return r.y1 + 1 > a0 && r.y0 - 1 < a1; })) return false;
  for (let y = Math.max(0, Math.floor(a0)); y <= Math.min(X.H - 1, Math.ceil(a1)); y++) if (X.plateY && X.plateY[y]) return false;
  if (X.dark && !(X.materials[m.mat] && X.materials[m.mat].emissive >= 0.5)) return false;
  const w = timedWindow(m, X.path, X.H, X.core, moverBoxesAt);
  if (!w.crosses || w.open < TR.open || w.blocked > TR.blocked || w.period < TR.period[0] || w.period > TR.period[1]) return false;
  m.timed = true;
  if (!commitMover(X, cand, 0, true)) return false;
  (X.timedBands = X.timedBands || []).push([a0, a1]);
  return true;
}
const FIGURE = { model: 'nutcracker', w: 8, h: 15, d: 1.5, mouth: 7 };      // blocks; the mouth is 4 wide and 2 high, `mouth` above the feet
const TIMED_FNS = {
  // a long body flying across the shaft and gone, always the same way: both ends of its run are behind the walls
  flyby(X, rand, iy, o) {
    const side = rand.int(0, 3), F = frame(side, X.W, X.D), across = side < 2 ? X.W : X.D;
    const [, pa] = F.toLocal(X.path[iy * 2], X.path[iy * 2 + 1]);
    const len = 15, hgt = 2.4, w = 2.4, am = clamp(pa + rand.range(-0.6, 0.6), 2, F.len - 2), yc = iy + hgt / 2;
    const m = { kind: 'slider', mat: o.mat, size: r2a(F.size(len, hgt, w)),
      a: r2a(lift(F.toWorld(-len / 2 - 0.5, am), yc)), b: r2a(lift(F.toWorld(across + len / 2 + 0.5, am), yc)),
      period: TIMED_RULES.period[1], phase: r2(rand()), ease: 'pass', duty: 0.72, style: o.style || 'sleigh', yaw: r2([Math.PI / 2, -Math.PI / 2, 0, Math.PI][side]), fit: false };
    const win = timedWindow(m, X.path, X.H, X.core, moverBoxesAt);
    return win.crosses && win.open >= TIMED_RULES.open && win.blocked <= TIMED_RULES.blocked ? { m, statics: [] } : null;
  },
  // the nutcracker: a figure standing against the wall, its jaw shooting out across the tube and back
  jaw(X, rand, iy, o) {
    const side = pickSide(X, rand, iy), F = frame(side, X.W, X.D), feet = iy - FIGURE.mouth;
    const [pd, pa] = F.toLocal(X.path[iy * 2], X.path[iy * 2 + 1]), am = clamp(Math.round(pa), FIGURE.w / 2, F.len - FIGURE.w / 2);
    if (feet < 14) return null;
    for (let y = feet; y < feet + FIGURE.h; y++) if (F.toLocal(X.path[y * 2], X.path[y * 2 + 1])[0] < X.clear + 2.2) return null;
    for (let t = 0; t < 10; t++) {
      const e = r2(pd + X.core * rand.range(-0.1, 1)), hgt = 1.75, w = 4, yc = iy + 1;
      const m = { kind: 'slider', mat: o.mat, size: r2a(F.size(e, hgt, w)),
        a: r2a(lift(F.toWorld(-e / 2 + 0.6, am), yc)), b: r2a(lift(F.toWorld(e / 2, am), yc)),
        period: r2(rand.range(2.6, TIMED_RULES.period[1])), phase: r2(rand()), ease: 'sine', style: 'jaw' };
      const win = timedWindow(m, X.path, X.H, X.core, moverBoxesAt);
      if (!win.crosses || win.open < TIMED_RULES.open || win.blocked > TIMED_RULES.blocked) continue;
      const box = F.size(2, FIGURE.h, FIGURE.w), d = FIGURE.d;
      const at = side === 0 ? [0, feet, am - 4] : side === 1 ? [X.W - d, feet, am - 4] : side === 2 ? [am - 4, feet, 0] : [am - 4, feet, X.D - d];
      return { m, statics: [], figures: [{ model: FIGURE.model, at, rot: [3, 1, 0, 2][side], box }] };
    }
    return null;
  },
  // a slab sliding out of a wall housing across the tube and back (sine): closed while it covers the core
  shutter(X, rand, iy, o) {
    const F = frame(pickSide(X, rand, iy), X.W, X.D);
    const [pd, pa] = F.toLocal(X.path[iy * 2], X.path[iy * 2 + 1]);
    const w = rand.int(4, 6), hgt = rand.int(1, 2);
    const a0 = clamp(Math.round(pa - w / 2), 1, F.len - 1 - w);
    const am = a0 + w / 2, yc = iy + hgt / 2;
    for (let t = 0; t < 8; t++) {
      const e = r2(pd + X.core * rand.range(-0.2, 0.9));          // how far past the wall it reaches
      if (e < 1.5) continue;
      const Lb = e;
      const m = { kind: 'slider', mat: o.mat, size: r2a(F.size(Lb, hgt, w)),
        a: r2a(lift(F.toWorld(-Lb / 2, am), yc)), b: r2a(lift(F.toWorld(e - Lb / 2, am), yc)),
        period: r2(rand.range(TIMED_RULES.period[0], TIMED_RULES.period[1])), phase: r2(rand()), ease: 'sine', style: o.style || 'blastdoor' };
      const win = timedWindow(m, X.path, X.H, X.core, moverBoxesAt);
      if (!win.crosses || win.open < TIMED_RULES.open || win.blocked > TIMED_RULES.blocked) continue;
      const statics = [];
      for (let u = a0 - 1; u <= a0 + w; u++) for (let y = iy - 1; y <= iy + hgt; y++) {
        const inside = u >= a0 && u < a0 + w && y >= iy && y < iy + hgt;
        const [x, z] = F.cell(0, u);
        if (!inside) statics.push([x, y, z, o.anchorMat, 0]);
      }
      return { m, statics, keep: [], needsAnchor: true };
    }
    return null;
  },
  // a heavy bar swinging across the tube from one side to the other (a pendulum gate)
  sweeper(X, rand, iy, o) {
    const F = frame(pickSide(X, rand, iy), X.W, X.D);
    const [pd, pa] = F.toLocal(X.path[iy * 2], X.path[iy * 2 + 1]);
    const bs = rand.range(1.2, 1.6), len = rand.int(5, 8);
    for (let t = 0; t < 8; t++) {
      const A = rand.range(X.core + 2.4, X.core + 4.5), off = rand.range(-1, 1) * (A - X.core - 1.6);
      const a0 = clamp(pa + off - A, bs, F.len - bs), a1 = clamp(pa + off + A, bs, F.len - bs);
      if (a1 - a0 < 4) continue;
      // `long` (blocks): a bar this long, pointing out from the wall and swinging sideways, instead of a block
      const lb = o.long > 0 ? clamp(num(o.long, 5), bs, 7) : bs, yc = iy + 0.7, dep = clamp(pd, lb / 2 + 0.3, F.len);
      const m = { kind: 'slider', mat: o.mat, size: r2a(F.size(lb, bs, bs)),
        a: r2a(lift(F.toWorld(dep, a0), yc)), b: r2a(lift(F.toWorld(dep, a1), yc)),
        period: r2(rand.range(TIMED_RULES.period[0], TIMED_RULES.period[1])), phase: r2(rand()), ease: 'sine', style: o.style || 'pendulum' };
      const win = timedWindow(m, X.path, X.H, X.core, moverBoxesAt);
      if (!win.crosses || win.open < TIMED_RULES.open || win.blocked > TIMED_RULES.blocked) continue;
      m.pivot = r2a(lift(F.toWorld(dep, (a0 + a1) / 2), iy + len + 0.5));
      const pc = Math.floor((a0 + a1) / 2), statics = [];
      for (let k = 0; k <= Math.floor(dep); k++) { const [x, z] = F.cell(k, pc); statics.push([x, iy + len, z, o.anchorMat, k === 0 ? 0 : F.normalBar]); }
      return { m, statics, needsAnchor: true };
    }
    return null;
  },
};

// ---------------------------------------------------------------- wind zones (DEPTH.md 15)
// Layer: { gen: 'wind', act|y, count, strength: [lo, hi] (blocks/s, <= 4.5), thickness: [lo, hi], style, color, dir? (degrees) }
export const WIND_STYLES = ['gust', 'current', 'draft', 'blizzard'];
export function genWind(L, X, rand, y0, y1) {
  const WR = WIND_RULES;
  if (X.tier < WR.tier) return 0;
  const zones = X.zones;
  const count = clamp(Math.round(num(L.count, 1)), 1, limOf(X).wind);
  const [slo, shi] = rangeParam(L.strength, 2.5, 3.8);
  const [tlo, thi] = rangeParam(L.thickness, 16, 26);
  const lo = Math.max(y0, WR.minY), hi = Math.min(y1, X.spawn.y - WR.topGap);
  const style = WIND_STYLES.includes(L.style) ? L.style : 'gust';
  let n = 0;
  const mine = [];
  for (let k = 0; k < count && zones.filter((z) => z.kind === 'wind').length < limOf(X).wind; k++) {
    const th = clamp(Math.round(rand.range(Math.min(tlo, thi), Math.max(tlo, thi))), WR.thick[0], WR.thick[1]);
    const slots = [];
    for (let a = Math.ceil(lo); a + th <= hi; a++) {
      if (zones.some((z) => a < z.y1 + 2 && a + th > z.y0 - 2)) continue;
      if ((X.timedBands || []).some(([b0, b1]) => a < b1 && a + th > b0)) continue;   // never in a timed mover's approach
      if ((X.noWind || []).some(([b0, b1]) => a < b1 && a + th > b0)) continue;       // nor a mirror band or a warp's runs
      slots.push(a);
    }
    if (!slots.length) break;
    const a = slots[Math.floor(rand() * slots.length)];
    const ang = L.dir != null ? (num(L.dir, 0) * Math.PI) / 180 : rand() * TAU;
    const mag = Math.min(WR.push, rand.range(Math.min(slo, shi), Math.max(slo, shi)));
    const z = { kind: 'wind', y0: a, y1: a + th, push: [r2(Math.cos(ang) * mag), r2(Math.sin(ang) * mag)], style,
      color: typeof L.color === 'string' ? L.color : '#ffffff' };
    zones.push(z); mine.push(z);
    n++;
  }
  // `turn` (degrees): this layer's zones, top to bottom, each blow `turn` degrees round from the one above
  // (a storm that changes direction between gusts)
  if (L.turn != null && mine.length > 1) {
    mine.sort((p, q) => q.y0 - p.y0);
    const a0 = Math.atan2(mine[0].push[1], mine[0].push[0]);
    mine.forEach((z, k) => {
      const m = Math.hypot(z.push[0], z.push[1]), an = a0 + (k * num(L.turn, 0) * Math.PI) / 180;
      z.push = [r2(Math.cos(an) * m), r2(Math.sin(an) * m)];
    });
  }
  zones.sort((p, q) => p.y0 - q.y0);
  return n;
}

function wallSlider(X, rand, iy, o, snap) {
  const F = frame(pickSide(X, rand, iy), X.W, X.D);
  const [pd, pa] = F.toLocal(X.path[iy * 2], X.path[iy * 2 + 1]);
  const w = snap ? rand.int(1, 2) : rand.int(4, 7), hgt = snap ? rand.int(1, 2) : 1;
  const ac = pa + rand.range(-1.4, 1.4) * (snap ? 1 : 0.6);
  const a0 = clamp(Math.round(ac - w / 2), 1, F.len - 1 - w);
  if (a0 < 1) return null;
  const am = a0 + w / 2, yc = iy + hgt / 2;
  const mk = (e) => {
    const Lb = Math.max(1, e);
    return { kind: 'slider', mat: o.mat, size: r2a(F.size(Lb, hgt, w)),
      a: r2a(lift(F.toWorld(-Lb / 2, am), yc)), b: r2a(lift(F.toWorld(e - Lb / 2, am), yc)),
      period: r2((snap ? rand.range(2.2, 3.4) : rand.range(3, 4.6)) / o.speed), phase: r2(rand()),
      ease: snap ? 'snap' : 'sine', style: o.style || (snap ? 'piston' : 'gate') };
  };
  const e = maxOk(1.6, Math.max(1.7, pd), (v) => reachPathDist(X.path, X.H, moverReach(mk(v)), yc - hgt / 2 - 0.9, yc + hgt / 2 + 0.9) >= o.req);
  if (e == null) return null;
  const m = mk(r2(e));
  // the housing: a frame of blocks on the wall around the opening (the piston is anchored in it)
  const statics = [], keep = [];
  for (let u = a0 - 1; u <= a0 + w; u++) for (let y = iy - 1; y <= iy + hgt; y++) {
    const inside = u >= a0 && u < a0 + w && y >= iy && y < iy + hgt;
    const [x, z] = F.cell(0, u);
    if (!inside) statics.push([x, y, z, o.anchorMat, 0]);
  }
  return { m, statics, keep, needsAnchor: true };
}

function drifter(X, rand, iy, o, kind) {
  const F = frame(rand.int(0, 3), X.W, X.D);
  const sz = kind === 'cart' ? [2, 1, 3] : kind === 'cloud' ? [3, 1.5, 4] : [3, 0.5, 3];
  const [pd] = F.toLocal(X.path[iy * 2], X.path[iy * 2 + 1]);
  const yc = iy + sz[1] / 2;
  const a0 = 1 + sz[2] / 2, a1 = F.len - 1 - sz[2] / 2;
  const mk = (dep) => ({ kind: 'slider', mat: o.mat, size: r2a(F.size(sz[0], sz[1], sz[2])),
    a: r2a(lift(F.toWorld(dep, a0), yc)), b: r2a(lift(F.toWorld(dep, a1), yc)),
    period: r2((kind === 'cart' ? rand.range(5, 8) : rand.range(7, 12)) / o.speed), phase: r2(rand()),
    ease: kind === 'cart' ? 'linear' : 'sine', style: o.style || kind });
  const okAt = (v) => reachPathDist(X.path, X.H, moverReach(mk(v)), yc - sz[1] / 2 - 0.9, yc + sz[1] / 2 + 0.9) >= o.req;
  let dep = maxOk(sz[0] / 2 + 0.3, Math.max(sz[0] / 2 + 0.4, pd), okAt);
  if (dep == null) return null;
  if (kind === 'cart') dep = Math.floor(dep - 1e-6) >= 1 ? Math.floor(dep) : dep;
  if (!okAt(dep)) return null;
  if (dep < 1.2 && kind !== 'cart') return null;
  const m = mk(r2(dep));
  const statics = [];
  if (kind === 'cart') {
    // rails under the cart (gaps where they cross the tube: the static carve wins)
    for (let u = 0; u < F.len; u++) for (const k of [Math.floor(dep - 0.5), Math.floor(dep + 0.49)]) {
      if (k < 0) continue;
      const [x, z] = F.cell(k, u);
      statics.push([x, iy - 1, z, o.railMat, F.alongBar === SHAPE.BAR_Z ? SHAPE.SLAB_HI : SHAPE.SLAB_HI]);
    }
    for (const u of [0, F.len - 1]) { const [x, z] = F.cell(Math.max(0, Math.floor(dep - 1)), u); statics.push([x, iy, z, o.anchorMat, 0]); }
  }
  return { m, statics, needsAnchor: kind === 'cart' };
}

function rotor(X, rand, iy, o, P) {
  const wall = rand() < 0.5;
  let hx, hz, F = null, dep = 0, au = 0;
  if (wall) {
    F = frame(pickSide(X, rand, iy), X.W, X.D);
    const [, pa] = F.toLocal(X.path[iy * 2], X.path[iy * 2 + 1]);
    dep = rand.range(1, 2.5); au = clamp(Math.floor(pa + rand.range(-3, 3)), 1, F.len - 2);
    [hx, hz] = F.toWorld(Math.floor(dep) + 0.5, au + 0.5);
  } else {
    const ang = rand() * TAU, rho = X.clear + rand.range(1, 3.5);
    hx = Math.floor(X.path[iy * 2] + Math.cos(ang) * rho) + 0.5; hz = Math.floor(X.path[iy * 2 + 1] + Math.sin(ang) * rho) + 0.5;
  }
  if (hx < 1 || hz < 1 || hx > X.W - 1 || hz > X.D - 1) return null;
  const hc = [Math.floor(hx), Math.floor(hz)];
  // the hub cell must be outside the tube over the whole axle
  for (let y = iy - 2; y <= iy + 2; y++) if (cellPathDist(X.path, hc[0], y, hc[1]) < X.clear + 0.05) return null;
  const cy = iy + 0.5;
  const hubR = { y0: cy - P.height / 2, y1: cy + P.height / 2, minDist: (px, pz) => Math.hypot(px - hx, pz - hz) };
  const dist = reachPathDist(X.path, X.H, hubR, hubR.y0 - 0.9, hubR.y1 + 0.9);
  const th = P.thick / 2;
  let len = Math.sqrt(Math.max(0, (dist - o.req) ** 2 - th * th)) - th - 0.05;
  len = Math.min(len, P.lenMax);
  if (len < 1.2) return null;
  const m = { kind: 'rotor', mat: o.mat, c: r2a([hx, cy, hz]), arms: P.arms, len: r2(len), r0: 0, thick: P.thick, height: P.height,
    speed: r2(rand.range(P.sp[0], P.sp[1]) * o.speed * (rand() < 0.5 ? -1 : 1)), phase: r2(rand() * TAU), style: o.style || P.style };
  const statics = [];
  const [ax, az] = hc;
  if (wall) {
    for (let k = 0; k <= Math.floor(dep); k++) { const [x, z] = F.cell(k, au); statics.push([x, iy + 1, z, o.anchorMat, k === 0 ? 0 : F.normalBar]); }
    statics.push([ax, iy + 2, az, o.anchorMat, SHAPE.SLAB_LO]);
    statics.push([ax, iy - 1, az, o.anchorMat, SHAPE.SPIKE_DN]);
  } else {
    // a pillar standing in the shaft carrying the hub: column below and above, thin axle through the blades
    const below = 3 + (hash3(ax, iy, az) * 4 | 0), above = 2 + (hash3(az, iy, ax) * 3 | 0);
    for (let y = iy - below; y <= iy - 1; y++) statics.push([ax, y, az, o.anchorMat, y === iy - below ? SHAPE.SPIKE_DN : 0]);
    for (let y = iy + 1; y <= iy + above; y++) statics.push([ax, y, az, o.anchorMat, y === iy + above ? SHAPE.SPIKE_UP : 0]);
  }
  const keep = [];
  return { m, statics, keep, needsAnchor: true };
}

// ---------------------------------------------------------------- effects
// Layer: { gen: 'fx', act|y, kinds: [...], count, mats: [iron/cup, coals/emitter (emissive)], hazard, color,
//          period, duty }
// kinds: fire | brazier | sconce | beam | embers | drip | glow
export const FX_KINDS = ['fire', 'brazier', 'sconce', 'beam', 'embers', 'drip', 'glow'];

export function genFx(L, X, rand, y0, y1, mats) {
  const kinds = (Array.isArray(L.kinds) ? L.kinds : ['fire']).filter((k) => FX_KINDS.includes(k));
  if (!kinds.length) return 0;
  const count = Math.max(0, Math.round(num(L.count, 4)));
  const hazard = L.hazard != null ? !!L.hazard : X.T.hazard;
  const color = typeof L.color === 'string' ? L.color : null;
  const iron = mats[0], coal = mats[1] || mats[0];
  let placed = 0;
  const start = rand.int(0, kinds.length - 1);
  for (let i = 0; i < count && X.fx.length < limOf(X).fx; i++) {
    const kind = kinds[(start + i) % kinds.length];
    const ya = y0 + (y1 - y0) * i / count, yb = y0 + (y1 - y0) * (i + 1) / count;
    for (let t = 0; t < 24; t++) {
      const iy = rand.int(Math.ceil(ya), Math.max(Math.ceil(ya), Math.floor(yb) - 1));
      if (FX_FNS[kind](X, rand, iy, { hazard, color, iron, coal, L })) { placed++; break; }
    }
  }
  return placed;
}

// effect is legal as a hazard only inside the band and outside core (invariant 2)
function hazardOk(X, f) {
  const b = fxHazardBox(f);
  if (!b) return true;
  if (b[1] < X.yLo || b[4] > X.yHi) return false;
  if (X.roomy && X.roomy.some(([a, c]) => b[4] > a && b[1] < c)) return false;   // a mirror band and its cool-down (DEPTH.md 34)
  return rectPathDist(X.path, X.H, b[0], b[2], b[3], b[5], b[1] - 0.9, b[4] + 0.9) >= X.core + SAFE_MARGIN;
}
function pushFx(X, f) {
  if (f.hazard && !hazardOk(X, f)) f.hazard = false;
  if (f.at) f.at = r2a(f.at);
  if (f.to) f.to = r2a(f.to);
  X.fx.push(f);
  return true;
}
const FIRE = '#ff8a2a';

// a standable top within 6 blocks below (x, iy, z): solid cell with 2 air cells above it
function findTop(X, x, iy, z) {
  for (let y = iy; y > Math.max(1, iy - 6); y--) {
    if (X.solid(x, y, z) && !X.solid(x, y + 1, z) && !X.solid(x, y + 2, z)) return y;
  }
  return -1;
}

const FX_FNS = {
  fire(X, rand, iy, o, bowl = false) {
    const ang = rand() * TAU, rho = X.clear + rand.range(0.2, 2.5);
    const x = Math.floor(X.path[iy * 2] + Math.cos(ang) * rho), z = Math.floor(X.path[iy * 2 + 1] + Math.sin(ang) * rho);
    if (x < 0 || z < 0 || x >= X.W || z >= X.D) return false;
    const ys = findTop(X, x, iy, z);
    if (ys < 0 || X.shapeAt(x, ys, z) === SHAPE.POST) return false;
    let top = ys + 1;
    if (bowl) {
      if (cellPathDist(X.path, x, ys + 1, z) < X.clear || X.solid(x, ys + 3, z)) return false;
      X.setCell(x, ys + 1, z, o.coal, 4, SHAPE.SPIKE_UP);
      top = ys + 2;
    }
    const color = o.color || FIRE;
    pushFx(X, { kind: 'fire', at: [x + 0.5, top, z + 0.5], size: [1, 1.6], hazard: o.hazard, light: true, color });
    if (rand() < 0.5 && X.fx.length < limOf(X).fx) pushFx(X, { kind: 'embers', at: [x + 0.5, top + 1, z + 0.5], size: [1.2, 5], color });
    return true;
  },
  brazier(X, rand, iy, o) { return FX_FNS.fire(X, rand, iy, o, true); },
  sconce(X, rand, iy, o) {
    const F = frame(pickSide(X, rand, iy), X.W, X.D);
    const [, pa] = F.toLocal(X.path[iy * 2], X.path[iy * 2 + 1]);
    const u = clamp(Math.floor(pa + rand.range(-5, 5)), 0, F.len - 1);
    let k = 0;
    for (; k < 6; k++) { const [x, z] = F.cell(k, u); if (!X.solid(x, iy, z)) break; }
    if (k >= 6) return false;
    const [x, z] = F.cell(k, u);
    if (cellPathDist(X.path, x, iy, z) < X.clear || X.solid(x, iy + 1, z) || X.solid(x, iy + 2, z)) return false;
    if (k === 0) {
      // bare wall: a bracket plate behind the cup is the wall itself
    }
    X.setCell(x, iy, z, o.iron, 4, SHAPE.SPIKE_UP);
    const color = o.color || FIRE;
    pushFx(X, { kind: 'fire', at: [x + 0.5, iy + 1, z + 0.5], size: [1, 1.5], hazard: o.hazard, light: true, color });
    return true;
  },
  beam(X, rand, iy, o) {
    // a pulsing jet across one side of the tube: a chord from solid to solid (wall, relief or prop) that
    // passes the centre line at >= core. Both nozzles sit inside solid blocks.
    if (iy < X.yLo + 1 || iy > X.yHi - 1) return false;
    const w = 0.55, yc = iy + 0.5;
    const alongX = rand() < 0.5;
    const pc = alongX ? X.path[iy * 2 + 1] : X.path[iy * 2];          // path coordinate across the beam
    const pa = alongX ? X.path[iy * 2] : X.path[iy * 2 + 1];          // path coordinate along the beam
    const span = alongX ? X.D : X.W, len = alongX ? X.W : X.D;
    const off = (X.core + SAFE_MARGIN + w / 2 + 0.05 + rand() * Math.max(0, X.clear - X.core - 0.2)) * (rand() < 0.5 ? -1 : 1);
    const c = pc + off;
    if (c < 1 || c > span - 1) return false;
    const ci = Math.floor(c);
    const solidAt = (u) => (alongX ? X.solid(u, iy, ci) : X.solid(ci, iy, u));
    // scan outward from the path's along-coordinate to the first solid cell on each side (or the wall)
    let u0 = Math.floor(pa), u1 = Math.floor(pa);
    while (u0 >= 0 && !solidAt(u0)) u0--;
    while (u1 < len && !solidAt(u1)) u1++;
    const e0 = u0 + 1 - 0.2, e1 = u1 + 0.2;            // ends 0.2 inside the solid (or behind the wall plane)
    if (e1 - e0 < 3) return false;
    const P0 = alongX ? [e0, yc, c] : [c, yc, e0], P1 = alongX ? [e1, yc, c] : [c, yc, e1];
    const f = { kind: 'beam', at: P0, to: P1, size: [w], hazard: true,
      period: r2(num(o.L.period, rand.range(1.8, 2.8))), duty: r2(clamp(num(o.L.duty, rand.range(0.35, 0.5)), 0.1, 0.9)), phase: r2(rand()),
      color: o.color || '#9ff4ff' };
    if (!hazardOk(X, f)) return false;
    // emissive emitter blocks at both ends when they are in the shaft (not the bare wall)
    for (const u of [u0, u1]) if (u >= 0 && u < len) { const [x, z] = alongX ? [u, ci] : [ci, u]; if (cellPathDist(X.path, x, iy, z) >= X.clear) X.setCell(x, iy, z, o.coal, 4, 0); }
    pushFx(X, f);
    return true;
  },
  embers(X, rand, iy) {
    const ang = rand() * TAU, rho = X.clear + rand.range(1, 4);
    const x = X.path[iy * 2] + Math.cos(ang) * rho, z = X.path[iy * 2 + 1] + Math.sin(ang) * rho;
    if (x < 0.5 || z < 0.5 || x > X.W - 0.5 || z > X.D - 0.5) return false;
    return pushFx(X, { kind: 'embers', at: [x, iy, z], size: [2, 8] });
  },
  drip(X, rand, iy, o) {
    const ang = rand() * TAU, rho = X.clear + rand.range(1, 5);
    const x = Math.floor(X.path[iy * 2] + Math.cos(ang) * rho), z = Math.floor(X.path[iy * 2 + 1] + Math.sin(ang) * rho);
    if (x < 0 || z < 0 || x >= X.W || z >= X.D) return false;
    for (let y = iy; y < iy + 8 && y < X.H - 1; y++) {
      if (X.solid(x, y, z) && !X.solid(x, y - 1, z)) {
        return pushFx(X, { kind: 'drip', at: [x + 0.5, y, z + 0.5], size: [1, 10], color: o.color || undefined });
      }
    }
    return false;
  },
  glow(X, rand, iy, o) {
    const ang = rand() * TAU, rho = X.clear + rand.range(1, 5);
    const x = X.path[iy * 2] + Math.cos(ang) * rho, z = X.path[iy * 2 + 1] + Math.sin(ang) * rho;
    if (x < 0.5 || z < 0.5 || x > X.W - 0.5 || z > X.D - 0.5) return false;
    return pushFx(X, { kind: 'glow', at: [x, iy + 0.5, z], size: [6], color: o.color || '#ffd890' });
  },
};

/** Validate effects carried by prop stamps (after carve / cleanup) and cap the totals. */
export function finishFx(X) {
  X.eyes = [];
  for (const f of X.propFx) {
    if (f.kind === "eyeL") continue;
    if (f.kind === "eye") {                                         // a watcher eye (drawing only, never an effect of its own)
      const L = X.propFx.find((g) => g.kind === "eyeL" && g.pid === f.pid);
      if (!L || (f.pid && !X.propAlive(f.pid))) continue;
      const d = [L.at[0] - f.at[0], L.at[1] - f.at[1], L.at[2] - f.at[2]], l = Math.hypot(...d) || 1, ball = new Set(f.mats.slice(0, 3));
      // the stamp rounds: find the true middle of the ball from its own blocks
      let c = [f.at[0], f.at[1] + 0.5, f.at[2]], n = 0; const sum = [0, 0, 0], R = Math.ceil(f.r + 1);
      for (let y = Math.floor(c[1]) - R; y <= Math.floor(c[1]) + R; y++) for (let z = Math.floor(c[2]) - R; z <= Math.floor(c[2]) + R; z++) for (let x = Math.floor(c[0]) - R; x <= Math.floor(c[0]) + R; x++) {
        if (x < 0 || z < 0 || y < 0 || x >= X.W || z >= X.D || y >= X.H || !ball.has(X.vox[x + z * X.W + y * X.WD])) continue;
        if (Math.hypot(x + 0.5 - c[0], y + 0.5 - c[1], z + 0.5 - c[2]) > f.r + 1) continue;
        sum[0] += x + 0.5; sum[1] += y + 0.5; sum[2] += z + 0.5; n++;
      }
      if (n < 20) continue;
      c = sum.map((v) => v / n);
      // carved into (the way down cuts through it): it stays the fixed eye of its blocks, a drawn ball never stands in open air
      let inner = 0, open = 0;
      for (let y = Math.floor(c[1]) - R; y <= Math.floor(c[1]) + R; y++) for (let z = Math.floor(c[2]) - R; z <= Math.floor(c[2]) + R; z++) for (let x = Math.floor(c[0]) - R; x <= Math.floor(c[0]) + R; x++) {
        if (Math.hypot(x + 0.5 - c[0], y + 0.5 - c[1], z + 0.5 - c[2]) > f.r - 0.6) continue;
        inner++; if (!X.solid(x, y, z)) open++;
      }
      if (open > inner * 0.02) continue;
      // its painted iris and pupil blocks turn white: the drawn ball (fx-eyes.js) carries the eye, and where a block corner
      // shows through the ball it is white too. Same blocks, same shapes, only their colour.
      const [Sc, Ir, Pu] = f.mats;
      for (let y = Math.floor(c[1]) - R; y <= Math.floor(c[1]) + R; y++) for (let z = Math.floor(c[2]) - R; z <= Math.floor(c[2]) + R; z++) for (let x = Math.floor(c[0]) - R; x <= Math.floor(c[0]) + R; x++) {
        if (x < 0 || z < 0 || y < 0 || x >= X.W || z >= X.D || y >= X.H) continue;
        const i = x + z * X.W + y * X.WD; if ((X.vox[i] === Ir || X.vox[i] === Pu) && Math.hypot(x + 0.5 - c[0], y + 0.5 - c[1], z + 0.5 - c[2]) <= f.r + 1) X.vox[i] = Sc;
      }
      X.eyes.push({ at: c, r: f.r, look: d.map((v) => v / l), colors: f.mats.map((m) => (X.materials[m] && X.materials[m].color) || "#ffffff") });
      continue;
    }
    const x = Math.floor(f.at[0]), y = Math.floor(f.at[1]), z = Math.floor(f.at[2]);
    if (f.kind === 'fire') {
      if (!X.solid(x, y - 1, z) || X.solid(x, y, z)) continue;     // its support was carved away
    } else if (X.solid(x, y, z) && f.kind !== 'glow') continue;
    if (f.kind === 'glow' && f.pid && !X.propAlive(f.pid)) continue;
    const g = { ...f }; delete g.pid;
    X.fx.push(g);
  }
  for (const f of X.fx) if (f.hazard && !hazardOk(X, f)) f.hazard = false;
  // light budget: the engine lights only the ~5 sources nearest the camera, so keep at most LIGHTS_PER_25
  // lit fires / glows within any 25-block window of height (hazard fires first). Extra fires burn unlit;
  // extra glows are dropped.
  {
    const lit = X.fx.map((f, i) => [f, i]).filter(([f]) => f.kind === 'glow' || (f.kind === 'fire' && f.light !== false));
    lit.sort((a, b) => (b[0].hazard ? 1 : 0) - (a[0].hazard ? 1 : 0) || (a[0].kind === 'fire' ? 0 : 1) - (b[0].kind === 'fire' ? 0 : 1) || a[1] - b[1]);
    const ys = [], drop = new Set();
    for (const [f, i] of lit) {
      const y = f.at[1];
      if (ys.filter((v) => Math.abs(v - y) < 12.5).length < LIGHTS_PER_25) ys.push(y);
      else if (f.kind === 'fire') f.light = false; else drop.add(i);
    }
    if (drop.size) { const keep = X.fx.filter((_, i) => !drop.has(i)); X.fx.length = 0; X.fx.push(...keep); }
  }
  if (X.fx.length > limOf(X).fx) {
    const pri = (f) => (f.hazard ? 0 : f.kind === 'fire' ? 1 : f.kind === 'beam' ? 1 : f.kind === 'embers' ? 3 : f.kind === 'glow' ? 2 : 4);
    const idx = X.fx.map((f, i) => [pri(f), i]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, limOf(X).fx).map((p) => p[1]).sort((a, b) => a - b);
    const keep = idx.map((i) => X.fx[i]);
    X.fx.length = 0; X.fx.push(...keep);
  }
}

// ---------------------------------------------------------------- exit (same rule as game.js _planExit)
export function planExit(W, D, water) {
  const pcx = water.x0 + 1, pcz = water.z0 + 1;
  const cand = [
    { axis: 'x', sign: -1, dist: pcx, c: Math.round(D / 2) },
    { axis: 'x', sign: 1, dist: W - pcx, c: Math.round(D / 2) },
    { axis: 'z', sign: -1, dist: pcz, c: Math.round(W / 2) },
    { axis: 'z', sign: 1, dist: D - pcz, c: Math.round(W / 2) },
  ];
  cand.sort((a, b) => b.dist - a.dist);
  const E = cand[0];
  const span = E.axis === 'x' ? D : W;
  return { axis: E.axis, sign: E.sign, c: clamp(E.c, 3, span - 3) };   // TUN_HALF + 1 = 3
}
/** Door wall as a relief side index and the door's world-space centre point on the floor. */
export function exitInfo(E, W, D) {
  const side = E.axis === 'x' ? (E.sign < 0 ? 0 : 1) : (E.sign < 0 ? 2 : 3);
  const door = E.axis === 'x' ? [E.sign < 0 ? 0 : W, E.c] : [E.c, E.sign < 0 ? 0 : D];
  return { side, door };
}

// ---------------------------------------------------------------- floor terrain
// recipe.floor = { height, scale, roughness, crevices, stones, spikes, pillars, rim, mats: [base, top, accent],
//                  props, propCount, propMats, glow, glowCount, fire, relief, art, artMix, walkway }
const FLOOR_THEME = {
  rock: { height: 3, scale: 5, crevices: 4, stones: 7, spikes: 5, pillars: 3, rim: 'ring' },
  ice: { height: 3, scale: 6, crevices: 5, stones: 5, spikes: 6, pillars: 3, rim: 'ring' },
  coral: { height: 3, scale: 4, crevices: 3, stones: 8, spikes: 3, pillars: 2, rim: 'basin' },
  cloud: { height: 2, scale: 7, crevices: 2, stones: 6, spikes: 0, pillars: 0, rim: 'basin' },
  bands: { height: 3, scale: 6, crevices: 3, stones: 6, spikes: 2, pillars: 2, rim: 'ring' },
};

export function buildFloor(X, F, rand) {
  const { W, D, WD } = X;
  const st = FLOOR_THEME[X.floorStyle] || FLOOR_THEME.rock;
  const height = clamp(num(F.height, st.height), 0, 4);
  const scale = Math.max(2, num(F.scale, st.scale));
  const mats = (Array.isArray(F.mats) ? F.mats : []).map((m) => Math.round(m)).filter((m) => m >= 1 && m <= X.N);
  const base = mats[0] || X.floorDefaults[0], top = mats[1] || X.floorDefaults[1] || base, accent = mats[2] || X.floorDefaults[2] || top;
  const pcx = X.pool.cx, pcz = X.pool.cz;
  const R0 = X.clear + 0.5;              // invariant 3 radius
  const seed = rand.int(1, 2 ** 30);
  const h2 = new Int8Array(W * D);       // surface height in half blocks above the floor plane (y = 1)
  const walk = new Uint8Array(W * D), crev = new Uint8Array(W * D), lock = new Uint8Array(W * D);
  const dPool = new Float32Array(W * D);
  for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) {
    const qx = clamp(pcx, x, x + 1) - pcx, qz = clamp(pcz, z, z + 1) - pcz;
    dPool[x + z * W] = Math.hypot(qx, qz);
  }
  // 1. heightfield: noise (+ floor art), rising toward the walls (an amphitheatre around the pool)
  const art = X.art && X.art.floor && F.art !== false ? X.art : null;
  const artMix = art ? clamp(num(F.artMix, num(X.artMix, 0.5)), 0, 1) : 0;
  for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) {
    const i = x + z * W;
    let n = fbm(x / scale, z / scale, seed);
    if (artMix > 0) {
      // engine floor mapping (_buildFloorAndPool): floor.jpg spans the whole floor once, u = x/W, image row = z/D.
      // Ignore the painted pool (image centre) and the real pool surroundings.
      const b = sampleMap(art.floor, art.size, (x + 0.5) / W, (z + 0.5) / D);
      const dc = Math.hypot(x + 0.5 - W / 2, z + 0.5 - D / 2) / (Math.min(W, D) * 0.5);
      const wgt = artMix * clamp((dc - 0.22) / 0.12, 0, 1) * clamp((dPool[i] - 4) / 2, 0, 1);
      n = n * (1 - wgt) + (0.15 + b * 0.85) * wgt;
    }
    const wd = Math.min(x + 0.5, z + 0.5, W - x - 0.5, D - z - 0.5);
    const prox = 1 - clamp(wd / 6, 0, 1);
    let hb = (n * 0.8 + prox * 0.5 - 0.15) * height;
    const dp = dPool[i];
    if (dp < R0) { hb = 0; lock[i] = 1; }
    else if (dp < 5) hb = Math.min(hb, Math.min(2, 0.5 + (dp - R0) * 0.9));
    h2[i] = clamp(Math.round(hb * 2), 0, height * 2);
  }
  // 2. raised stones (with a spike now and then)
  const stones = Math.round(num(F.stones, st.stones));
  const stoneCells = [];
  for (let k = 0; k < stones; k++) {
    const sx = rand.range(1, W - 1), sz = rand.range(1, D - 1), rr = rand.range(0.8, 2.2), up = rand.int(1, 3);
    for (let z = Math.floor(sz - rr); z <= Math.ceil(sz + rr); z++) for (let x = Math.floor(sx - rr); x <= Math.ceil(sx + rr); x++) {
      if (x < 0 || z < 0 || x >= W || z >= D) continue;
      const i = x + z * W;
      if (lock[i] || Math.hypot(x + 0.5 - sx, z + 0.5 - sz) > rr) continue;
      h2[i] = Math.min(height * 2, h2[i] + up);
      stoneCells.push(i);
    }
  }
  // 3. crevices: meandering cracks cut to the floor plane, their lips pushed up so you look down into them
  const crevices = Math.round(num(F.crevices, st.crevices));
  for (let k = 0; k < crevices; k++) {
    let x = rand.range(2, W - 2), z = rand.range(2, D - 2), a = rand() * TAU;
    const n = rand.int(7, 16);
    for (let s = 0; s < n; s++) {
      const ix = Math.floor(x), iz = Math.floor(z);
      if (ix < 0 || iz < 0 || ix >= W || iz >= D) break;
      const i = ix + iz * W;
      if (!lock[i]) {
        h2[i] = 0; crev[i] = 1;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const jx = ix + dx, jz = iz + dz; if (jx < 0 || jz < 0 || jx >= W || jz >= D) continue;
          const j = jx + jz * W;
          if (!lock[j] && !crev[j] && dPool[j] >= 5) h2[j] = Math.min(height * 2, Math.max(h2[j], 2) + 1);
        }
      }
      a += rand.range(-0.6, 0.6); x += Math.cos(a); z += Math.sin(a);
    }
  }
  // 4. rim around the pool
  const rim = F.rim || st.rim;
  for (let i = 0; i < W * D; i++) {
    const dp = dPool[i];
    if (rim === 'ring' && dp >= R0 && dp < R0 + 1.1) h2[i] = Math.max(1, Math.min(h2[i], 2));
    if (rim === 'basin' && dp >= R0 && dp < 5) h2[i] = Math.max(h2[i], Math.min(4, Math.round((dp - R0) * 1.6)));
  }
  // 5. walkway: pool -> door, 3+ wide, flat at floor level; widened in front of the door
  const { side: doorSide, door } = exitInfo(X.exit, W, D);
  const inward = [[1, 0], [-1, 0], [0, 1], [0, -1]][doorSide];
  const front = [door[0] + inward[0] * 2.5, door[1] + inward[1] * 2.5];
  const mid = [(pcx + front[0]) / 2 + rand.range(-2.5, 2.5) * Math.abs(inward[1]), (pcz + front[1]) / 2 + rand.range(-2.5, 2.5) * Math.abs(inward[0])];
  const segs = [[[pcx, pcz], mid], [mid, front], [front, [door[0] - inward[0], door[1] - inward[1]]]];
  const segDist = (px, pz, a, b) => {
    const vx = b[0] - a[0], vz = b[1] - a[1], l2 = vx * vx + vz * vz || 1;
    const t = clamp(((px - a[0]) * vx + (pz - a[1]) * vz) / l2, 0, 1);
    return Math.hypot(px - a[0] - vx * t, pz - a[1] - vz * t);
  };
  const hw = clamp(num(F.walkWidth, 4.6), 3, 7) / 2;
  for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) {
    const i = x + z * W;
    let d = 1e9;
    for (const [a, b] of segs) d = Math.min(d, segDist(x + 0.5, z + 0.5, a, b));
    // door zone: 4 deep, across c-3 .. c+2
    const across = X.exit.axis === 'x' ? z : x, depth = [x, W - 1 - x, z, D - 1 - z][doorSide];
    const inDoor = depth <= 3 && across >= X.exit.c - 3 && across <= X.exit.c + 2;
    if (d <= hw || inDoor) { walk[i] = 1; h2[i] = 0; crev[i] = 0; }
  }
  // low terrain near the pool (<= 2 blocks within 5): the pool stays visible and reachable from above
  for (let i = 0; i < W * D; i++) if (dPool[i] < 5 && h2[i] > 4) h2[i] = 4;
  // the pool edge on every side is at floor level so the player can climb out anywhere
  for (let i = 0; i < W * D; i++) if (dPool[i] < 1.5) { h2[i] = 0; }
  // 6. write voxels: full blocks + a slab / stair for half steps
  let maxH = 0;
  const N4 = [[1, 0, SHAPE.STAIR_PX], [-1, 0, SHAPE.STAIR_NX], [0, 1, SHAPE.STAIR_PZ], [0, -1, SHAPE.STAIR_NZ]];
  const stoneSet = new Set(stoneCells);
  for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) {
    const i = x + z * W, h = h2[i];
    if (!h) continue;
    if (h / 2 > maxH) maxH = h / 2;
    const full = h >> 1, half = h & 1;
    for (let y = 1; y <= full; y++) X.setCell(x, y, z, y === full && !half ? (stoneSet.has(i) ? accent : top) : base, 3, 0);
    if (half) {
      let sh = SHAPE.SLAB_LO, best = h;
      for (const [dx, dz, code] of N4) {
        const jx = x + dx, jz = z + dz; if (jx < 0 || jz < 0 || jx >= W || jz >= D) continue;
        const hj = h2[jx + jz * W]; if (hj > best) { best = hj; sh = code; }
      }
      X.setCell(x, full + 1, z, stoneSet.has(i) ? accent : top, 3, sh);
    }
  }
  // 7. spikes and pillars standing on the terrain (never near the pool or the walkway)
  const nearWalk = (x, z, r) => {
    for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      const jx = x + dx, jz = z + dz; if (jx < 0 || jz < 0 || jx >= W || jz >= D) continue;
      if (walk[jx + jz * W]) return true;
    }
    return false;
  };
  const spikes = Math.round(num(F.spikes, st.spikes)), pillars = Math.round(num(F.pillars, st.pillars));
  for (let k = 0, tries = 0; k < spikes + pillars && tries < 200; tries++) {
    const isP = k >= spikes;
    const x = rand.int(0, W - 1), z = rand.int(0, D - 1), i = x + z * W;
    if (dPool[i] < 5.5 || nearWalk(x, z, 1) || crev[i]) continue;
    const wd = Math.min(x, z, W - 1 - x, D - 1 - z);
    if (isP && wd > 2) continue;
    const y0 = (h2[i] >> 1) + 1;
    if (h2[i] & 1) continue;
    const hgt = isP ? rand.int(5, 9) : rand.int(1, 3);
    for (let y = y0; y < y0 + hgt; y++) X.setCell(x, y, z, isP ? base : accent, 3, y === y0 + hgt - 1 ? SHAPE.SPIKE_UP : 0);
    k++;
  }
  // 8. bottom wall relief (the lowest relief layer continued down to the floor), then props on the ground
  const inDoorCol = (x, z) => walk[x + z * W] && ([x, W - 1 - x, z, D - 1 - z][doorSide] <= 3);
  if (F.relief !== false && X.bottomRelief) {
    X.bottomRelief((x, y, z) => (y <= 6 && (walk[x + z * W] && (inDoorCol(x, z) || nearWallCell(x, z, W, D)))) || (y <= 2 && walk[x + z * W]) || dPool[x + z * W] < R0);
  }
  const groundTop = (x, z) => (h2[x + z * W] + 1) >> 1;   // highest occupied terrain cell y (0 = none)
  const propKinds = (Array.isArray(F.props) ? F.props : X.floorDefaults.props || []).filter((k) => X.hasProp(k));
  const propCount = Math.round(num(F.propCount, propKinds.length ? Math.min(5, 2 + propKinds.length) : 0));
  const fireN = Math.round(num(F.fire, 0));
  const groundOk = (x, z) => x >= 0 && z >= 0 && x < W && z < D && !walk[x + z * W] && dPool[x + z * W] >= 5.2 && !nearWalk(x, z, 1);
  for (let k = 0; k < propCount + fireN; k++) {
    const kind = k < propCount ? propKinds[k % propKinds.length] : 'brazier';
    const km = (F.propMats && Array.isArray(F.propMats[kind]) ? F.propMats[kind] : null) || (kind === 'brazier' ? (F.fireMats || null) : null);
    X.groundProp(kind, km, rand, groundOk, groundTop);
  }
  // 9. glow in the crevices
  const glowColor = typeof F.glow === 'string' ? F.glow : null;
  if (glowColor) {
    const cells = [];
    for (let i = 0; i < W * D; i++) if (crev[i]) cells.push(i);
    const n = Math.min(cells.length, Math.round(num(F.glowCount, 5)));
    for (let k = 0; k < n && X.fx.length < limOf(X).fx; k++) {
      const i = cells[Math.floor(rand() * cells.length)], x = i % W, z = (i / W) | 0;
      X.fx.push({ kind: 'glow', at: [x + 0.5, 1.2, z + 0.5], size: [3], color: glowColor });
    }
  }
  // 10. keep the walkway and the door clear (3+ headroom), and the pool column (invariant 3)
  for (let i = 0; i < W * D; i++) {
    const x = i % W, z = (i / W) | 0;
    if (walk[i]) for (let y = 1; y <= 4; y++) X.clearIdx(x + z * W + y * WD);
  }
  const surf = new Float32Array(W * D);
  for (let i = 0; i < W * D; i++) surf[i] = 1 + h2[i] / 2;
  return { top: 1 + maxH, h: surf, walk };
}
function nearWallCell(x, z, W, D) { return Math.min(x, z, W - 1 - x, D - 1 - z) <= 4; }
