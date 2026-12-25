// The Night Before's own touches (drawing and sound only, nothing here can be hit):
//   smoke   puffs climbing out of every chimney on a steady beat (level.fx kind 'smoke': { at, size: [radius, rise], period })
//   strings every bulb hung across the shaft glows and twinkles (materials with `bulb: true`)
//   trail   sparks the sleigh leaves behind it
//   lights  the bulbs of the big tree, dark until you land; then they light from the bottom up, the star last, and after it
//           the eaves of every cottage round the green
//   bells   sleigh bells, once per fall, a moment before the sleigh (a mover with ease 'pass') comes into reach
// One or two draw calls each. All of it is a function of the level clock.
import * as THREE from 'three';
import { TREE_BULBS } from './models-xmas.js';
import { rotatedSize } from './models.js';

const PUFFS = 5, LIFE = 4.2;                          // puffs in the air per chimney, seconds a puff lasts
const BULB = ['#ff5a6a', '#4fe08a', '#5aa8ff', '#ffb860', '#ffe9b0'];
const FOG_V = '#include <fog_pars_vertex>', FOG_F = '#include <fog_pars_fragment>';
const fogU = () => ({ fogColor: { value: new THREE.Color() }, fogNear: { value: 1 }, fogFar: { value: 100 }, fogDensity: { value: 0 } });

const SMOKE_VS = /* glsl */`
  attribute vec4 iA; attribute vec4 iB; uniform float t; varying float vA; varying vec3 vN; varying float vF;
  ${FOG_V}
  void main() {
    float life = iB.y * ${PUFFS.toFixed(1)}, k = fract(t / life + iB.x), s = iA.w * (0.35 + 0.95 * sqrt(k)), sw = iB.w + k * 3.0;
    vec3 c = iA.xyz + vec3(sin(sw) * k * 1.3, k * iB.z, cos(sw * 0.8) * k * 1.3);
    float a = iB.w + k * 1.2; vec3 p = position; p.xz = mat2(cos(a), -sin(a), sin(a), cos(a)) * p.xz;
    vN = normalize(p); vA = smoothstep(0.0, 0.08, k) * smoothstep(1.0, 0.55, k);
    vec4 mvPosition = viewMatrix * vec4(c + p * s, 1.0); vF = abs(dot(normalize(mat3(viewMatrix) * vN), normalize(mvPosition.xyz))); gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;
const SMOKE_FS = /* glsl */`
  varying float vA; varying vec3 vN; varying float vF;
  ${FOG_F}
  void main() {
    float up = vN.y * 0.5 + 0.5;
    gl_FragColor = vec4(mix(vec3(0.24, 0.27, 0.46), vec3(0.78, 0.83, 0.98), up), vA * 0.8 * smoothstep(0.05, 0.75, vF));
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;
const BULB_VS = /* glsl */`
  attribute vec4 iA; attribute vec4 iC; uniform float t; uniform float a; uniform float halo; varying vec3 vC; varying float vL; varying vec2 vU;
  ${FOG_V}
  void main() {
    float on = step(0.0, a - iC.w), age = max(0.0, a - iC.w);
    float tw = 0.8 + 0.2 * sin(t * 3.0 + iA.x * 7.0 + iA.y * 5.0 + iA.z * 9.0);
    vL = on * (tw + 1.6 * exp(-age * 5.0)); vC = iC.rgb; vU = position.xy * 2.0;
    vec4 mvPosition = viewMatrix * vec4(iA.xyz + (halo > 0.5 ? vec3(0.0) : position * iA.w), 1.0);
    if (halo > 0.5) mvPosition.xyz += vec3(position.xy * iA.w * 5.2 * min(1.0, vL), 0.35);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;
const BULB_FS = /* glsl */`
  uniform float halo; varying vec3 vC; varying float vL; varying vec2 vU;
  ${FOG_F}
  void main() {
    if (vL < 0.01) discard;
    float g = max(0.0, 1.0 - length(vU));
    gl_FragColor = halo > 0.5 ? vec4(vC * g * g * 0.3 * vL, 1.0) : vec4(vC * (0.75 + 0.5 * vL), 1.0);
    #include <colorspace_fragment>
    #ifdef USE_FOG
      if (halo < 0.5) gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, 0.6 * smoothstep(fogNear, fogFar, vFogDepth));
      else gl_FragColor.rgb *= 1.0 - smoothstep(fogNear, fogFar, vFogDepth);
    #endif
  }`;

// a spark is left at a fixed place on the sleigh's line and glows for a second and a half after the sleigh has passed it
const TRAIL_VS = /* glsl */`
  attribute vec4 iA; attribute vec4 iB; uniform float t; uniform vec3 pA; uniform vec3 pD; uniform vec4 pT; varying float vK; varying vec2 vU;
  ${FOG_V}
  void main() {
    float run = pT.x * pT.z, L = length(pD), at = (iB.y * L + pT.w * 0.5) / L * run, now = mod(t / pT.x + pT.y, 1.0) * pT.x, age = now - at; if (age < 0.0) age += pT.x;
    float k = clamp(age / (0.7 + iB.z * 0.8), 0.0, 1.0); vK = (1.0 - k) * (0.6 + 0.4 * sin(t * 22.0 + iB.w * 40.0)); vU = position.xy * 2.0;
    vec3 dir = pD / L, side = vec3(-dir.z, 0.0, dir.x), c = pA + pD * iB.y + side * iA.z + vec3(0.0, iA.y - age * 1.4 * iB.z - 0.2, 0.0);
    vec4 mvPosition = viewMatrix * vec4(c, 1.0); mvPosition.xy += position.xy * iA.w * 4.0 * (1.0 - k * 0.6); gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;
const TRAIL_FS = /* glsl */`
  varying float vK; varying vec2 vU;
  ${FOG_F}
  void main() {
    float g = max(0.0, 1.0 - length(vU)), s = max(0.0, 1.0 - abs(vU.x * vU.y) * 26.0) * g; gl_FragColor = vec4(vec3(1.0, 0.86, 0.72) * (g * g * g + s * 0.7) * vK * 1.5, 1.0);
    #include <colorspace_fragment>
    #ifdef USE_FOG
      gl_FragColor.rgb *= 1.0 - smoothstep(fogNear, fogFar, vFogDepth);
    #endif
  }`;

/** Does this level carry anything for this module? */
export const hasXmas = (level) => !!(level.theme && level.theme.xmas);

export class Xmas {
  constructor(game, level) {
    this.game = game; this.level = level; this.meshes = [];
    this.clock = { value: 0 }; this.since = { value: -1 }; this.landT = null;
    this._smoke((level.fx || []).filter((f) => f.kind === 'smoke'));
    this._lights(level.models || []);
    this._strings(level);
    this._trail((level.movers || []).filter((m) => m.ease === 'pass'));
    this.sleighs = (level.movers || []).filter((m) => m.ease === 'pass').map((m) => ({ y: m.a[1], rung: false }));
    this.bells = null; this.bellsUrl = level.theme.xmas.bells || '';
  }
  _add(geo, mat, name) {
    const m = new THREE.Mesh(geo, mat);
    m.name = name; m.matrixAutoUpdate = false; m.frustumCulled = false;
    this.game.levelGroup.add(m); this.meshes.push(m);
    return m;
  }
  _instanced(base, attrs, n) {
    const g = new THREE.InstancedBufferGeometry();
    g.index = base.index; g.setAttribute('position', base.getAttribute('position'));
    for (const [k, a] of Object.entries(attrs)) g.setAttribute(k, new THREE.InstancedBufferAttribute(a, 4));
    g.instanceCount = n;
    return g;
  }
  _smoke(list) {
    if (!list.length) return;
    list.sort((p, q) => q.at[1] - p.at[1]);
    const n = list.length * PUFFS, A = new Float32Array(n * 4), B = new Float32Array(n * 4);
    list.forEach((f, i) => { for (let k = 0; k < PUFFS; k++) { const j = (i * PUFFS + k) * 4; A.set([...f.at, f.size[0]], j); B.set([k / PUFFS + i * 0.137, f.period || LIFE / PUFFS, f.size[1], i * 2.4 + k * 1.7], j); } });
    this._add(this._instanced(new THREE.SphereGeometry(1, 14, 10), { iA: A, iB: B }, n),
      new THREE.ShaderMaterial({ vertexShader: SMOKE_VS, fragmentShader: SMOKE_FS, uniforms: { t: this.clock, ...fogU() }, fog: true, transparent: true, depthWrite: false }), 'xmas:smoke');
  }
  _lights(models) {
    const P = [], C = [], col = BULB.map((c) => new THREE.Color(c));
    const put = (x, y, z, s, k, at) => { P.push(x, y, z, s); C.push(col[k].r, col[k].g, col[k].b, at); };
    let ring = 0;
    for (const m of models) {
      const [ax, ay, az] = m.at;
      if (m.model === 'xmas_tree') for (const [x, y, z, k] of TREE_BULBS) put(ax + x, ay + y, az + z, k === 4 ? 0.9 : 0.34, k, k === 4 ? 2.7 : 0.35 + (y / 12.5) * 2.2);
      if (m.model === 'snow_cottage') {                 // bulbs all round under the eaves
        const [sx, , sz] = rotatedSize(m.model, m.rot || 0), d = 3 + (ring++ % 8) * 0.12, n = 5;
        for (let k = 0; k < n; k++) { const u = (k + 0.5) / n; put(ax + u * sx, ay + 1.62, az + 0.12, 0.2, k % 4, d + k * 0.03); put(ax + u * sx, ay + 1.62, az + sz - 0.12, 0.2, (k + 1) % 4, d + k * 0.03); put(ax + 0.12, ay + 1.62, az + u * sz, 0.2, (k + 2) % 4, d + k * 0.03); put(ax + sx - 0.12, ay + 1.62, az + u * sz, 0.2, (k + 3) % 4, d + k * 0.03); }
      }
    }
    this._bulbs(P, C, [0, 1], 'xmas');
  }
  _bulbs(P, C, kinds, name) {
    const n = P.length / 4; if (!n) return;
    for (const halo of kinds) {
      this._add(this._instanced(halo ? new THREE.PlaneGeometry(1, 1) : new THREE.BoxGeometry(1, 1, 1), { iA: new Float32Array(P), iC: new Float32Array(C) }, n),
        new THREE.ShaderMaterial({ vertexShader: BULB_VS, fragmentShader: BULB_FS, uniforms: { t: this.clock, a: this.since, halo: { value: halo }, ...fogU() }, fog: true, ...(halo ? { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending } : {}) }), `${name}:${halo ? 'halos' : 'bulbs'}`);
    }
  }
  _strings(level) {
    const mats = level.materials || [], is = mats.map((m) => (m && m.bulb ? new THREE.Color(m.color) : null)), P = [], C = [], { W, D, H, voxels: v } = level;
    for (let y = 1, i = W * D; y < H; y++) for (let z = 0; z < D; z++) for (let x = 0; x < W; x++, i++) { const c = v[i] && is[v[i]]; if (c) { P.push(x + 0.5, y + 0.5, z + 0.5, 0.62); C.push(c.r, c.g, c.b, -1e4); } }
    this._bulbs(P, C, [1], 'xmas:strings');
  }
  _trail(list) {
    if (!list.length) return;
    const n = 70, A = new Float32Array(n * list.length * 4), B = new Float32Array(n * list.length * 4), dirs = [];
    list.forEach((m, i) => { for (let k = 0; k < n; k++) { const r = (q) => { const s = Math.sin(k * 12.9898 + q * 78.233 + i * 3.7) * 43758.5453; return s - Math.floor(s); }; A.set([r(1) * 1.7, (r(2) - 0.5) * 1.8, (r(3) - 0.5) * 2, 0.16 + r(4) * 0.22], (i * n + k) * 4); B.set([i, r(5), r(6), r(7)], (i * n + k) * 4); } });
    const m = list[0]; dirs.push(m.b[0] - m.a[0], m.b[1] - m.a[1], m.b[2] - m.a[2]);
    this._add(this._instanced(new THREE.PlaneGeometry(1, 1), { iA: A, iB: B }, n * list.length), new THREE.ShaderMaterial({ vertexShader: TRAIL_VS, fragmentShader: TRAIL_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: true,
      uniforms: { t: this.clock, pA: { value: new THREE.Vector3(...m.a) }, pD: { value: new THREE.Vector3(...dirs) }, pT: { value: new THREE.Vector4(m.period, m.phase || 0, m.duty || 0.8, m.size[0] > m.size[2] ? m.size[0] : m.size[2]) }, ...fogU() } }), 'xmas:trail');
  }
  warm() { return this.meshes; }
  update({ game, t }) {
    this.clock.value = t;
    // landed: the tree answers. Back on the deck for another fall: dark again
    const down = game.mode === 'landed' || game.mode === 'floor' || game.mode === 'done';
    if (down && this.landT == null) this.landT = t; else if (!down) this.landT = null;
    this.since.value = this.landT == null ? -1 : Math.max(0, t - this.landT);
    this._ring(game);
  }
  // the bells once more, for the ending
  jingle(sfx) {
    const ctx = sfx && sfx.ctx;
    if (!ctx || !this.bells) return;
    try { const src = ctx.createBufferSource(), g = ctx.createGain(); src.buffer = this.bells; g.gain.value = 0.8; src.connect(g).connect(sfx.master); src.start(); } catch { /* silent */ }
  }
  _ring(game) {
    const sfx = game.sfx, ctx = sfx && sfx.ctx;
    if (!ctx || !this.sleighs.length || !this.bellsUrl) return;
    if (!this._asked) {
      this._asked = true;
      fetch(this.bellsUrl, { priority: 'low' }).then((r) => (r.ok ? r.arrayBuffer() : null)).then((b) => (b ? ctx.decodeAudioData(b) : null)).then((b) => { this.bells = b; }).catch(() => {});
    }
    for (const s of this.sleighs) {
      const over = game.mode === 'playing' ? game.pos.y - s.y : Infinity;
      if (over > 95) s.rung = false;
      else if (over > 0 && over < 85 && !s.rung && this.bells) {
        s.rung = true;
        this.jingle(sfx);
      }
    }
  }
  dispose() { /* the level group takes the meshes, their geometry and materials */ }
}
