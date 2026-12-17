// The visible skin of the level blocks (docs/DEPTH.md section 36). Pure typed-array code, no imports but the shapes and the balloons:
// runs in the browser and in Node (tools/check-skin.mjs proves the fairness rule on it).
//
// Collisions stay cubes and shapes; this only decides what is drawn. The surface is a dual mesh on the HALF-block
// lattice: every lattice point where solid meets air owns one shared vertex, pulled toward the inside of the mass where
// the corner is convex, filled a hair where it is concave, and nudged by world-space noise. Steps of one block melt into
// slopes, single cubes become boulders, neighbours share vertices so nothing can crack, and slabs and stairs (unions of
// half cells) come out of the same rule. Thin shapes (posts, bars, panes, spikes) are drawn as prisms, plates and cones.
//
// Fairness: a vertex moves at most SINK_MAX per axis into the solid and at most RISE_MAX out of it.
import { SHAPE, shapeBoxes, shapeTop } from './shapes.js';
import { findBalloons, profile } from './skin-balloons.js';

export const SINK_MAX = 0.3, RISE_MAX = 0.05;
const WATER = 255;
const THIN = SHAPE.POST;                 // codes >= THIN are drawn by their own little meshes
export const SET = { LIT: 0, GLOW: 1, FLOOR: 2, WALL: 3, CLIFF: 4, HAZARD: 5, ANIM: 6, BALLOON: 7 };
const SETS = 8;

// which of the 8 half cells (x | y << 1 | z << 2) a shape fills; thin shapes fill none
const HALF = new Uint8Array(256);
for (let c = 0; c < 256; c++) {
  if (c >= THIN && c <= SHAPE.SPIKE_DN) continue;
  for (let k = 0; k < 8; k++) {
    const px = (k & 1) * 0.5 + 0.25, py = (k >> 1 & 1) * 0.5 + 0.25, pz = (k >> 2) * 0.5 + 0.25;
    for (const b of shapeBoxes(c)) if (px > b[0] && px < b[3] && py > b[1] && py < b[4] && pz > b[2] && pz < b[5]) HALF[c] |= 1 << k;
  }
}
const POP = new Uint8Array(256);
for (let i = 1; i < 256; i++) POP[i] = POP[i >> 1] + (i & 1);

// corner patterns whose solid halves are not face-connected (masses touching at an edge or a point)
const TOUCH = new Uint8Array(256);
for (let m = 1; m < 256; m++) {
  let seen = m & -m, grew = true;
  while (grew) { grew = false; for (let k = 0; k < 8; k++) if ((m >> k & 1) && !(seen >> k & 1) && ((seen >> (k ^ 1) & 1) || (seen >> (k ^ 2) & 1) || (seen >> (k ^ 4) & 1))) { seen |= 1 << k; grew = true; } }
  TOUCH[m] = seen === m ? 0 : 1;
}

// smooth tileable 3D noise, 0..1, read at half-block lattice points (period 16 blocks)
const NN = 32, NOISE = new Float32Array(NN * NN * NN);
{
  let s = 1234567;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const mix = (a, b, t) => a + (b - a) * t, sm = (t) => t * t * (3 - 2 * t);
  const layer = (step, amp) => {
    const n = NN / step, g = new Float32Array(n * n * n);
    for (let i = 0; i < g.length; i++) g[i] = rnd();
    const at = (x, y, z) => g[(x % n) + (y % n) * n + (z % n) * n * n];
    for (let z = 0; z < NN; z++) for (let y = 0; y < NN; y++) for (let x = 0; x < NN; x++) {
      const X = x / step, Y = y / step, Z = z / step, i = X | 0, j = Y | 0, k = Z | 0, u = sm(X - i), v = sm(Y - j), w = sm(Z - k);
      NOISE[x + y * NN + z * NN * NN] += amp * mix(mix(mix(at(i, j, k), at(i + 1, j, k), u), mix(at(i, j + 1, k), at(i + 1, j + 1, k), u), v),
        mix(mix(at(i, j, k + 1), at(i + 1, j, k + 1), u), mix(at(i, j + 1, k + 1), at(i + 1, j + 1, k + 1), u), v), w);
    }
  };
  layer(4, 0.55); layer(1, 0.45);
}
const noiseAt = (x, y, z) => NOISE[(x & 31) + (y & 31) * NN + (z & 31) * NN * NN];

class Grow {                                  // growable typed array
  constructor(T, n) { this.T = T; this.a = new T(n); this.n = 0; }
  need(k) { if (this.n + k > this.a.length) { const b = new this.T(Math.max(this.a.length * 2, this.n + k)); b.set(this.a.subarray(0, this.n)); this.a = b; } }
  done() { return this.a.slice(0, this.n); }
}

/**
 * Sorts the triangles of an index range: those that face straight down (within about 32 degrees) last. Returns how many
 * indices they take. From a height of DOWN_SAFE times the width of the shaft above them, all of these show their back.
 */
export const DOWN_SAFE = 0.64;
export function sinkDown(P, I, start, count) {
  let a = start, b = start + count;
  while (a < b) {
    const i = I[a] * 3, j = I[a + 1] * 3, k = I[a + 2] * 3;
    const ux = P[j] - P[i], uy = P[j + 1] - P[i + 1], uz = P[j + 2] - P[i + 2], vx = P[k] - P[i], vy = P[k + 1] - P[i + 1], vz = P[k + 2] - P[i + 2];
    const X = uy * vz - uz * vy, Y = uz * vx - ux * vz, Z = ux * vy - uy * vx;
    if (Y < 0 && Y * Y > 0.722 * (X * X + Y * Y + Z * Z)) { b -= 3; for (let e = 0; e < 3; e++) { const t = I[a + e]; I[a + e] = I[b + e]; I[b + e] = t; } } else a += 3;
  }
  return start + count - b;
}

/**
 * Builds the skin.
 *   level   { W, H, D, voxels, shapes?, skin? }
 *   mat     per material index: col Float32Array(768) linear rgb (brightness included), set Uint8Array(256) (LIT / GLOW /
 *           HAZARD / ANIM), bucket Uint8Array(256) (which anim kind; 0 otherwise)
 *   look    { edge, corner, rough, fill, soft, blend, wallOut, wallH, fine }: depths in blocks; soft 0..1 = how far
 *           shading normals follow the whole mass instead of the single step; blend = similar neighbouring colours run into
 *           each other (different ones always meet at a clean line); wallOut = how far blocks run on behind the shaft wall; fine = build the half-block detail mesh too
 *   tint    (x, z, out[3]) painted colour of a floor cell, for the cut sides of floor terrain
 *   chunk   rows per chunk
 * Returns { sets: [{ pos, nrm, col, uv } | null], index: [{ lo, hi } | null], parts: [{ set, bucket, y0, y1, lo, hi }], stats }
 *   with lo / hi = { start, count } into the set's two index lists (lo: one quad per block face, hi: four).
 *   The BALLOON set has ext (Float32 x4: point relative to the envelope; whole part of w = its scale in percent, rest = turn of the stripes) and col2 (second
 *   stripe colour, w = stripe count).
 *   nrm = Int8 x4 (normal, ambient occlusion), col = Uint8 x4 (sqrt(linear / 2), wear: how exposed the edge is).
 */
export function buildSkin(level, mat, look, tint, chunk = 24) {
  const { W, H, D, voxels } = level, WD = W * D;
  const shapes = level.shapes && level.shapes.length === voxels.length ? level.shapes : null;
  const skin = level.skin && level.skin.length === voxels.length ? level.skin : null;
  const fine = look.fine !== false;

  // ---- padded half-cell masks: 0xff outside the shaft (the walls are solid), 0 above the top
  const PW = W + 2, PD = D + 2, PWD = PW * PD, PH = H + 2, M = new Uint8Array(PWD * PH), S = new Uint8Array(PWD * PH);
  M.fill(255, 0, PWD * (H + 1)); S.fill(128, 0, PWD * (H + 1));
  for (let y = 0, i = 0; y < H; y++) for (let z = 0; z < D; z++) {
    let p = 1 + (z + 1) * PW + (y + 1) * PWD;
    for (let x = 0; x < W; x++, i++, p++) {
      const v = voxels[i];
      if (v === 0 || v === WATER) { M[p] = 0; S[p] = 0; continue; }
      const c = shapes ? shapes[i] : 0;
      if (c) { const m = HALF[c]; M[p] = m; S[p] = m ? POP[m] * 16 : 20; }
    }
  }
  // how much mass is around each cell (binomial blur, 0..128): drives soft normals and ambient occlusion
  {
    const row = new Uint8Array(PW), lay = new Uint8Array(PWD);
    lay.set(S.subarray(0, PWD));
    for (let y = 1; y <= H; y++) {
      const base = y * PWD;
      for (let z = 1; z <= D; z++) {
        let p = z * PW + base + 1, a = S[p - 1], b = S[p];
        for (let x = 1; x <= W; x++, p++) { const c = S[p + 1]; S[p] = (a + 2 * b + c + 2) >> 2; a = b; b = c; }
      }
      row.set(S.subarray(base, base + PW));
      for (let z = 1; z <= D; z++) for (let x = 1, p = base + z * PW + 1; x <= W; x++, p++) { const b = S[p]; S[p] = (row[x] + 2 * b + S[p + PW] + 2) >> 2; row[x] = b; }
    }
    for (let y = 1; y <= H; y++) for (let q = 0, p = y * PWD; q < PWD; q++, p++) { const b = S[p]; S[p] = (lay[q] + 2 * b + S[p + PWD] + 2) >> 2; lay[q] = b; }
  }

  // ---- vertex sets
  const sets = Array.from({ length: SETS }, () => null);
  const LX = 2 * W + 1, LZ = 2 * D + 1, LN = LX * LZ, GUESS = 16384;
  const getSet = (s) => sets[s] || (sets[s] = {
    pos: new Grow(Float32Array, GUESS * 3), nrm: new Grow(Int8Array, GUESS * 4), col: new Grow(Uint8Array, GUESS * 4), n: 0,
    uv: s === SET.FLOOR || s === SET.WALL ? new Grow(Float32Array, GUESS * 2) : null,
    ext: s === SET.BALLOON ? new Grow(Float32Array, GUESS * 4) : null, col2: s === SET.BALLOON ? new Grow(Uint8Array, GUESS * 4) : null,
    id: new Int32Array(LN * 4), tag: new Int32Array(LN * 4).fill(-1),
    lo: new Map(), hi: new Map(),            // bucket -> Grow of indices
  });
  const BL = findBalloons(level), bid = BL && BL.id;
  const cellSet = (i) => (bid && bid[i] ? SET.BALLOON : skin && skin[i] >= 1 && skin[i] <= 5 ? (skin[i] === 1 ? SET.CLIFF : SET.WALL) : mat.set[voxels[i]]);
  let colTop = null;
  if (skin) for (let i = 0; i < skin.length; i++) if (skin[i] === 1 && voxels[i] && voxels[i] !== WATER) {
    colTop ||= new Float32Array(WD);
    const y = (i / WD) | 0, xz = i - y * WD, top = y + (shapes && shapes[i] ? shapeTop(shapes[i]) : 1);
    if (top > colTop[xz]) colTop[xz] = top;
  }

  // families of similar colours: inside one, neighbours run into each other; between two the border stays crisp
  const fam = new Uint8Array(256);
  {
    const reps = [], tone = (i, k) => Math.sqrt(Math.max(0, mat.col[i * 3 + k]));
    for (let i = 1; i < 255; i++) {
      let hit = 0;
      for (const j of reps) {
        const d = [0, 1, 2].map((k) => tone(i, k) - tone(j, k)), m = (d[0] + d[1] + d[2]) / 3;       // hue counts more than brightness
        if (mat.set[i] === mat.set[j] && Math.abs(m) < 0.16 && Math.max(...d.map((q) => Math.abs(q - m))) < 0.07) { hit = j; break; }
      }
      if (!hit) reps.push(i);
      fam[i] = hit || i;
    }
  }
  const { edge, corner, rough, fill, soft, blend, wallOut = 0.4 } = look;
  const HH = look.wallH || H, tin = [1, 1, 1];

  const put = (B, x, y, z, nx, ny, nz, ao, r, g, b, wear) => {
    const n = B.n++;
    B.pos.need(3); B.nrm.need(4); B.col.need(4);
    let k = B.pos.n; const P = B.pos.a; P[k] = x; P[k + 1] = y; P[k + 2] = z; B.pos.n = k + 3;
    k = n * 4; const Q = B.nrm.a; Q[k] = nx * 127; Q[k + 1] = ny * 127; Q[k + 2] = nz * 127; Q[k + 3] = ao * 127; B.nrm.n = k + 4;
    const C = B.col.a; C[k] = Math.min(255, Math.sqrt(r * 0.5) * 255); C[k + 1] = Math.min(255, Math.sqrt(g * 0.5) * 255); C[k + 2] = Math.min(255, Math.sqrt(b * 0.5) * 255); C[k + 3] = wear * 255; B.col.n = k + 4;
    return n;
  };
  const uvFor = (B, sk, x, y, z) => {
    B.uv.need(2); const U = B.uv.a, k = B.uv.n;
    if (sk === 1) { U[k] = x / W; U[k + 1] = 1 - z / D; }
    else { const s = sk - 2; U[k] = s === 0 ? (D - z) / D : s === 1 ? z / D : s === 2 ? x / W : (W - x) / W; U[k + 1] = y / HH; }
    B.uv.n = k + 2;
  };
  const wallShade = (sk, nx, nz, x, z) => {   // wall art: full colour facing the shaft, darker on the cut sides toward the wall
    const s = sk - 2, f = s === 0 ? nx : s === 1 ? -nx : s === 2 ? nz : -nz, d = s === 0 ? x : s === 1 ? W - x : s === 2 ? z : D - z;
    const side = 0.55 + 0.2 * Math.min(1, Math.max(0, d) / 3), t = Math.max(0, Math.min(1, f * 1.6 - 0.2));
    return side + (1 - side) * t;
  };
  const halfAt = (hx, hy, hz) => (hx < 0 || hz < 0 || hx >= 2 * W || hz >= 2 * D || hy < 0 ? 1 : hy >= 2 * H ? 0
    : M[(hx >> 1) + 1 + ((hz >> 1) + 1) * PW + ((hy >> 1) + 1) * PWD] >> ((hx & 1) | (hy & 1) << 1 | (hz & 1) << 2) & 1);

  // The shared vertex of lattice point (hx, hy, hz) (half blocks) for a cell of set `st`, material `v`, skin `sk`.
  // Most calls find it built already: that test is a small function of its own, so it can be inlined.
  const vertex = (B, st, hx, hy, hz, v, sk, ci) => {
    const slot = (hy & 3) * LN + hz * LX + hx;
    const key = hy * 256 + (st === SET.WALL ? sk : st === SET.BALLOON ? bid[ci] : st === SET.CLIFF ? 0 : blend && st !== SET.ANIM ? fam[v] : v);
    return B.tag[slot] === key ? B.id[slot] : make(B, st, hx, hy, hz, v, sk, ci, slot, key);
  };
  const make = (B, st, hx, hy, hz, v, sk, ci, slot, key) => {
    let ax = hx - 1, bx = hx, ay = hy - 1, by = hy, az = hz - 1, bz = hz;    // half cells on both sides of the point
    let px = hx * 0.5, py = hy * 0.5, pz = hz * 0.5;
    // on the shaft wall (and the landing floor) the mass runs on behind the surface: treat it as extruded
    let wx = 0, wz = 0, foot = false;
    if (hx === 0) { ax = 0; wx = -1; } else if (hx === 2 * W) { bx = 2 * W - 1; wx = 1; }
    if (hz === 0) { az = 0; wz = -1; } else if (hz === 2 * D) { bz = 2 * D - 1; wz = 1; }
    const cxa = (ax >> 1) + 1, cxb = (bx >> 1) + 1, cza = ((az >> 1) + 1) * PW, czb = ((bz >> 1) + 1) * PW;
    let cya = ((ay >> 1) + 1) * PWD, cyb = ((by >> 1) + 1) * PWD;
    const bxa = ax & 1, bxb = bx & 1, bza = (az & 1) << 2, bzb = (bz & 1) << 2;
    let bya = (ay & 1) << 1, byb = (by & 1) << 1;
    if (hy === 2) {                           // the floor top: blocks stand in it, the pool rim stays exact
      const any = (M[cxa + cza + cyb] >> (bxa | byb | bza) & 1) | (M[cxb + cza + cyb] >> (bxb | byb | bza) & 1) | (M[cxa + czb + cyb] >> (bxa | byb | bzb) & 1) | (M[cxb + czb + cyb] >> (bxb | byb | bzb) & 1);
      if (any) { cya = cyb; bya = byb; foot = true; }
    }
    const o0 = M[cxa + cza + cya] >> (bxa | bya | bza) & 1, o1 = M[cxb + cza + cya] >> (bxb | bya | bza) & 1;
    const o2 = M[cxa + cza + cyb] >> (bxa | byb | bza) & 1, o3 = M[cxb + cza + cyb] >> (bxb | byb | bza) & 1;
    const o4 = M[cxa + czb + cya] >> (bxa | bya | bzb) & 1, o5 = M[cxb + czb + cya] >> (bxb | bya | bzb) & 1;
    const o6 = M[cxa + czb + cyb] >> (bxa | byb | bzb) & 1, o7 = M[cxb + czb + cyb] >> (bxb | byb | bzb) & 1;
    const gx = o1 + o3 + o5 + o7 - o0 - o2 - o4 - o6, gy = o2 + o3 + o6 + o7 - o0 - o1 - o4 - o5, gz = o4 + o5 + o6 + o7 - o0 - o1 - o2 - o3;
    const cnt = o0 + o1 + o2 + o3 + o4 + o5 + o6 + o7;
    const ns = noiseAt(hx, hy, hz), nl = Math.sqrt(gx * gx + gy * gy + gz * gz);
    let nx = 0, ny = 1, nz = 0, wear = 0;
    if (nl > 0) { nx = -gx / nl; ny = -gy / nl; nz = -gz / nl; }
    const axes = (gx !== 0) + (gy !== 0) + (gz !== 0);
    if (hy > 2 || foot) {
      if (axes === 1 && nl === 4) {           // flat (all four solids on one side): wander inward
        const d = rough * ns;
        if (gx) px += gx > 0 ? d : -d; else if (gy) py += gy > 0 ? d : -d; else pz += gz > 0 ? d : -d;
      } else if (cnt <= 4) {                  // convex: worn in
        let d = (axes > 2 ? corner : edge) * (0.62 + 0.76 * ns);
        // where masses only touch at an edge, the pull could leave the solid: keep those points home
        const oc = o0 | o1 << 1 | o2 << 2 | o3 << 3 | o4 << 4 | o5 << 5 | o6 << 6 | o7 << 7;
        if (!(oc & (gx > 0 ? 0xaa : gx < 0 ? 0x55 : 0xff) & (gy > 0 ? 0xcc : gy < 0 ? 0x33 : 0xff) & (gz > 0 ? 0xf0 : gz < 0 ? 0x0f : 0xff)) || TOUCH[oc]) d = RISE_MAX * 0.8;
        else if (cnt === 4) d *= 0.6;
        if (d > SINK_MAX) d = SINK_MAX;
        wear = cnt < 4 ? 1 : 0.5;
        let dx = d, dy = d, dz = d;
        if (shapes && d > 0.13) {             // half-thick parts give way on both sides: do not pinch them to nothing
          const X = gx > 0 ? hx : hx - 1, Y = gy > 0 ? hy : hy - 1, Z = gz > 0 ? hz : hz - 1;
          if (gx && !halfAt(gx > 0 ? hx + 1 : hx - 2, Y, Z)) dx = 0.13;
          if (gy && !halfAt(X, gy > 0 ? hy + 1 : hy - 2, Z)) dy = 0.13;
          if (gz && !halfAt(X, Y, gz > 0 ? hz + 1 : hz - 2)) dz = 0.13;
        }
        if (gx) px += gx > 0 ? dx : -dx;
        if (gy) py += gy > 0 ? dy : -dy;
        if (gz) pz += gz > 0 ? dz : -dz;
      } else {                                // concave: a hair of fill, so the crease is not a line
        if (gx) px -= gx > 0 ? fill : -fill;
        if (gy) py -= gy > 0 ? fill : -fill;
        if (gz) pz -= gz > 0 ? fill : -fill;
      }
    }
    // balloons: toward the true round envelope, as far as the rule allows; only where nothing else shares the point
    let env = null, bx0 = 0, by0 = 0, bz0 = 0;
    if (st === SET.BALLOON) {
      env = BL.list[bid[ci] - 1];
      if (!wx && !wz && !foot && nl > 0) {
        let own = true;
        for (let k = 0; k < 8 && own; k++) { const X = (k & 1 ? bx : ax) >> 1, Y = (k & 2 ? by : ay) >> 1, Z = (k & 4 ? bz : az) >> 1; if (Y < H) { const i = X + Z * W + Y * WD; if (voxels[i] && voxels[i] !== WATER && bid[i] !== bid[ci]) own = false; } }
        if (own) {
          const ex = hx * 0.5 - env.cx, ey = hy * 0.5 - env.cy, ez = hz * 0.5 - env.cz, er = Math.hypot(ex, ez) || 1e-3, [rr, dr] = profile(env, ey);
          const il = 1 / Math.sqrt(1 + dr * dr);
          bx0 = ex / er * il; by0 = -dr * il; bz0 = ez / er * il;
          const sd = (er - rr) * il, cl = (g, d) => (g > 0 ? Math.max(-0.045, Math.min(0.29, d)) : g < 0 ? Math.max(-0.29, Math.min(0.045, d)) : 0);
          if (Math.abs(sd) < 1.4) {
            const oc = o0 | o1 << 1 | o2 << 2 | o3 << 3 | o4 << 4 | o5 << 5 | o6 << 6 | o7 << 7, k = TOUCH[oc] ? 0 : 1;
            px = hx * 0.5 + cl(gx, -sd * bx0) * k; py = hy * 0.5 + cl(gy, -sd * by0) * k; pz = hz * 0.5 + cl(gz, -sd * bz0) * k;
          } else bx0 = by0 = bz0 = 0;              // where the fall line is cut through it
        }
      }
    }
    if (wx) px = wx < 0 ? -wallOut : W + wallOut;
    if (wz) pz = wz < 0 ? -wallOut : D + wallOut;
    if (foot) py = 0.75;
    // shading normal: the single step blended with the slope of the whole mass around it
    const ox = hx & 1, oy = hy & 1, oz = hz & 1;
    const qx1 = (hx >> 1) + 1, qx0 = ox ? qx1 : qx1 - 1, qy1 = ((hy >> 1) + 1) * PWD, qy0 = oy ? qy1 : qy1 - PWD, qz1 = ((hz >> 1) + 1) * PW, qz0 = oz ? qz1 : qz1 - PW;
    const s000 = S[qx0 + qy0 + qz0], s100 = S[qx1 + qy0 + qz0], s010 = S[qx0 + qy1 + qz0], s110 = S[qx1 + qy1 + qz0], s001 = S[qx0 + qy0 + qz1], s101 = S[qx1 + qy0 + qz1], s011 = S[qx0 + qy1 + qz1], s111 = S[qx1 + qy1 + qz1];
    if (soft > 0 && nl > 0 && !wx && !wz && !foot) {
      const sx = ox ? 1.2 * (S[qx0 - 1 + qy0 + qz0] + S[qx0 - 1 + qy1 + qz1] - S[qx0 + 1 + qy0 + qz0] - S[qx0 + 1 + qy1 + qz1]) : s000 + s010 + s001 + s011 - s100 - s110 - s101 - s111;
      const sy = oy ? 1.2 * (S[qx0 + qy0 - PWD + qz0] + S[qx1 + qy0 - PWD + qz1] - S[qx0 + qy0 + PWD + qz0] - S[qx1 + qy0 + PWD + qz1]) : s000 + s100 + s001 + s101 - s010 - s110 - s011 - s111;
      const sz = oz ? 1.2 * (S[qx0 + qy0 + qz0 - PW] + S[qx1 + qy1 + qz0 - PW] - S[qx0 + qy0 + qz0 + PW] - S[qx1 + qy1 + qz0 + PW]) : s000 + s100 + s010 + s110 - s001 - s101 - s011 - s111;
      const sl = Math.sqrt(sx * sx + sy * sy + sz * sz);
      if (sl > 8 && (sx * nx + sy * ny + sz * nz) / sl > 0.35) {
        const k = soft / sl, j = 1 - soft;
        nx = nx * j + sx * k; ny = ny * j + sy * k; nz = nz * j + sz * k;
        const l = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz); nx *= l; ny *= l; nz *= l;
      }
    }
    if (bx0 || by0 || bz0) {                    // shaded as the round body it stands for
      const k = bx0 * nx + by0 * ny + bz0 * nz > 0.1 ? 0.94 : 0; nx += (bx0 - nx) * k; ny += (by0 - ny) * k; nz += (bz0 - nz) * k;
      const l = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz); nx *= l; ny *= l; nz *= l;
    }
    // ambient occlusion: mass around the point itself and in front of it
    const here = (s000 + s100 + s010 + s110 + s001 + s101 + s011 + s111) / 1024;
    const fx = Math.max(0, Math.min(W + 1, (px + nx * 1.1 + 1) | 0)), fy = Math.max(0, Math.min(H + 1, (py + ny * 1.1 + 1) | 0)), fz = Math.max(0, Math.min(D + 1, (pz + nz * 1.1 + 1) | 0));
    const front = S[fx + fz * PW + fy * PWD] / 128;
    let ao = 1 - Math.max(0, here - 0.47) * 1.5 - Math.max(0, front - 0.08) * 0.75;
    ao = ao < 0.34 ? 0.34 : ao > 1 ? 1 : ao;
    // colour
    let r = 0, g = 0, b = 0;
    if (st === SET.FLOOR) r = g = b = 0.62 + 0.38 * ao;
    else if (st === SET.WALL) r = g = b = wallShade(sk, nx, nz, px, pz) * (0.5 + 0.5 * ao);
    else if (env) { const q = env.a * 3; r = mat.col[q]; g = mat.col[q + 1]; b = mat.col[q + 2]; ao = 0.78 + 0.22 * ao; wear = 0; }
    else {
      let w = 0;
      // the cells around the point, each once (in the middle of a cell both half cells of an axis are the same one)
      if (blend && st !== SET.ANIM) for (let Y = ay >> 1; Y <= by >> 1; Y++) for (let Z = az >> 1; Z <= bz >> 1; Z++) for (let X = ax >> 1; X <= bx >> 1; X++) {
        if (Y >= H || (foot && Y < 1)) continue;
        const i = X + Z * W + Y * WD, u = voxels[i];
        if (u === 0 || u === WATER || cellSet(i) !== st || (st !== SET.CLIFF && fam[u] !== fam[v])) continue;
        if (st === SET.CLIFF) { tint(X, Z, tin); r += tin[0]; g += tin[1]; b += tin[2]; } else { const q = u * 3; r += mat.col[q]; g += mat.col[q + 1]; b += mat.col[q + 2]; }
        w++;
      }
      if (w) { r /= w; g /= w; b /= w; }
      else if (st === SET.CLIFF) { tint((ci % WD) % W, ((ci % WD) / W) | 0, tin); r = tin[0]; g = tin[1]; b = tin[2]; }
      else { const q = v * 3; r = mat.col[q]; g = mat.col[q + 1]; b = mat.col[q + 2]; }
      if (st === SET.CLIFF) { const d = colTop[ci % WD] - py, k = 1 - 0.4 * Math.min(1, Math.max(0, d) / 4); r *= k; g *= k; b *= k; }
    }
    const id = put(B, px, py, pz, nx, ny, nz, ao, r, g, b, wear);
    if (B.uv) uvFor(B, st === SET.FLOOR ? 1 : sk, px, py, pz);
    if (env) {
      const q = env.b * 3;
      B.ext.need(4); let k = B.ext.n; B.ext.a[k] = px - env.cx; B.ext.a[k + 1] = py - env.cy; B.ext.a[k + 2] = pz - env.cz; B.ext.a[k + 3] = Math.round(env.s * 100) + 0.01 + env.turn * 0.49; B.ext.n = k + 4;
      B.col2.need(4); k = B.col2.n; for (let j = 0; j < 3; j++) B.col2.a[k + j] = Math.min(255, Math.sqrt(mat.col[q + j] * 0.5) * 255); B.col2.a[k + 3] = env.n; B.col2.n = k + 4;
    }
    B.tag[slot] = key; B.id[slot] = id;
    return id;
  };

  const idx = (B, hi, bk) => { const m = hi ? B.hi : B.lo; let g = m.get(bk); if (!g) m.set(bk, g = new Grow(Uint32Array, 32768)); return g; };
  const quad = (G, a, b, c, d, flip) => {     // a b c d counter-clockwise from outside
    G.need(6); const I = G.a, n = G.n;
    if (flip) { I[n] = b; I[n + 1] = c; I[n + 2] = d; I[n + 3] = b; I[n + 4] = d; I[n + 5] = a; }
    else { I[n] = a; I[n + 1] = b; I[n + 2] = c; I[n + 3] = a; I[n + 4] = c; I[n + 5] = d; }
    G.n = n + 6;
  };
  let faces = 0;
  const q4 = [0, 0, 0, 0], hp = [0, 0, 0];
  // face f of the box at (hx, hy, hz), s half blocks wide, into index list G
  const face = (B, G, st, f, hx, hy, hz, s, v, sk, ci) => {
    const a = f >> 1, pos = (f & 1) === 0, u = (a + 1) % 3, w = (a + 2) % 3;
    for (let k = 0; k < 4; k++) {
      hp[0] = hx; hp[1] = hy; hp[2] = hz;
      if (pos) hp[a] += s;
      const cu = k === 1 || k === 2 ? s : 0, cw = k >= 2 ? s : 0;
      hp[u] += pos ? cu : cw; hp[w] += pos ? cw : cu;
      q4[k] = vertex(B, st, hp[0], hp[1], hp[2], v, sk, ci);
    }
    // quarter faces split across the block's corner, so it becomes a chipped facet and not a spike
    hp[0] = hx; hp[1] = hy; hp[2] = hz;
    quad(G, q4[0], q4[1], q4[2], q4[3], s === 1 ? ((hp[u] ^ hp[w]) & 1) === 0 : noiseAt(hx, hy, hz) > 0.5);
  };

  // ---- the light list: what one cell shows on one plane, as few triangles as possible
  // A point in the middle of a cell's edge is left out where the edge runs straight on through it (the half cells around
  // it are the same on both sides) and no detailed chunk meets it. Every face around such a point finds the same answer,
  // so no gap can open.
  const straight = (hx, hy, hz, a) => {
    if (fine && hy % (2 * chunk) === 0) return false;
    if (a === 0) { for (let k = 0; k < 4; k++) { const Y = hy - (k & 1), Z = hz - (k >> 1); if (halfAt(hx - 1, Y, Z) !== halfAt(hx, Y, Z)) return false; } }
    else if (a === 1) { for (let k = 0; k < 4; k++) { const X = hx - (k & 1), Z = hz - (k >> 1); if (halfAt(X, hy - 1, Z) !== halfAt(X, hy, Z)) return false; } }
    else for (let k = 0; k < 4; k++) { const X = hx - (k & 1), Y = hy - (k >> 1); if (halfAt(X, Y, hz - 1) !== halfAt(X, Y, hz)) return false; }
    return true;
  };
  const ring = new Array(8).fill(0);
  // gap = a corner (0, 2, 4, 6 around the outline) whose square is missing: the outline turns in at the middle there
  // the rectangle u0..u1, w0..w1 (half blocks, 0..2) of face f of cell (x, y, z), on the plane h (0..2) across it
  const rect = (B, L, st, f, x, y, z, h, u0, u1, w0, w1, v, sk, ci, gap = -1) => {
    const a = f >> 1, u = (a + 1) % 3, w = (a + 2) % 3, pos = (f & 1) === 0;
    let n = 0, from = -1;
    for (let e = 0; e < 8; e++) {               // around the outline: corners at even steps, middles of long sides at odd ones
      const k = pos ? e : (8 - e) & 7, cu = k === 1 || k === 5 || k === gap ? 1 : k >= 2 && k <= 4 ? u1 : u0, cw = k === 3 || k === 7 || k === gap ? 1 : k >= 4 && k <= 6 ? w1 : w0;
      hp[0] = 2 * x; hp[1] = 2 * y; hp[2] = 2 * z; hp[a] += h; hp[u] += cu; hp[w] += cw;
      if (k & 1) {
        const along = k === 1 || k === 5 ? u : w;
        if ((along === u ? u1 - u0 : w1 - w0) < 2) continue;
        if (straight(hp[0], hp[1], hp[2], along)) continue;
        if (gap < 0) from = n;
      } else if (k === gap) from = n;
      ring[n++] = vertex(B, st, hp[0], hp[1], hp[2], v, sk, ci);
    }
    if (from < 0) { quad(L, ring[0], ring[1], ring[2], ring[3], noiseAt(2 * x, 2 * y, 2 * z) > 0.5); return; }
    L.need((n - 2) * 3); const I = L.a; let q = L.n;         // a fan from a middle point, so no triangle is a flat line
    for (let k = 1; k < n - 1; k++) { I[q++] = ring[from]; I[q++] = ring[(from + k) % n]; I[q++] = ring[(from + k + 1) % n]; }
    L.n = q;
  };
  // sh: which of the four half squares show (bit = u + 2 w)
  const light = (B, L, st, f, x, y, z, h, sh, v, sk, ci) => {
    const r = (u0, u1, w0, w1) => rect(B, L, st, f, x, y, z, h, u0, u1, w0, w1, v, sk, ci);
    if (sh === 15) r(0, 2, 0, 2);
    else if (sh === 3) r(0, 2, 0, 1); else if (sh === 12) r(0, 2, 1, 2); else if (sh === 5) r(0, 1, 0, 2); else if (sh === 10) r(1, 2, 0, 2);
    else if (sh === 14 || sh === 13 || sh === 7 || sh === 11) rect(B, L, st, f, x, y, z, h, 0, 2, 0, 2, v, sk, ci, sh === 14 ? 0 : sh === 13 ? 2 : sh === 7 ? 4 : 6);
    else for (let k = 0; k < 4; k++) if (sh >> k & 1) r(k & 1, (k & 1) + 1, k >> 1, (k >> 1) + 1);
  };
  // the bit in `sh` of half cell k seen from face f
  const bitOf = (f, k) => { const a = f >> 1; return 1 << ((k >> (a + 1) % 3 & 1) | (k >> (a + 2) % 3 & 1) << 1); };

  // ---- chunk bookkeeping
  const parts = [], marks = new Map();        // marks: set * 16 + bucket -> index counts at the chunk start
  const flush = (y0, y1) => {
    for (let s = 0; s < SETS; s++) {
      const B = sets[s]; if (!B) continue;
      for (const [bk, l] of B.lo) {
        const k = s * 16 + bk, m = marks.get(k) || { lo: 0, hi: 0 }, h = B.hi.get(bk), hn = h ? h.n : 0;
        if (l.n > m.lo || hn > m.hi) parts.push({ set: s, bucket: bk, y0, y1, lo: { start: m.lo, count: l.n - m.lo }, hi: { start: m.hi, count: hn - m.hi } });
        marks.set(k, { lo: l.n, hi: hn });
      }
    }
  };
  const STEP = [1, -1, PWD, -PWD, PW, -PW];
  // half cells of a cell that touch its face f, and those of the neighbour across that touch it
  const mine = new Uint8Array(6), theirs = new Uint8Array(6);
  for (let f = 0; f < 6; f++) for (let k = 0; k < 8; k++) { if ((k >> (f >> 1) & 1) === ((f & 1) ^ 1)) mine[f] |= 1 << k; else theirs[f] |= 1 << k; }

  // ---- posts, bars, panes and spikes
  const R = 0.1875, EXT = SINK_MAX + 0.02;
  const RING = [[1, 0], [0.74, 0.74], [0, 1], [-0.74, 0.74], [-1, 0], [-0.74, -0.74], [0, -1], [0.74, -0.74]];
  const o = [0, 0, 0], n = [0, 0, 0], DX = [1, -1, 0, 0, 0, 0], DY = [0, 0, 1, -1, 0, 0], DZ = [0, 0, 0, 0, 1, -1];
  // what is beyond the cell on a side: 1 solid (push the end into it), 2 a thin part going on, 0 air or half covered
  const beyond = (x, y, z, p, f) => {
    if ((M[p + STEP[f]] & theirs[f]) === theirs[f]) return 1;
    const X = x + DX[f], Y = y + DY[f], Z = z + DZ[f];
    if (Y >= H || Y < 0 || X < 0 || Z < 0 || X >= W || Z >= D) return f === 2 ? 0 : 1;
    const i = X + Z * W + Y * WD, u = voxels[i];
    return u && u !== WATER && shapes[i] >= THIN ? 2 : 0;
  };
  const thin = (x, y, z, p, v, code, sk, st, bk) => {
    const B = getSet(st), L = idx(B, false, bk), G = fine ? idx(B, true, bk) : null, both = G ? [L, G] : [L];
    let r, g, b;
    if (st === SET.CLIFF) { tint(x, z, tin); r = tin[0]; g = tin[1]; b = tin[2]; } else if (st === SET.WALL) r = g = b = 0.8; else { const q = v * 3; r = mat.col[q]; g = mat.col[q + 1]; b = mat.col[q + 2]; }
    const ao = Math.max(0.45, 1 - S[p] / 128 * 0.9), ns = noiseAt(2 * x + 1, 2 * y + 1, 2 * z + 1);
    const add = (px, py, pz, nx, ny, nz, wear, a2) => {
      const l = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
      const id = put(B, x + px, y + py, z + pz, nx * l, ny * l, nz * l, a2 || ao, r, g, b, wear);
      if (B.uv) uvFor(B, sk, x + px, y + py, z + pz);
      return id;
    };
    const tri = (a, b2, c) => { for (const K of both) { K.need(3); K.a[K.n++] = a; K.a[K.n++] = b2; K.a[K.n++] = c; } };
    if (code === SHAPE.POST || code === SHAPE.BAR_X || code === SHAPE.BAR_Z) {
      const ax = code === SHAPE.POST ? 1 : code === SHAPE.BAR_X ? 0 : 2, u = (ax + 1) % 3, w = (ax + 2) % 3;
      const eLo = beyond(x, y, z, p, ax * 2 + 1), eHi = beyond(x, y, z, p, ax * 2);
      const ring = (t, k, tilt) => {
        const first = B.n;
        for (let j = 0; j < 8; j++) {
          o[ax] = t; o[u] = 0.5 + RING[j][0] * R * k; o[w] = 0.5 + RING[j][1] * R * k;
          n[ax] = tilt; n[u] = RING[j][0]; n[w] = RING[j][1];
          add(o[0], o[1], o[2], n[0], n[1], n[2], 0.35);
        }
        return first;
      };
      const tube = (A, C) => {
        for (let j = 0; j < 8; j++) {
          const j2 = (j + 1) & 7, j3 = (j + 2) & 7;
          if (G) quad(G, A + j, A + j2, C + j2, C + j, false);
          if (!(j & 1)) quad(L, A + j, A + j3, C + j3, C + j, false);
        }
      };
      const a = ring(eLo === 1 ? -EXT : 0, eLo ? 0.95 : 0.7, eLo ? 0 : -0.9), m1 = ring(0.5, 0.9 + 0.1 * ns, 0), c = ring(eHi === 1 ? 1 + EXT : 1, eHi ? 0.95 : 0.7, eHi ? 0 : 0.9);
      tube(a, m1); tube(m1, c);
      if (G) { const keep = both.shift(); if (!eLo) for (let j = 1; j < 7; j++) tri(a, a + j + 1, a + j); if (!eHi) for (let j = 1; j < 7; j++) tri(c, c + j, c + j + 1); both.unshift(keep); }
      if (!eLo) quad(L, a, a + 6, a + 4, a + 2, false); if (!eHi) quad(L, c, c + 2, c + 4, c + 6, false);
    } else if (code === SHAPE.PANE_X || code === SHAPE.PANE_Z) {
      const ax = code === SHAPE.PANE_X ? 0 : 2, u = (ax + 1) % 3, w = (ax + 2) % 3;   // ax = the thin axis
      const e = [beyond(x, y, z, p, u * 2 + 1), beyond(x, y, z, p, u * 2), beyond(x, y, z, p, w * 2 + 1), beyond(x, y, z, p, w * 2)], i0 = B.n;
      for (let s = 0; s < 2; s++) for (let j = 0; j < 4; j++) {
        const cu = j === 1 || j === 2 ? 1 : 0, cw = j >= 2 ? 1 : 0, eu = e[cu], ew = e[2 + cw], sg = s ? 1 : -1;
        o[ax] = 0.5 + sg * (R - (eu && ew ? 0.02 : 0.055));
        o[u] = cu ? (eu === 1 ? 1 + EXT : eu ? 1 : 0.95) : (eu === 1 ? -EXT : eu ? 0 : 0.05);
        // a corner pushed both ways needs solid behind the corner too
        const both2 = eu === 1 && ew === 1 && (M[p + STEP[u * 2 + (cu ? 0 : 1)] + STEP[w * 2 + (cw ? 0 : 1)]] !== 255);
        o[w] = cw ? (ew === 1 && !both2 ? 1 + EXT : ew ? 1 : 0.95) : (ew === 1 && !both2 ? -EXT : ew ? 0 : 0.05);
        n[ax] = sg; n[u] = eu ? 0 : (cu ? 0.8 : -0.8); n[w] = ew ? 0 : (cw ? 0.8 : -0.8);
        add(o[0], o[1], o[2], n[0], n[1], n[2], eu && ew ? 0.1 : 0.8);
      }
      for (const K of both) {
        quad(K, i0 + 4, i0 + 5, i0 + 6, i0 + 7, false); quad(K, i0, i0 + 3, i0 + 2, i0 + 1, false);
        if (!e[0]) quad(K, i0, i0 + 4, i0 + 7, i0 + 3, false);
        if (!e[1]) quad(K, i0 + 1, i0 + 2, i0 + 6, i0 + 5, false);
        if (!e[2]) quad(K, i0, i0 + 1, i0 + 5, i0 + 4, false);
        if (!e[3]) quad(K, i0 + 3, i0 + 7, i0 + 6, i0 + 2, false);
      }
    } else {                                 // spikes: a cone inside the two-tier taper
      const up = code === SHAPE.SPIKE_UP, base = beyond(x, y, z, p, up ? 3 : 2), tipF = beyond(x, y, z, p, up ? 2 : 3), sides = 6, sg = up ? 1 : -1;
      const yb = up ? (base === 1 ? -EXT : 0) : base === 1 ? 1 + EXT : 1, yt = up ? (tipF === 1 ? 1 + EXT : 1) : tipF === 1 ? -EXT : 0;
      const jx = (ns - 0.5) * 0.16, jz = (noiseAt(2 * x + 7, 2 * y, 2 * z + 3) - 0.5) * 0.16, rt = tipF ? 0.13 : 0.02, turn = ns * 6.28, i0 = B.n;
      const rb = base === 2 ? 0.2 : 0.372;     // below a post the icicle simply goes on
      for (let j = 0; j < sides; j++) {
        const t = turn + j * Math.PI * 2 / sides, c = Math.cos(t), s = Math.sin(t);
        add(0.5 + c * rb, yb, 0.5 + s * rb, c, 0.35 * sg, s, 0.2);
        add(0.5 + c * rt + jx, yt, 0.5 + s * rt + jz, c, 0.5 * sg, s, 1, Math.min(1, ao + 0.25));
      }
      for (let j = 0; j < sides; j++) {
        const a = i0 + j * 2, a2 = i0 + ((j + 1) % sides) * 2;
        for (const K of both) { if (up) quad(K, a, a + 1, a2 + 1, a2, false); else quad(K, a, a2, a2 + 1, a + 1, false); }
      }
      if (!base) { const c = add(0.5, yb, 0.5, 0, -sg, 0, 0); for (let j = 0; j < sides; j++) { const a = i0 + j * 2, a2 = i0 + ((j + 1) % sides) * 2; if (up) tri(c, a, a2); else tri(c, a2, a); } }
    }
    faces += 4;
  };

  // ---- the walk
  for (let y = 0; y < H; y++) {
    if (y && y % chunk === 0) flush(y - chunk, y);
    for (let z = 0; z < D; z++) for (let x = 0, i = z * W + y * WD, p = 1 + (z + 1) * PW + (y + 1) * PWD; x < W; x++, i++, p++) {
      const v = voxels[i];
      if (v === 0 || v === WATER) continue;
      const m = M[p], code = shapes ? shapes[i] : 0;
      if (m === 255 && M[p + 1] === 255 && M[p - 1] === 255 && M[p + PW] === 255 && M[p - PW] === 255 && M[p + PWD] === 255 && M[p - PWD] === 255) continue;
      const sk = skin ? skin[i] : 0, skinned = sk >= 1 && sk <= 5;
      const st0 = bid && bid[i] ? SET.BALLOON : skinned ? (sk === 1 ? SET.CLIFF : SET.WALL) : mat.set[v], bk = skinned || (bid && bid[i]) ? 0 : mat.bucket[v];
      if (code >= THIN) { thin(x, y, z, p, v, code, sk, st0, bk); continue; }
      for (let f = 0; f < 6; f++) {
        const nm = M[p + STEP[f]], a = f >> 1, st = sk === 1 && f === 2 ? SET.FLOOR : st0;
        if (m === 255) {
          if ((nm & theirs[f]) === theirs[f] || (y === 0 && f === 2)) continue;       // the floor top is its own mesh
          const B = getSet(st), L = idx(B, false, bk), G = fine ? idx(B, true, bk) : null; let sh = 0;
          faces++;
          for (let k = 0; k < 8; k++) if ((mine[f] >> k & 1) && !(nm >> (k ^ (1 << a)) & 1)) { sh |= bitOf(f, k); if (G) face(B, G, st, f, 2 * x + (k & 1), 2 * y + (k >> 1 & 1), 2 * z + (k >> 2), 1, v, sk, i); }
          light(B, L, st, f, x, y, z, f & 1 ? 0 : 2, sh, v, sk, i);
        } else {
          let B = null, G = null, L = null, out = 0, cut = 0;      // on the side of the cell, and on the cut through its middle
          for (let k = 0; k < 8; k++) {
            const side = mine[f] >> k & 1;
            if (!(m >> k & 1) || (side ? nm >> (k ^ (1 << a)) & 1 : m >> (k ^ (1 << a)) & 1)) continue;
            if (!B) { B = getSet(st); L = idx(B, false, bk); G = fine ? idx(B, true, bk) : null; faces++; }
            if (side) out |= bitOf(f, k); else cut |= bitOf(f, k);
            if (G) face(B, G, st, f, 2 * x + (k & 1), 2 * y + (k >> 1 & 1), 2 * z + (k >> 2), 1, v, sk, i);
          }
          if (out) light(B, L, st, f, x, y, z, f & 1 ? 0 : 2, out, v, sk, i);
          if (cut) light(B, L, st, f, x, y, z, 1, cut, v, sk, i);
        }
      }
    }
  }
  flush(Math.floor((H - 1) / chunk) * chunk, H);

  // index lists per (set, bucket) are joined so a set has one lo and one hi index buffer
  const index = sets.map((B, s) => {
    if (!B) return null;
    const join = (m, key) => {
      let c = 0; const at = new Map();
      for (const [bk, g] of m) { at.set(bk, c); c += g.n; }
      const a = new Uint32Array(c);
      for (const [bk, g] of m) a.set(g.a.subarray(0, g.n), at.get(bk));
      for (const q of parts) if (q.set === s && q[key].count) q[key].start += at.get(q.bucket);
      return a;
    };
    return { lo: join(B.lo, 'lo'), hi: join(B.hi, 'hi') };
  });
  // light chunks: what faces the ground goes to the end of the range, so it can be left out where nobody can see it
  for (const q of parts) q.lo.down = sinkDown(sets[q.set].pos.a, index[q.set].lo, q.lo.start, q.lo.count);
  return {
    sets: sets.map((B) => B && { pos: B.pos.done(), nrm: B.nrm.done(), col: B.col.done(), uv: B.uv ? B.uv.done() : null, ext: B.ext && B.ext.done(), col2: B.col2 && B.col2.done() }),
    index, parts, stats: { faces, verts: sets.reduce((c, B) => c + (B ? B.n : 0), 0) },
  };
}
