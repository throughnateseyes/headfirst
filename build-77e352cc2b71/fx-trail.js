// HEADFIRST friend trail, the look (docs/DEPTH.md section 39). A thread of light in the friend's colour through the
// shaft, exactly where they fell, with hoops every third of a second of their fall (looking straight down a line shows
// almost nothing; hoops stacked into the depth show where it goes), and a bead of light that runs down it at the
// friend's own pace from the moment you drop, so you see whether you are ahead (you passed it) or behind (it is below).
// Brightest from just below you to two seconds ahead, dim beyond, gone above you and faint right in front of the lens,
// so it never hides what is coming. A stretch that a mover or a timed door will shut when you get there is drawn thin,
// dotted and dim; where steering was reversed the core is dashed.
//
// Built with the level and kept hidden until a trail is chosen, with buffers for the longest trail, so nothing is made
// or compiled during a fall (switching only refills the buffers). The colour never is hazard red, yellow or key gold:
// trailColor() turns those into rose and lime. Pure decoration: nothing here touches collision, speed or scoring.
import * as THREE from 'three';
import { BREAK, MIRROR, MAX_POINTS, timeAtY, sampleAt, TrailHazards } from './trail.js';
import * as MOV from './movers.js';

const QUIET = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const MAXSEG = MAX_POINTS, MAXRING = 640, RING_EVERY = 0.32, NB = 8;
export const CUE_SLACK = 1.0, CUE_SLACKS = [CUE_SLACK, 0.6, 0.35];

/** The player's colour as a guide light: { core, rim } (sRGB THREE.Color), red and orange turned rose, yellow and gold lime. */
export function trailColor(hex) {
  const c = new THREE.Color();
  try { c.setStyle(typeof hex === 'string' && hex ? hex : '#8fd0ff', THREE.SRGBColorSpace); } catch { c.set(0x8fd0ff); }
  const hsl = {}; c.getHSL(hsl, THREE.SRGBColorSpace);
  let h = hsl.h * 360, s = hsl.s;
  if (s > 0.2) {
    if (h >= 335 || h < 42) h = 332;            // hazard red, lid orange: rose
    else if (h < 78) h = 84;                     // hazard yellow, key gold: lime
  }
  s = Math.max(0.55, Math.min(0.95, s));
  const core = new THREE.Color().setHSL(h / 360, s, 0.74, THREE.SRGBColorSpace);
  // blue and cyan are the colour of ice, sky and water here: their core goes nearly white, and the edge carries the hue
  const cool = s > 0.2 && h > 165 && h < 250;
  if (cool) core.setHSL(h / 360, 0.95, 0.9, THREE.SRGBColorSpace);
  const rim = new THREE.Color().setHSL(h / 360, cool ? 1 : Math.min(0.8, s), cool ? 0.27 : 0.12, THREE.SRGBColorSpace);
  const tag = cool ? new THREE.Color().setHSL(h / 360, s, 0.74, THREE.SRGBColorSpace) : core;      // the HUD square and the phone button
  return { core, rim, css: `#${tag.getHexString(THREE.SRGBColorSpace)}` };
}

const HEAD = /* glsl */`
  uniform float uHere, uPulse, uK, uFar, uQuiet; uniform vec2 uBlk[${NB}]; uniform int uNB; uniform vec3 uCol, uRim;
  float t_blk(float t) { float b = 0.0; for (int i = 0; i < ${NB}; i++) { if (i >= uNB) break; if (t > uBlk[i].x && t < uBlk[i].y) b = 1.0; } return b; }
  // how much of the guide shows at time t of the friend's fall, at view distance d
  float t_seen(float t, float d) {
    float ahead = t - uHere;
    float a = smoothstep(-0.03, 0.1, ahead) * mix(0.3, 1.0, 1.0 - smoothstep(2.0, 5.0, ahead));
    a *= mix(0.12, 1.0, smoothstep(1.5, 8.0, d));            // right in front of the lens: faint
    return a * (1.0 - smoothstep(uFar * 0.75, uFar, d)) * uK;
  }
  // the bead: where the friend was at this moment of their fall, with a short glow on the stretch they had just passed
  float t_pulse(float t) { if (uPulse < -1.0) return 0.0; float p = t - uPulse; return exp(-p * p * 420.0) + (p < 0.0 ? 0.35 * exp(p * 9.0) : 0.0); }
`;

const LINE_VS = /* glsl */`
  attribute vec3 aA; attribute vec3 aB; attribute vec2 aT; attribute vec3 aS;
  uniform vec2 uRes; uniform float uYcut, uPx;
  varying float vT, vX, vD, vM;
  void main() {
    vec3 A = aA, B = aB; float tA = aT.x, tB = aT.y;
    // gone above you: cut the segment at your height
    if (A.y > uYcut && B.y > uYcut) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vT = 0.0; vX = 0.0; vD = 0.0; vM = 0.0; return; }
    if (A.y > uYcut) { float s = (A.y - uYcut) / max(A.y - B.y, 1e-4); A = mix(A, B, s); tA = mix(tA, tB, s); }
    vec4 va = modelViewMatrix * vec4(A, 1.0), vb = modelViewMatrix * vec4(B, 1.0);
    // and behind the lens: cut at the near plane, so nothing is projected through infinity
    float zn = -0.12;
    if (va.z > zn && vb.z > zn) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vT = 0.0; vX = 0.0; vD = 0.0; vM = 0.0; return; }
    if (va.z > zn) { float s = (va.z - zn) / (va.z - vb.z); va = mix(va, vb, s); tA = mix(tA, tB, s); }
    if (vb.z > zn) { float s = (vb.z - zn) / (vb.z - va.z); vb = mix(vb, va, s); tB = mix(tB, tA, s); }
    vec4 ca = projectionMatrix * va, cb = projectionMatrix * vb;
    vec2 sa = ca.xy / ca.w * uRes * 0.5, sb = cb.xy / cb.w * uRes * 0.5, dv = sb - sa;
    float L = length(dv); vec2 dir = L > 1e-3 ? dv / L : vec2(1.0, 0.0), nrm = vec2(-dir.y, dir.x);
    bool end = aS.x > 0.5; vec4 c = end ? cb : ca; float vz = end ? -vb.z : -va.z;
    // a thread a few pixels wide, a little wider near: half width in device pixels
    float hw = clamp(300.0 / vz, 5.0, 13.0) * uPx;
    c.xy += (nrm * aS.y * hw + dir * (end ? 1.0 : -1.0) * hw * 0.5) * 2.0 / uRes * c.w;
    gl_Position = c;
    vT = end ? tB : tA; vX = aS.y; vD = vz; vM = aS.z;
  }
`;
const LINE_FS = /* glsl */`
  ${HEAD}
  varying float vT, vX, vD, vM;
  void main() {
    float a = t_seen(vT, vD); if (a < 0.004) discard;
    float b = t_blk(vT), d = abs(vX);
    // across: a bright core, a thin dark edge (so it reads on ice and paint), then a soft glow of its own colour
    float cw = mix(0.3, 0.16, b), core = 1.0 - smoothstep(cw * 0.6, cw, d);
    float edge = (1.0 - smoothstep(cw + 0.12, cw + 0.26, d)) * (1.0 - core);
    float halo = (1.0 - smoothstep(cw, 1.0, d)); halo *= halo * (1.0 - b);
    if (vM > 0.5) core *= 0.4 + 0.6 * step(0.45, fract(vT * 4.0));            // reversed steering: a dashed core
    if (b > 0.5) a *= 0.5 * step(0.4, fract(vT * 9.0));                        // shut when you get there: thin, dim, dotted
    float p = t_pulse(vT) * (1.0 - b);
    vec3 col = mix(mix(uCol, uRim, edge), uCol, core);
    col = mix(col, vec3(1.0), p * core * 0.6);
    float alpha = clamp((core * 0.95 + edge * 0.85 + halo * (0.22 + 0.35 * p)) * a + p * core * 0.3 * a, 0.0, 1.0);
    gl_FragColor = vec4(col, alpha);
    #include <colorspace_fragment>
  }
`;
const RING_VS = /* glsl */`
  attribute vec3 iP; attribute float iT;
  uniform float uYcut;
  varying vec2 vUv; varying float vT, vD;
  void main() {
    vT = iT; vUv = position.xz;
    vec3 p = iP + vec3(position.x, 0.0, position.z) * 1.6;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vD = -mv.z;
    gl_Position = iP.y > uYcut ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * mv;
  }
`;
const RING_FS = /* glsl */`
  ${HEAD}
  varying vec2 vUv; varying float vT, vD;
  void main() {
    float a = t_seen(vT, vD) * mix(0.0, 1.0, smoothstep(3.0, 9.0, vD)); if (a < 0.004) discard;
    float r = length(vUv), w = max(fwidth(r), 1e-4), R = 0.8, b = t_blk(vT), dr = abs(r - R);
    // a hoop at least two pixels thick, with a dark edge and a soft inner glow
    float cw = max(0.045, w * 1.6), core = 1.0 - smoothstep(cw, cw + w * 1.2, dr);
    float edge = (1.0 - smoothstep(cw + max(0.07, w * 2.4), cw + max(0.1, w * 3.4), dr)) * (1.0 - core);
    float glow = r < R ? 0.12 * smoothstep(R * 0.55, R, r) : 0.0;
    if (b > 0.5) { float an = atan(vUv.y, vUv.x); a *= 0.5 * step(0.5, fract(an * 1.9099)); glow = 0.0; }   // shut: a broken hoop
    float p = t_pulse(vT) * (1.0 - b);
    vec3 col = mix(mix(uCol, uRim, edge), mix(uCol, vec3(1.0), p * 0.5), core);
    gl_FragColor = vec4(col, clamp((core * 0.97 + edge * 0.92 + glow * (1.0 + 3.0 * p)) * a * (0.8 + 0.6 * p), 0.0, 1.0));
    #include <colorspace_fragment>
  }
`;

export class TrailFx {
  constructor(game, level) {
    this.game = game; this.level = level;
    this.trail = null; this.hz = null; this.k = 0; this.want = 0; this.blk = []; this._next = 0; this._cue = null; this._cueT = -1;
    this.dropClock = null;
    const U = this.U = {
      uHere: { value: 0 }, uPulse: { value: -10 }, uK: { value: 0 }, uFar: { value: 200 }, uQuiet: { value: QUIET ? 1 : 0 },
      uBlk: { value: Array.from({ length: NB }, () => new THREE.Vector2(-1, -1)) }, uNB: { value: 0 },
      uCol: { value: new THREE.Color(1, 1, 1) }, uRim: { value: new THREE.Color(0, 0, 0) },
      uRes: { value: new THREE.Vector2(1280, 720) }, uYcut: { value: 1e5 }, uPx: { value: 1 },
    };
    // the thread: one quad per segment, buffers for the longest trail the format allows
    const g = this.lineGeo = new THREE.BufferGeometry();
    const nv = MAXSEG * 4;
    this.aA = new THREE.BufferAttribute(new Float32Array(nv * 3), 3); this.aB = new THREE.BufferAttribute(new Float32Array(nv * 3), 3);
    this.aT = new THREE.BufferAttribute(new Float32Array(nv * 2), 2); this.aS = new THREE.BufferAttribute(new Float32Array(nv * 3), 3);
    for (const a of [this.aA, this.aB, this.aT, this.aS]) a.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aA); g.setAttribute('aA', this.aA); g.setAttribute('aB', this.aB); g.setAttribute('aT', this.aT); g.setAttribute('aS', this.aS);
    const idx = new Uint32Array(MAXSEG * 6);
    for (let s = 0; s < MAXSEG; s++) { const v = s * 4, o = s * 6; idx[o] = v; idx[o + 1] = v + 1; idx[o + 2] = v + 2; idx[o + 3] = v + 2; idx[o + 4] = v + 1; idx[o + 5] = v + 3; }
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.setDrawRange(0, 6);
    const mat = (vs, fs, extra = {}) => new THREE.ShaderMaterial({ uniforms: U, vertexShader: vs, fragmentShader: fs, transparent: true, depthWrite: false, depthTest: true, fog: false, ...extra });
    this.line = new THREE.Mesh(g, mat(LINE_VS, LINE_FS, { side: THREE.DoubleSide }));
    // hoops: one instanced flat quad
    const rg = this.ringGeo = new THREE.InstancedBufferGeometry();
    const q = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
    rg.index = q.index; rg.setAttribute('position', q.getAttribute('position'));
    this.iP = new THREE.InstancedBufferAttribute(new Float32Array(MAXRING * 3), 3); this.iT = new THREE.InstancedBufferAttribute(new Float32Array(MAXRING), 1);
    this.iP.setUsage(THREE.DynamicDrawUsage); this.iT.setUsage(THREE.DynamicDrawUsage);
    rg.setAttribute('iP', this.iP); rg.setAttribute('iT', this.iT); rg.instanceCount = 1;
    this.rings = new THREE.Mesh(rg, mat(RING_VS, RING_FS, { side: THREE.DoubleSide, extensions: { derivatives: true } }));
    const grp = this.group = new THREE.Group();
    for (const m of [this.line, this.rings]) { m.frustumCulled = false; m.renderOrder = 905; m.userData.throughFog = true; m.matrixAutoUpdate = false; grp.add(m); }
    grp.visible = false;        // drawn once by the warm-up all the same (src/warmup.js walks hidden objects)
    game.levelGroup.add(grp);
    this._v2 = new THREE.Vector2(); this._p = [0, 0, 0];
  }

  /** Show a decoded trail (src/trail.js) in a player's colour; null hides it. Refills buffers, never makes new ones. */
  set(trail, colorHex) {
    if (!trail) { this.want = 0; return; }
    if (trail !== this.trail) this._fill(trail);
    const c = trailColor(colorHex);
    this.U.uCol.value.copy(c.core); this.U.uRim.value.copy(c.rim);
    this.want = 1; this.group.visible = true;
    this._cueT = -1; this._next = 0;
  }
  get shown() { return this.want > 0 ? this.trail : null; }
  _fill(tr) {
    this.trail = tr; this.dropClock = null;
    const A = this.aA.array, B = this.aB.array, T = this.aT.array, S = this.aS.array;
    let s = 0;
    for (let i = 0; i + 1 < tr.n && s < MAXSEG; i++) {
      if (tr.f[i + 1] & BREAK) continue;                           // a jump is a jump, never a line across the shaft
      const mir = tr.f[i + 1] & MIRROR ? 1 : 0;
      for (let k = 0; k < 4; k++) {
        const v = s * 4 + k;
        A[v * 3] = tr.x[i]; A[v * 3 + 1] = tr.y[i]; A[v * 3 + 2] = tr.z[i];
        B[v * 3] = tr.x[i + 1]; B[v * 3 + 1] = tr.y[i + 1]; B[v * 3 + 2] = tr.z[i + 1];
        T[v * 2] = tr.t[i]; T[v * 2 + 1] = tr.t[i + 1];
        S[v * 3] = k >> 1; S[v * 3 + 1] = k & 1 ? 1 : -1; S[v * 3 + 2] = mir;
      }
      s++;
    }
    for (const a of [this.aA, this.aB, this.aT, this.aS]) { a.needsUpdate = true; a.clearUpdateRanges && a.clearUpdateRanges(); a.addUpdateRange ? a.addUpdateRange(0, s * 4 * a.itemSize) : (a.updateRange = { offset: 0, count: s * 4 * a.itemSize }); }
    this.lineGeo.setDrawRange(0, Math.max(6, s * 6));
    // hoops at even moments of the fall, never inside a jump
    const P = this.iP.array, IT = this.iT.array, p = this._p;
    let r = 0, hint = 0;
    for (let tau = 0.45; tau < tr.dur - 0.2 && r < MAXRING; tau += RING_EVERY) {
      hint = sampleAt(tr, tau, p, hint);
      if (tr.f[hint + 1] & BREAK) continue;
      P[r * 3] = p[0]; P[r * 3 + 1] = p[1]; P[r * 3 + 2] = p[2]; IT[r] = tau; r++;
    }
    this.iP.needsUpdate = true; this.iT.needsUpdate = true;
    this.ringGeo.instanceCount = Math.max(1, r);
    try { this.hz = new TrailHazards(tr, this.level, MOV); } catch (e) { console.warn('[headfirst] trail hazards', e); this.hz = null; }
  }

  /** On the deck, for the shown trail: { go, wait } (wait: seconds to the next clear drop, or null), or null when nothing moves near the line. */
  cue() {
    if (!this.trail || !this.want || !this.hz || !this.hz.passes.length || this.game.mode !== 'deck') return null;
    const now = this.game.levelTime();
    if (this._cue && Math.abs(now - this._cueT) < 0.1) return this._cue;
    this._cueT = now;
    // go: every drop from now for the next second (time to step into the hatch; the answer is kept 0.1 s) meets the line
    // open all the way down
    // A line threaded tightly past something may never be open for a whole second: then a shorter window (step in
    // straight away), rather than calling it shut.
    let wait = null;
    for (const slack of CUE_SLACKS) if ((wait = this.hz.nextClear(now, slack, 8)) != null) break;
    this._cue = { go: wait === 0, wait };
    return this._cue;
  }

  update({ game, t, dt, camera }) {
    const U = this.U;
    const on = this.want > 0 && this.trail && (game.mode === 'deck' || game.mode === 'playing');
    const target = on ? 1 : 0;
    this.k += Math.sign(target - this.k) * Math.min(Math.abs(target - this.k), dt / 0.25);
    U.uK.value = this.k * this.k * (3 - 2 * this.k);
    this.group.visible = this.k > 0.001 && !!this.trail;
    if (!this.group.visible) return;
    const r = game.renderer;
    r.getDrawingBufferSize(this._v2); U.uRes.value.copy(this._v2); U.uPx.value = r.getPixelRatio();
    U.uFar.value = Math.max(90, game._glowU ? game._glowU.far.value : 160, game.scene.fog ? game.scene.fog.far : 0);
    const tr = this.trail, falling = game.mode === 'playing' && !game._deathCam;
    if (falling) {
      const here = timeAtY(tr, game.pos.y, this._hint || 0); this._hint = timeAtY.i;
      const mine = game.trailRec && game.trailRec.on ? game.trailRec.t : 0;
      U.uHere.value = here; U.uPulse.value = mine; U.uYcut.value = game.pos.y + 0.4;
      // where it will be shut if you follow at their pace from here: your drop moved by how far you are off their time
      if (t >= this._next && this.hz && this.hz.passes.length) { this._next = t + 0.25; this._setBlk(this.hz.blocked(t - here, this.blk, here)); }
    } else {
      U.uHere.value = 0; U.uPulse.value = -10; U.uYcut.value = 1e5; this._hint = 0;
      if (t >= this._next && this.hz && this.hz.passes.length && game.mode === 'deck') { this._next = t + 0.2; this._setBlk(this.hz.blocked(t + 0.3, this.blk)); }
    }
  }
  _setBlk(n) {
    const B = this.U.uBlk.value; n = Math.min(n, NB);
    for (let i = 0; i < NB; i++) { if (i < n) B[i].set(this.blk[i * 2], this.blk[i * 2 + 1]); else B[i].set(-1, -1); }
    this.U.uNB.value = n;
  }
  warm() { return []; }
  dispose() { this.trail = null; this.hz = null; }
}
