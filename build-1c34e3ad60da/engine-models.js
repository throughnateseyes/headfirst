// HEADFIRST engine: voxel models (docs/DEPTH.md section 11 / 11a / 36).
//  - near the camera a model wears its sculpted skin (src/model-mesh.js: smooth, faceted or bevelled by its tags);
//  - meshModel: the greedy-meshed micro-voxels, for what is far away (a micro-voxel is under a pixel there) and for
//    low quality. Emissive palette entries go to a separate glow buffer in both.
//  - ModelLayer: merges every static instance into one lit + one glow mesh per 24-row height chunk (a handful of
//    draw calls for 130 instances), builds the collision grid from placedBoxes, collects model lights, and draws
//    mover bodies (mover.model) that move and turn with their mover.
// Surface grain and shine are done in the shader, in the model's own space.
import * as THREE from 'three';
import { buildModel, modelInfo, placedBoxes } from './models.js';
import { SEAT, sculptSampler } from './floor-sculpt.js';
import { sculptModel, modelStyle } from './model-mesh.js';
import { sinkDown, DOWN_SAFE } from './skin-mesh.js';
import { viewTop } from './build-util.js';
import { leanShader } from './fx-lean.js';
import { DEPTH_GLSL, bindDepth } from './depth-glsl.js';
import { Q } from './quality.js';

const AOF = [0.5, 0.68, 0.84, 1.0];
const FA = [0, 0, 1, 1, 2, 2], FS = [1, -1, 1, -1, 1, -1];
const CHUNK = 24;
const DETAIL = { high: 46, mid: 22, low: -1 };       // blocks up and down that show the sculpted skin

const _c = new THREE.Color(), _v = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
function lin(hex) { try { _c.set(hex || '#888888'); } catch { _c.set('#888888'); } return [_c.r, _c.g, _c.b]; }

/** Greedy mesh of a built (rotated) model. Positions in blocks from the model's min corner. */
export function meshModel(b) {
  const { nx, ny, nz, vox, palette } = b, res = b.res || 16, inv = 1 / res;
  const dims = [nx, ny, nz];
  // one empty cell all around, so a neighbour is a plain offset and never out of bounds
  const PX = nx + 2, PXZ = PX * (nz + 2), V = new vox.constructor(PXZ * (ny + 2)), ST = [1, PXZ, PX];
  for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) { const o = (z + y * nz) * nx; V.set(vox.subarray(o, o + nx), 1 + (z + 1) * PX + (y + 1) * PXZ); }
  const pal = palette.map((p) => (p ? { c: lin(p.color), e: Math.max(0, Math.min(1, +p.emissive || 0)) } : null));
  const out = [{ p: [], n: [], c: [], i: [] }, { p: [], n: [], c: [], i: [] }];   // lit, glow
  const q = [0, 0, 0];
  for (let f = 0; f < 6; f++) {
    const a = FA[f], s = FS[f], u = (a + 1) % 3, w = (a + 2) % 3;
    const nu = dims[u], nw = dims[w], su = ST[u], sw = ST[w];
    const mask = new Int32Array(nu * nw);
    for (let d = 0; d < dims[a]; d++) {
      // mask: palette index + 4 corner AO values (2 bits each), 0 = no face
      let any = false;
      for (let jw = 0; jw < nw; jw++) for (let ju = 0, i = 1 + PX + PXZ + d * ST[a] + jw * sw, m = jw * nu; ju < nu; ju++, i += su, m++) {
        const ci = V[i], o = i + s * ST[a];
        if (!ci || V[o]) { mask[m] = 0; continue; }
        let ao = 255;                                        // glowing cells are never shaded
        if (!(pal[ci] && pal[ci].e > 0.3)) {
          const u0 = V[o - su] ? 1 : 0, u1 = V[o + su] ? 1 : 0, w0 = V[o - sw] ? 1 : 0, w1 = V[o + sw] ? 1 : 0;
          ao = (u0 && w0 ? 0 : 3 - u0 - w0 - (V[o - su - sw] ? 1 : 0)) | (u1 && w0 ? 0 : 3 - u1 - w0 - (V[o + su - sw] ? 1 : 0)) << 2
            | (u1 && w1 ? 0 : 3 - u1 - w1 - (V[o + su + sw] ? 1 : 0)) << 4 | (u0 && w1 ? 0 : 3 - u0 - w1 - (V[o - su + sw] ? 1 : 0)) << 6;
        }
        mask[m] = ci | (ao << 8) | (1 << 20); any = true;
      }
      if (!any) continue;
      // greedy merge of equal keys
      for (let jw = 0; jw < nw; jw++) for (let ju = 0; ju < nu;) {
        const key = mask[ju + jw * nu];
        if (!key) { ju++; continue; }
        let wu = 1; while (ju + wu < nu && mask[ju + wu + jw * nu] === key) wu++;
        let ww = 1;
        outer: while (jw + ww < nw) { for (let k = 0; k < wu; k++) if (mask[ju + k + (jw + ww) * nu] !== key) break outer; ww++; }
        for (let l = 0; l < ww; l++) for (let k = 0; k < wu; k++) mask[ju + k + (jw + l) * nu] = 0;
        const ci = key & 255, ao = (key >> 8) & 255, P = pal[ci] || { c: [1, 0, 1], e: 0 };
        const glow = P.e > 0.3, B = out[glow ? 1 : 0];
        const vi = B.p.length / 3, plane = (s > 0 ? d + 1 : d) * inv;
        const sh = glow ? 0.8 + 0.45 * P.e : 1;
        const cs = s > 0 ? [[0, 0], [1, 0], [1, 1], [0, 1]] : [[0, 0], [0, 1], [1, 1], [1, 0]];
        const aov = [0, 0, 0, 0];
        for (let k = 0; k < 4; k++) {
          const cu = cs[k][0], cw = cs[k][1];
          q[a] = plane; q[u] = (ju + cu * wu) * inv; q[w] = (jw + cw * ww) * inv;
          B.p.push(q[0], q[1], q[2]);
          B.n.push(a === 0 ? s : 0, a === 1 ? s : 0, a === 2 ? s : 0);
          // AO corner index in the mask: k0 (-u,-w) k1 (+u,-w) k2 (+u,+w) k3 (-u,+w)
          const ck = cu ? (cw ? 2 : 1) : (cw ? 3 : 0);
          const v = (ao >> (ck * 2)) & 3; aov[k] = v;
          const kk = AOF[v] * sh;
          B.c.push(P.c[0] * kk, P.c[1] * kk, P.c[2] * kk);
        }
        if (aov[0] + aov[2] < aov[1] + aov[3]) B.i.push(vi + 1, vi + 2, vi + 3, vi + 1, vi + 3, vi);
        else B.i.push(vi, vi + 1, vi + 2, vi, vi + 2, vi + 3);
        ju += wu;
      }
    }
  }
  out.res = res;
  return out;
}

// The sculpted models of the last stages (colours included), so a restart or the next stage does not build them again.
const sculpts = new Map();
function sculpt(key, b, style) {
  let m = sculpts.get(key);
  if (!m) {
    const pal = b.palette.map((p) => { if (!p) return null; const e = Math.max(0, Math.min(1, +p.emissive || 0)); return { c: lin(p.color), glow: e > 0.3, k: e > 0.3 ? 0.8 + 0.45 * e : 1 }; });
    m = sculptModel(b, pal, style);
    if (sculpts.size > 80) sculpts.delete(sculpts.keys().next().value);
    sculpts.set(key, m);
  }
  return m;
}

/** Surface of the models: fine grain, the shared lamp and key light with a shine by kind; glowing parts get a hot core. */
function surface(mat, glow) {
  const prev = mat.onBeforeCompile, lean = Q.tier !== 'high';
  mat.onBeforeCompile = (sh, r) => {
    if (prev) prev(sh, r);
    bindDepth(sh);
    if (lean) { leanShader(sh, { mode: glow ? 'modelGlow' : 'model', low: !Q.round, far: /glowFar/.test(sh.fragmentShader) ? 'glowFar' : '' }); return; }
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aGloss; varying vec3 vGP; varying vec3 vGW; varying vec3 vGN; varying float vGl;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGP = position; vGW = (modelMatrix * vec4(position, 1.0)).xyz; vGN = mat3(modelMatrix) * normal; vGl = aGloss;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vGP; varying vec3 vGW; varying vec3 vGN; varying float vGl;
        ${DEPTH_GLSL}
        float gHash(vec3 p){ p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
        // value noise, Shader Skills glsl/noise.glsl (valueNoise 3D)
        float gVN(vec3 p){ vec3 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(gHash(i), gHash(i + vec3(1, 0, 0)), f.x), mix(gHash(i + vec3(0, 1, 0)), gHash(i + vec3(1, 1, 0)), f.x), f.y),
                     mix(mix(gHash(i + vec3(0, 0, 1)), gHash(i + vec3(1, 0, 1)), f.x), mix(gHash(i + vec3(0, 1, 1)), gHash(i + vec3(1, 1, 1)), f.x), f.y), f.z); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 gN = normalize(vGN), gV = normalize(cameraPosition - vGW); float gF = max(dot(gN, gV), 0.0), gHi = 0.0;
        float gr = gVN(vGP * 22.0) * 0.6 + gVN(vGP * 7.0) * 0.4;
        ${glow ? `vec3 gc = diffuseColor.rgb;
        vec3 gR = reflect(-gV, gN); float cut = 0.5 + 0.5 * sin(dot(gR, vec3(2.3, 3.1, 1.7)) * 2.2);
        gc /= max(1.0, max(gc.r, max(gc.g, gc.b)));
        diffuseColor.rgb = gc * (0.58 + 0.34 * gF + 0.3 * cut) * (0.94 + 0.12 * gr) + (gc * 0.5 + 0.5) * cut * cut * pow(gF, 3.0) * 0.4;
        vec2 gL = dLight(gN, gN, vGW, gV, vGl); gHi = gL.y * 0.5;`
    : `vec3 g2 = gN * gN; diffuseColor.rgb *= (0.88 + 0.24 * gr) * dot(g2, vec3(0.88, gN.y > 0.0 ? 1.0 : 0.6, 0.76));
        vec2 gL = dLight(gN, gN, vGW, gV, vGl); diffuseColor.rgb *= gL.x; gHi = gL.y;`}`)
      .replace('#include <opaque_fragment>', `outgoingLight += (vec3(0.3) + diffuseColor.rgb) * gHi${glow ? '' : ' * dLamp'};\n#include <opaque_fragment>`);
  };
  const key = mat.customProgramCacheKey ? mat.customProgramCacheKey() : '';
  mat.customProgramCacheKey = () => key + '|model' + (glow ? 'G' : 'L') + (lean ? Q.tier : '');
  return mat;
}

// the sphere around a list of points (three.js does the same, several times slower)
function sphereOf(P) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let j = 0; j < 3; j++) { const q = P[i + j]; if (q < lo[j]) lo[j] = q; if (q > hi[j]) hi[j] = q; }
  const c = lo.map((q, j) => (q + hi[j]) / 2); let r = 0;
  for (let i = 0; i < P.length; i += 3) { const d = (P[i] - c[0]) ** 2 + (P[i + 1] - c[1]) ** 2 + (P[i + 2] - c[2]) ** 2; if (d > r) r = d; }
  return new THREE.Sphere(new THREE.Vector3(...c), Math.sqrt(r));
}

// Merged geometry of placed parts: [{ M: { p, n, c, i }, at: [x, y, z], rot, sx, sz, gloss }]
function merge(list) {
  let nv = 0, ni = 0;
  for (const e of list) { nv += e.M.p.length / 3; ni += e.M.i.length; }
  const P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), C = new Float32Array(nv * 3), G = new Float32Array(nv), I = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let v = 0, k = 0;
  for (const { M, at, rot, sx, sz, gloss } of list) {
    const n = M.p.length / 3, p = M.p, m = M.n;
    for (let i = 0, o = v * 3; i < n * 3; i += 3, o += 3) {
      const x = p[i], z = p[i + 2], a = m[i], b = m[i + 2];
      P[o] = at[0] + (rot === 0 ? x : rot === 1 ? sz - z : rot === 2 ? sx - x : z); P[o + 1] = at[1] + p[i + 1]; P[o + 2] = at[2] + (rot === 0 ? z : rot === 1 ? x : rot === 2 ? sz - z : sx - x);
      N[o] = rot === 0 ? a : rot === 1 ? -b : rot === 2 ? -a : b; N[o + 1] = m[i + 1]; N[o + 2] = rot === 0 ? b : rot === 1 ? a : rot === 2 ? -b : -a;
    }
    C.set(M.c, v * 3); G.fill(gloss, v, v + n);
    for (let i = 0; i < M.i.length; i++) I[k++] = M.i[i] + v;
    v += n;
  }
  const g = new THREE.BufferGeometry(); g.userData.down = sinkDown(P, I, 0, I.length);
  g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  g.setAttribute('color', new THREE.BufferAttribute(C, 3)); g.setAttribute('aGloss', new THREE.BufferAttribute(G, 1));
  g.setIndex(new THREE.BufferAttribute(I, 1)); g.boundingSphere = sphereOf(P);
  return g;
}

/** Rotate a point given in blocks from the min corner at rot 0, for `rot` quarter turns (+x -> +z), size [sx, sz]. */
function rotPoint(px, pz, sx, sz, rot) {
  for (let k = 0; k < rot; k++) { const nx = sz - pz, nz = px; px = nx; pz = nz; const t = sx; sx = sz; sz = t; }
  return [px, pz];
}

export class ModelLayer {
  /**
   * @param game Game (levelGroup, glow fog helper)
   * @param level LevelData
   * @param mats { lit, glow } materials to use (the engine sets up fog / darkness on them)
   */
  constructor(game, level, mats) {
    const t0 = performance.now();
    this.stats = { instances: 0, kinds: 0, meshes: 0, verts: 0, boxes: 0, lights: 0, errors: 0, ms: 0 };
    this.lights = [];
    this.boxes = [];
    this.movers = [];
    this.group = new THREE.Group();
    game.levelGroup.add(this.group);
    const cache = new Map(), fine = Q.round;
    // { lo: [lit, glow], hi: the same or null, gloss, info }, unturned
    const getMesh = (name, opts) => {
      const key = name + '|' + JSON.stringify(opts.colors || null) + '|' + (opts.variant | 0) + '|' + (opts.seed | 0);
      let m = cache.get(key);
      if (m === undefined) {
        try {
          const b = buildModel(name, opts), info = modelInfo(name), st = modelStyle(info.tags);
          m = { lo: meshModel(b), hi: fine ? sculpt(key, b, st.style) : null, gloss: st.gloss, info };
        } catch (e) { console.warn('[headfirst] model', name, e); m = null; this.stats.errors++; }
        cache.set(key, m);
      }
      return m;
    };
    this._getMesh = getMesh;
    const lit = surface(mats.lit, false), glow = surface(mats.glow, true);
    this.mats = { lit, glow };

    // ---- static instances merged per height chunk
    const chunks = new Map();
    const list = Array.isArray(level.models) ? level.models : [], carved = sculptSampler(level);
    // on a sculpted floor small props stand on the drawn surface; their collision stays on the half-block grid below it
    const seat = (inst, info, rot) => {
      if (!carved || info.anchor !== 'floor' || inst.at[1] > 8) return 0;
      const s = rot & 1 ? [info.size[2], info.size[0]] : [info.size[0], info.size[2]]; if (Math.max(s[0], s[1]) > SEAT) return 0;
      let h = 0; for (const [u, v] of [[0.5, 0.5], [0.3, 0.3], [0.7, 0.3], [0.3, 0.7], [0.7, 0.7]]) h += carved(inst.at[0] + s[0] * u, inst.at[2] + s[1] * v) / 5;
      const d = 1 + h - inst.at[1]; return Math.abs(d) < 0.6 ? d - 0.02 : 0;
    };
    for (const inst of list) {
      if (!inst || typeof inst.model !== 'string' || !Array.isArray(inst.at)) continue;
      const rot = (((inst.rot | 0) % 4) + 4) % 4;
      const opts = { colors: inst.colors, variant: inst.variant | 0, seed: inst.seed | 0 };
      const M = getMesh(inst.model, opts);
      if (!M) continue;
      const info = M.info;
      const [ax, y0, az] = inst.at.map(Number), ay = y0 + seat(inst, info, rot);
      const ck = Math.floor(ay / CHUNK);
      let C = chunks.get(ck);
      if (!C) chunks.set(ck, C = []);
      C.push({ M, at: [ax, ay, az], rot, sx: info.size[0], sz: info.size[2], gloss: M.gloss });
      this.stats.instances++;
      // collision (static boxes, behave like solid blocks)
      try { const bx = placedBoxes(inst); for (let k = 0; k < bx.length; k += 6) this.boxes.push(bx.slice(k, k + 6)); } catch { /* */ }
      // light
      if (info.light && Array.isArray(info.light.at)) {
        const [lx, lz] = rotPoint(+info.light.at[0] || 0, +info.light.at[2] || 0, info.size[0], info.size[2], rot);
        _c.set(info.light.color || '#ffd080');
        this.lights.push({ x: ax + lx, y: ay + (+info.light.at[1] || 0), z: az + lz, color: _c.clone(), intensity: Math.max(2, (+info.light.intensity || 1) * 10), distance: 9, flicker: 1, seed: this.lights.length * 2.7 });
      }
    }
    this.lods = [];
    for (const [ck, C] of chunks) {
      const e = { y0: ck * CHUNK, y1: (ck + 1) * CHUNK, lo: [], hi: [] };
      for (const k of fine ? ['lo', 'hi'] : ['lo']) for (let gi = 0; gi < 2; gi++) {
        const parts = C.filter((q) => q.M[k][gi].p.length).map((q) => ({ ...q, M: q.M[k][gi] }));
        if (!parts.length) continue;
        const m = new THREE.Mesh(merge(parts), gi ? glow : lit);
        m.matrixAutoUpdate = false; m.updateMatrix(); m.visible = k === 'lo';
        this.group.add(m); e[k].push(m);
        this.stats.meshes++; this.stats.verts += m.geometry.attributes.position.count;
      }
      const tri = (L) => L.reduce((n, m) => n + m.geometry.index.count / 3, 0), dn = e.lo.reduce((n, m) => n + m.geometry.userData.down / 3, 0);
      e.top = Math.max(...[...e.lo, ...e.hi].map((m) => m.geometry.boundingSphere.center.y + m.geometry.boundingSphere.radius));
      e.tris = { lo: tri(e.lo), hi: tri(e.hi), down: dn };
      this.lods.push(e);
    }
    const safe = DOWN_SAFE * Math.hypot(level.W, level.D);
    this.reach = null;                            // (height) => blocks of detail, set by build-voxels.js where a stage is crowded
    const pick = (y, top = Infinity) => {
      const d = Math.min(DETAIL[Q.tier] ?? 22, this.reach ? this.reach(y) : Infinity);
      for (const e of this.lods) { const near = e.hi.length > 0 && d > 0 && y > e.y0 - d * 0.6 && y < e.y1 + d; for (const m of e.hi) m.visible = near && e.y0 < top; for (const m of e.lo) { m.visible = !near && e.y0 < top; const g = m.geometry; g.drawRange.count = y > e.top + safe ? g.index.count - g.userData.down : g.index.count; } }
    };
    game.parts.push({ update: ({ camera }) => pick(camera.position.y, viewTop(camera)) });

    // ---- mover bodies: a model centred on the mover's pose (slider: box centre; rotor: axis), turning with it
    for (const mv of Array.isArray(level.movers) ? level.movers : []) {
      if (!mv || typeof mv.model !== 'string') continue;
      const MM = getMesh(mv.model, { colors: mv.colors, variant: mv.variant | 0, seed: mv.seed | 0 });
      if (!MM) continue;
      const M = MM.hi || MM.lo;
      const o = new THREE.Group();
      let sx = 0, sy = 0, sz = 0;
      for (let k = 0; k < M[0].p.length; k += 3) { sx = Math.max(sx, M[0].p[k]); sy = Math.max(sy, M[0].p[k + 1]); sz = Math.max(sz, M[0].p[k + 2]); }
      for (let k = 0; k < M[1].p.length; k += 3) { sx = Math.max(sx, M[1].p[k]); sy = Math.max(sy, M[1].p[k + 1]); sz = Math.max(sz, M[1].p[k + 2]); }
      for (let gi = 0; gi < 2; gi++) {
        if (!M[gi].p.length) continue;
        const me = new THREE.Mesh(merge([{ M: M[gi], at: [0, 0, 0], rot: 0, sx: 0, sz: 0, gloss: MM.gloss }]), gi ? glow : lit);
        me.position.set(-sx / 2, -sy / 2, -sz / 2);
        o.add(me); this.stats.meshes++;
      }
      // scale the model to the mover's box (keeps proportions; fits the largest box side)
      if (mv.kind !== 'rotor' && Array.isArray(mv.size) && mv.fit !== false) {
        const k = Math.min(mv.size[0] / Math.max(sx, 1e-3), mv.size[1] / Math.max(sy, 1e-3), mv.size[2] / Math.max(sz, 1e-3));
        if (k < 0.999 || k > 1.25) o.scale.setScalar(Math.max(0.3, Math.min(3, k)));
      }
      this.group.add(o);
      const e = { m: mv, o, yaw: +mv.yaw || 0, rope: null };
      if (mv.rope && Array.isArray(mv.pivot)) {                    // a thin rope from the hook above to the top of the body
        e.rope = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1, 0.12), new THREE.MeshLambertMaterial({ color: new THREE.Color(mv.rope) }));
        e.top = (mv.size ? mv.size[1] : 1) / 2; this.group.add(e.rope); this.stats.meshes++;
      }
      this.movers.push(e);
    }
    this.modelMovers = new Set(this.movers.map((e) => e.m));

    // ---- collision grid: per-cell lists of box indices (cells a box overlaps)
    const W = level.W, D = level.D, WD = W * D;
    this.grid = this.boxes.length ? new Map() : null;
    this.maxY = -Infinity;
    for (let bi = 0; bi < this.boxes.length; bi++) {
      const b = this.boxes[bi];
      if (b[4] > this.maxY) this.maxY = b[4];
      for (let y = Math.floor(b[1]); y < Math.ceil(b[4]); y++) for (let z = Math.floor(b[2]); z < Math.ceil(b[5]); z++) for (let x = Math.floor(b[0]); x < Math.ceil(b[3]); x++) {
        const k = x + z * W + y * WD;
        let a = this.grid.get(k); if (!a) this.grid.set(k, a = []);
        a.push(bi);
      }
    }
    this.W = W; this.WD = WD;
    this.stats.kinds = [...cache.values()].filter(Boolean).length;
    this.stats.boxes = this.boxes.length; this.stats.lights = this.lights.length;
    this.stats.ms = Math.round(performance.now() - t0);
  }

  /** Model boxes registered in cell (x, y, z), or null. */
  cellBoxes(x, y, z) {
    if (!this.grid || y > this.maxY) return null;
    return this.grid.get(x + z * this.W + y * this.WD) || null;
  }

  update(t, moverPose, pose) {
    for (const e of this.movers) {
      moverPose(e.m, t, pose);
      e.o.position.set(pose.x, pose.y, pose.z);
      e.o.rotation.y = e.yaw - (pose.angle || 0);
      if (e.rope) {
        const [px, py, pz] = e.m.pivot, dx = px - pose.x, dy = py - pose.y - e.top, dz = pz - pose.z, l = Math.hypot(dx, dy, dz) || 1;
        e.rope.position.set(pose.x + dx / 2, pose.y + e.top + dy / 2, pose.z + dz / 2); e.rope.scale.y = l;
        e.rope.quaternion.setFromUnitVectors(UP, _v.set(dx / l, dy / l, dz / l));
        e.o.rotation.z = Math.max(-0.5, Math.min(0.5, -dx / l)); e.o.rotation.x = Math.max(-0.5, Math.min(0.5, dz / l));
      }
    }
  }
}
