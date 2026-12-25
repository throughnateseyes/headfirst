// HEADFIRST level generator, round 6 trials (docs/DEPTH.md 28-32, changed by 34): keys and the lid, slipstreams, mirror bands, warp
// rings and the ceiling. Pure ES module; runs in browser and Node.
//
// Recipe side (levels/SCHEMA.md "Trials"):
//   keys:    { count: 3..5, y: [lo, hi] }                       (fractions of the shaft height)
//   streams: { count: 1..3, length: [30, 70], speed: [62, 72], y }
//   mirrors: { count: 1..2, length: [150, 230], y }
//   warps:   { count: 2..3, mat: <slab material>, y }
//   ceiling: { speed: 34..40, target: 16 }   (delay is computed: see planCeiling)
// The y positions are planned BEFORE the safe path, and the path is built around them: a long swing through each key,
// a gentle stretch through each stream, a zigzag of small corrections through each long mirror band (straight above it
// and through the cool-down below it), and a jump for each warp (straight to `from` above the ring, straight from `to` below the exit).
import { clamp, num, rangeParam, pathAt } from './levelgen-util.js';
import { moverReach, FALL_SPEEDS } from './movers.js';

export const TRIAL_RULES = {
  keys: { count: [3, 5], r: 1.4, gap: 90, swing: 6, look: 40, low: 150, lowSpan: 60 },   // the lowest key is low .. low + lowSpan above the floor (y = 1)
  lid: { y: 2 },
  stream: { speed: [62, 72], length: [30, 70], max: 3, approach: 40 },
  // a band is a whole passage (DEPTH.md 34): corrections >= `fix` blocks, each `turn` blocks long, `cool` straight blocks
  // below it; the tube is `room` wider from the cool-down to the straight run above
  mirror: { length: [150, 230], max: 2, straight: 14, fix: 1.5, turn: [35, 50], cool: 50, room: 1.5, deck: 150, apart: 170 },   // apart: blocks between two bands (1 s of 'back to normal', then the 3 s count in, at 42 b/s); deck: the band's top is at least this far below the deck
  warp: { count: [2, 3], r: 2.2, drop: 6, gap: 100, apart: 10, above: 20, below: 14 },
  ceiling: { speed: [34, 40], margin: 10, target: 16, skip: 60, dive: 7 },
};
const TOP_CLEAR = 12, PAD = 6;
const SLOPE_K = Math.PI / 2;          // cosine segment: max slope = SLOPE_K * distance / length
const KEY_SLOPE = 0.158;              // steady sideways slope through a key swing (40 blocks of it = 6.3 blocks)
const KEY_LO = 20;                    // a key sits this far (or up to 4 more) above the start of its swing's footprint
const MIRROR_FIX = 1.65;              // smallest sideways correction inside a mirror band (contract: >= 1.5)
const STREAM_EXIT = 30;               // blocks of gentle path (and no wind) below a slipstream: 69 -> 42 takes ~25 blocks

/** Does the recipe use any trial that shapes the path? */
export function hasTrials(recipe) { return !!(recipe && (recipe.keys || recipe.streams || recipe.mirrors || recipe.warps)); }

/**
 * Plan the y extent of every trial (bottom-up footprints that never overlap). G = { H, spawnY }.
 * Returns items sorted by `lo`: { type, lo, hi, ... } (keys: ky; mirrors: y0, y1; streams: y0, y1, speed; warps: y, drop).
 */
export function planTrials(recipe, G, rand) {
  if (!hasTrials(recipe)) return null;
  // a plan that does not fit everything is drawn again (deterministic: the same rand stream)
  let best = null;
  // (a missing trial is worth many more tries than a missing window for a timed mover)
  for (let attempt = 0; attempt < (best && best.short < 10 ? 60 : 2000); attempt++) {
    const items = planOnce(recipe, G, rand), a = items.asked;
    const n = (t) => items.filter((f) => f.type === t).length;
    const short = 10 * (a.key - n('key') + a.warp - n('warp') + a.mirror - n('mirror') + a.stream - n('stream')) + items.timedShort;
    if (!best || short < best.short) best = { items, short };
    if (!short) break;
  }
  return best.items;
}
function planOnce(recipe, G, rand) {
  const { H, spawnY } = G, TR = TRIAL_RULES;
  const topY = spawnY - TOP_CLEAR - 1;
  const lo0 = 40, hi0 = topY - 8;
  const items = [];
  items.timedShort = 0;
  const free = (lo, hi) => lo >= lo0 && hi <= hi0 && items.every((f) => hi + PAD <= f.lo || lo - PAD >= f.hi);
  const yRange = (o) => { const [a, b] = rangeParam(o && o.y, 0, 1); return [Math.max(lo0, Math.floor(Math.min(a, b) * H)), Math.min(hi0, Math.ceil(Math.max(a, b) * H))]; };
  // place `n` items spread over [a, b]: try the i-th slice first, then anywhere
  const spread = (n, o, make, ok, range) => {
    const [a, b] = range || yRange(o);
    let placed = 0;
    for (let i = 0; i < n; i++) {
      const s0 = a + ((b - a) * i) / n, s1 = a + ((b - a) * (i + 1)) / n;
      let got = null;
      for (let t = 0; t < 80 && !got; t++) {
        const it = make(Math.floor(rand.range(s0, s1)));
        if (free(it.lo, it.hi) && ok(it)) got = it;
      }
      // then every start in the whole range, from a random offset
      const span = Math.max(1, b - a), off = Math.floor(rand() * span);
      for (let t = 0; t < span && !got; t++) {
        const it = make(a + ((off + t) % span));
        if (free(it.lo, it.hi) && ok(it)) got = it;
      }
      if (got) { items.push(got); placed++; }
    }
    return placed;
  };
  const W = recipe.warps, K = recipe.keys, M = recipe.mirrors, S = recipe.streams;
  const keyAt = (lo) => ({ type: 'key', lo, hi: lo + 84, ky: lo + KEY_LO });
  const nKeys = K ? clamp(Math.round(num(K.count, 3)), TR.keys.count[0], TR.keys.count[1]) : 0;
  // the lowest key: the pool below it is seen opening with time to line up (DEPTH.md 34), and nothing else is below it
  if (K) { const lo = TR.keys.low + 1 - KEY_LO + 1; spread(1, K, keyAt, () => true, [lo, lo + TR.keys.lowSpan - 4]); }
  const lastKey = K && items.length ? items[0].ky : 0;
  // the long ones first
  if (M) {
    const n = clamp(Math.round(num(M.count, 1)), 1, TR.mirror.max);
    const [la, lb] = rangeParam(M.length, 160, 200);
    spread(n, M, (lo) => {
      const len = clamp(Math.round(rand.range(Math.min(la, lb), Math.max(la, lb))), TR.mirror.length[0], TR.mirror.length[1]), y0 = lo + TR.mirror.cool;
      return { type: 'mirror', lo, y0, y1: y0 + len, hi: y0 + len + TR.mirror.straight };
    }, (it) => it.lo > lastKey && it.y1 <= spawnY - TR.mirror.deck
      && items.every((f) => f.type !== 'mirror' || it.y0 - f.y1 >= TR.mirror.apart || f.y0 - it.y1 >= TR.mirror.apart));
  }
  if (K) {
    const [, top] = yRange(K);
    spread(nKeys - 1, K, keyAt, (it) => items.every((f) => f.type !== 'key' || Math.abs(f.ky - it.ky) >= TR.keys.gap + 6), [lastKey + TR.keys.gap, top]);
  }
  if (S) {
    const n = clamp(Math.round(num(S.count, 1)), 1, TR.stream.max);
    const [la, lb] = rangeParam(S.length, 40, 60), [sa, sb] = rangeParam(S.speed, 64, 70);
    spread(n, S, (lo) => {
      const len = clamp(Math.round(rand.range(Math.min(la, lb), Math.max(la, lb))), TR.stream.length[0], TR.stream.length[1]);
      // the gentle path runs on STREAM_EXIT blocks below the band, while the player slows from the stream's speed
      return { type: 'stream', lo, y0: lo + STREAM_EXIT, y1: lo + STREAM_EXIT + len, hi: lo + STREAM_EXIT + len, speed: Math.round(clamp(rand.range(Math.min(sa, sb), Math.max(sa, sb)), TR.stream.speed[0], TR.stream.speed[1])) };
    }, () => true);
  }
  if (W) {
    const n = clamp(Math.round(num(W.count, 2)), TR.warp.count[0], TR.warp.count[1]), drop = TR.warp.drop;
    spread(n, W, (lo) => ({ type: 'warp', lo, y: lo + drop + TR.warp.below, drop, hi: lo + drop + TR.warp.below + TR.warp.above }),
      // no slab between the last key and the pool: the opening must be seen (DEPTH.md 34)
      (it) => it.lo > lastKey && items.every((f) => f.type !== 'warp' || Math.abs(f.y - it.y) >= TR.warp.gap));
  }
  items.sort((a, b) => a.lo - b.lo);
  // room left for at least one timed mover and its 70-block approach, if the recipe has them (key swings may share it)
  if ((recipe.layers || []).some((L) => L && L.gen === 'movers' && L.timed === true)) {
    const no = items.filter((f) => f.type !== 'key');
    let run = 0, best = 0;
    for (let y = 44; y < spawnY - 12; y++) { run = no.some((f) => y >= f.lo - 2 && y <= f.hi + 2) ? 0 : run + 1; best = Math.max(best, run); }
    items.timedShort = best >= 90 ? 0 : 1;
  }
  // what was asked for (the checker compares: a trial that did not fit is a recipe error, not a silent skip)
  items.asked = { key: K ? clamp(Math.round(num(K.count, 3)), TR.keys.count[0], TR.keys.count[1]) : 0, warp: W ? clamp(Math.round(num(W.count, 2)), TR.warp.count[0], TR.warp.count[1]) : 0,
    mirror: M ? clamp(Math.round(num(M.count, 1)), 1, TR.mirror.max) : 0, stream: S ? clamp(Math.round(num(S.count, 1)), 1, TR.stream.max) : 0 };
  return items;
}

/**
 * The safe path with trials (same contract as levelgen.js buildPath; built bottom-up from the pool). Segments are
 * cut short at the next trial, which then writes its own stretch of path.
 */
export function buildPathPlanned(H, W, D, clear, pool, rand, P, items) {
  const MAX_DRIFT = P.maxDrift;
  const path = new Float32Array(H * 2);
  const m = clear + 0.6;
  const loX = m, hiX = W - m, loZ = m, hiZ = D - m;
  const inBox = (x, z) => x >= loX && x <= hiX && z >= loZ && z <= hiZ;
  const spawnY = H - 2;
  const topY = spawnY - TOP_CLEAR - 1;
  const botY = 11;
  let cx = pool.cx, cz = pool.cz, y = botY;
  for (let iy = 0; iy <= botY && iy < H; iy++) { path[iy * 2] = cx; path[iy * 2 + 1] = cz; }
  const seg = (tx, tz, L) => {
    for (let j = 1; j <= L; j++) {
      const t = j / L, s = (1 - Math.cos(Math.PI * t)) / 2;
      path[(y + j) * 2] = cx + (tx - cx) * s; path[(y + j) * 2 + 1] = cz + (tz - cz) * s;
    }
    cx = tx; cz = tz; y += L;
  };
  const hold = (L) => { for (let j = 1; j <= L; j++) { path[(y + j) * 2] = cx; path[(y + j) * 2 + 1] = cz; } y += L; };
  // a target `dist` away in a random direction inside the box; the longest of `tries` directions if none fits whole
  const aim = (dist, tries, minFrac = 0) => {
    let best = null, bestD = -1;
    for (let k = 0; k < tries; k++) {
      const a = rand() * Math.PI * 2, ux = Math.cos(a), uz = Math.sin(a);
      let d = dist;
      while (d > 0 && !inBox(cx + ux * d, cz + uz * d)) d -= 0.25;
      if (d >= dist - 1e-6) return [cx + ux * dist, cz + uz * dist];
      if (d > bestD) { bestD = d; best = [cx + ux * d, cz + uz * d]; }
    }
    return bestD >= dist * minFrac ? best : [cx, cz];
  };
  let fi = 0;
  while (y < topY) {
    const f = items[fi];
    if (f && y >= f.lo) {
      const len = f.hi - f.lo;
      if (f.type === 'stream') {
        // half the usual sideways slope inside a slipstream (DEPTH.md 29)
        const dmax = 0.95 * (MAX_DRIFT / 2) * len / SLOPE_K;
        const [tx, tz] = aim(dmax * rand.range(0.5, 1), 12);
        seg(tx, tz, len);
      } else if (f.type === 'mirror') {
        // the cool-down, then a zigzag of corrections at half the usual slope, each turning at least a right angle
        // from the one before, then the straight run into the band (DEPTH.md 34)
        hold(f.y0 - f.lo);
        const n = f.y1 - f.y0, k = Math.max(1, Math.round(n / 42));
        let dir = null;
        for (let j = 0; j < k; j++) {
          const L = Math.round((n * (j + 1)) / k) - Math.round((n * j) / k), dmax = 0.95 * (MAX_DRIFT / 2) * L / SLOPE_K;
          const d = rand.range(Math.min(MIRROR_FIX, dmax), dmax);
          let a = 0, ok = false;
          for (let t = 0; t < 40 && !ok; t++) {
            a = dir == null ? rand() * Math.PI * 2 : dir + Math.PI + rand.range(-1, 1) * 1.45;
            ok = inBox(cx + Math.cos(a) * d, cz + Math.sin(a) * d);
          }
          if (!ok) a = dir == null ? Math.atan2(D / 2 - cz, W / 2 - cx) : dir + Math.PI;   // straight back always fits
          dir = a;
          seg(cx + Math.cos(a) * d, cz + Math.sin(a) * d, L);
        }
        hold(f.hi - f.y1);
      } else if (f.type === 'key') {
        // a long swing: the key sits where the path has moved >= 6 blocks from where it was 40 blocks higher. The
        // swing eases in over 20 blocks, holds a steady slope of KEY_SLOPE for the middle 44 (so any 40 of them
        // cover 6.2 blocks) and eases out; a steady slope is gentler than a cosine segment's peak.
        const E = 20, C = len - 2 * E, sl = Math.min(KEY_SLOPE, MAX_DRIFT * 0.95);
        const want = sl * (C + E);
        // across the middle of the shaft when no random direction has room for the whole swing
        let [tx, tz] = aim(want, 24);
        if (Math.hypot(tx - cx, tz - cz) < want - 1e-6) { const q = Math.hypot(W / 2 - cx, D / 2 - cz) || 1; tx = cx + ((W / 2 - cx) / q) * want; tz = cz + ((D / 2 - cz) / q) * want; }
        const ux = tx - cx, uz = tz - cz, d = Math.hypot(ux, uz) || 1;
        const prof = new Float64Array(len + 1);
        for (let j = 1; j <= len; j++) {
          const m = j - 0.5;
          const k = m < E ? (1 - Math.cos((Math.PI * m) / E)) / 2 : m > len - E ? (1 - Math.cos((Math.PI * (len - m)) / E)) / 2 : 1;
          prof[j] = prof[j - 1] + k;
        }
        const y0 = y, x0 = cx, z0 = cz;
        for (let j = 1; j <= len; j++) { const q = prof[j] / prof[len]; path[(y0 + j) * 2] = x0 + ux * q; path[(y0 + j) * 2 + 1] = z0 + uz * q; }
        cx = tx; cz = tz; y += len;
        let best = -1;
        for (let k = y0; k + 40 <= y0 + len; k++) {
          const s = Math.hypot(path[k * 2] - path[(k + 40) * 2], path[k * 2 + 1] - path[(k + 40) * 2 + 1]);
          if (s > best + 1e-6) { best = s; f.ky = k; }
        }
        f.swing = best;
      } else if (f.type === 'warp') {
        // straight at `to` for 14 blocks below the exit ring, jump, straight at `from` for 20 blocks above the ring
        const to = [cx, cz];
        hold(f.y - f.drop - f.lo);
        let from = null;
        for (let k = 0; k < 60 && !from; k++) {
          const a = rand() * Math.PI * 2, d = rand.range(11, 18), fx = to[0] + Math.cos(a) * d, fz = to[1] + Math.sin(a) * d;
          if (inBox(fx, fz)) from = [fx, fz];
        }
        if (!from) from = [to[0] < W / 2 ? hiX : loX, to[1] < D / 2 ? hiZ : loZ];
        cx = from[0]; cz = from[1];
        hold(f.hi - y);
        f.from = from; f.to = to;
      }
      fi++;
      continue;
    }
    const stop = f ? Math.min(f.lo, topY) : topY;
    let best = null, bestScore = -1;
    for (let k = 0; k < 8; k++) {
      const tx = rand.range(loX, hiX), tz = rand.range(loZ, hiZ);
      const d = Math.hypot(tx - cx, tz - cz);
      const score = Math.min(d, rand.range(P.reach[0], P.reach[1])) + rand() * 2;
      if (score > bestScore) { bestScore = score; best = [tx, tz, d]; }
    }
    let [tx, tz, d] = best;
    let L = Math.max(P.segMin, Math.ceil(d * SLOPE_K / MAX_DRIFT) + rand.int(0, P.segExtra));
    const remaining = stop - y;
    if (L > remaining) {
      L = remaining;
      const allowed = L * MAX_DRIFT / SLOPE_K;
      if (d > allowed && d > 0) { tx = cx + (tx - cx) * allowed / d; tz = cz + (tz - cz) * allowed / d; }
    }
    if (L <= 0) { fi++; continue; }   // a trial that could not start (should not happen)
    seg(tx, tz, L);
  }
  for (let iy = topY; iy < H; iy++) { path[iy * 2] = cx; path[iy * 2 + 1] = cz; }
  return { path, spawn: { x: cx, y: spawnY, z: cz }, topY, botY };
}

/**
 * LevelData side of the trials, after the path exists: keys, lid, stream and mirror zones, warps, and the bands in
 * which movers, timed movers, wind and hazard effects may not go (written onto X: noMove, noTimed, noWind, roomy, trialDanger).
 */
export function applyTrials(X, items, recipe) {
  const out = { keys: null, lid: null, warps: null };
  X.noMove = []; X.noTimed = []; X.noWind = []; X.trialDanger = []; X.roomy = [];
  if (!items) return out;
  const TR = TRIAL_RULES, P = X.path;
  const keys = items.filter((f) => f.type === 'key').sort((a, b) => b.ky - a.ky);
  if (keys.length) {
    out.keys = keys.map((f) => ({ x: r3(P[f.ky * 2]), y: f.ky, z: r3(P[f.ky * 2 + 1]), r: TR.keys.r }));
    const w = X.water;
    out.lid = { y: TR.lid.y, x0: w.x0 - 1, x1: w.x1 + 2, z0: w.z0 - 1, z1: w.z1 + 2 };
    for (const f of keys) X.trialDanger.push([f.ky - 2, f.ky + 40]);
  }
  for (const f of items) {
    if (f.type === 'stream') {
      X.zones.push({ kind: 'stream', y0: f.y0, y1: f.y1, speed: f.speed });
      X.noTimed.push([f.lo - 2, f.y1 + 2]); X.noWind.push([f.lo - 2, f.y1 + 2]);
    } else if (f.type === 'mirror') {
      X.zones.push({ kind: 'mirror', y0: f.y0, y1: f.y1 });
      // no movers, wind or pulsing jets from the cool-down up to the straight run: only still obstacles to steer around
      for (const k of ['noTimed', 'noWind', 'noMove', 'roomy']) X[k].push([f.lo - 2, f.hi + 2]);
    } else if (f.type === 'warp') {
      X.noMove.push([f.lo - 2, f.hi + 2]); X.noTimed.push([f.lo - 2, f.hi + 2]); X.noWind.push([f.lo - 2, f.hi + 2]);
      X.trialDanger.push([f.y - 2, f.y + 40]);
    }
  }
  X.zones.sort((p, q) => p.y0 - q.y0);
  const warps = items.filter((f) => f.type === 'warp').sort((a, b) => b.y - a.y);
  if (warps.length) out.warps = warps.map((f) => ({ y: f.y, from: f.from.map(r3), to: f.to.map(r3), r: TR.warp.r, drop: f.drop }));
  return out;
}

/** Write the warp slabs (after every pass that removes blocks): one full layer at y - 4 .. y - 3, no gap. */
export function writeWarpSlabs(X, warps, mat) {
  for (const w of warps || []) {
    const iy = w.y - 4;
    for (let z = 0; z < X.D; z++) for (let x = 0; x < X.W; x++) X.setCell(x, iy, z, mat, 4, 0, 0);
  }
}

const r3 = (v) => Math.round(v * 1000) / 1000;
const inBand = (bands, y) => bands.some(([a, b]) => y > a && y < b);

/**
 * The ceiling (DEPTH.md 32): `{ delay, speed }`, the delay set from a reference run of the careful bot.
 */
export function planCeiling(X, C, timedApproach) {
  // DEPTH.md 32 as the engine runs it: the ceiling waits at H + 2 until `delay` after the player leaves the deck,
  // then descends at `speed`. The delay is set from the careful bot's reference run: base speed, braking in
  // wind (+-2), the streams' forced speed, the warps' drops, no braking for timed movers (with the ceiling behind
  // it the bot has to beat a closed door by diving or by timing, not by waiting). Below the first SKIP blocks
  // that run comes `target` blocks from the ceiling at its closest.
  const R = TRIAL_RULES.ceiling;
  const speed = clamp(num(C && C.speed, 40), R.speed[0], R.speed[1]);
  const target = Math.max(R.margin + 2, num(C && C.target, R.target));
  const FS = FALL_SPEEDS, G = 30, dt = 1 / 240, H = X.H, SKIP = R.skip;
  const slow = [];
  // the careful bot brakes in wind (+-2); a mirror band is flown at base speed (DEPTH.md 34)
  for (const z of X.zones) if (z.kind === 'wind') slow.push([z.y0 - 2, z.y1 + 2]);
  // over a timed mover's approach the bot follows its speed plan instead (reference: base all the way)
  const plan = [];
  for (const m of X.movers) if (m.timed) { const Rm = moverReach(m); plan.push([Rm.y0 - 2, Rm.y1 + timedApproach + 2]); }
  const streams = X.zones.filter((z) => z.kind === 'stream');
  const warps = X.warps || [];
  const y0 = X.spawn.y;
  let y = y0, vy = 0, t = 0, need = 0;
  while (y > 1 && t < 60) {
    const st = streams.find((z) => y > z.y0 && y < z.y1);
    // within R.dive blocks of the waiting ceiling (the first metres off the deck) the autopilot dives
    const dive = !st && H + 2 - y < R.dive;
    const T = st ? st.speed : dive ? FS.dive : inBand(plan, y) ? FS.base : inBand(slow, y) ? FS.brake : FS.base, sp = -vy;
    if (sp < T) vy -= Math.min(T - sp, (st || dive ? Math.max(FS.rate, G) : G) * dt);
    else if (sp > T) vy += Math.min(sp - T, FS.rate * dt);
    let ny = y + vy * dt;
    for (const w of warps) if (y >= w.y && ny < w.y) ny -= w.drop;
    t += dt; y = ny;
    if (y < y0 - SKIP) need = Math.max(need, t - (H + 2 - y - target) / speed);
  }
  return { delay: Math.ceil(Math.max(0, need) * 100) / 100, speed };
}
export { pathAt };
