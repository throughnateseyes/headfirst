// HEADFIRST watcher eyes (docs/DEPTH.md section 38): the giant frozen eyes in the walls of the ice stages turn to follow
// whoever is looking. Drawing only: a smooth glassy ball is drawn over the eye's blocks (at most 0.3 past them) (levelgen.js 'eyebeast',
// found by levelgen-depth.js finishFx into level.eyes) with an iris and pupil that slide towards the player. The blocks
// that can be hit stay exactly where they are. Each player sees the eyes looking at themselves (their own camera).
// Far away they drift after you slowly, a moment late; close by they lock on, the pupil narrows a touch, a lid lowers and
// a cold rim of light wakes round the iris. Quiet, no jump. Rimeglass Rift's watchers are colder and quicker.
import * as THREE from 'three';

const VS = /* glsl */`
  attribute vec4 iC;          // middle, radius of the drawn ball
  attribute vec3 iL;          // where the eye looked when it was carved (out of the wall)
  attribute vec3 iS, iI, iP, iK;   // sclera, iris, pupil, lid (sRGB)
  uniform vec3 pP, pV; uniform float t, quick;
  varying vec3 vN, vG, vS, vI, vP, vK, vO; varying float vLock;
  #include <fog_pars_vertex>
  void main() {
    vec3 w = iC.xyz + position * iC.w;
    vN = normalize(position);
    // where it looks: after where you were a moment ago when far, right at you when near
    float d = length(pP - iC.xyz), lag = mix(0.05, 0.55, smoothstep(10.0, 60.0, d)) / quick;
    vec3 to = normalize(pP - pV * lag - iC.xyz);
    float follow = smoothstep(110.0, 30.0, d), lock = smoothstep(26.0, 9.0, d);
    vec3 out_ = normalize(vec3(iL.x, 0.0, iL.z) + 1e-4);
    vec3 g = normalize(mix(iL, to, follow * (0.5 + 0.5 * lock)));
    float o = dot(g, out_); if (o < 0.12) g = normalize(g + out_ * (0.12 - o));      // never rolls back into the wall
    vG = g; vLock = lock; vO = out_;
    vS = iS; vI = iI; vP = iP; vK = iK;
    vec4 mvPosition = viewMatrix * vec4(w, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;

const FS = /* glsl */`
  uniform float t, quick;
  varying vec3 vN, vG, vS, vI, vP, vK, vO; varying float vLock;
  #include <fog_pars_fragment>
  float h21(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
  void main() {
    vec3 n = normalize(vN);
    float c = dot(n, vG), rr = acos(clamp(c, -1.0, 1.0));
    // axes on the eye: a1 across, a2 up
    vec3 a1 = normalize(cross(abs(vG.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), vG)), a2 = cross(vG, a1);
    float u = dot(n, a1), v = dot(n, a2), an = atan(v, u);
    float irisR = 0.68;
    // the white: cold, glazed, sunk into its socket at the sides (never a bright cartoon ball)
    vec3 col = mix(vS, vec3(0.58, 0.74, 0.88), 0.45);
    col = mix(col, vK * 0.9, 0.22 * smoothstep(0.8, 1.0, abs(sin(an * 6.0 + rr * 11.0 + sin(rr * 23.0)))) * smoothstep(1.0, 1.5, rr));
    // the iris: fibres, a dark limbal ring, a little cold light inside it
    float fib = 0.7 + 0.3 * sin(an * 27.0 + sin(an * 9.0) * 2.0) * (0.55 + 0.45 * h21(vec2(floor(an * 11.0), 1.0)));
    float iris = 1.0 - smoothstep(irisR - 0.03, irisR + 0.02, rr), ring = smoothstep(irisR - 0.18, irisR - 0.02, rr) * iris;
    vec3 ic = mix(vI, vec3(dot(vI, vec3(0.33))), 0.25) * fib * mix(1.2, 0.35, ring) * (0.75 + 0.5 * smoothstep(irisR, 0.15, rr));
    col = mix(col, ic, iris);
    // a slit pupil that narrows as it locks on
    float w = mix(0.17, 0.075, vLock) * (0.96 + 0.04 * sin(t * 0.6)), hgt = 0.36;
    float pq = pow(u / w, 2.0) + pow(v / hgt, 2.0);
    col = mix(col, vP, (1.0 - smoothstep(0.75, 1.05, pq)) * step(0.0, c));
    // a cold rim of light wakes round the iris when it has you
    col += vec3(0.5, 0.8, 1.0) * vLock * 0.45 * exp(-pow((rr - irisR) / 0.04, 2.0));
    // the upper lid lowers a touch as it locks on (drawn: the blocks of its hood stay where they are)
    // (above the iris wherever it looks, so it never shuts over the pupil)
    float lid = smoothstep(-0.03, 0.01, v - mix(0.84, 0.6, vLock) - 0.02 * sin(u * 9.0)) * step(-0.2, c);
    // light: lit from the ice above, dark into the socket, frost crazing over it like a pane of old ice
    float L = (0.55 + 0.45 * clamp(n.y * 0.5 + 0.5, 0.0, 1.0)) * mix(0.35, 1.0, smoothstep(-0.35, 0.65, dot(n, vO)));
    col *= L;
    col = mix(col, vK * 0.5 * L, lid);
    float cr = smoothstep(0.965, 1.0, abs(sin(dot(n, vec3(13.1, 7.3, 5.2)) * 2.7 + sin(dot(n, vec3(-4.1, 11.7, 3.3)) * 2.1) * 1.6)));
    col += vec3(0.7, 0.88, 1.0) * cr * 0.22 * L;
    vec3 hl = reflect(-normalize(vec3(0.3, 1.0, 0.4)), n);
    col += vec3(0.85, 0.95, 1.0) * pow(max(0.0, dot(hl, vG)), 50.0) * 0.35 * (1.0 - lid);
    gl_FragColor = vec4(min(col, vec3(1.0)), 1.0);
    #include <fog_fragment>
  }`;

const hex = (h) => { const v = parseInt(String(h).replace('#', ''), 16) || 0xffffff; return [(v >> 16 & 255) / 255, (v >> 8 & 255) / 255, (v & 255) / 255]; };

export class Eyes {
  constructor(game, level) {
    this.game = game; this.mesh = null;
    const eyes = (level && level.eyes) || [];
    if (!eyes.length) return;
    const base = new THREE.SphereGeometry(1, 30, 20), g = new THREE.InstancedBufferGeometry();
    g.index = base.index; g.setAttribute('position', base.getAttribute('position'));
    const n = eyes.length, C = new Float32Array(n * 4), L = new Float32Array(n * 3), cols = [0, 1, 2, 3].map(() => new Float32Array(n * 3));
    let lo = Infinity, hi = -Infinity;
    eyes.forEach((e, i) => {
      C.set([e.at[0], e.at[1], e.at[2], e.r + 0.3], i * 4); L.set(e.look, i * 3);   // at most 0.3 past its blocks (players judge distance by it); the corners that show through are white
      for (let k = 0; k < 4; k++) cols[k].set(hex(e.colors[k]), i * 3);
      lo = Math.min(lo, e.at[1]); hi = Math.max(hi, e.at[1]);
    });
    g.setAttribute('iC', new THREE.InstancedBufferAttribute(C, 4)); g.setAttribute('iL', new THREE.InstancedBufferAttribute(L, 3));
    ['iS', 'iI', 'iP', 'iK'].forEach((a, k) => g.setAttribute(a, new THREE.InstancedBufferAttribute(cols[k], 3)));
    g.instanceCount = n;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(level.W / 2, (lo + hi) / 2, level.D / 2), (hi - lo) / 2 + Math.max(level.W, level.D) + 8);
    base.dispose();
    const quiet = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.u = { pP: { value: new THREE.Vector3() }, pV: { value: new THREE.Vector3() }, t: { value: 0 }, quick: { value: (level.id === 'rimeglass-rift' ? 1.5 : 1) * (quiet ? 0.6 : 1) },
      fogColor: { value: new THREE.Color() }, fogNear: { value: 1 }, fogFar: { value: 100 }, fogDensity: { value: 0 } };
    const mat = new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: FS, uniforms: this.u, fog: true });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.name = 'react:eyes'; this.mesh.matrixAutoUpdate = false;
    game.levelGroup.add(this.mesh);
  }
  warm() { return this.mesh ? [this.mesh] : []; }
  update({ game, t, camera }) {
    if (!this.mesh) return;
    const u = this.u, falling = game.mode === 'playing' && !game._deathCam;
    u.t.value = t;
    u.pP.value.copy(falling ? game.pos : camera.position);
    if (falling) u.pV.value.copy(game.vel); else u.pV.value.set(0, 0, 0);
  }
  dispose() { /* the level group takes the mesh, its geometry and material */ }
}
