// Sculpted skins for the voxel models (docs/DEPTH.md sections 11 and 36). Pure typed-array code, runs in Node too.
// A model's micro-voxels are 1/16 or 1/8 block, so unlike the level blocks they can be truly smoothed: every lattice
// corner between solid and air is one shared vertex, the net of them is relaxed (Taubin: smooth without shrinking), and
// no vertex moves further than LIMIT blocks from where the voxels put it, nor more than RISE out of them. Silhouettes and colours stay.
//   smooth  living things, snow, cloth: round forms         bevel   built things: flat faces, worn edges
//   facet   ice, rock, crystal: normals snap to a small set of directions, so the form breaks into cut planes
const LIMIT = { smooth: 0.068, facet: 0.062, bevel: 0.04 };       // blocks
const RISE = 0.048;
const PASSES = { smooth: 9, facet: 5, bevel: 3 };
const BUILT = ['machine', 'vehicle', 'structure', 'building', 'furniture', 'figure', 'track', 'sign', 'abstract', 'ruin', 'tool', 'cathedral', 'farm'];
const ALIVE = ['plant', 'creature', 'tree', 'coral'];
/** How a model is carved and how much it shines, from its library tags. */
export function modelStyle(tags = []) {
  const has = (l) => l.some((t) => tags.includes(t));
  const style = has(ALIVE) ? 'smooth' : tags.includes('crystal') || tags.includes('rock') ? 'facet' : has(BUILT) ? 'bevel' : 'smooth';
  const gloss = has(['crystal', 'ice']) ? 0.8 : has(['machine', 'cathedral', 'vehicle', 'light']) ? 0.5 : has(['reef']) ? 0.4 : 0.1;
  return { style, gloss };
}

// 42 directions (icosahedron corners and edge middles), turned off the axes so no facet lines up with the voxels
const DIRS = (() => {
  const p = (1 + Math.sqrt(5)) / 2, v = [], out = [];
  for (const a of [-1, 1]) for (const b of [-p, p]) v.push([0, a, b], [a, b, 0], [b, 0, a]);
  const e = [];
  for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) { const d = Math.hypot(v[i][0] - v[j][0], v[i][1] - v[j][1], v[i][2] - v[j][2]); if (d < 2.1) e.push([v[i][0] + v[j][0], v[i][1] + v[j][1], v[i][2] + v[j][2]]); }
  const c = Math.cos(0.41), s = Math.sin(0.41), c2 = Math.cos(0.27), s2 = Math.sin(0.27);
  for (const q of [...v, ...e]) { const l = Math.hypot(...q), x = q[0] / l, y = q[1] / l, z = q[2] / l, X = c * x - s * z, Z = s * x + c * z; out.push(X, c2 * y - s2 * Z, s2 * y + c2 * Z); }
  return new Float32Array(out);
})();

const FACE = [                                  // corners of each face, counter-clockwise from outside
  [1, 0, 0, [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]]], [-1, 0, 0, [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]]],
  [0, 1, 0, [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]]], [0, -1, 0, [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]]],
  [0, 0, 1, [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]], [0, 0, -1, [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]]],
];

// Palette entries sorted into materials: near in tone and in hue = shades of one thing.
function families(pal, used) {
  const of = [], heads = [];
  for (const v of used) {
    const c = (pal[v] || { c: [1, 0, 1] }).c.map((q) => Math.sqrt(Math.max(0, q))), m = (c[0] + c[1] + c[2]) / 3, l = m || 1, h = c.map((q) => q / l / 3);
    let k = heads.findIndex((e) => Math.abs(e.m - m) < 0.16 && Math.max(...h.map((q, j) => Math.abs(q - e.h[j]))) < 0.07);
    if (k < 0) k = heads.push({ m, h }) - 1;
    of[v] = k;
  }
  return { of, n: heads.length };
}

/**
 * b: a built model { nx, ny, nz, res, vox, palette }; pal: per palette index { c: [r, g, b] linear, glow: bool, k } ;
 * style: 'smooth' | 'facet' | 'bevel'. Returns [lit, glow], each { p, n, c (colour with occlusion), i } in blocks, rot 0.
 */
export function sculptModel(b, pal, style) {
  const { nx, ny, nz, vox } = b, res = b.res || 16, inv = 1 / res, NXZ = nx * nz;
  const at = (x, y, z) => (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz ? 0 : vox[x + z * nx + y * NXZ]);
  const LX = nx + 1, LZ = nz + 1, LN = LX * LZ, id = new Int32Array(LN * (ny + 1)).fill(-1);
  // faces that show: 0 = none, else bits of the six sides
  const side6 = new Uint8Array(vox.length); let nv = 0, nf = 0;
  for (let y = 0, i = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++, i++) if (vox[i]) {
    const m = (x + 1 === nx || !vox[i + 1] ? 1 : 0) | (x === 0 || !vox[i - 1] ? 2 : 0) | (y + 1 === ny || !vox[i + NXZ] ? 4 : 0) | (y === 0 || !vox[i - NXZ] ? 8 : 0) | (z + 1 === nz || !vox[i + nx] ? 16 : 0) | (z === 0 || !vox[i - nx] ? 32 : 0);
    if (m) { side6[i] = m; for (let q = m; q; q &= q - 1) nf++; }
  }
  const Q = new Uint32Array(nf * 4), fset = new Uint8Array(nf), fcol = new vox.constructor(nf), foot = new Uint8Array(nf), lat = [];
  for (let y = 0, i = 0, n = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++, i++) if (side6[i]) {
    const v = vox[i], g = pal[v] && pal[v].glow ? 1 : 0;
    for (let f = 0; f < 6; f++) if (side6[i] >> f & 1) {
      const F = FACE[f][3];
      for (let e = 0; e < 4; e++) {
        const c = F[e], X = x + c[0], Y = y + c[1], Z = z + c[2], k = X + Z * LX + Y * LN;
        if (id[k] < 0) { id[k] = nv++; lat.push(X, Y, Z); }
        Q[n * 4 + e] = id[k];
      }
      fset[n] = g; fcol[n] = v; foot[n++] = y === 0 && f === 3 ? 1 : 0;
    }
  }
  const L = Float32Array.from(lat), P = L.slice(), S = new Float32Array(nv * 3), W = new Float32Array(nv), R = Math.fround;
  for (let q = 0; q < Q.length; q++) W[Q[q]] += 2;         // neighbours of a point, each counted once per face
  // S += the neighbours of every point in the array A
  const gather = (A) => {
    for (let q = 0; q < Q.length; q += 4) {
      const a = Q[q] * 3, b1 = Q[q + 1] * 3, c = Q[q + 2] * 3, d = Q[q + 3] * 3;
      for (let j = 0; j < 3; j++) {
        const pa = A[a + j], pb = A[b1 + j], pc = A[c + j], pd = A[d + j];
        S[a + j] = R(S[a + j] + pb) + pd; S[b1 + j] = R(S[b1 + j] + pa) + pc; S[c + j] = R(S[c + j] + pb) + pd; S[d + j] = R(S[d + j] + pc) + pa;
      }
    }
  };
  // ---- relax: shrink step, then a slightly stronger swell step
  const lim = LIMIT[style] * res;
  const relax = (k) => {
    S.fill(0); gather(P);
    for (let v = 0, o = 0; v < nv; v++) for (let a = 0; a < 3; a++, o++) {
      let q = P[o] + k * (S[o] / W[v] - P[o]); const l = L[o];
      q = q < l - lim ? l - lim : q > l + lim ? l + lim : q;
      P[o] = a === 1 && (l === 0 || l === ny) ? l : q;          // the foot and the top plate stay on their planes
    }
  };
  for (let k = 0; k < PASSES[style]; k++) { relax(0.6); if (style !== 'bevel') relax(-0.4); }
  // ---- lines that step with the voxels (between glowing and plain parts, between two materials, around the foot): relax them along themselves
  const fam = families(pal, new Set(fcol)), FN = Math.max(1, fam.n), side = Int16Array.from(fcol, (v, i) => (fam.of[v] * 2 + fset[i]) * 2 + foot[i]);
  {
    // only an edge between two points that each touch both sides can be a border
    const first = new Int16Array(nv).fill(-1), mixed = new Uint8Array(nv), E = new Map(), line = [];
    for (let q = 0; q < Q.length; q++) { const v = Q[q], d = side[q >> 2]; if (first[v] < 0) first[v] = d; else if (first[v] !== d) mixed[v] = 1; }
    for (let q = 0; q < Q.length; q += 4) for (let e = 0; e < 4; e++) {
      const a = Q[q + e], c = Q[q + (e + 1 & 3)]; if (!mixed[a] || !mixed[c]) continue; const k = a < c ? a * 1e6 + c : c * 1e6 + a, o = E.get(k);
      if (o === undefined) E.set(k, side[q >> 2]); else if (o !== side[q >> 2]) line.push(a, c);
    }
    const lm = lim * 1.3;
    const on = []; for (let v = 0; v < nv; v++) if (mixed[v]) on.push(v);
    for (let k = 0; k < 8; k++) {
      for (const v of on) S[v * 3] = S[v * 3 + 1] = S[v * 3 + 2] = W[v] = 0;
      for (let e = 0; e < line.length; e += 2) { const a = line[e], c = line[e + 1]; for (let j = 0; j < 3; j++) { S[a * 3 + j] += P[c * 3 + j]; S[c * 3 + j] += P[a * 3 + j]; } W[a]++; W[c]++; }
      for (const v of on) if (W[v] > 1) for (let j = 0, o = v * 3; j < 3; j++, o++) {
        if (j === 1 && (L[o] === 0 || L[o] === ny)) continue;
        const q = P[o] + 0.5 * (S[o] / W[v] - P[o]); P[o] = Math.max(L[o] - lm, Math.min(L[o] + lm, q));
      }
    }
  }
  // ---- fairness: a point that left the solid may be at most RISE blocks from its corner of the voxels
  const rise = RISE * res;
  for (let o = 1; o < P.length; o += 3) if (L[o] === 0) P[o] = -0.9 * rise;      // the foot stands a little in the ground, so no gap shows on uneven floors
  for (let o = 0; o < P.length; o += 3) {
    if (at(Math.floor(P[o]), Math.floor(P[o + 1]), Math.floor(P[o + 2]))) continue;
    const m = Math.max(Math.abs(P[o] - L[o]), Math.abs(P[o + 1] - L[o + 1]), Math.abs(P[o + 2] - L[o + 2])), under = L[o + 1] === 0;
    if (under && at(Math.floor(P[o]), 0, Math.floor(P[o + 2]))) continue;
    if (m > rise) for (let j = 0; j < 3; j += under ? 2 : 1) P[o + j] = L[o + j] + (P[o + j] - L[o + j]) * rise / m;
  }
  // ---- normals, area weighted
  const N = new Float32Array(nv * 3);
  for (let q = 0; q < Q.length; q += 4) {
    const a = Q[q] * 3, c = Q[q + 1] * 3, d = Q[q + 2] * 3, e = Q[q + 3] * 3;
    const ux = P[d] - P[a], uy = P[d + 1] - P[a + 1], uz = P[d + 2] - P[a + 2], vx = P[e] - P[c], vy = P[e + 1] - P[c + 1], vz = P[e + 2] - P[c + 2];
    const X = uy * vz - uz * vy, Y = uz * vx - ux * vz, Z = ux * vy - uy * vx;
    for (const o of [a, c, d, e]) { N[o] += X; N[o + 1] += Y; N[o + 2] += Z; }
  }
  const unit = () => { for (let o = 0; o < N.length; o += 3) { const l = 1 / (Math.hypot(N[o], N[o + 1], N[o + 2]) || 1); N[o] *= l; N[o + 1] *= l; N[o + 2] *= l; } };
  unit();
  // round forms: shading still shows the voxel steps after a few passes, so the normals are relaxed as well
  for (let k = style === 'bevel' ? 0 : 3; k > 0; k--) {
    S.set(N);
    gather(N);
    N.set(S); unit();
  }
  const M = N.slice();                          // the round normal, for occlusion
  if (style === 'facet') for (let o = 0; o < N.length; o += 3) {
    let best = -2, bi = 0;
    for (let d = 0; d < DIRS.length; d += 3) { const k = N[o] * DIRS[d] + N[o + 1] * DIRS[d + 1] + N[o + 2] * DIRS[d + 2]; if (k > best) { best = k; bi = d; } }
    for (let j = 0; j < 3; j++) N[o + j] = N[o + j] * 0.06 + DIRS[bi + j] * 0.94;
  }
  if (style === 'facet') unit();
  // ---- occlusion: how much of the space in front of a point is filled
  const AO = new Float32Array(nv), r = res / 8;
  for (let v = 0, o = 0; v < nv; v++, o += 3) {
    let c = 0;
    for (let k = 1; k <= 3; k++) {
      const x = P[o] + M[o] * r * k, y = P[o + 1] + M[o + 1] * r * k, z = P[o + 2] + M[o + 2] * r * k;
      for (let s = 0; s < 4; s++) if (at(Math.floor(x + (s & 1 ? r : -r)), Math.floor(y + (s & 2 ? r : -r) * 0.7), Math.floor(z + (s === 0 || s === 3 ? r : -r)))) c += (4 - k) / 24;
    }
    AO[v] = 1 - 0.62 * Math.min(1, c * 1.25);
  }
  // ---- out: one buffer per set. Shades of one material run together; different materials meet at a crisp line (the vertex is doubled)
  const out = [];
  for (let s = 0; s < 2; s++) {
    const map = new Int32Array(nv * FN).fill(-1); let n = 0, m = 0;
    for (let f = 0; f < nf; f++) if (fset[f] === s) { m++; const w = fam.of[fcol[f]]; for (let e = 0; e < 4; e++) { const v = Q[f * 4 + e] * FN + w; if (map[v] < 0) map[v] = n++; } }
    const p = new Float32Array(n * 3), no = new Float32Array(n * 3), c = new Float32Array(n * 3), cnt = new Float32Array(n), I = new Uint32Array(m * 6);
    let t = 0;
    for (let f = 0; f < nf; f++) if (fset[f] === s) {
      const C = pal[fcol[f]] || { c: [1, 0, 1], k: 1 }, q = [0, 0, 0, 0], w = fam.of[fcol[f]];
      for (let e = 0; e < 4; e++) { const v = q[e] = map[Q[f * 4 + e] * FN + w]; c[v * 3] += C.c[0] * C.k; c[v * 3 + 1] += C.c[1] * C.k; c[v * 3 + 2] += C.c[2] * C.k; cnt[v]++; }
      // split along the shorter diagonal of the moved quad
      const a = Q[f * 4] * 3, b2 = Q[f * 4 + 1] * 3, d = Q[f * 4 + 2] * 3, e4 = Q[f * 4 + 3] * 3;
      const d1 = (P[a] - P[d]) ** 2 + (P[a + 1] - P[d + 1]) ** 2 + (P[a + 2] - P[d + 2]) ** 2, d2 = (P[b2] - P[e4]) ** 2 + (P[b2 + 1] - P[e4 + 1]) ** 2 + (P[b2 + 2] - P[e4 + 2]) ** 2;
      if (d1 <= d2) { I[t++] = q[0]; I[t++] = q[1]; I[t++] = q[2]; I[t++] = q[0]; I[t++] = q[2]; I[t++] = q[3]; }
      else { I[t++] = q[1]; I[t++] = q[2]; I[t++] = q[3]; I[t++] = q[1]; I[t++] = q[3]; I[t++] = q[0]; }
    }
    for (let k = 0; k < map.length; k++) {
      const o = map[k] * 3; if (o < 0) continue;
      const v = k / FN | 0, g = (s ? 0.55 + 0.45 * AO[v] : AO[v]) / cnt[map[k]];
      for (let j = 0; j < 3; j++) { p[o + j] = P[v * 3 + j] * inv; no[o + j] = N[v * 3 + j]; c[o + j] *= g; }
    }
    out.push({ p, n: no, c, i: I });
  }
  return out;
}
