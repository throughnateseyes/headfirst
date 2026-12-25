// HEADFIRST timed movers (docs/DEPTH.md section 14): a warning look readable from far above.
//  - The moving body gets glowing edge bars plus a glowing top plate: calm (cool) while the path is open,
//    heating to orange / white during the last 0.5 s before it closes, hot while it blocks.
//  - A faint outline (edge bars) marks where the body sits when the path is closed.
// All timed movers share one additive mesh (one draw call). Blocking is precomputed per period against the
// core tube around the safe path, so "time until it closes" is a table lookup per frame.
import * as THREE from 'three';
import { moverPose, moverBoxes } from './movers.js';
import { WARN_GLSL } from './fx-warn.js';

const BAR = 0.13;
const WARN = 0.5;
const CALM = new THREE.Color('#2bffb0'), WARM = new THREE.Color('#ffb020'), HOT = new THREE.Color('#ff3a1a'), WHITE = new THREE.Color('#ffffff');

function periodOf(m) {
  if (m.kind === 'rotor') { const n = Math.max(1, m.arms | 0); return Math.abs(m.speed) > 1e-6 ? (Math.PI * 2) / Math.abs(m.speed) / n : 4; }
  return m.period > 0 ? m.period : 4;
}

// The glowing bars and plates as painted, bevelled metal: which face a pixel is on follows from where it sits in its box.
function gateMaterial() {
  const m = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aL, aH; varying vec3 gL, gH; varying float gD;')
      .replace('#include <project_vertex>', '#include <project_vertex>\ngL = aL; gH = aH; gD = -mvPosition.z;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 gL, gH; varying float gD;\n${WARN_GLSL}`)
      .replace('#include <opaque_fragment>', `{
        vec3 k = abs(gL) / max(gH, vec3(1e-3)); vec4 f; float up = 0.0;
        if (gH.y < 0.05 || (k.y >= k.x && k.y >= k.z)) { f = vec4(gL.xz, gH.xz); up = sign(gL.y + 1e-4); } else if (k.x >= k.z) f = vec4(gL.zy, gH.zy); else f = vec4(gL.xy, gH.xy);
        vec2 uv = f.z >= f.w ? f.xy : f.yx;
        outgoingLight = min(wPaint(outgoingLight * 1.12, uv, f, up, 0.6, 0.2, 0.0, gD), vec3(1.0));
        diffuseColor.a *= mix(0.45, 1.0, smoothstep(1.5, 9.0, gD));        // right at the eye it must not fill the screen
      }\n#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'gate-warn';
  return m;
}

export class TimedFx {
  constructor(level, group, list, opts = {}) {
    this.items = []; this.W = level.W; this.D = level.D;
    const sp = level.safePath, r = (opts.core || 0.5) + 0.3;
    const boxes = [];
    for (const e of list) {
      const m = e.m, P = periodOf(m), N = 240;
      const blocked = new Uint8Array(N);
      let firstMid = -1, runStart = -1;
      for (let i = 0; i < N; i++) {
        const t = (i / N) * P;
        boxes.length = 0; moverBoxes(m, t, boxes);
        let hit = 0;
        for (let k = 0; k < boxes.length && !hit; k += 6) {
          const yy = Math.max(0, Math.min(level.H - 1, Math.floor((boxes[k + 1] + boxes[k + 4]) / 2)));
          const gx = sp ? sp[yy * 2] : level.W / 2, gz = sp ? sp[yy * 2 + 1] : level.D / 2;
          if (gx + r > boxes[k] && gx - r < boxes[k + 3] && gz + r > boxes[k + 2] && gz - r < boxes[k + 5]) hit = 1;
        }
        blocked[i] = hit;
      }
      // closed pose: middle of the first blocked run (in sample order, wrapping)
      for (let i = 0; i < N; i++) if (blocked[i] && !blocked[(i + N - 1) % N]) { runStart = i; break; }
      if (runStart >= 0) { let j = runStart; while (blocked[j % N] && j < runStart + N) j++; firstMid = ((runStart + j) / 2) % N; }
      // seconds until the next closing, per sample (0 when blocked)
      const until = new Float32Array(N);
      if (blocked.some((b) => b)) {
        let next = Infinity;
        for (let pass = 0; pass < 2; pass++) for (let i = N - 1; i >= 0; i--) {
          if (blocked[i]) next = 0; else next += P / N;
          until[i] = next;
        }
      } else until.fill(1e9);
      const closed = firstMid >= 0 ? moverPose(m, (firstMid / N) * P, {}) : null;
      this.items.push({ m, P, N, blocked, until, closed });
    }
    // capacity: bars per item (body 12 + plate 1 + outline 12; rotor arms: 4 bars per arm, x2) * 8 verts
    let cap = 0;
    for (const it of this.items) cap += it.m.kind === 'rotor' ? Math.max(1, it.m.arms | 0) * 26 : 26;
    this.cap = cap;
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(cap * 8 * 3), 3); this.pos.setUsage(THREE.DynamicDrawUsage);
    this.col = new THREE.BufferAttribute(new Float32Array(cap * 8 * 4), 4); this.col.setUsage(THREE.DynamicDrawUsage);
    // the same point inside its own box, and the box's half size: what the stripes and bevels are laid on
    this.loc = new THREE.BufferAttribute(new Float32Array(cap * 8 * 3), 3); this.loc.setUsage(THREE.DynamicDrawUsage);
    this.half = new THREE.BufferAttribute(new Float32Array(cap * 8 * 3), 3); this.half.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.pos); g.setAttribute('color', this.col); g.setAttribute('aL', this.loc); g.setAttribute('aH', this.half);
    const idx = new Uint32Array(cap * 36);
    const F = [0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6, 0, 4, 5, 0, 5, 1, 1, 5, 6, 1, 6, 2, 2, 6, 7, 2, 7, 3, 3, 7, 4, 3, 4, 0];
    for (let b = 0; b < cap; b++) for (let k = 0; k < 36; k++) idx[b * 36 + k] = b * 8 + F[k];
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    this.mesh = new THREE.Mesh(g, gateMaterial());
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 5;
    group.add(this.mesh);
    this._c = new THREE.Color(); this._pose = {}; this._n = 0;
    this.heat = new Float32Array(this.items.length);
  }

  // one axis-aligned box (in a frame rotated by angle about the vertical through (cx, cz))
  // k: 0..1+ intensity -> alpha (normal blending, so the colour reads on bright and dark backgrounds alike)
  _box(x0, y0, z0, x1, y1, z1, c, k, cx = 0, cz = 0, ca = 1, sa = 0) {
    if (this._n >= this.cap) return;
    const P = this.pos.array, C = this.col.array, L = this.loc.array, S = this.half.array, hx = (x1 - x0) / 2, hy = (y1 - y0) / 2, hz = (z1 - z0) / 2, o = this._n * 24, oc = this._n * 32;
    const br = Math.min(1.35, 0.75 + k * 0.5), al = Math.min(1, k);
    for (let v = 0; v < 8; v++) {
      const x = (v + 1) & 2 ? x1 : x0, z = v & 2 ? z1 : z0, y = v & 4 ? y1 : y0;
      P[o + v * 3] = cx + ca * x - sa * z; P[o + v * 3 + 1] = y; P[o + v * 3 + 2] = cz + sa * x + ca * z;
      L[o + v * 3] = x === x1 ? hx : -hx; L[o + v * 3 + 1] = y === y1 ? hy : -hy; L[o + v * 3 + 2] = z === z1 ? hz : -hz;
      S[o + v * 3] = hx; S[o + v * 3 + 1] = hy; S[o + v * 3 + 2] = hz;
      C[oc + v * 4] = Math.min(1, c.r * br); C[oc + v * 4 + 1] = Math.min(1, c.g * br); C[oc + v * 4 + 2] = Math.min(1, c.b * br); C[oc + v * 4 + 3] = al;
    }
    this._n++;
  }
  // 12 edge bars of the box [x0..x1] etc. (+ optional top plate)
  _edges(x0, y0, z0, x1, y1, z1, c, k, plate, cx, cz, ca, sa) {
    const b = BAR;
    for (const y of [y0, y1]) {
      this._box(x0 - b, y - b, z0 - b, x1 + b, y + b, z0 + b, c, k, cx, cz, ca, sa);
      this._box(x0 - b, y - b, z1 - b, x1 + b, y + b, z1 + b, c, k, cx, cz, ca, sa);
      this._box(x0 - b, y - b, z0 - b, x0 + b, y + b, z1 + b, c, k, cx, cz, ca, sa);
      this._box(x1 - b, y - b, z0 - b, x1 + b, y + b, z1 + b, c, k, cx, cz, ca, sa);
    }
    for (const [x, z] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) this._box(x - b, y0, z - b, x + b, y1, z + b, c, k, cx, cz, ca, sa);
    if (plate) this._box(x0, y1 + 0.02, z0, x1, y1 + 0.04, z1, c, k * plate, cx, cz, ca, sa);
  }

  update(t, camY) {
    this._n = 0;
    const c = this._c;
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i], m = it.m;
      const u = ((t / it.P) % 1 + 1) % 1, s = Math.min(it.N - 1, Math.floor(u * it.N));
      const tw = it.until[s];
      const heat = it.blocked[s] ? 1 : tw < WARN ? 1 - tw / WARN : 0;
      this.heat[i] = heat;
      // colour: calm cyan -> warm amber -> hot red, flashing white near the close
      if (heat <= 0) c.copy(CALM);
      else if (heat < 0.6) c.copy(CALM).lerp(WARM, heat / 0.6);
      else c.copy(WARM).lerp(HOT, (heat - 0.6) / 0.4);
      const flash = heat > 0.5 && heat < 1 ? 0.5 + 0.5 * Math.sin(t * 40) : 0;
      if (flash > 0.5) c.lerp(WHITE, 0.35);
      const k = 0.8 + 0.4 * heat;
      const far = camY != null && Math.abs(camY - (m.kind === 'rotor' ? m.c[1] : m.a[1])) > 140;
      if (far) continue;
      const p = moverPose(m, t, this._pose);
      if (m.kind === 'rotor') {
        const n = Math.max(1, m.arms | 0), th = (m.thick > 0 ? m.thick : 1) / 2, hh = (m.height > 0 ? m.height : 1) / 2;
        const r0 = Math.max(0, m.r0 || 0), len = Math.max(r0, m.len || 0);
        for (let a = 0; a < n; a++) {
          const ang = p.angle + (a * Math.PI * 2) / n;
          this._edges(r0, p.y - hh, -th, len + th, p.y + hh, th, c, k, 0.5, p.x, p.z, Math.cos(ang), Math.sin(ang));
          if (it.closed) {
            const ca = it.closed.angle + (a * Math.PI * 2) / n;
            this._edges(r0, p.y - hh, -th, len + th, p.y + hh, th, c, 0.3 + 0.5 * heat, 0, p.x, p.z, Math.cos(ca), Math.sin(ca));
          }
        }
      } else {
        const sx = m.size[0] / 2, sy = m.size[1] / 2, sz = m.size[2] / 2;
        if (m.ease === 'pass') {                                    // a flyby lights its lane: two rails from wall to wall, under its runners
          const y = m.a[1] - sy, X = Math.abs(m.b[0] - m.a[0]) > 0.5, s = (X ? sz : sx) + 0.15, b = BAR * 0.8;
          for (const q of [-s, s]) { if (X) this._box(0, y - b, m.a[2] + q - b, this.W, y + b, m.a[2] + q + b, c, k * 0.9); else this._box(m.a[0] + q - b, y - b, 0, m.a[0] + q + b, y + b, this.D, c, k * 0.9); }
          continue;
        }
        this._edges(p.x - sx, p.y - sy, p.z - sz, p.x + sx, p.y + sy, p.z + sz, c, k, 0.5 + 0.3 * heat, 0, 0, 1, 0);
        if (it.closed) {
          const q = it.closed;
          this._edges(q.x - sx, q.y - sy, q.z - sz, q.x + sx, q.y + sy, q.z + sz, c, 0.3 + 0.5 * heat, 0, 0, 0, 1, 0);
        }
      }
    }
    this.mesh.geometry.setDrawRange(0, this._n * 36);
    this.pos.needsUpdate = true; this.col.needsUpdate = true; this.loc.needsUpdate = true; this.half.needsUpdate = true;
  }
}
