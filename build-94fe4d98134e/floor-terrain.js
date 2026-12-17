// The landing scene as one smooth sculpted ground (docs/DEPTH.md section 36). Pure CPU: turns the stepped columns of
// floor-skinned terrain (skin 1) into a height field, and that into one mesh with shade baked per vertex.
// Nothing here touches collisions: the engine still walks on level.voxels / level.shapes.
import * as THREE from 'three';
import { shapeBoxes } from './shapes.js';
import { buildModel, rotateModel, rotatedSize, modelInfo } from './models.js';
import { WATER, TUN_HALF, clamp } from './build-util.js';
import { SEAT, sculptSampler, triangulate, gridFor } from './floor-sculpt.js';

const isFloorSkin = (level) => level.skin && level.skin.length === level.voxels.length;

/** Voxels without the floor-skinned terrain: what the block mesher should draw (the ground mesh draws the rest). */
export function withoutGround(level) {
  const { voxels } = level;
  if (!isFloorSkin(level)) return voxels;
  const top = groundTop(level), n = Math.min(voxels.length, level.W * level.D * (top + 1)), out = voxels.slice();
  for (let i = 0; i < n; i++) if (level.skin[i] === 1 && out[i] !== WATER) out[i] = 0;
  return out;
}
function groundTop(level) {
  const { skin, W, D } = level;
  let i = skin.length - 1; while (i >= 0 && skin[i] !== 1) i--;
  return i < 0 ? 0 : Math.floor(i / (W * D));
}

/** Collision height per HALF cell (2W x 2D), in blocks: exactly what the player stands on (1 = the floor plane). */
export function collisionField(level) {
  const { W, D, voxels, shapes } = level, WD = W * D, C = new Float32Array(WD * 4).fill(1);
  if (!isFloorSkin(level)) return C;
  const hasShapes = shapes && shapes.length === voxels.length, top = groundTop(level);
  for (let y = 1; y <= top; y++) for (let i = 0; i < WD; i++) {
    const k = i + y * WD, v = voxels[k];
    if (level.skin[k] !== 1 || !v || v === WATER) continue;
    const x = i % W, z = (i / W) | 0, boxes = hasShapes && shapes[k] ? shapeBoxes(shapes[k]) : null;
    for (let q = 0; q < 4; q++) {
      const hx = q & 1, hz = q >> 1;
      let t = boxes ? 0 : 1;
      if (boxes) for (const b of boxes) if (hx * 0.5 + 0.25 > b[0] && hx * 0.5 + 0.25 < b[3] && hz * 0.5 + 0.25 > b[2] && hz * 0.5 + 0.25 < b[5]) t = Math.max(t, b[4]);
      const j = x * 2 + hx + (z * 2 + hz) * W * 2;
      if (t > 0 && y + t > C[j]) C[j] = y + t;
    }
  }
  return C;
}

// ---- small noise for the CPU side
const h2 = (x, y) => { let n = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
function vnoise(x, y) {
  const i = Math.floor(x), j = Math.floor(y); let f = x - i, g = y - j; f = f * f * (3 - 2 * f); g = g * g * (3 - 2 * g);
  return (h2(i, j) * (1 - f) + h2(i + 1, j) * f) * (1 - g) + (h2(i, j + 1) * (1 - f) + h2(i + 1, j + 1) * f) * g;
}
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
function boxBlur(a, n, m, r, tmp) {
  const k = 1 / (2 * r + 1);
  for (let y = 0; y < m; y++) {
    const o = y * n; let s = a[o] * r; for (let i = 0; i < r; i++) s += a[o + i];
    for (let x = 0; x < n; x++) { s += a[o + Math.min(n - 1, x + r)]; tmp[o + x] = s * k; s -= a[o + Math.max(0, x - r)]; }
  }
  for (let x = 0; x < n; x++) {
    let s = tmp[x] * r; for (let i = 0; i < r; i++) s += tmp[x + i * n];
    for (let y = 0; y < m; y++) { s += tmp[x + Math.min(m - 1, y + r) * n]; a[x + y * n] = s * k; s -= tmp[x + Math.max(0, y - r) * n]; }
  }
}

const M = 6;             // samples of the height field per block (a multiple of 2)
const OUT = 2;           // the ground runs on this far behind the wall planes, under the carved wall relief

/**
 * The smooth height field. Every half-block level of the terrain is a mask; a blurred mask has a rounded outline, and
 * a soft threshold turns it into a slope (small steps, which you walk up) or a steep worn face (a block and more).
 */
function heightField(level, C, swell, crisp) {
  const { W, D } = level, n = W * M, m = D * M, N = n * m, hw = W * 2, hm = M / 2;
  const H = new Float32Array(N).fill(1), c = new Float32Array(N), levels = new Set();
  for (let z = 0; z < m; z++) for (let x = 0; x < n; x++) { const v = C[((x / hm) | 0) + ((z / hm) | 0) * hw]; c[x + z * n] = v; levels.add(v); }
  const tmp = new Float32Array(N), a = new Float32Array(N);
  // how tall is the step nearby? (max - min within 0.67 block)
  const hi = new Float32Array(C.length), lo = new Float32Array(C.length), hd = D * 2;
  for (let z = 0; z < hd; z++) for (let x = 0; x < hw; x++) {
    let a1 = 0, b1 = 99;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const v = C[clamp(x + i, 0, hw - 1) + clamp(z + j, 0, hd - 1) * hw]; if (v > a1) a1 = v; if (v < b1) b1 = v; }
    hi[x + z * hw] = a1; lo[x + z * hw] = b1;
  }
  const tall = new Float32Array(N);
  for (let z = 0; z < m; z++) for (let x = 0; x < n; x++) { const k = ((x / hm) | 0) + ((z / hm) | 0) * hw; tall[x + z * n] = sstep(0.55, 1.2, hi[k] - lo[k]); }
  boxBlur(tall, n, m, 2, tmp);
  const ls = [...levels].sort((p, q) => p - q);
  let prev = 1; const lo0 = 0.16 + 0.2 * crisp, hi0 = 0.84 - 0.2 * crisp;
  for (const l of ls) {
    if (l <= 1) continue;
    for (let i = 0; i < N; i++) a[i] = c[i] >= l ? 1 : 0;
    boxBlur(a, n, m, 3, tmp); boxBlur(a, n, m, 2, tmp);
    const dh = l - prev; prev = l;
    for (let i = 0; i < N; i++) {
      const v = a[i]; if (v < 0.02) continue;
      const t = tall[i];
      H[i] += dh * (v > 0.98 ? 1 : sstep(lo0 + (0.48 - lo0) * t, hi0 + (0.74 - hi0) * t, v));
    }
  }
  // distance (in samples) to the nearest different height, so the middle of a cell always matches what you stand on
  const e = new Float32Array(N);
  for (let z = 0; z < m; z++) for (let x = 0; x < n; x++) {
    const i = x + z * n; let d = 9;
    if (x) d = c[i - 1] !== c[i] ? 0.5 : Math.min(d, e[i - 1] + 1);
    if (z) d = Math.min(d, c[i - n] !== c[i] ? 0.5 : e[i - n] + 1);
    e[i] = d;
  }
  for (let z = m - 1; z >= 0; z--) for (let x = n - 1; x >= 0; x--) {
    const i = x + z * n; let d = e[i];
    if (x < n - 1) d = Math.min(d, c[i + 1] !== c[i] ? 0.5 : e[i + 1] + 1);
    if (z < m - 1) d = Math.min(d, c[i + n] !== c[i] ? 0.5 : e[i + n] + 1);
    e[i] = d;
  }
  for (let z = 0; z < m; z++) for (let x = 0; x < n; x++) {
    const i = x + z * n, d = e[i] / M, tol = d > 0.5 ? 0.1 : d > 0.34 ? 0.22 : 9;
    H[i] = clamp(H[i], c[i] - tol, c[i] + tol);
  }
  boxBlur(H, n, m, 1, tmp);
  // slow swells, so a wide flat never reads as a sheet
  if (swell) for (let z = 0; z < m; z++) for (let x = 0; x < n; x++) H[x + z * n] += (vnoise(x / M * 0.45 + 3, z / M * 0.45) + 0.5 * vnoise(x / M * 1.1, z / M * 1.1 + 9) - 0.75) * swell * 2;
  return { H, c, tall, n, m };
}

/** The same, read from the sculpted floor: its heights are final, nothing is smoothed or added. */
function sculptField(level, at) {
  const n = level.W * M, m = level.D * M, H = new Float32Array(n * m);
  for (let z = 0; z < m; z++) for (let x = 0; x < n; x++) H[x + z * n] = 1 + at((x + 0.5) / M, (z + 0.5) / M);
  return { H, tall: new Float32Array(n * m), n, m };
}

/** Half-block occupancy of everything that stands on or hangs over the ground (blocks and models), for baked shade. */
function occupancy(level, hy) {
  const { W, D, voxels, shapes, skin } = level, WD = W * D, nx = W * 2, nz = D * 2, O = new Uint8Array(nx * nz * hy);
  const set = (x, y, z) => { if (x >= 0 && z >= 0 && y >= 0 && x < nx && z < nz && y < hy) O[x + z * nx + y * nx * nz] = 1; };
  for (let y = 1; y < Math.min(level.H, hy >> 1); y++) for (let i = 0; i < WD; i++) {
    const k = i + y * WD, v = voxels[k];
    if (!v || v === WATER || (skin && skin[k] === 1) || (shapes && shapes[k] > 10)) continue;
    const x = (i % W) * 2, z = ((i / W) | 0) * 2;
    for (let q = 0; q < 8; q++) set(x + (q & 1), y * 2 + ((q >> 1) & 1), z + (q >> 2));
  }
  const spots = [];
  for (const it of level.models || []) {
    if (!it || !it.at || it.at[1] > hy / 2) continue;
    try {
      const mi = modelInfo(it.model), s = rotatedSize(it.model, it.rot);
      if (mi.anchor === 'floor') spots.push([it.at[0], it.at[2], it.at[0] + s[0], it.at[2] + s[2], it.at[1], Math.max(s[0], s[2]) <= 3.1 ? 1.6 : 0.95]);   // last: how far the ground may rise to meet it where it hangs over an edge
      const b = rotateModel(buildModel(it.model, { variant: it.variant, colors: it.colors, seed: it.seed }), it.rot | 0);
      const step = b.res >= 16 ? 4 : 2, cnt = new Map();
      for (let y = 1; y < b.ny; y += step) for (let z = 1; z < b.nz; z += step) for (let x = 1; x < b.nx; x += step) {
        if (!b.vox[x + z * b.nx + y * b.nx * b.nz]) continue;
        const X = Math.floor((it.at[0] + x / b.res) * 2), Y = Math.floor((it.at[1] + y / b.res) * 2), Z = Math.floor((it.at[2] + z / b.res) * 2);
        if (X < 0 || Z < 0 || Y < 0 || X >= nx || Z >= nz || Y >= hy) continue;
        const k = X + Z * nx + Y * nx * nz; cnt.set(k, (cnt.get(k) || 0) + 1);
      }
      const need = Math.pow(b.res / 2 / step, 3) * 0.3;
      for (const [k, v] of cnt) if (v >= need) O[k] = 1;
    } catch { /* unknown model: no shade from it */ }
  }
  return { O, nx, nz, hy, spots };
}

/** Soft sky shade and sun shade on a coarse grid (R per block): the contact shadows that seat things on the ground. */
function shade(level, F, occ) {
  const { W, D } = level, R = 3, n = W * R, m = D * R, sky = new Float32Array(n * m), sun = new Float32Array(n * m);
  const { O, nx, nz, hy } = occ, dirs = [], S = [];
  for (let i = 0; i < 10; i++) { const a = (i + 0.5) / 10 * Math.PI * 2, el = i & 1 ? 0.45 : 1.05; dirs.push([Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el), i & 1 ? 0.8 : 1.2]); }
  for (const [a, b] of [[0, 0], [0.16, 0.05], [-0.12, 0.13], [0.02, -0.17]]) { const l = Math.hypot(0.35 + a, 1, 0.22 + b); S.push([(0.35 + a) / l, 1 / l, (0.22 + b) / l]); }
  const blocked = (x, y, z) => {
    if (x < 0 || z < 0 || x >= W || z >= D) return 0;
    const Y = (y * 2) | 0; if (Y < hy && O[((x * 2) | 0) + ((z * 2) | 0) * nx + Y * nx * nz]) return 1;
    return F.H[((x * M) | 0) + ((z * M) | 0) * F.n] > y + 0.05 ? 1 : 0;
  };
  for (let z = 0; z < m; z++) for (let x = 0; x < n; x++) {
    const px = (x + 0.5) / R, pz = (z + 0.5) / R, py = F.H[((px * M) | 0) + ((pz * M) | 0) * F.n] + 0.12;
    let s = 0, w = 0;
    for (const d of dirs) { let o = 0; for (let t = 0.35; t < 3.6; t *= 1.55) if (blocked(px + d[0] * t, py + d[1] * t, pz + d[2] * t)) { o = 1 - t / 5; break; } s += o * d[3]; w += d[3]; }
    sky[x + z * n] = 1 - s / w;
    let u = 0;
    for (const d of S) for (let t = 0.4; t < 11; t += t < 3 ? 0.5 : 0.8) if (blocked(px + d[0] * t, py + d[1] * t, pz + d[2] * t)) { u++; break; }
    sun[x + z * n] = 1 - u / S.length;
  }
  const tmp = new Float32Array(n * m); boxBlur(sky, n, m, 1, tmp); boxBlur(sun, n, m, 1, tmp);
  const read = (A, x, z) => {
    const u = clamp(x * R - 0.5, 0, n - 1.001), v = clamp(z * R - 0.5, 0, m - 1.001), i = u | 0, j = v | 0, f = u - i, g = v - j, k = i + j * n;
    return (A[k] * (1 - f) + A[k + 1] * f) * (1 - g) + (A[k + n] * (1 - f) + A[k + n + 1] * f) * g;
  };
  return { sky: (x, z) => read(sky, x, z), sun: (x, z) => read(sun, x, z) };
}


/**
 * The ground mesh. grid: quads per block; sub: extra cuts on steep faces; pool {x0,z0,x1,z1}; exit = game.exit.
 * Attributes: position, normal, aG = (painted relief strength, sky shade, sun shade, how steep the step here is).
 */
export function buildTerrain(level, { grid = 4, sub = 2, pool, exit, swell = 0.05, ledge = 0.1, crisp = 0, coarseToo = false, budget = 0 } = {}) {
  const { W, D } = level, C = collisionField(level), carved = sculptSampler(level), F = carved ? sculptField(level, carved) : heightField(level, C, swell, crisp);
  const occ = occupancy(level, 28), S = shade(level, F, occ);
  const { H, tall, n, m } = F;
  const sample = (A, x, z) => {
    const u = clamp(x * M - 0.5, 0, n - 1.001), v = clamp(z * M - 0.5, 0, m - 1.001), i = u | 0, j = v | 0, f = u - i, g = v - j, k = i + j * n;
    return (A[k] * (1 - f) + A[k + 1] * f) * (1 - g) + (A[k + n] * (1 - f) + A[k + n + 1] * f) * g;
  };
  // cells with a block standing on the ground: the ground there stays exactly at the block's base, all the way round
  const { voxels, skin } = level, WD = W * D, base = new Float32Array(WD);
  const floorSkin = isFloorSkin(level);
  for (let i = 0; i < WD; i++) {
    const x = i % W, z = (i / W) | 0, c = Math.max(C[x * 2 + z * 2 * W * 2], C[x * 2 + 1 + z * 2 * W * 2], C[x * 2 + (z * 2 + 1) * W * 2], C[x * 2 + 1 + (z * 2 + 1) * W * 2]);
    const v = voxels[i + Math.ceil(c - 0.01) * WD];
    if (v && v !== WATER && !(floorSkin && skin[i + Math.ceil(c - 0.01) * WD] === 1)) base[i] = c;
  }
  // model footprints: level ground under the model
  const spotCells = new Map();
  // (on a sculpted floor the small ones stand on the sculpture instead, see seatOn in engine-models.js)
  for (const s of occ.spots) if (!carved || Math.max(s[2] - s[0], s[3] - s[1]) > SEAT) for (let z = Math.floor(s[1]); z <= Math.floor(s[3]); z++) for (let x = Math.floor(s[0]); x <= Math.floor(s[2]); x++) { const k = x + z * 4096; (spotCells.get(k) || spotCells.set(k, []).get(k)).push(s); }
  const doorC = exit ? exit.c : 0;

  const g = grid, s = Math.max(1, sub), FX = (W + OUT * 2) * g * s + 1, FZ = (D + OUT * 2) * g * s + 1, CX = (W + OUT * 2) * g, CZ = (D + OUT * 2) * g;
  const step = 1 / (g * s), ids = new Int32Array(FX * FZ).fill(-1);
  const pos = [], aG = [], idx = [];
  const E = 1e-4, _o = [0, 0, 0, 0];
  const evalAt = (x, z) => {         // -> _o: y, relief strength, steepness
    let y = carved ? 1 + carved(x, z) : sample(H, x, z), amp = 1; const tl = carved ? 0 : sample(tall, x, z);
    if (pool) {
      const d = Math.max(pool.x0 - x, x - pool.x1, pool.z0 - z, z - pool.z1);
      const k = sstep(0, 0.7, d); y = 1 + (y - 1) * k; amp *= k;
    }
    if (exit) {
      const dep = exit.depth(x, z), ac = Math.abs(exit.across(x, z) - doorC);
      const k = Math.max(sstep(-0.35, -1.6, dep), sstep(TUN_HALF + 0.1, TUN_HALF + 0.9, ac)); y = 1 + (y - 1) * k; amp *= k;
    }
    // blocks: raise to the base of every block this point touches
    for (let q = 0; q < 4; q++) {
      const cx = Math.floor(x + (q & 1 ? E : -E)), cz = Math.floor(z + (q & 2 ? E : -E));
      if (cx < 0 || cz < 0 || cx >= W || cz >= D) continue;
      const b = base[cx + cz * W]; if (b) { amp = 0; if (y < b) y = b; }
    }
    const l = spotCells.get(Math.floor(x) + Math.floor(z) * 4096);
    if (l) for (const p of l) {
      const d = Math.max(p[0] - x, x - p[2], p[1] - z, z - p[3]);
      if (d < 0.25 && p[4] - y < p[5] && y - p[4] < 0.75) { const k = sstep(0.25, 0.02, d); y += (p[4] - y) * k; amp *= 1 - k; }
    }
    _o[0] = y; _o[1] = amp; _o[2] = tl;
    return _o;
  };
  if (carved) return sculptMesh(level, { evalAt, S, C, pool, exit, doorC, base, spotCells, carved, budget });
  const vert = (fi, fj) => {
    const k = fi + fj * FX; if (ids[k] >= 0) return ids[k];
    let x = fi * step - OUT, z = fj * step - OUT;
    const cx = clamp(x, 0, W), cz = clamp(z, 0, D), o = evalAt(cx, cz), y = o[0], amp = o[1], tl = o[2];
    // steep faces: push the rock in and out in uneven beds, so the face is not a ramp
    if (tl > 0.3 && amp > 0 && ledge) {
      const gx = sample(H, cx + 0.12, cz) - sample(H, cx - 0.12, cz), gz = sample(H, cx, cz + 0.12) - sample(H, cx, cz - 0.12), l = Math.hypot(gx, gz);
      if (l > 0.25) {
        const bed = vnoise(y * 2.6 + 5, (cx + cz) * 0.35) - 0.5, rock = vnoise(cx * 2.3 + y * 1.3, cz * 2.3 - y * 1.7) - 0.5;
        const k = (bed * 1.3 + rock) * ledge * Math.min(1, l) * amp; x += gx / l * k; z += gz / l * k;
      }
    }
    ids[k] = pos.length / 3;
    pos.push(x, y, z); aG.push(amp, S.sky(cx, cz), S.sun(cx, cz), tl);
    return ids[k];
  };
  // which coarse quads exist, and which are steep enough to be cut finer
  const kind = new Uint8Array(CX * CZ), hs = new Float32Array((CX + 1) * (CZ + 1)).fill(NaN);
  const coarse = (i, j) => { const k = i + j * (CX + 1); return hs[k] === hs[k] ? hs[k] : (hs[k] = evalAt(i / g - OUT, j / g - OUT)[0]); };
  for (let j = 0; j < CZ; j++) for (let i = 0; i < CX; i++) {
    const x0 = i / g - OUT, z0 = j / g - OUT, xm = x0 + 0.5 / g, zm = z0 + 0.5 / g;
    if (pool && xm > pool.x0 && xm < pool.x1 && zm > pool.z0 && zm < pool.z1) continue;
    if (exit && exit.depth(xm, zm) > 0 && Math.abs(exit.across(xm, zm) - doorC) < TUN_HALF) continue;
    let k = 1;
    if (s > 1 && xm > 0 && zm > 0 && xm < W && zm < D) {
      const a = coarse(i, j), b = coarse(i + 1, j), c = coarse(i, j + 1), d = coarse(i + 1, j + 1);
      if (Math.max(a, b, c, d) - Math.min(a, b, c, d) > 0.3) k = 2;
    }
    kind[i + j * CX] = k;
  }
  const fine = (i, j) => i >= 0 && j >= 0 && i < CX && j < CZ && kind[i + j * CX] === 2;
  const tri = (a, b, c) => { if (a !== b && b !== c && a !== c) idx.push(a, b, c); };
  const quad = (a, b, c, d) => {       // a (0,0) b (1,0) c (1,1) d (0,1): split along the flatter diagonal
    const y = (q) => pos[q * 3 + 1];
    if (Math.abs(y(a) - y(c)) <= Math.abs(y(b) - y(d))) { tri(a, c, b); tri(a, d, c); } else { tri(a, d, b); tri(b, d, c); }
  };
  for (let j = 0; j < CZ; j++) for (let i = 0; i < CX; i++) {
    const k = kind[i + j * CX]; if (!k) continue;
    const fi = i * s, fj = j * s;
    if (k === 1) { quad(vert(fi, fj), vert(fi + s, fj), vert(fi + s, fj + s), vert(fi, fj + s)); continue; }
    // beside a plain quad the cut points fold onto the corners: no gaps
    const L = fine(i - 1, j), Rr = fine(i + 1, j), T = fine(i, j - 1), B = fine(i, j + 1), half = s / 2;
    const at = (u, v) => {
      if ((u === 0 && !L) || (u === s && !Rr)) v = v >= half ? s : 0;
      if ((v === 0 && !T) || (v === s && !B)) u = u >= half ? s : 0;
      return vert(fi + u, fj + v);
    };
    for (let v = 0; v < s; v++) for (let u = 0; u < s; u++) quad(at(u, v), at(u + 1, v), at(u + 1, v + 1), at(u, v + 1));
  }
  // the same land in whole blocks, for looking down from high up: these triangles follow after the fine ones
  const fineN = idx.length, b = g * s;
  if (coarseToo) for (let j = 0; j < D + OUT * 2; j++) for (let i = 0; i < W + OUT * 2; i++) {
    const xm = i - OUT + 0.5, zm = j - OUT + 0.5;
    if (pool && xm > pool.x0 && xm < pool.x1 && zm > pool.z0 && zm < pool.z1) continue;
    if (exit && exit.depth(xm, zm) > 0 && Math.abs(exit.across(xm, zm) - doorC) < TUN_HALF) continue;
    quad(vert(i * b, j * b), vert((i + 1) * b, j * b), vert((i + 1) * b, (j + 1) * b), vert(i * b, (j + 1) * b));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aG', new THREE.Float32BufferAttribute(aG, 4));
  geo.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
  if (coarseToo) { const all = geo.index; geo.setIndex(new THREE.BufferAttribute(new Uint32Array(idx.slice(0, fineN)), 1)); geo.computeVertexNormals(); geo.setIndex(all); } else geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return { geo, fineN, C, heightAt: (x, z) => evalAt(clamp(x, 0, W), clamp(z, 0, D))[0] };
}

/**
 * The mesh of a sculpted floor. Away from the pool, the exit, blocks and models the height is the map's and nothing else.
 * The normals point straight up: slopes are in the normal map, which is finer than any mesh. After the fine triangles
 * (`fineN` entries) comes the same land in two triangles per block, for looking down from high up.
 */
function sculptMesh(level, { evalAt, S, C, pool, exit, doorC, base, spotCells, carved, budget }) {
  const { W, D } = level, w = W + OUT * 2, d = D + OUT * 2, R = gridFor(W, budget > 60000), X = w * R + 1, Z = d * R + 1, H = new Float32Array(X * Z), A = new Uint8Array(X * Z).fill(255);
  // blocks whose ground is not simply the map's
  const special = (x, z) => {
    if (pool && x > pool.x0 - 2 && x < pool.x1 + 1 && z > pool.z0 - 2 && z < pool.z1 + 1) return true;
    if (exit) { const dep = exit.depth(x + 0.5, z + 0.5), ac = Math.abs(exit.across(x + 0.5, z + 0.5) - doorC); if (dep > -2.6 && ac < TUN_HALF + 1.6) return true; }
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const a = x + i, b = z + j; if (a >= 0 && b >= 0 && a < W && b < D && (base[a + b * W] || spotCells.has(a + b * 4096))) return true; }
    return false;
  };
  for (let bz = 0; bz < d; bz++) for (let bx = 0; bx < w; bx++) {
    const own = special(bx - OUT, bz - OUT), z1 = bz === d - 1 ? R : R - 1, x1 = bx === w - 1 ? R : R - 1;
    for (let j = 0; j <= z1; j++) { const gz = bz * R + j, z = clamp(gz / R - OUT, 0, D); for (let i = 0; i <= x1; i++) {
      const gx = bx * R + i, x = clamp(gx / R - OUT, 0, W), k = gx + gz * X;
      if (own) { const o = evalAt(x, z); H[k] = o[0]; A[k] = o[1] * 255; } else H[k] = 1 + carved(x, z);
    } }
  }
  const keep = (bx, bz) => {
    const x = bx - OUT + 0.5, z = bz - OUT + 0.5;
    if (pool && x > pool.x0 && x < pool.x1 && z > pool.z0 && z < pool.z1) return false;
    return !(exit && exit.depth(x, z) > 0 && Math.abs(exit.across(x, z) - doorC) < TUN_HALF);
  };
  const { index: T } = triangulate(w, d, R, H, keep, budget), ids = new Int32Array(X * Z).fill(-1), seen = []; const idx = [];
  const vert = (k) => { if (ids[k] < 0) { ids[k] = seen.length; seen.push(k); } return ids[k]; };
  for (let i = 0; i < T.length; i++) idx.push(vert(T[i]));
  const fineN = idx.length;
  for (let z = 0; z < d; z++) for (let x = 0; x < w; x++) if (keep(x, z)) { const a = x * R + z * R * X, b = a + R, c = a + R * X, e = c + R; idx.push(vert(a), vert(e), vert(b), vert(e), vert(a), vert(c)); }
  const n = seen.length, pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), aG = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) { const k = seen[i], gx = k % X, gz = (k / X) | 0, x = gx / R - OUT, z = gz / R - OUT, cx = clamp(x, 0, W), cz = clamp(z, 0, D);
    pos[i * 3] = x; pos[i * 3 + 1] = H[k]; pos[i * 3 + 2] = z; nor[i * 3 + 1] = 1;
    aG[i * 4] = A[k] / 255; aG[i * 4 + 1] = S.sky(cx, cz); aG[i * 4 + 2] = S.sun(cx, cz); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); geo.setAttribute('aG', new THREE.BufferAttribute(aG, 4));
  geo.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1)); geo.computeBoundingSphere();
  return { geo, fineN, C, sculpted: true, heightAt: (x, z) => evalAt(clamp(x, 0, W), clamp(z, 0, D))[0] };
}
