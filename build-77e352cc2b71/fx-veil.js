// HEADFIRST veils (LevelData.veils, docs/DEPTH.md section 9): bands of cloud / mist / smoke / ink / steam / snow
// that you fall THROUGH. Each band is cut into thin slabs (one mesh, one draw call for every veil of the level).
// A slab is not a painted sheet: every pixel integrates the piece of volume its view ray crosses inside that slab,
// out of one tiling 3D noise texture that also stores how much lies above each point, so the tops are lit and the
// undersides fall into shade. The slabs are depth tested, so obstacles sit inside the volume. Inside a band the engine
// shrinks sight toward 40 - 34 * density blocks (see `at`, used by game.js to blend the fog). No collision.
import * as THREE from 'three';
import { Q } from './quality.js';

export const VEIL_STYLES = ['cloud', 'mist', 'smoke', 'ink', 'steam', 'snow'];
const STYLE_COLOR = { cloud: '#ffffff', mist: '#c9d3dc', smoke: '#5a5560', ink: '#14121c', steam: '#e9f1f2', snow: '#f2f7ff' };
const EASE = 3;   // blocks over which sight eases in / out at the band's edges
const SLABS = { high: 11, mid: 7, low: 4 };   // per band; the total thickness seen through is the same in every tier
//             cover: share of open sky   soft: edge softness   ext: extinction per block   size: blocks per noise tile   wisp: share of fine detail   rise: blocks a second
const LOOK = {
  cloud: { cover: 0.5, soft: 0.16, ext: 0.30, size: 26, wisp: 0.34, rise: 0.0, shade: 0.62 },
  mist: { cover: 0.34, soft: 0.42, ext: 0.13, size: 34, wisp: 0.3, rise: 0.1, shade: 0.4 },
  smoke: { cover: 0.43, soft: 0.22, ext: 0.24, size: 22, wisp: 0.46, rise: 0.5, shade: 0.75 },
  ink: { cover: 0.47, soft: 0.13, ext: 0.28, size: 20, wisp: 0.55, rise: -0.25, shade: 0.55 },
  steam: { cover: 0.44, soft: 0.3, ext: 0.2, size: 18, wisp: 0.5, rise: 1.6, shade: 0.35 },
  snow: { cover: 0.3, soft: 0.5, ext: 0.12, size: 24, wisp: 0.6, rise: -0.8, shade: 0.35 },
};

function col(c, fb) { const k = new THREE.Color(); try { k.set(typeof c === 'string' && c ? c : fb); } catch { k.set(fb); } return k; }

// ---- one tiling 32^3 noise texture for the whole game. r: billowing body, g: fine detail, b: how much body lies above
let _noise = null;
export function noise3D() {
  if (_noise) return _noise;
  const S = 32, N = S * S * S;
  let seed = 7;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const smooth = (x) => x * x * x * (x * (x * 6 - 15) + 10);   // quinticFade, shader-skills noise.glsl
  const octave = (F) => {
    const L = new Float32Array(F * F * F); for (let i = 0; i < L.length; i++) L[i] = rnd();
    const out = new Float32Array(N), i0 = new Int32Array(S), i1 = new Int32Array(S), w = new Float32Array(S);
    for (let i = 0; i < S; i++) { const p = (i * F) / S, a = Math.floor(p); i0[i] = a; i1[i] = (a + 1) % F; w[i] = smooth(p - a); }
    for (let z = 0, o = 0; z < S; z++) for (let y = 0; y < S; y++) {
      const za = i0[z] * F * F, zb = i1[z] * F * F, ya = i0[y] * F, yb = i1[y] * F, wz = w[z], wy = w[y];
      for (let x = 0; x < S; x++, o++) {
        const a = i0[x], b = i1[x], wx = w[x];
        const l = (p) => L[p + a] + (L[p + b] - L[p + a]) * wx;
        const c0 = l(za + ya), c1 = l(za + yb), c2 = l(zb + ya), c3 = l(zb + yb);
        const d0 = c0 + (c1 - c0) * wy, d1 = c2 + (c3 - c2) * wy;
        out[o] = d0 + (d1 - d0) * wz;
      }
    }
    return out;
  };
  const a = octave(4), b = octave(8), c = octave(16), d = octave(8), e = octave(16);
  const body = new Float32Array(N), data = new Uint8Array(N * 4);
  let lo = 1, hi = 0;
  // billows: folding the octaves makes rounded lobes split by creases (the idea of billowFbm, shader-skills noise.glsl)
  for (let i = 0; i < N; i++) { const v = a[i] * 0.56 + Math.abs(b[i] * 2 - 1) * 0.28 + c[i] * 0.16; body[i] = v; if (v < lo) lo = v; if (v > hi) hi = v; }
  for (let i = 0; i < N; i++) body[i] = (body[i] - lo) / (hi - lo);
  for (let z = 0, o = 0; z < S; z++) for (let y = 0; y < S; y++) for (let x = 0; x < S; x++, o++) {
    let up = 0; for (let k = 1; k <= 5; k++) up += body[z * S * S + ((y + k) % S) * S + ((x + (k >> 1)) % S)];
    data[o * 4] = body[o] * 255; data[o * 4 + 1] = (d[o] * 0.55 + e[o] * 0.45) * 255; data[o * 4 + 2] = (up / 5) * 255; data[o * 4 + 3] = 255;
  }
  const t = new THREE.Data3DTexture(data, S, S, S);
  t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.minFilter = t.magFilter = THREE.LinearFilter; t.unpackAlignment = 4;
  t.needsUpdate = true;
  return (_noise = t);
}

const VS = `
  uniform float fogFar;
  attribute vec4 aV; attribute vec4 aL; attribute vec4 aM; attribute vec3 aCol; attribute vec4 aD;
  varying vec3 vWP; varying float vDist;
  flat varying vec4 vV; flat varying vec4 vL; flat varying vec4 vM; flat varying vec3 vCol; flat varying vec4 vD;
  void main(){
    vV = aV; vL = aL; vM = aM; vCol = aCol; vD = aD; vWP = position;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vDist = -mv.z;
    gl_Position = projectionMatrix * mv;
    if (abs(position.y - cameraPosition.y) > fogFar) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);   // past the end of sight: draw nothing
  }`;
const FS = `
  precision highp sampler3D;
  uniform float t; uniform vec3 fogCol; uniform float fogNear; uniform float fogFar; uniform sampler3D noise; uniform vec3 lit; uniform float bright;
  varying vec3 vWP; varying float vDist;
  flat varying vec4 vV;   // y0, y1, slab thickness, density
  flat varying vec4 vL;   // cover, soft, extinction, blocks per tile
  flat varying vec4 vM;   // detail share, rise, shade, seed
  flat varying vec3 vCol; flat varying vec4 vD;   // drift x, z
  // interleavedGradientNoise: shader-skills noise.glsl (Jimenez 2014)
  float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
  // phaseHG: shader-skills volume.glsl, without the 1 / 4 pi (an art value, not radiance)
  float phaseHG(float mu, float g){ float g2 = g * g; return (1.0 - g2) / pow(max(1.0 + g2 - 2.0 * g * mu, 1e-4), 1.5); }
  void main(){
    vec3 rd = normalize(vWP - cameraPosition);
    float fg = smoothstep(fogNear, fogFar, vDist);
    float eye = smoothstep(0.2, 4.0, distance(vWP, cameraPosition));   // slabs dissolve before they reach the eye
    if (fg > 0.995 || eye < 0.01) discard;
    // the stretch of this pixel's ray inside the slab, sampled at a dithered point so slabs join without a seam
    float ds = min(vV.z / max(abs(rd.y), 0.2), vV.z * 3.5);
    vec3 p = vWP + rd * ds * (ign(gl_FragCoord.xy) - 0.5);
    float edge = min(p.y - vV.x, vV.y - p.y);
    float prof = smoothstep(-0.4, 3.2, edge);                         // ragged, thinning top and bottom, no flat lid
    vec3 q = vec3(p.x + vD.x * t, p.y * 1.35 - vM.y * t, p.z + vD.y * t) / vL.w + vM.w;
    vec4 n = texture(noise, q);
    float fine = texture(noise, q * 2.7 + vec3(0.0, t * 0.012, 0.37)).g;
    float body = n.r * (1.0 - vM.x * 0.5) + fine * vM.x * 0.5;
    float dens = smoothstep(vL.x, vL.x + vL.y, body + (prof - 1.0) * 0.42) * prof;
    float a = 1.0 - exp(-dens * vL.z * vV.w * ds * 2.7);              // Beer's law over the stretch
    a *= eye * (1.0 - fg * 0.85);
    if (a < 0.004) discard;
    // light from the hatch far above: what lies over this point shades it; thin edges let the light through
    float over = clamp((n.b - 0.25) * 1.5, 0.0, 1.0) * mix(0.55, 1.0, clamp((vV.y - p.y) / max(vV.y - vV.x, 1.0), 0.0, 1.0));
    float sun = exp(-over * vM.z * 2.6);
    float rim = (1.0 - dens) * 0.35 + 0.1 * min(phaseHG(rd.y, 0.45), 3.0);
    vec3 shadow = vCol * mix(vec3(1.0), vec3(0.62, 0.68, 0.84), vM.z);
    vec3 c = mix(shadow * (1.0 - 0.35 * vM.z), vCol, sun) + lit * rim * sun * 0.4;
    // a veil darker than the air round it shows by its lit edge, not by its body
    float dk = 1.0 - smoothstep(0.1, 0.45, max(vCol.r, max(vCol.g, vCol.b)));
    c = c * bright + lit * dk * dens * (1.0 - dens) * mix(0.7, 1.0, bright) * (0.5 + 0.5 * sun);
    c = mix(c, fogCol, fg);
    gl_FragColor = vec4(c + (ign(gl_FragCoord.yx) - 0.5) / 255.0, a);
  }`;

export class Veils {
  constructor(level, group) {
    this.list = (Array.isArray(level.veils) ? level.veils : []).filter((v) => v && Number.isFinite(+v.y0) && Number.isFinite(+v.y1) && +v.y1 > +v.y0).slice(0, 6).map((v, i) => {
      const style = VEIL_STYLES.includes(v.style) ? v.style : 'cloud';
      const density = Math.min(1, Math.max(0, Number.isFinite(+v.density) ? +v.density : 0.6));
      return {
        y0: +v.y0, y1: +v.y1, style, density, seed: i * 0.37 + 0.11,
        color: col(v.color, STYLE_COLOR[style]),
        drift: Array.isArray(v.drift) ? [+v.drift[0] || 0, +v.drift[1] || 0] : [0.6, 0.25],
        sight: 40 - 34 * density,
      };
    });
    // fogCol is in display space: the engine writes the linear fog colour, the draw hook below converts it
    this.uni = { t: { value: 0 }, fogCol: { value: new THREE.Color() }, fogNear: { value: 30 }, fogFar: { value: 160 } };
    if (!this.list.length) return;
    const th = level.theme || {};
    const lit = col(th.sun, '#ffffff').lerp(col(th.ambient, '#ffffff'), 0.3);
    const srgb = (c) => { const o = {}; c.getRGB(o, THREE.SRGBColorSpace); return new THREE.Color().setRGB(o.r, o.g, o.b, THREE.LinearSRGBColorSpace); };
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...this.uni, fogCol: { value: new THREE.Color() }, noise: { value: noise3D() }, lit: { value: srgb(lit) }, bright: { value: 1 } },
      vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    });
    this._srgb = srgb; this.mat = mat;
    const m = this.mesh = new THREE.Mesh(this._geometry(level), mat);
    m.frustumCulled = false; m.renderOrder = 4;
    const half = () => m.geometry.index.count / 2;
    m.onBeforeRender = (r, s, cam) => {
      // slabs are stored twice, bottom up and top down: draw the far ones first whichever way you look
      const down = cam.matrixWorld.elements[9] > 0 || this.list.every((v) => cam.position.y > v.y1);
      m.geometry.setDrawRange(down ? 0 : half(), half());
      const f = this.uni.fogCol.value, u = mat.uniforms.fogCol.value;
      f.getRGB(u, THREE.SRGBColorSpace);
    };
    this._level = level;
    group.add(m);
  }
  _geometry(level) {
    const W = level.W, D = level.D, P = [], A = [], Lk = [], M = [], C = [], Dr = [], I = [];
    const e = -1.6;   // reaches into the grooves behind the wall plane; the walls hide the rest
    const quads = [];
    for (const v of [...this.list].sort((a, b) => a.y0 - b.y0)) {
      const th = v.y1 - v.y0, n = Math.max(3, Math.min(SLABS[Q.tier] + 3, Math.round((SLABS[Q.tier] * th) / 11))), k0 = LOOK[v.style], c = this._srgb(v.color);
      for (let k = 0; k < n; k++) {
        const y = v.y0 + (k + 0.5) * (th / n), vi = P.length / 3;
        P.push(e, y, e, W - e, y, e, W - e, y, D - e, e, y, D - e);
        for (let q = 0; q < 4; q++) {
          A.push(v.y0, v.y1, th / n, v.density); Lk.push(k0.cover, k0.soft, k0.ext, k0.size); M.push(k0.wisp, k0.rise, k0.shade, v.seed);
          C.push(c.r, c.g, c.b); Dr.push(v.drift[0], v.drift[1], 0, 0);
        }
        quads.push(vi);
      }
    }
    for (const list of [quads, [...quads].reverse()]) for (const vi of list) I.push(vi, vi + 1, vi + 2, vi, vi + 2, vi + 3);
    const g = new THREE.BufferGeometry();
    const set = (n, a, s) => g.setAttribute(n, new THREE.Float32BufferAttribute(a, s));
    set('position', P, 3); set('aV', A, 4); set('aL', Lk, 4); set('aM', M, 4); set('aCol', C, 3); set('aD', Dr, 4);
    g.setIndex(I);
    return g;
  }
  /** 0..1: how lit the shaft is. In the dark a veil is only as bright as the lamp makes it, and flares light it up. */
  set bright(v) { if (this.mat) this.mat.uniforms.bright.value = v; }
  /** The detail level changed: rebuild the slabs (the same volume cut finer or coarser). */
  requality() { if (!this.mesh) return; const o = this.mesh.geometry; this.mesh.geometry = this._geometry(this._level); o.dispose(); }

  /** How deep the eye at height y is inside a veil: { k: 0..1, v } (the strongest one). */
  at(y, out = this._at || (this._at = { k: 0, v: null })) {
    let k = 0, best = null;
    for (const v of this.list) {
      if (y <= v.y0 || y >= v.y1) continue;
      const kk = Math.min(1, (y - v.y0) / EASE, (v.y1 - y) / EASE);
      const s = kk * (0.4 + v.density);
      if (s > k * (0.4 + (best ? best.density : 0))) { k = kk; best = v; }
    }
    out.k = k; out.v = best;
    return out;
  }
}
