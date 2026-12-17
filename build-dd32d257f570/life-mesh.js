// Shapes of the creatures in src/fx-life.js (docs/DEPTH.md section 36, "Life"). Built in code, no files to load.
// Every shape faces +z, up is +y, and is about 1 long or has a half span of 1. Attributes:
//   position, normal
//   aM  x: which part (0 body, 1 wing or fin, 2 tail or tentacle)   y: ink, 1 on an edge that gets a drawn outline
//       z: 0..1 along the part (pattern)                           w: 0..1 across the part (pattern)
// Fish rings and the manta's outline are adapted from Shader Skills worlds/dive/source/src/world.js (meshFish,
// meshManta; gokayfem, MIT), with far fewer faces. See docs/CREDITS.md.
import * as THREE from 'three';

const TAU = Math.PI * 2;
class Shape {
  constructor() { this.p = []; this.m = []; this.i = []; }
  v(x, y, z, part = 0, ink = 0, a = 0, b = 0) { this.p.push(x, y, z); this.m.push(part, ink, a, b); return this.p.length / 3 - 1; }
  tri(a, b, c) { this.i.push(a, b, c); }
  quad(a, b, c, d) { this.i.push(a, b, c, a, c, d); }
  /** Closed rings along z: [z, half width, half height, y]. */
  body(rings, n, part = 0) {
    const R = rings.map(([z, w, h, y = 0], k) => Array.from({ length: n }, (_, j) => { const a = (j / n) * TAU; return this.v(Math.cos(a) * w, y + Math.sin(a) * h, z, part, 0, k / (rings.length - 1), 0.5 + 0.5 * Math.sin(a)); }));
    for (let k = 0; k + 1 < R.length; k++) for (let j = 0; j < n; j++) { const q = (j + 1) % n; this.quad(R[k][j], R[k + 1][j], R[k + 1][q], R[k][q]); }
    return R;
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('aM', new THREE.Float32BufferAttribute(this.m, 4));
    g.setIndex(this.i); g.computeVertexNormals();
    return g;
  }
}

function fish() {
  const s = new Shape();
  s.body([[0.5, 0.012, 0.015], [0.4, 0.05, 0.09], [0.2, 0.085, 0.165], [-0.05, 0.075, 0.16], [-0.25, 0.035, 0.08], [-0.36, 0.014, 0.04]], 7);
  for (const k of [1, -1]) {                                                     // tail, two lobes
    const a = s.v(0, 0.012 * k, -0.33, 2, 0, 0), b = s.v(0, 0.235 * k, -0.6, 2, 1, 1), c = s.v(0, 0.03 * k, -0.48, 2, 1, 1);
    s.tri(a, b, c);
  }
  const d0 = s.v(0, 0.14, 0.22, 1, 0, 0), d1 = s.v(0, 0.28, 0.02, 1, 1, 1), d2 = s.v(0, 0.2, -0.18, 1, 1, 1), d3 = s.v(0, 0.1, -0.2, 1, 0, 0);
  s.quad(d0, d1, d2, d3);
  const v0 = s.v(0, -0.13, 0.08, 1, 0, 0), v1 = s.v(0, -0.25, -0.1, 1, 1, 1), v2 = s.v(0, -0.1, -0.12, 1, 0, 0);
  s.tri(v0, v1, v2);
  for (const k of [1, -1]) { const a = s.v(0.07 * k, -0.03, 0.2, 1, 0, 0), b = s.v(0.2 * k, -0.1, 0.04, 1, 1, 1), c = s.v(0.075 * k, -0.05, 0.08, 1, 0, 0); s.tri(a, b, c); }
  return s.geometry();
}

function manta() {
  const s = new Shape(), NU = 20, M = 8, rings = [], g = (x, w) => Math.exp(-((x / w) ** 2));
  for (let j = 0; j <= NU; j++) {
    const u = (j / NU) * 2 - 1, au = Math.abs(u);
    let zl = 0.52 - 0.74 * au ** 1.35 + 0.07 * g(au - 0.13, 0.05) - 0.08 * au ** 5;
    const zt = -0.48 + 0.3 * au ** 0.8 - 0.08 * au ** 5;
    zl = Math.max(zl, zt + 0.004);
    const th = 0.08 * (1 - au) ** 1.15 + 0.004 + 0.12 * g(u, 0.2), r = [];
    for (let k = 0; k < M; k++) { const a = (k / M) * TAU, f = 0.5 + 0.5 * Math.cos(a); r.push(s.v(u, th * Math.sin(a) * (0.62 + 0.38 * Math.cos(a)), zt + (zl - zt) * f, au < 0.16 ? 0 : 1, k % 4 === 0 ? 0.8 : 0, au, f)); }
    rings.push(r);
  }
  for (let j = 0; j < NU; j++) for (let k = 0; k < M; k++) { const q = (k + 1) % M; s.quad(rings[j][k], rings[j + 1][k], rings[j + 1][q], rings[j][q]); }
  const tail = []; for (let i = 0; i <= 6; i++) tail.push([-0.42 - i * 0.24, 0.022 * (1 - i / 7), 0.022 * (1 - i / 7)]);
  s.body(tail, 3, 2);
  for (const k of [1, -1]) {                                                     // the two horns at the mouth
    const a = s.v(0.1 * k, -0.02, 0.46, 0, 0, 0), b = s.v(0.17 * k, -0.02, 0.45, 0, 0, 0), c = s.v(0.13 * k, -0.1, 0.72, 0, 1, 1);
    s.tri(a, b, c);
  }
  return s.geometry();
}

function jelly() {
  const s = new Shape(), N = 12, prof = [[0.02, 0.5], [0.24, 0.46], [0.4, 0.32], [0.47, 0.12], [0.44, -0.06], [0.36, -0.02]], R = [];
  prof.forEach(([r, z], k) => R.push(Array.from({ length: N }, (_, j) => { const a = (j / N) * TAU, w = k === 4 ? 1 + 0.07 * Math.cos(a * 6) : 1; return s.v(Math.cos(a) * r * w, Math.sin(a) * r * w, z, 0, k === 4 ? 1 : 0, k / 5, j / N); })));
  for (let k = 0; k + 1 < R.length; k++) for (let j = 0; j < N; j++) { const q = (j + 1) % N; s.quad(R[k][j], R[k + 1][j], R[k + 1][q], R[k][q]); }
  for (let t = 0; t < 7; t++) {                                                  // tentacles: five thin ones round the rim, two frilled arms
    const arm = t > 4, a = arm ? t * 2.2 : (t / 5) * TAU + 0.3, r = arm ? 0.08 : 0.34, w = arm ? 0.07 : 0.018, len = arm ? 1.0 : 1.5 + 0.35 * Math.sin(t * 2.4), n = 6;
    let prev = null;
    for (let k = 0; k <= n; k++) {
      const f = k / n, ww = w * (1 - f * 0.75) * (arm ? 1 + 0.5 * Math.sin(k * 2.4) : 1), cx = Math.cos(a) * r, cy = Math.sin(a) * r, tx = -Math.sin(a) * ww, ty = Math.cos(a) * ww;
      const cur = [s.v(cx + tx, cy + ty, -f * len, 2, 0, f, 0), s.v(cx - tx, cy - ty, -f * len, 2, 0, f, 1)];
      if (prev) s.quad(prev[0], prev[1], cur[1], cur[0]);
      prev = cur;
    }
  }
  return s.geometry();
}

// A pair of wings: lead and trail give z at every step of the half span.
function wings(s, steps, lead, trail, y = 0.02) {
  for (const k of [1, -1]) {
    let prev = null;
    steps.forEach((u, j) => {
      const last = j === steps.length - 1, mid = (lead[j] + trail[j]) / 2;
      const cur = [s.v(u * k, y, lead[j], 1, last ? 1 : 0.55, u, 0), s.v(u * k, y + 0.03 * (1 - u), mid, 1, last ? 1 : 0, u, 0.5), s.v(u * k, y, trail[j], 1, 1, u, 1)];
      if (prev) for (let q = 0; q < 2; q++) k > 0 ? s.quad(prev[q], cur[q], cur[q + 1], prev[q + 1]) : s.quad(prev[q], prev[q + 1], cur[q + 1], cur[q]);
      prev = cur;
    });
  }
}
function bird() {
  const s = new Shape();
  s.body([[0.5, 0.01, 0.01], [0.4, 0.045, 0.045, 0.01], [0.32, 0.075, 0.075, 0.015], [0.1, 0.1, 0.1], [-0.16, 0.07, 0.065], [-0.34, 0.02, 0.02]], 7);
  wings(s, [0.06, 0.28, 0.5, 0.74, 1], [0.2, 0.28, 0.27, 0.12, -0.16], [-0.12, -0.1, -0.08, -0.13, -0.2]);
  const a = s.v(0, 0.01, -0.24, 2, 0, 0, 0.5), b = s.v(0.13, 0, -0.56, 2, 1, 1, 1), c = s.v(0, 0, -0.5, 2, 1, 1, 0.5), d = s.v(-0.13, 0, -0.56, 2, 1, 1, 0);
  s.tri(a, b, c); s.tri(a, c, d);
  return s.geometry();
}
function bat() {
  const s = new Shape();
  s.body([[0.34, 0.015, 0.015], [0.26, 0.075, 0.075, 0.02], [0.1, 0.09, 0.09], [-0.12, 0.06, 0.06], [-0.28, 0.012, 0.012]], 7);
  for (const k of [1, -1]) { const a = s.v(0.015 * k, 0.07, 0.25, 0, 0, 0), b = s.v(0.08 * k, 0.06, 0.24, 0, 0, 0), c = s.v(0.075 * k, 0.19, 0.22, 0, 1, 1); s.tri(a, b, c); }
  // the trailing edge swings in and out between the fingers
  wings(s, [0.05, 0.22, 0.38, 0.54, 0.7, 0.86, 1], [0.12, 0.24, 0.3, 0.26, 0.2, 0.06, -0.16], [-0.2, -0.04, -0.24, -0.04, -0.24, -0.08, -0.24]);
  return s.geometry();
}
function butterfly() {
  const s = new Shape();
  s.body([[0.34, 0.015, 0.015], [0.2, 0.045, 0.045], [-0.1, 0.035, 0.035], [-0.42, 0.012, 0.012]], 5);
  const fan = (k, pts, hub, hind) => {
    const h = s.v(hub[0] * k, 0.01, hub[1], 1, 0, 0, hind), mid = s.v(((pts[1][0] + pts[2][0]) / 2) * 0.62 * k, 0.01, hub[1] + (((pts[1][1] + pts[2][1]) / 2) - hub[1]) * 0.62, 1, 0, 0.62, hind);
    const R = pts.map(([x, z]) => s.v(x * k, 0.01, z, 1, 1, 1, hind));
    const T = (a, b, c) => (k > 0 ? s.tri(a, b, c) : s.tri(a, c, b));
    T(h, R[0], mid); for (let j = 0; j + 1 < R.length; j++) T(mid, R[j], R[j + 1]); T(h, mid, R[R.length - 1]);
  };
  for (const k of [1, -1]) {
    fan(k, [[0.42, 0.62], [0.86, 0.72], [1, 0.46], [0.86, 0.12], [0.5, 0.0]], [0.03, 0.14], 0);
    fan(k, [[0.5, 0.0], [0.78, -0.16], [0.74, -0.46], [0.46, -0.68], [0.2, -0.5]], [0.03, 0.0], 1);
  }
  return s.geometry();
}
// A long ribbon of a body. x and y are offsets from the spine; z runs 0 (nose) .. -1 (tail) and is laid along the path.
function eel() {
  const s = new Shape(), n = 26, rings = [];
  for (let i = 0; i <= n; i++) { const f = i / n, w = 0.5 * Math.min(1, 0.25 + f * 9) * (1 - f ** 3 * 0.95); rings.push([-f, w * 0.62, w]); }
  s.body(rings, 6);
  let prev = null;
  for (let i = 1; i <= n; i++) {                                                 // one long fin on the back
    const f = i / n, w = 0.5 * Math.min(1, 0.25 + f * 9) * (1 - f ** 3 * 0.95), h = w + 0.5 * Math.sin(Math.min(1, f * 4) * 1.57) * (1 - f * 0.55);
    const cur = [s.v(0, w * 0.9, -f, 1, 0, f, 0), s.v(0, h, -f - 0.012, 1, 1, f, 1)];
    if (prev) s.quad(prev[0], prev[1], cur[1], cur[0]);
    prev = cur;
  }
  return s.geometry();
}

// A small dragon, the drake. Like the eel its spine is laid along the path (z 0 at the nose, -1 at the tail's root of the
// spade), so it bends through every turn; x and y are in body lengths too. Parts: 0 the body (scaled, aM.z its z, aM.w the
// way round a ring: 0 under the belly, 0.5 along the back), 1 the wings (aM.z out along a finger 0..1, aM.w which gap
// between fingers, < 0 a bone), 2 horns, spines and the spade at the tail (aM.z 0 at the root, 1 at the point).
const DRAKE = [                                                                  // [z, half width, half height, y]
  [0.004, 0.003, 0.003, 0.021], [-0.006, 0.011, 0.008, 0.021], [-0.022, 0.016, 0.011, 0.023], [-0.042, 0.02, 0.015, 0.026],
  [-0.062, 0.026, 0.02, 0.03], [-0.08, 0.029, 0.024, 0.031], [-0.096, 0.024, 0.023, 0.032], [-0.112, 0.018, 0.019, 0.031],
  [-0.14, 0.02, 0.021, 0.026], [-0.175, 0.025, 0.026, 0.017], [-0.21, 0.036, 0.036, 0.006], [-0.25, 0.053, 0.05, 0.0],
  [-0.3, 0.068, 0.062, -0.004], [-0.36, 0.074, 0.066, -0.008], [-0.42, 0.066, 0.06, -0.006], [-0.47, 0.051, 0.047, -0.002],
  [-0.53, 0.035, 0.033, 0.0], [-0.6, 0.022, 0.021, 0.0], [-0.68, 0.016, 0.015, 0.0], [-0.76, 0.012, 0.011, 0.0],
  [-0.84, 0.0085, 0.008, 0.0], [-0.91, 0.006, 0.0055, 0.0], [-0.965, 0.0038, 0.0035, 0.0], [-0.99, 0.0015, 0.0015, 0.0],
].map(([z, w, h, y]) => [z, w * (z > -0.115 ? 1.46 : 1.3), h * (z > -0.115 ? 1.46 : 1.3), y]);       // (the head a little bigger)
/** The body ring at z, by straight steps between DRAKE's rings: [half width, half height, y]. */
function drakeAt(z) {
  for (let i = 0; i + 1 < DRAKE.length; i++) {
    const a = DRAKE[i], b = DRAKE[i + 1];
    if (z <= a[0] && z >= b[0]) { const f = (a[0] - z) / (a[0] - b[0]); return [a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, a[3] + (b[3] - a[3]) * f]; }
  }
  return [0.001, 0.001, 0];
}
/** A round tube along points [x, y, z, radius], n sides. */
function tube(s, pts, n, part, w) {
  let prev = null;
  pts.forEach(([x, y, z, r], k) => {
    const q = pts[Math.min(pts.length - 1, k + 1)], p = pts[Math.max(0, k - 1)], d = new THREE.Vector3(q[0] - p[0], q[1] - p[1], q[2] - p[2]).normalize();
    const e1 = new THREE.Vector3(0, 1, 0).cross(d); if (e1.lengthSq() < 1e-6) e1.set(1, 0, 0); e1.normalize();
    const e2 = d.clone().cross(e1);
    const cur = Array.from({ length: n }, (_, j) => { const a = (j / n) * TAU, c = Math.cos(a) * r, si = Math.sin(a) * r; return s.v(x + e1.x * c + e2.x * si, y + e1.y * c + e2.y * si, z + e1.z * c + e2.z * si, part, 0, k / (pts.length - 1), w); });
    if (prev) for (let j = 0; j < n; j++) { const q2 = (j + 1) % n; s.quad(prev[j], prev[q2], cur[q2], cur[j]); }
    prev = cur;
  });
}
function drake() {
  const s = new Shape(), n = 10, R = [];
  for (const [z, w, h, y] of DRAKE) R.push(Array.from({ length: n }, (_, j) => { const a = -Math.PI / 2 + (j / n) * TAU; return s.v(Math.cos(a) * w, y + Math.sin(a) * h * (a > 0 ? 1 : 0.92), z, 0, 0, z, j / n); }));
  for (let k = 0; k + 1 < R.length; k++) for (let j = 0; j < n; j++) { const q = (j + 1) % n; s.quad(R[k][j], R[k + 1][j], R[k + 1][q], R[k][q]); }
  // the jaw: a little lower lip under the snout
  for (const k of [1, -1]) {
    tube(s, [[0.008 * k, 0.009, -0.012, 0.005], [0.018 * k, 0.007, -0.045, 0.008], [0.029 * k, 0.01, -0.075, 0.01], [0.033 * k, 0.017, -0.094, 0.007]], 4, 0, 0.12);
    // horns sweep back from the brow, a second small pair below them
    tube(s, [[0.019 * k, 0.055, -0.068, 0.01], [0.029 * k, 0.068, -0.1, 0.0072], [0.036 * k, 0.074, -0.134, 0.0045], [0.037 * k, 0.07, -0.168, 0.0008]], 5, 2, 0);
    tube(s, [[0.035 * k, 0.036, -0.09, 0.0055], [0.045 * k, 0.036, -0.11, 0.0033], [0.05 * k, 0.032, -0.13, 0.0006]], 4, 2, 0);
    // hind legs folded back under the body, with three toes
    tube(s, [[0.065 * k, -0.03, -0.415, 0.022], [0.09 * k, -0.07, -0.45, 0.017], [0.078 * k, -0.084, -0.51, 0.012], [0.06 * k, -0.08, -0.555, 0.009]], 5, 0, 0.1);
    for (const o of [-0.008, 0, 0.008]) tube(s, [[(0.06 + o) * k, -0.08, -0.553, 0.005], [(0.058 + o * 1.6) * k, -0.084, -0.59, 0.0014]], 3, 2, 0);
  }
  // spines along the back, tallest over the shoulders
  for (let z = -0.115; z > -0.93; z -= z > -0.5 ? 0.028 : 0.036) {
    const [, h, y] = drakeAt(z), top = y + h * 0.97, tall = (0.012 + 0.017 * Math.exp(-(((z + 0.3) / 0.16) ** 2))) * (z < -0.5 ? 1 - (-0.5 - z) * 0.9 : 1), len = 0.011 + tall * 0.35;
    const a = s.v(0, top - 0.002, z + len, 2, 0, 0, 0), b = s.v(0, top + tall, z - len * 0.9, 2, 0, 1, 0), c = s.v(0, top - 0.002, z - len, 2, 0, 0, 0);
    s.tri(a, b, c);
  }
  // the spade at the tip of the tail, flat, a little like a leaf
  {
    const y = 0.0, C = s.v(0, y, -0.975, 2, 0, 0.5, 0), P = [[0, -0.928], [0.022, -0.95], [0.04, -0.978], [0.03, -1.0], [0, -1.045], [-0.03, -1.0], [-0.04, -0.978], [-0.022, -0.95]].map(([x, z], i) => s.v(x, y, z, 2, i === 0 ? 0 : 0.75, 1, 0.5));
    for (let i = 0; i < P.length; i++) s.tri(C, P[i], P[(i + 1) % P.length]);
  }
  // wings of skin between long fingers: arm from the shoulder to the wrist, four fingers fan out from there, the trailing
  // edge sweeps in between every two of them (the scallops)
  const S = [0.06, 0.07, -0.265], E = [0.18, 0.09, -0.232], Wr = [0.3, 0.09, -0.268], H = [0.06, 0.04, -0.47];
  const tips = [[0.6, 0.06, -0.36], [0.505, 0.045, -0.475], [0.385, 0.038, -0.55], [0.255, 0.036, -0.57], H];
  const lerp = (a, b, f) => a.map((v, i) => v + (b[i] - v) * f);
  const ray = (j, f) => { const p = lerp(Wr, tips[j], f); p[1] += 0.016 * Math.sin(Math.PI * f) * (j < 4 ? 1 : 0.4); return p; };
  for (const k of [1, -1]) {
    const V = (p, ink, a, b) => s.v(p[0] * k, p[1], p[2], 1, ink, a, b);
    const T = (a, b, c) => (k > 0 ? s.tri(a, b, c) : s.tri(a, c, b));
    const FS = [0, 0.36, 0.7];
    for (let j = 0; j < 4; j++) {
      const row = FS.map((f) => [V(ray(j, f), 0, f, j + 0.02), V(ray(j + 1, f), 0, f, j + 0.98)]);
      T(row[0][0], row[1][0], row[1][1]); T(row[0][0], row[1][1], row[0][1]);
      for (let q = 1; q < FS.length - 1; q++) { T(row[q][0], row[q + 1][0], row[q + 1][1]); T(row[q][0], row[q + 1][1], row[q][1]); }
      const I0 = row[2][0], I1 = row[2][1], A = tips[j], B = tips[j + 1], deep = j === 3 ? 0.16 : 0.24;
      const edge = [0, 1 / 3, 2 / 3, 1].map((u) => { const p = lerp(A, B, u), sc = deep * Math.sin(Math.PI * u); return V(lerp(p, Wr, sc), 0.75, 1 - sc, j + 0.02 + u * 0.96); });
      T(I0, edge[0], edge[1]); T(I0, edge[1], edge[2]); T(I0, edge[2], I1); T(I1, edge[2], edge[3]);
    }
    // the skin between the arm and the body
    const B1 = [0.08, 0.07, -0.37], poly = [S, E, Wr, ray(4, 0.36), ray(4, 0.7), H, B1], C = poly.reduce((a, p) => a.map((v, i) => v + p[i] / poly.length), [0, 0, 0]);
    const c0 = V(C, 0, 0.3, 4.5), pv = poly.map((p, i) => V(p, 0, i === 0 || i > 4 ? 0.1 : 0.25, i < 3 ? 4.98 : 4.02));
    for (let i = 0; i + 1 < pv.length; i++) T(c0, pv[i], pv[i + 1]);
    T(c0, pv[pv.length - 1], pv[0]);
    // the bones: arm and fingers, and a claw at the wrist
    const bone = (pts) => { const st = s.p.length / 3; tube(s, pts, 4, 1, -1); for (let i = st; i < s.p.length / 3; i++) { s.p[i * 3] *= k; } if (k < 0) for (let i = s.i.length - (pts.length - 1) * 24; i < s.i.length; i += 3) { const t = s.i[i + 1]; s.i[i + 1] = s.i[i + 2]; s.i[i + 2] = t; } };
    bone([[...S, 0.012], [...E, 0.009], [...Wr, 0.008]]);
    for (let j = 0; j < 4; j++) bone([[...ray(j, 0), 0.006], [...ray(j, 0.5), 0.0045], [...ray(j, 1), 0.0015]]);
    bone([[...Wr, 0.006], [Wr[0] + 0.006, Wr[1] + 0.012, Wr[2] + 0.03, 0.0005]]);
  }
  return s.geometry();
}
// A firefly or a mote of light: one square that always faces the eye (see fx-life.js).
function firefly() {
  const s = new Shape(), a = s.v(-1, -1, 0), b = s.v(1, -1, 0), c = s.v(1, 1, 0), d = s.v(-1, 1, 0);
  s.quad(a, b, c, d);
  return s.geometry();
}

const MAKE = { fish, manta, jelly, bird, bat, butterfly, eel, drake, firefly }, made = new Map();
/** The shape of a species, made once and shared by every stage. */
export function lifeShape(name) { if (!made.has(name)) made.set(name, MAKE[name]()); return made.get(name); }
