// HEADFIRST engine effects: moving machinery (LevelData.movers), animated effects (LevelData.fx),
// the shared dynamic light pool, and the relief normal maps. Owned by the engine (src/game.js).
// Everything is batched: movers = 1 merged mesh (2 material groups), fire = 1 mesh, beams = 1 mesh,
// embers/drips/sparks = 1 Points object. Nothing is allocated per frame.
import { viewTop } from './build-util.js';
import * as THREE from 'three';
import { blockMaterial } from './fx-blocks.js';
import { warnMaterial } from './fx-warn.js';
import { moverPose, moverBoxes, moverReach, aabbHitsBoxes, fxActive, fxHazardBox } from './movers.js';
import { Q } from './quality.js';
import { RU, REACT_HEAD, REACT_FIRE } from './fx-react.js';

const TAU = Math.PI * 2;
export const FX_LIGHTS_MAX = 5;            // the level already has 3 fixed lights (hatch, pool, exit): 8 in total
const MOVER_WINDOW = 90;                   // only movers within this many blocks of the camera are re-posed

function col(c, fb) { const k = new THREE.Color(); try { k.set(typeof c === 'string' && c ? c : fb); } catch { k.set(fb); } return k; }

const FADE = `uniform float fadeNear; uniform float fadeFar;`;

// ================================================================ movers
// A template is local-space geometry posed every frame by moverPose (translate + turn about +y).
// l / ln: the same points before an arm is turned, where the painting is laid on (src/fx-blocks.js, local).
function tpl() { return { p: [], n: [], u: [], c: [], l: [], ln: [], f: [], i: [[], []] }; }
const FACES = [
  [[1, 0, 0], [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], 2, 1],
  [[-1, 0, 0], [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], 2, 1],
  [[0, 1, 0], [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]], 0, 2],
  [[0, -1, 0], [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], 0, 2],
  [[0, 0, 1], [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], 0, 1],
  [[0, 0, -1], [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], 0, 1],
];
// One flat face (4 points from v0). A large plain one gets a sunk panel with sloping sides, so a big body has depth.
function boxFace(T, I, v0, f, lo, hi, cr, sr, grp, color, uvS) {
  const a = f >> 1, u = (a + 1) % 3, w = (a + 2) % 3, du = hi[u] - lo[u], dw = hi[w] - lo[w];
  if (grp || Math.min(du, dw) < 0.8) { I.push(v0, v0 + 1, v0 + 2, v0, v0 + 2, v0 + 3); return; }
  const nr = FACES[f][0], mu = (lo[u] + hi[u]) / 2, mw = (lo[w] + hi[w]) / 2, rim = Math.min(0.26, Math.min(du, dw) * 0.2), sink = Math.min(0.12, (hi[a] - lo[a]) * 0.15), v1 = T.p.length / 3;
  for (let ring = 0; ring < 3; ring++) for (let k = 0; k < 4; k++) {       // rim edge, slope (tilted light), panel
    const q = [T.l[(v0 + k) * 3], T.l[(v0 + k) * 3 + 1], T.l[(v0 + k) * 3 + 2]], su = Math.sign(q[u] - mu), sw = Math.sign(q[w] - mw), in2 = rim + (ring ? 0.1 : 0), n = [...nr];
    q[u] = mu + su * (du / 2 - in2); q[w] = mw + sw * (dw / 2 - in2);
    if (ring) q[a] -= nr[a] * sink;
    if (ring === 1) { n[u] = -su * 0.5; n[w] = -sw * 0.5; const l = Math.hypot(...n); for (let j = 0; j < 3; j++) n[j] /= l; }
    const dk = ring === 1 ? 0.6 : ring === 2 ? 0.86 : 1;
    T.p.push(cr * q[0] - sr * q[2], q[1], sr * q[0] + cr * q[2]); T.n.push(cr * n[0] - sr * n[2], n[1], sr * n[0] + cr * n[2]);
    T.l.push(...q); T.ln.push(...n); T.u.push(q[u] / uvS, q[w] / uvS); T.c.push(color.r * dk, color.g * dk, color.b * dk); T.f.push(0, 0, 0, 0);
  }
  const band = (A, B) => { for (let k = 0; k < 4; k++) { const j = (k + 1) & 3; I.push(A + k, A + j, B + j, A + k, B + j, B + k); } };
  band(v0, v1); band(v1, v1 + 4);
  I.push(v1 + 8, v1 + 9, v1 + 10, v1 + 8, v1 + 10, v1 + 11);
}
// Box in template space, optionally turned by `rot` about +y (rotor arms); UVs from the unturned coordinates. Its edges are
// chamfered: each face keeps its own 4 points, set back from the edge, and strips between neighbouring faces close the
// gap, so the light rolls over the edge (24 points, 44 triangles). Never larger than the box.
const BEVEL = 0.15;
function pbox(T, x0, y0, z0, x1, y1, z1, grp, color, rot = 0, uvS = 4) {
  if (grp) uvS = 1.4;                              // warning stripes: the same width on every stage
  const cr = Math.cos(rot), sr = Math.sin(rot), lo = [x0, y0, z0], hi = [x1, y1, z1], vi = T.p.length / 3, I = T.i[grp];
  const b = Math.min(grp ? 0.04 : BEVEL, 0.3 * Math.min(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0)));
  const at = [];                                    // [face][corner bits x | y << 1 | z << 2] -> point
  for (let f = 0; f < 6; f++) {
    const [nr, vs, ua, va] = FACES[f], a = f >> 1, ids = {};
    vs.forEach((v, k) => {
      const q = [0, 1, 2].map((j) => (v[j] ? hi[j] - (j === a ? 0 : b) : lo[j] + (j === a ? 0 : b)));
      T.p.push(cr * q[0] - sr * q[2], q[1], sr * q[0] + cr * q[2]);
      T.n.push(cr * nr[0] - sr * nr[2], nr[1], sr * nr[0] + cr * nr[2]);
      T.l.push(q[0], q[1], q[2]); T.ln.push(nr[0], nr[1], nr[2]);
      T.u.push(q[ua] / uvS, q[va] / uvS);
      T.c.push(color.r, color.g, color.b);
      { const A = [ua, va], m2 = A.map((j) => (lo[j] + hi[j]) / 2), h2 = A.map((j) => Math.abs(hi[j] - lo[j]) / 2 - b); T.f.push(q[ua] - m2[0], q[va] - m2[1], h2[0], h2[1]); }
      ids[v[0] | v[1] << 1 | v[2] << 2] = vi + f * 4 + k;
    });
    at.push(ids);
  }
  for (let f = 0; f < 6; f++) boxFace(T, I, vi + f * 4, f, lo, hi, cr, sr, grp, color, uvS);
  // a triangle turned so that it faces away from the box
  const L = T.l, mx = (x0 + x1) / 2, my = (y0 + y1) / 2, mz = (z0 + z1) / 2;
  const tri = (i, j, k) => {
    const a = i * 3, c = j * 3, d = k * 3, ux = L[c] - L[a], uy = L[c + 1] - L[a + 1], uz = L[c + 2] - L[a + 2], vx = L[d] - L[a], vy = L[d + 1] - L[a + 1], vz = L[d + 2] - L[a + 2];
    const s = (uy * vz - uz * vy) * (L[a] - mx) + (uz * vx - ux * vz) * (L[a + 1] - my) + (ux * vy - uy * vx) * (L[a + 2] - mz);
    if (s >= 0) I.push(i, j, k); else I.push(i, k, j);
  };
  const F = (a, pos) => at[a * 2 + (pos ? 0 : 1)];
  for (let a = 0; a < 3; a++) {                     // strips along axis a, between the faces of the other two axes
    const u = (a + 1) % 3, w = (a + 2) % 3;
    for (let k = 0; k < 4; k++) {
      const c = (k & 1) << u | (k >> 1) << w, A = F(u, k & 1), B = F(w, k >> 1), e = c | 1 << a;
      tri(A[c], A[e], B[e]); tri(A[c], B[e], B[c]);
    }
  }
  for (let c = 0; c < 8; c++) tri(F(0, c & 1)[c], F(1, c >> 1 & 1)[c], F(2, c >> 2)[c]);
}

function buildMoverTemplate(m, mats, uvS, statics) {
  const T = tpl();
  const mat = mats[m.mat] || {};
  const base = col(mat.color, '#8a8f99');
  const body = base.clone().lerp(new THREE.Color('#9aa0a8'), 0.25);
  const dark = body.clone().multiplyScalar(0.55);
  const hz = new THREE.Color('#ffc23a');
  const red = new THREE.Color('#ff4a24');
  const style = String(m.style || '');
  if (m.kind === 'rotor') {
    const th = (m.thick > 0 ? m.thick : 1) / 2, hh = (m.height > 0 ? m.height : 1) / 2;
    const n = Math.max(1, m.arms | 0), r0 = Math.max(0, m.r0 || 0), len = Math.max(r0, m.len || 0);
    const hub = Math.max(th * 1.25, 0.45);
    if (r0 === 0) {
      pbox(T, -hub, -hh * 1.15, -hub, hub, hh * 1.15, hub, 0, dark, Math.PI / 4, uvS);
      pbox(T, -0.18, -hh - 1.2, -0.18, 0.18, hh + 1.2, 0.18, 0, dark, 0, uvS);   // axle
      pbox(T, -hub * 0.7, hh * 1.15, -hub * 0.7, hub * 0.7, hh * 1.15 + 0.06, hub * 0.7, 1, red, Math.PI / 4, uvS);
    }
    const a0 = Math.max(r0 - th, r0 === 0 ? hub * 0.6 : 0), a1 = len + th;
    const sgn = (m.speed || 0) >= 0 ? 1 : -1;
    for (let k = 0; k < n; k++) {
      const rot = (k * TAU) / n;
      if (style === 'blade') {
        pbox(T, a0, -hh * 0.55, -th, a1, hh * 0.55, th, 0, body, rot, uvS);
        // glowing leading edge along the side that moves into you
        const e0 = sgn > 0 ? th - 0.02 : -th - 0.1, e1 = sgn > 0 ? th + 0.1 : -th + 0.02;
        pbox(T, a0 + 0.2, -hh, e0, a1, hh, e1, 1, red, rot, uvS);
      } else if (style === 'gear') {
        pbox(T, a0, -hh, -th, a1 - 0.3, hh, th, 0, body, rot, uvS);
        pbox(T, a1 - 0.3, -hh, -th * 1.25, a1, hh, th * 1.25, 1, hz, rot, uvS);           // tooth
        pbox(T, (a0 + a1) / 2 - 0.15, -hh * 1.1, -th * 1.1, (a0 + a1) / 2 + 0.15, hh * 1.1, th * 1.1, 0, dark, rot, uvS);
      } else {
        pbox(T, a0, -hh, -th, a1 - 0.35, hh, th, 0, body, rot, uvS);
        pbox(T, a1 - 0.35, -hh, -th, a1, hh, th, 1, hz, rot, uvS);                       // striped cap
      }
    }
    return T;
  }
  // slider: centred on the box centre
  const sx = m.size[0] / 2, sy = m.size[1] / 2, sz = m.size[2] / 2;
  const d = [m.b[0] - m.a[0], m.b[1] - m.a[1], m.b[2] - m.a[2]];
  const travel = Math.hypot(d[0], d[1], d[2]);
  // dominant travel axis (the generator only makes axis-aligned travel)
  let ax = 0; if (Math.abs(d[1]) > Math.abs(d[ax])) ax = 1; if (Math.abs(d[2]) > Math.abs(d[ax])) ax = 2;
  const dir = travel > 1e-6 ? Math.sign(d[ax]) : 1;
  const hs = [sx, sy, sz];
  const e = 0.03;
  if (style === 'piston') {
    pbox(T, -sx, -sy, -sz, sx, sy, sz, 0, body, 0, uvS);
    // striped rim around the striking face
    const lo = [-sx - e, -sy - e, -sz - e], hi = [sx + e, sy + e, sz + e];
    const f0 = dir > 0 ? hs[ax] - 0.3 : -hs[ax] - e, f1 = dir > 0 ? hs[ax] + e : -hs[ax] + 0.3;
    const u = (ax + 1) % 3, w = (ax + 2) % 3, bw = Math.min(0.22, hs[u] * 0.5, hs[w] * 0.5);
    for (const [uu0, uu1, ww0, ww1] of [[lo[u], hi[u], lo[w], lo[w] + bw], [lo[u], hi[u], hi[w] - bw, hi[w]], [lo[u], lo[u] + bw, lo[w], hi[w]], [hi[u] - bw, hi[u], lo[w], hi[w]]]) {
      const b0 = [0, 0, 0], b1 = [0, 0, 0];
      b0[ax] = f0; b1[ax] = f1; b0[u] = uu0; b1[u] = uu1; b0[w] = ww0; b1[w] = ww1;
      pbox(T, b0[0], b0[1], b0[2], b1[0], b1[1], b1[2], 1, hz, 0, uvS);
    }
    // rod back toward the anchor, long enough to stay inside the housing at full stroke
    const rr = Math.max(0.15, Math.min(hs[u], hs[w]) * 0.35);
    const r0 = [-rr, -rr, -rr], r1 = [rr, rr, rr];
    if (dir > 0) { r0[ax] = -hs[ax] - travel - 1; r1[ax] = -hs[ax]; } else { r0[ax] = hs[ax]; r1[ax] = hs[ax] + travel + 1; }
    pbox(T, r0[0], r0[1], r0[2], r1[0], r1[1], r1[2], 0, dark, 0, uvS);
    // static housing just behind the retracted head
    const c0 = [m.a[0] - sx * 1.12, m.a[1] - sy * 1.12, m.a[2] - sz * 1.12], c1 = [m.a[0] + sx * 1.12, m.a[1] + sy * 1.12, m.a[2] + sz * 1.12];
    if (dir > 0) { c1[ax] = m.a[ax] - hs[ax] - 0.05; c0[ax] = c1[ax] - 0.9; } else { c0[ax] = m.a[ax] + hs[ax] + 0.05; c1[ax] = c0[ax] + 0.9; }
    pbox(statics, c0[0], c0[1], c0[2], c1[0], c1[1], c1[2], 0, dark, 0, uvS);
  } else if (style === 'cart') {
    const wy = Math.min(0.3, sy * 0.4);
    pbox(T, -sx, -sy + wy, -sz, sx, sy, sz, 0, body, 0, uvS);
    pbox(T, -sx - e, -sy + wy + 0.1, -sz - e, sx + e, -sy + wy + 0.35, sz + e, 1, hz, 0, uvS);
    const wr = Math.min(0.28, sx * 0.4, sz * 0.4);
    for (const [px, pz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const cx = px * (sx - wr), cz = pz * (sz - wr);
      pbox(T, cx - wr, -sy, cz - wr, cx + wr, -sy + wy + 0.05, cz + wr, 0, dark, 0, uvS);
    }
    if (ax !== 1 && travel > 0) {   // rails under the whole run
      const ry = Math.min(m.a[1], m.b[1]) - sy - 0.06;
      const along0 = Math.min(m.a[ax], m.b[ax]) - hs[ax], along1 = Math.max(m.a[ax], m.b[ax]) + hs[ax];
      const ac = ax === 0 ? 2 : 0, cc = m.a[ac];
      for (const off of [-hs[ac] * 0.6, hs[ac] * 0.6]) {
        const b0 = [0, ry, 0], b1 = [0, ry + 0.08, 0];
        b0[ax] = along0; b1[ax] = along1; b0[ac] = cc + off - 0.06; b1[ac] = cc + off + 0.06;
        pbox(statics, b0[0], b0[1], b0[2], b1[0], b1[1], b1[2], 0, dark, 0, uvS);
      }
    }
  } else if (style === 'pendulum') {
    pbox(T, -sx, -sy, -sz, sx, sy, sz, 0, body, 0, uvS);
    pbox(T, -sx - e, -0.18, -sz - e, sx + e, 0.18, sz + e, 1, red, 0, uvS);
    pbox(T, -0.1, sy, -0.1, 0.1, sy + 5, 0.1, 0, dark, 0, uvS);                  // chain
  } else if (style === 'candy') {                                                  // a candy cane on a chain: striped along its length
    const la = sx > sz ? 0 : 2, len = hs[la] * 2, n = Math.max(5, Math.round(len / 0.7)), w = new THREE.Color('#fbf4f4'), r = new THREE.Color('#d42a3c');
    for (let k = 0; k < n; k++) {
      const b0 = [-sx, -sy, -sz], b1 = [sx, sy, sz]; b0[la] = -hs[la] + k * len / n; b1[la] = b0[la] + len / n;
      pbox(T, b0[0], b0[1], b0[2], b1[0], b1[1], b1[2], 0, k & 1 ? w : r, 0, uvS);
    }
    const c0 = [-sx, -sy, -sz], c1 = [sx, sy, sz]; c0[la] = hs[la] - 0.9; c0[1] = sy; c1[1] = sy + 1.3;                    // the crook
    pbox(T, c0[0], c0[1], c0[2], c1[0], c1[1], c1[2], 0, w, 0, uvS);
    pbox(T, -0.1, sy, -0.1, 0.1, sy + 5, 0.1, 0, dark, 0, uvS);
  } else if (style === 'jaw') {                                                    // the nutcracker's: lacquered wood, big square teeth
    pbox(T, -sx, -sy, -sz, sx, sy, sz, 0, new THREE.Color('#7c2336'), 0, uvS);
    const ac = ax === 0 ? 2 : 0, wide = hs[ac], n = 5, tip = dir > 0 ? hs[ax] : -hs[ax], tw = (wide * 2) / n;
    for (let k = 0; k < n; k++) for (const [y0, y1] of [[-sy, -0.06], [0.06, sy + 0.25]]) {
      const b0 = [0, y0, 0], b1 = [0, y1, 0]; b0[ax] = Math.min(tip, tip - dir * 0.7); b1[ax] = Math.max(tip, tip - dir * 0.7) + 0.06; b0[ac] = -wide + k * tw + 0.05; b1[ac] = -wide + (k + 1) * tw - 0.05;
      pbox(T, b0[0], b0[1], b0[2], b1[0], b1[1], b1[2], 0, new THREE.Color('#f4f1e6'), 0, uvS);
    }
    // stripes on top: what is striped here, hurts
    const len = hs[ax] * 2 - 0.8, m0 = Math.max(2, Math.floor(len / 1.4));
    for (let k = 0; k < m0; k += 2) { const b0 = [0, sy, 0], b1 = [0, sy + 0.05, 0], q = -dir * hs[ax] + dir * k * (len / m0), q2 = q + dir * (len / m0); b0[ax] = Math.min(q, q2); b1[ax] = Math.max(q, q2); b0[ac] = -wide; b1[ac] = wide; pbox(T, b0[0], b0[1], b0[2], b1[0], b1[1], b1[2], 0, new THREE.Color('#fbf4f4'), 0, uvS); }
  } else if (style === 'cloud') {
    const w = body.clone().lerp(new THREE.Color('#ffffff'), 0.55);
    pbox(T, -sx * 0.92, -sy * 0.6, -sz * 0.92, sx * 0.92, sy * 0.75, sz * 0.92, 0, w, 0, uvS);
    pbox(T, -sx * 0.55, -sy * 0.85, -sz * 0.6, sx * 0.6, sy, sz * 0.55, 0, w, 0, uvS);
    pbox(T, -sx, -sy * 0.45, -sz * 0.5, sx, sy * 0.45, sz * 0.5, 0, w, 0, uvS);
    pbox(T, -sx * 0.6, -sy - e, -sz * 0.6, sx * 0.6, -sy * 0.8, sz * 0.6, 1, new THREE.Color('#9fe8ff'), 0, uvS);
  } else {
    pbox(T, -sx, -sy, -sz, sx, sy, sz, 0, body, 0, uvS);
    const b = Math.min(0.16, sx * 0.3, sz * 0.3);
    for (const [px, pz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {   // striped corner posts
      const cx = px * (sx - b + e), cz = pz * (sz - b + e);
      pbox(T, cx - b, -sy - e, cz - b, cx + b, sy + e, cz + b, 1, hz, 0, uvS);
    }
  }
  return T;
}

// ================================================================ effects shaders
// Fire: one box per flame, and in it a short march through a drop of flame, round underneath, from which two to four
// tongues split off, curl and pinch into pieces that rise away. The march keeps the hottest point along each ray, and
// the flame is painted from it in soft bands (deep red rim, orange, gold, a white-gold heart, a dark gap over the block),
// so it holds crisp edges from any side, from straight above and close up, and does not sparkle on few steps. Colours by
// heat like glowing matter, tinted by the effect's colour; drawn premultiplied over, so the heart hides the wall.
// Its body fills the kill box (fxHazardBox: half width w / 2, 0.7 h high). Steps by detail level, all flames one mesh.
export const FIRE_STEPS = { high: 14, mid: 9, low: 6 };
const FIRE_BOX = [1.25, -0.05, 1.22];      // the box round a flame, in its own units: half width (x R), bottom and top (x 0.7 h)
const FIRE_VS = `
  attribute vec4 aBase; attribute vec2 aDim; attribute vec3 aCol;
  varying vec3 vW; varying vec4 vBase; varying vec2 vDim; varying vec3 vCol; varying float vDist; varying vec2 vLean;
  ${REACT_HEAD}${REACT_FIRE}
  void main(){
    vBase = aBase; vDim = aDim; vCol = aCol; vLean = r_lean(aBase.xyz);
    vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz;
    vDist = distance(cameraPosition, aBase.xyz + vec3(0.0, aDim.y * 0.5, 0.0));
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;
const FIRE_FS = `
  uniform float t; uniform float steps; ${FADE}
  varying vec3 vW; varying vec4 vBase; varying vec2 vDim; varying vec3 vCol; varying float vDist; varying vec2 vLean;
  vec2 fLean;     // the wind of a fall going by (fx-react.js)
  // valueNoise (3D, quintic fade) after Shader Skills glsl/noise.glsl; the lattice hash is a cheap float one (Hoskins)
  float fireH(vec3 p){ p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
  float fireVN(vec3 p){
    vec3 i = floor(p), f = fract(p), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    return mix(mix(mix(fireH(i), fireH(i + vec3(1.0, 0.0, 0.0)), u.x), mix(fireH(i + vec3(0.0, 1.0, 0.0)), fireH(i + vec3(1.0, 1.0, 0.0)), u.x), u.y),
               mix(mix(fireH(i + vec3(0.0, 0.0, 1.0)), fireH(i + vec3(1.0, 0.0, 1.0)), u.x), mix(fireH(i + vec3(0.0, 1.0, 1.0)), fireH(i + vec3(1.0, 1.0, 1.0)), u.x), u.y), u.z);
  }
  // blackbody: Shader Skills glsl/color.glsl (the Krystek fit, also in showcases/color/fn-238-blackbody)
  vec3 blackbody(float kelvin){
    float T = clamp(kelvin, 1000.0, 15000.0);
    float u = (0.860117757 + 1.54118254e-4 * T + 1.28641212e-7 * T * T) / (1.0 + 8.42420235e-4 * T + 7.08145163e-7 * T * T);
    float v = (0.317398726 + 4.22806245e-5 * T + 4.20481691e-8 * T * T) / (1.0 - 2.89741816e-5 * T + 1.61456053e-7 * T * T);
    float x = 3.0 * u / (2.0 * u - 8.0 * v + 4.0), y = 2.0 * v / (2.0 * u - 8.0 * v + 4.0);
    vec3 rgb = max(vec3(x / y, 1.0, (1.0 - x - y) / y) * mat3(3.2406, -1.5372, -0.4986, -0.9689, 1.8758, 0.0415, 0.0557, -0.2040, 1.0570), 0.0);
    return rgb / max(max(rgb.r, rgb.g), max(rgb.b, 1e-6));
  }
  float ramp(float a, float b, float x){ return clamp((x - a) / (b - a), 0.0, 1.0); }
  float smax(float a, float b, float k){ float h = clamp(0.5 + 0.5 * (a - b) / k, 0.0, 1.0); return mix(b, a, h) + k * h * (1.0 - h); }
  float tongues;
  // the flame in its own units (x and z by the half width, y by the height of the kill box): a field, above 0 inside
  // and about 1 on its axis. A drop that is round underneath and widest a quarter up, and two to four tongues that
  // leave it, curl round and pinch into pieces that rise away; the noise bites harder and rises faster towards the top.
  float flame(vec3 q, float sd){
    float y = q.y, yy = clamp(y, 0.0, 1.3);
    vec2 sw = vec2(sin(t * 2.1 + sd + y * 2.4) + 0.5 * sin(t * 3.9 + sd * 1.7 + y * 4.1), cos(t * 1.7 + sd * 2.3 + y * 2.0) + 0.5 * cos(t * 3.3 + sd * 0.7 + y * 3.6)) * 0.06 * yy * yy;
    vec2 p = q.xz - sw - fLean * yy * yy;
    float u = (0.27 - y) / 0.29;
    float rb = y < 0.27 ? 0.9 * sqrt(max(0.0, 1.0 - u * u)) : 0.9 * pow(max(0.0, 1.0 - (y - 0.27) / 0.58), 0.75);
    float f = rb > 1e-3 ? 1.0 - length(p) / rb : -1.0;
    for (int i = 0; i < 4; i++) {
      float fi = float(i);
      if (fi >= tongues) break;
      float hi = fireH(vec3(sd, fi * 7.0, 3.0));
      float top = 0.95 + 0.25 * hi + 0.08 * sin(t * 2.7 + fi * 1.9 + sd), s = (y - 0.22) / (top - 0.22);
      if (s <= 0.0 || s >= 1.0) continue;
      float ph = (fi + 0.35 * hi) * 6.2832 / tongues + sd + y * (1.2 + hi) * (hi > 0.5 ? 1.0 : -1.0) + 0.35 * sin(t * 1.1 + fi * 2.0);
      vec2 c = vec2(cos(ph), sin(ph)) * (0.16 + 0.34 * s);
      float rt = 0.4 * sqrt(min(1.0, s * 4.0)) * pow(1.0 - s, 0.8);
      float g = fract(y * 2.6 - t * (2.4 + hi) + hi * 5.0);
      rt *= mix(1.0, smoothstep(0.0, 0.3, g) * smoothstep(1.0, 0.55, g), ramp(0.55, 0.9, y));
      f = smax(f, rt > 1e-3 ? 1.0 - length(p - c) / rt : -1.0, 0.22);
    }
    float n = fireVN(vec3(p.x * 3.0, y * 1.3 - t * (1.6 + 1.4 * yy), p.y * 3.0) + sd);
    if (steps > 7.5) n = n * 0.65 + fireVN(vec3(p.x * 6.5, y * 2.6 - t * (2.8 + 2.4 * yy), p.y * 6.5) + sd * 1.37) * 0.35;
    return f + (n - 0.5) * (0.1 + 0.85 * yy * yy) - 1.5 * ramp(1.02, 1.2, y);   // nothing reaches the lid of the box
  }
  void main(){
    vec3 sc = vec3(vDim.x, vDim.y, vDim.x), ro = (cameraPosition - vBase.xyz) / sc, rd = normalize(vW - cameraPosition), ld = rd / sc;
    ld = sign(ld) * max(abs(ld), vec3(1e-5)) + vec3(1e-6);
    vec3 lo = vec3(-${FIRE_BOX[0]}, ${FIRE_BOX[1]}, -${FIRE_BOX[0]}), hi = vec3(${FIRE_BOX[0]}, ${FIRE_BOX[2]}, ${FIRE_BOX[0]});
    bool inside = all(greaterThan(ro, lo)) && all(lessThan(ro, hi));
    if (!gl_FrontFacing && !inside) discard;                           // drawn once: by its front, or by its back from within
    vec3 t0 = (lo - ro) / ld, t1 = (hi - ro) / ld, a = min(t0, t1), b = max(t0, t1);
    float tn = max(max(a.x, a.y), max(a.z, 0.0)), tf = min(min(b.x, b.y), b.z);
    if (ld.y < 0.0) tf = min(tf, -ro.y / ld.y);                           // stop at the ground it burns on
    // and keep to the round column the flame can reach, so the few steps are spent where it is
    float ca = dot(ld.xz, ld.xz), cb = dot(ro.xz, ld.xz), cc = dot(ro.xz, ro.xz) - 1.0, disc = cb * cb - ca * cc;
    if (disc < 0.0) discard;
    disc = sqrt(disc); tn = max(tn, (-cb - disc) / ca); tf = min(tf, (-cb + disc) / ca);
    if (tf <= tn) discard;
    fLean = vLean; float sd = vBase.w * 37.0; tongues = 2.0 + floor(fract(vBase.w * 13.7) * 2.999);
    // the march looks for the hottest point along the ray (a parabola through the best three samples): the flame's
    // zones are painted from it, so they keep crisp edges and do not sparkle however few the steps
    float fs[16]; float dt = (tf - tn) / steps, best = -9.0, yb = 0.0; int k = 0, n = int(steps);
    for (int i = 0; i < 16; i++) {
      if (i >= n) break;
      vec3 q = ro + ld * (tn + (float(i) + 0.5) * dt);
      fs[i] = flame(q, sd);
      if (fs[i] > best) { best = fs[i]; k = i; yb = q.y; }
    }
    float pk = best;
    if (k > 0 && k < n - 1) {
      float l = fs[k - 1], r = fs[k + 1], cv = 2.0 * best - l - r;
      if (cv > 1e-3) { pk = best + min((r - l) * (r - l) / (8.0 * cv), 0.25); yb += clamp(0.5 * (r - l) / cv, -0.5, 0.5) * dt * ld.y; }
    }
    float aa = clamp(fwidth(pk), 0.01, 0.2);
    // painted zones: a deep red rim, orange, gold and a white-gold heart low down; a darker gap just over the block
    float gap = ramp(0.09, 0.0, yb) * ramp(0.3, 0.95, pk);
    float z = clamp(pk * 1.22 * (1.0 - 0.62 * ramp(0.1, 1.0, yb)) + 0.06, 0.0, 1.0) * (1.0 - 0.55 * gap);
    float zq = z * 4.0, zb = (floor(zq) + smoothstep(0.42 - aa * 3.0, 0.58 + aa * 3.0, fract(zq))) * 0.25;
    vec3 tint = mix(vec3(1.0), vCol / max(max(vCol.r, vCol.g), max(vCol.b, 1e-3)), 0.45);
    vec3 col = blackbody(mix(1000.0, 5000.0, zb * zb)) * mix(tint, vec3(1.0), zb * zb) * (0.5 + 0.8 * zb * zb) * (0.88 + 0.16 * z);
    col = mix(col, vec3(0.42, 0.1, 0.12), 0.45 * gap);
    float edge = smoothstep(0.0, aa * 1.5, pk), al = edge * mix(0.62, 1.0, zb);
    float halo = smoothstep(-0.3, 0.0, pk) * (1.0 - edge) * 0.2;               // a faint warm glow round the flame
    float flick = 0.9 + 0.1 * sin(t * 17.0 + vBase.w * 31.0) * sin(t * 6.7 + vBase.w * 3.0);
    float fade = 1.0 - smoothstep(fadeNear, fadeFar, vDist);
    if (al + halo < 0.003) discard;
    // premultiplied over: the heart hides what is behind it, the veil and the halo glow on it
    gl_FragColor = vec4((col * al + blackbody(1400.0) * tint * halo) * flick * fade, al * 0.85 * fade);
  }`;
const BEAM_VS = `
  attribute vec4 aTim; attribute vec3 aCol;
  varying vec2 vUv; varying vec4 vTim; varying vec3 vCol; varying float vDist;
  void main(){
    vUv = uv; vTim = aTim; vCol = aCol;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vDist = -mv.z;
    gl_Position = projectionMatrix * mv;
  }`;
const BEAM_FS = `
  uniform float t; ${FADE}
  varying vec2 vUv; varying vec4 vTim; varying vec3 vCol; varying float vDist;
  void main(){
    float period = vTim.x, duty = vTim.y > 0.0 ? vTim.y : 0.5, phase = vTim.z;
    float u = period > 0.0 ? fract(t / period + phase) : 0.0;
    bool on = period <= 0.0 || u < duty;
    float warnLen = period > 0.0 ? min(0.7 / period, (1.0 - duty) * 0.6) : 0.0;
    bool warn = !on && u > 1.0 - warnLen;
    float across = abs(vUv.x - 0.5) * 2.0;
    float a; vec3 c;
    if (on) {
      float core = 1.0 - smoothstep(0.0, 0.62, across);
      float halo = 1.0 - across;
      float flow = 0.75 + 0.25 * sin(vUv.y * 5.0 - t * 24.0);
      float ramp = period > 0.0 ? clamp(u * period / 0.08, 0.0, 1.0) : 1.0;
      a = (core * 0.95 + halo * 0.35) * flow * ramp;
      c = mix(vCol, vec3(1.0), core * 0.6);
    } else if (warn) {
      float blink = step(0.5, fract(t * 12.0));
      a = (1.0 - smoothstep(0.0, 0.18, across)) * (0.25 + 0.5 * blink);
      c = vCol;
    } else discard;
    a *= 1.0 - smoothstep(fadeNear, fadeFar, vDist);
    if (a < 0.01) discard;
    gl_FragColor = vec4(c * a, a);
  }`;

const PTS_VS = `
  uniform float t; uniform float pxScale;
  attribute vec4 aRnd; attribute vec4 aSpec; attribute vec3 aCol;
  varying vec3 vCol; varying float vA; varying float vDist;
  void main(){
    // aRnd: offx, offz (-1..1), phase, speed   aSpec: w, h, kind (0 rise, 1 fall, 2 spark), size
    float w = aSpec.x, h = aSpec.y, kind = aSpec.z;
    float u = fract(aRnd.z + t * aRnd.w / max(0.5, abs(h)));
    vec3 p = position + vec3(aRnd.x * w * 0.5, 0.0, aRnd.y * w * 0.5);
    float a;
    if (kind < 0.5 || kind > 1.5) {
      p.y += u * abs(h);
      float sw = kind > 1.5 ? 0.15 : 0.35;
      p.x += sin(t * 2.3 + aRnd.z * 40.0) * sw * u; p.z += cos(t * 1.9 + aRnd.z * 33.0) * sw * u;
      a = (1.0 - u) * min(1.0, u * 8.0);
    } else {
      p.y += h > 0.0 ? h * (1.0 - u) : -h * u;
      a = min(1.0, u * 6.0) * min(1.0, (1.0 - u) * 6.0);
    }
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vDist = -mv.z; vCol = aCol; vA = a;
    gl_PointSize = clamp(aSpec.w * pxScale / max(0.1, vDist), 1.0, 24.0);
    gl_Position = projectionMatrix * mv;
  }`;
const PTS_FS = `
  ${FADE}
  varying vec3 vCol; varying float vA; varying float vDist;
  void main(){
    float a = vA * (1.0 - smoothstep(fadeNear, fadeFar, vDist)) * (1.0 - smoothstep(0.35, 1.0, 2.0 * length(gl_PointCoord - 0.5)));   // a soft round flake, not a square
    if (a < 0.02) discard;
    gl_FragColor = vec4(vCol * a, a);
  }`;

// ================================================================ LevelFx
export class LevelFx {
  /**
   * @param game  the Game (for its levelGroup and texture loader)
   * @param level LevelData
   * @param fade  { near, far } distance fade for effects (glow range)
   */
  constructor(game, level, fade, maxLights = FX_LIGHTS_MAX, extra = {}) {
    this.game = game;
    this.level = level;
    const group = game.levelGroup;
    const mats = level.materials || [];
    const th = level.theme || {};
    const texScale = th.texScale > 0 ? th.texScale : 14;
    this.uniT = { value: 0 };
    this.fadeNear = { value: fade.near }; this.fadeFar = { value: fade.far };
    this.pxScale = { value: 300 };
    this.fireSteps = { value: FIRE_STEPS[Q.tier] || FIRE_STEPS.mid };
    this.drawCalls = 0;
    this._boxes = [];
    this._pose = {};
    this.mPos = null;

    // ---------------- movers
    const movers = Array.isArray(level.movers) ? level.movers.filter((m) => m && (m.kind === 'rotor' ? Array.isArray(m.c) : Array.isArray(m.a) && Array.isArray(m.b) && Array.isArray(m.size))) : [];
    this.movers = []; this._eye = game && game.camera;
    const statics = tpl();
    // movers with a model body (mover.model) are drawn by the engine's ModelLayer; collision stays here
    const skip = extra.skipBody;
    const temps = movers.map((m) => (skip && skip.has(m) ? tpl() : buildMoverTemplate(m, mats, texScale, statics)));
    // beam nozzles are machinery too
    const fxList = Array.isArray(level.fx) ? level.fx.filter((f) => f && Array.isArray(f.at)) : [];
    for (const f of fxList) {
      if (f.kind !== 'beam' || !Array.isArray(f.to)) continue;
      const w = ((f.size && f.size[0]) || 0.6) * 0.75 + 0.15;
      const dk = new THREE.Color('#3a3d44');
      for (const q of [f.at, f.to]) pbox(statics, q[0] - w, q[1] - w, q[2] - w, q[0] + w, q[1] + w, q[2] + w, 0, dk, 0, texScale);
      const hc = col(f.color, '#ff5533');
      for (const q of [f.at, f.to]) pbox(statics, q[0] - w * 0.55, q[1] - w * 0.55, q[2] - w * 0.55, q[0] + w * 0.55, q[1] + w * 0.55, q[2] + w * 0.55, 1, hc, 0, texScale);
    }
    const all = [...temps, statics];
    let nv = 0, ni0 = 0, ni1 = 0;
    for (const T of all) { nv += T.p.length / 3; ni0 += T.i[0].length; ni1 += T.i[1].length; }
    if (nv > 0) {
      const P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), U = new Float32Array(nv * 2), C = new Float32Array(nv * 3), AL = new Float32Array(nv * 3), AN = new Float32Array(nv * 3), AV = new Float32Array(nv * 4).fill(1), AF = new Float32Array(nv * 4);
      const I = new Uint32Array(ni0 + ni1);
      let v0 = 0;
      all.forEach((T, ti) => {
        const n = T.p.length / 3;
        P.set(T.p, v0 * 3); N.set(T.n, v0 * 3); U.set(T.u, v0 * 2); C.set(T.c, v0 * 3); AL.set(T.l, v0 * 3); if (ti < temps.length) for (let i = 0; i < n; i++) { AL[(v0 + i) * 3] += ti * 3.7; AL[(v0 + i) * 3 + 2] += ti * 5.3; }   // no two alike
        AN.set(T.ln, v0 * 3); AF.set(T.f, v0 * 4);
        for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) AV[(v0 + i) * 4 + j] = T.c[i * 3 + j];
        if (ti < temps.length) {
          const m = movers[ti], reach = moverReach(m);
          this.movers.push({ m, v0, n, lp: new Float32Array(T.p), ln: new Float32Array(T.n), y0: reach.y0, y1: reach.y1, vis: true, T, i0: 0, i1: 0 });
        }
        v0 += n;
      });
      // indices in order of height, so a fall only draws the stretch around the camera; what never moves comes last
      let k0 = 0, k1 = ni0;
      this.mOrder = [...this.movers].sort((a, b) => a.y0 - b.y0);
      for (const M of this.mOrder) {
        M.i0 = k0; M.i1 = k1;
        for (const i of M.T.i[0]) I[k0++] = i + M.v0;
        for (const i of M.T.i[1]) I[k1++] = i + M.v0;
        M.e0 = k0; M.e1 = k1; M.T = null;
      }
      const s0 = k0, s1 = k1, sv = nv - statics.p.length / 3;
      for (const i of statics.i[0]) I[k0++] = i + sv;
      for (const i of statics.i[1]) I[k1++] = i + sv;
      const g = new THREE.BufferGeometry();
      this.mPos = new THREE.BufferAttribute(P, 3); this.mPos.setUsage(THREE.DynamicDrawUsage);
      this.mNrm = new THREE.BufferAttribute(N, 3); this.mNrm.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('position', this.mPos); g.setAttribute('normal', this.mNrm);
      g.setAttribute('uv', new THREE.BufferAttribute(U, 2)); g.setAttribute('color', new THREE.BufferAttribute(C, 3));
      g.setIndex(new THREE.BufferAttribute(I, 1));
      g.addGroup(0, s0, 0); g.addGroup(ni0, s1 - ni0, 1);
      if (k0 > s0) g.addGroup(s0, k0 - s0, 0); if (k1 > s1) g.addGroup(s1, k1 - s1, 1);
      g.setAttribute('aL', new THREE.BufferAttribute(AL, 3)); g.setAttribute('aLn', new THREE.BufferAttribute(AN, 3)); g.setAttribute('aV', new THREE.BufferAttribute(AV, 4)); g.setAttribute('aF', new THREE.BufferAttribute(AF, 4));
      const bodyMat = blockMaterial(game, level, { plain: true, local: true, vcol: true });
      const hazMat = warnMaterial({ vcol: true, face: true, uvScale: 1.4 });
      this.glowMats = [hazMat];
      const mesh = new THREE.Mesh(g, [bodyMat, hazMat]);
      mesh.frustumCulled = false;
      group.add(mesh);
      this.moverMesh = mesh;
      this.drawCalls += (ni0 ? 1 : 0) + (ni1 ? 1 : 0);
      // statics are written once in world space; pose every mover once so the first frame is right
      this._poseAll(0, null);
    }

    // ---------------- effects
    this.hazards = [];
    this.lightSrc = [];
    const fire = { p: [], u: [], s: [], k: [], c: [], i: [] };
    const beam = { p: [], u: [], tm: [], c: [], i: [] };
    const pts = { p: [], r: [], s: [], c: [] };
    let seed = 1;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    fxList.forEach((f, fi) => {
      const hb = fxHazardBox(f);
      if (hb) this.hazards.push({ f, box: hb });
      if (f.kind === 'fire') {
        const w = (f.size && f.size[0]) || 1, h = (f.size && f.size[1]) || 1.5;
        const c = col(f.color, '#ff7a1c');
        const sd = (fi * 0.618) % 1;
        const [x, y, z] = f.at;
        // the box the flame is marched in; its own units are the kill box: half width w / 2 across, 0.7 h up
        const R = w / 2, Hf = h * 0.7, bx = FIRE_BOX[0] * R, y0 = y + FIRE_BOX[1] * Hf, y1 = y + FIRE_BOX[2] * Hf, vi = fire.p.length / 3;
        for (let q = 0; q < 8; q++) {
          fire.p.push(x + (q & 1 ? bx : -bx), q & 2 ? y1 : y0, z + (q & 4 ? bx : -bx));
          fire.u.push(x, y, z, sd); fire.s.push(R, Hf); fire.c.push(c.r, c.g, c.b);
        }
        // faces wound outwards: -x, +x, -y, +y, -z, +z
        for (const [a, b, cc, d] of [[0, 4, 6, 2], [1, 3, 7, 5], [0, 1, 5, 4], [2, 6, 7, 3], [0, 2, 3, 1], [4, 5, 7, 6]]) fire.i.push(vi + a, vi + b, vi + cc, vi + a, vi + cc, vi + d);
        // sparks
        for (let q = 0; q < 6; q++) {
          pts.p.push(x, y + h * 0.4, z); pts.r.push(rnd() * 2 - 1, rnd() * 2 - 1, rnd(), 1.5 + rnd() * 1.5);
          pts.s.push(w * 0.8, h * 1.8, 2, 0.09); pts.c.push(1, 0.75 * c.g + 0.25, 0.3);
        }
        if (f.light) this.lightSrc.push({ x, y: y + h * 0.6, z, color: c.clone().lerp(new THREE.Color('#ffb060'), 0.4), intensity: 16, distance: 11 + w * 2, flicker: 1, seed: sd * 10 });
      } else if (f.kind === 'embers' || f.kind === 'drip') {
        const w = (f.size && f.size[0]) || 2, h = (f.size && f.size[1]) || 6;
        const ember = f.kind === 'embers';
        const c = col(f.color, ember ? '#ffa040' : '#bfe6ff');
        const n = Math.round(Math.min(ember ? 60 : 80, Math.max(8, Math.abs(w * h) * (ember ? 2.5 : 1.5))));
        for (let q = 0; q < n; q++) {
          pts.p.push(f.at[0], f.at[1], f.at[2]);
          pts.r.push(rnd() * 2 - 1, rnd() * 2 - 1, rnd(), ember ? 1.2 + rnd() * 1.6 : 3 + rnd() * 3);
          pts.s.push(w, h, ember ? 0 : 1, ember ? 0.08 : 0.07);
          const k = 0.7 + rnd() * 0.3; pts.c.push(c.r * k, c.g * k, c.b * k);
        }
      } else if (f.kind === 'glow') {
        const r = (f.size && f.size[0]) || 4;
        this.lightSrc.push({ x: f.at[0], y: f.at[1], z: f.at[2], color: col(f.color, '#ffd080'), intensity: 12, distance: Math.max(6, r * 2), flicker: 0, seed: 0 });
      } else if (f.kind === 'beam' && Array.isArray(f.to)) {
        const a = new THREE.Vector3(...f.at), b = new THREE.Vector3(...f.to);
        const d = b.clone().sub(a), len = d.length();
        if (len < 1e-3) return;
        d.divideScalar(len);
        const e1 = Math.abs(d.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
        e1.sub(d.clone().multiplyScalar(e1.dot(d))).normalize();
        const e2 = d.clone().cross(e1);
        const w = ((f.size && f.size[0]) || 0.6) * 1.6 / 2;
        const c = col(f.color, '#ff5533');
        for (let q = 0; q < 3; q++) {
          const ang = (q * Math.PI) / 3;
          const o = e1.clone().multiplyScalar(Math.cos(ang) * w).add(e2.clone().multiplyScalar(Math.sin(ang) * w));
          const vi = beam.p.length / 3;
          beam.p.push(a.x - o.x, a.y - o.y, a.z - o.z, a.x + o.x, a.y + o.y, a.z + o.z, b.x + o.x, b.y + o.y, b.z + o.z, b.x - o.x, b.y - o.y, b.z - o.z);
          beam.u.push(0, 0, 1, 0, 1, len, 0, len);
          for (let v = 0; v < 4; v++) { beam.tm.push(f.period > 0 ? f.period : 0, f.duty > 0 ? f.duty : 0.5, f.phase || 0, len); beam.c.push(c.r, c.g, c.b); }
          beam.i.push(vi, vi + 1, vi + 2, vi, vi + 2, vi + 3);
        }
      }
    });
    const uni = () => ({ t: this.uniT, fadeNear: this.fadeNear, fadeFar: this.fadeFar });
    const addMat = (vs, fs, extra = {}) => new THREE.ShaderMaterial({
      uniforms: { ...uni(), ...extra }, vertexShader: vs, fragmentShader: fs,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    if (fire.p.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(fire.p, 3));
      g.setAttribute('aBase', new THREE.Float32BufferAttribute(fire.u, 4));
      g.setAttribute('aDim', new THREE.Float32BufferAttribute(fire.s, 2));
      g.setAttribute('aCol', new THREE.Float32BufferAttribute(fire.c, 3));
      g.setIndex(fire.i);
      const m = new THREE.Mesh(g, addMat(FIRE_VS, FIRE_FS, { steps: this.fireSteps, ...RU }));
      Object.assign(m.material, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation });
      m.frustumCulled = false; m.renderOrder = 3;
      group.add(m); this.drawCalls++;
    }
    if (beam.p.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(beam.p, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(beam.u, 2));
      g.setAttribute('aTim', new THREE.Float32BufferAttribute(beam.tm, 4));
      g.setAttribute('aCol', new THREE.Float32BufferAttribute(beam.c, 3));
      g.setIndex(beam.i);
      const m = new THREE.Mesh(g, addMat(BEAM_VS, BEAM_FS));
      m.frustumCulled = false; m.renderOrder = 3;
      group.add(m); this.drawCalls++;
    }
    if (pts.p.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pts.p, 3));
      g.setAttribute('aRnd', new THREE.Float32BufferAttribute(pts.r, 4));
      g.setAttribute('aSpec', new THREE.Float32BufferAttribute(pts.s, 4));
      g.setAttribute('aCol', new THREE.Float32BufferAttribute(pts.c, 3));
      const m = new THREE.Points(g, addMat(PTS_VS, PTS_FS, { pxScale: this.pxScale }));
      m.frustumCulled = false; m.renderOrder = 3;
      group.add(m); this.drawCalls++;
    }

    if (!this.movers.length) for (const m of movers) { const r = moverReach(m); this.movers.push({ m, v0: 0, n: 0, lp: new Float32Array(0), ln: new Float32Array(0), y0: r.y0, y1: r.y1, vis: true }); }
    if (extra.lights) for (const l of extra.lights) this.lightSrc.push(l);
    // ---------------- light pool (nearest sources to the camera)
    const nL = Math.min(maxLights, this.lightSrc.length);
    this.lights = [];
    for (let i = 0; i < nL; i++) {
      const l = new THREE.PointLight(0xffffff, 0, 10, 1.6);
      group.add(l); this.lights.push(l);
    }
    this._ld = new Float32Array(this.lightSrc.length);
    this._lpick = new Int32Array(nL);
  }

  get count() { return { movers: this.movers.length, hazards: this.hazards.length, lights: this.lights.length, lightSources: this.lightSrc.length }; }

  _poseAll(t, camY, above = Infinity) {
    const P = this.mPos.array, N = this.mNrm.array, pose = this._pose;
    let dirty = false;
    for (const M of this.movers) {
      const near = camY == null || (M.y1 > camY - MOVER_WINDOW && M.y0 < camY + MOVER_WINDOW);
      if (!near) {
        if (M.vis) { P.fill(0, M.v0 * 3, (M.v0 + M.n) * 3); M.vis = false; dirty = true; }
        continue;
      }
      M.vis = true;
      moverPose(M.m, t, pose);
      const c = Math.cos(pose.angle), s = Math.sin(pose.angle), lp = M.lp, ln = M.ln;
      for (let i = 0, o = M.v0 * 3; i < lp.length; i += 3, o += 3) {
        const x = lp[i], z = lp[i + 2];
        P[o] = pose.x + c * x - s * z; P[o + 1] = pose.y + lp[i + 1]; P[o + 2] = pose.z + s * x + c * z;
        const nx = ln[i], nz = ln[i + 2];
        N[o] = c * nx - s * nz; N[o + 1] = ln[i + 1]; N[o + 2] = s * nx + c * nz;
      }
      dirty = true;
    }
    if (this.moverMesh) {                        // draw from the lowest to the highest mover in reach (looking down, none from above the camera)
      const G = this.moverMesh.geometry.groups; let a = null, b = null;
      for (const M of this.mOrder) if (M.vis && M.y0 < above) { if (!a) a = M; b = M; }
      G[0].count = a ? b.e0 - a.i0 : 0; G[1].count = a ? b.e1 - a.i1 : 0; if (a) { G[0].start = a.i0; G[1].start = a.i1; }
    }
    if (dirty) { this.mPos.needsUpdate = true; this.mNrm.needsUpdate = true; }
  }

  /** Per frame: t = level clock, cam = camera position, flick = wall-clock seconds (for flicker). */
  update(t, cam, viewH) {
    this.uniT.value = t;
    this.pxScale.value = viewH * 0.9;
    this.fireSteps.value = FIRE_STEPS[Q.tier] || FIRE_STEPS.mid;          // a uniform: the detail level may change without a new shader
    if (this.mPos) this._poseAll(t, cam.y, this._eye ? viewTop(this._eye) : Infinity);
    // lights: nearest sources to the camera
    const L = this.lights, S = this.lightSrc;
    if (!L.length) return;
    const d = this._ld;
    for (let i = 0; i < S.length; i++) { const s = S[i]; d[i] = (s.x - cam.x) ** 2 + (s.y - cam.y) ** 2 * 1.0 + (s.z - cam.z) ** 2; }
    const pick = this._lpick;
    for (let k = 0; k < L.length; k++) {
      let bi = -1, bd = Infinity;
      for (let i = 0; i < S.length; i++) if (d[i] < bd) { bd = d[i]; bi = i; }
      pick[k] = bi; if (bi >= 0) d[bi] = Infinity;
    }
    for (let k = 0; k < L.length; k++) {
      const l = L[k], s = S[pick[k]];
      if (!s) { l.intensity = 0; continue; }
      l.position.set(s.x, s.y, s.z);
      l.color.copy(s.color);
      l.distance = s.distance;
      const fl = s.flicker ? 0.78 + 0.12 * Math.sin(t * 13.1 + s.seed) + 0.1 * Math.sin(t * 29.7 + s.seed * 3.1) : 1;
      l.intensity = s.intensity * fl * (this.flare ? this.flare(s) : 1);   // fx-react.js: lamps flare as you pass, and in a wave after a landing
    }
  }

  /** What kills a falling AABB at level time t: 'mover', 'fx' or null. Only things spanning that y are tested. */
  hit(t, x0, y0, z0, x1, y1, z1) {
    const B = this._boxes;
    for (const M of this.movers) {
      if (M.y1 < y0 - 0.5 || M.y0 > y1 + 0.5) continue;
      B.length = 0;
      moverBoxes(M.m, t, B);
      if (aabbHitsBoxes(B, x0, y0, z0, x1, y1, z1)) return 'mover';
    }
    for (const H of this.hazards) {
      const b = H.box;
      if (x1 > b[0] && x0 < b[3] && y1 > b[1] && y0 < b[4] && z1 > b[2] && z0 < b[5] && fxActive(H.f, t)) return 'fx';
    }
    return null;
  }
}

// ================================================================ relief normal maps
/**
 * Tangent-space normal map (OpenGL convention, +y = +v) derived from a texture's brightness with a Sobel
 * filter, at most 256 px. Returns a THREE.CanvasTexture in linear colour space, or null.
 */
export function normalMapFrom(tex, strength = 2.2) {
  const img = tex && tex.image;
  if (!img || !(img.width > 0)) return null;
  try {
    const S = Math.min(256, img.width, img.height);
    const c = document.createElement('canvas'); c.width = c.height = S;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, S, S);
    const src = g.getImageData(0, 0, S, S), d = src.data;
    const h = new Float32Array(S * S);
    for (let i = 0; i < S * S; i++) h[i] = (d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114) / 255;
    const at = (x, y) => h[((y + S) % S) * S + ((x + S) % S)];
    const out = g.createImageData(S, S), o = out.data;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const dx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
      const dy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
      let nx = -dx * strength, ny = dy * strength, nz = 1;
      const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
      const i = (y * S + x) * 4;
      o[i] = (nx * 0.5 + 0.5) * 255; o[i + 1] = (ny * 0.5 + 0.5) * 255; o[i + 2] = (nz * 0.5 + 0.5) * 255; o[i + 3] = 255;
    }
    g.putImageData(out, 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.NoColorSpace;
    t.wrapS = tex.wrapS; t.wrapT = tex.wrapT; t.repeat.copy(tex.repeat);
    return t;
  } catch (e) { console.info('[headfirst] relief normal map skipped', e); return null; }
}

// ================================================================ theme.wallAnim (the walls themselves: fx-walls.js)
export const WALL_MODES = ['scroll', 'drift', 'caustics', 'shimmer', 'flicker', 'hue'];
const WALL_DEFAULT_SPEED = { scroll: [0.4, 0], drift: [1.4, 0.5], caustics: [0.5, 0.3], shimmer: [1, 0], flicker: [1, 1], hue: [1, 0] };
/** Normalise theme.wallAnim; null when absent / 'none' / unknown. */
export function wallAnimSpec(a) {
  if (!a || !WALL_MODES.includes(a.mode)) return null;
  const sp = Array.isArray(a.speed) && a.speed.length >= 2 ? [+a.speed[0] || 0, +a.speed[1] || 0] : WALL_DEFAULT_SPEED[a.mode];
  const st = Number.isFinite(+a.strength) ? Math.min(1, Math.max(0, +a.strength)) : 0.5;
  return { mode: a.mode, speed: sp, strength: st, color: col(a.color, a.mode === 'caustics' ? '#bff4ff' : a.mode === 'flicker' ? '#ffb060' : '#ffffff') };
}
// Painted-surface shimmer (LevelData.floorMask, W*D, index x + z*W): 1 water, 2 lava / molten, 3 ice / glass.
// One-hot RGB mask texture, linear filtered, so the classes fade into each other instead of showing the grid.
export function floorMaskTexture(level) {
  const { W, D } = level, m = level.floorMask;
  if (!m || m.length !== W * D) return null;
  const px = new Uint8Array(W * D * 4);
  let any = false;
  const P = level.water;
  for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) {
    const c = m[x + z * W];
    if (c < 1 || c > 3) continue;
    if (P && x >= P.x0 && x <= P.x1 && z >= P.z0 && z <= P.z1) continue;   // the real pool keeps its own look
    px[(x + z * W) * 4 + c - 1] = 255; any = true;
  }
  if (!any) return null;
  const t = new THREE.DataTexture(px, W, D, THREE.RGBAFormat);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}

/**
 * Make an emissive-looking material fade with its own (longer) distance instead of the scene fog, so glowing
 * things loom out of the dark. `u` = { near: {value}, far: {value} } shared uniforms.
 */
export function glowFog(mat, u) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.glowNear = u.near; sh.uniforms.glowFar = u.far;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float glowNear; uniform float glowFar;')
      .replace('#include <fog_fragment>', `#ifdef USE_FOG
          gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, smoothstep(glowNear, glowFar, vFogDepth));
        #endif`);
  };
  mat.customProgramCacheKey = () => 'glowfog';
  mat.needsUpdate = true;
}

