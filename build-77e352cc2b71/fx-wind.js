// HEADFIRST wind zones (docs/DEPTH.md section 15): long soft ribbons of air that run along each zone's push, visible
// from above before you enter the band; some gusts curl over at the head the way a painter draws wind. The loose
// stuff the wind carries (snow, dust, bubbles) belongs to the air particles, which read the same zones (fx-air.js).
// One instanced mesh for every zone of the level; the motion is in the vertex shader (level clock).
import * as THREE from 'three';
import { Q } from './quality.js';

const STYLE = {
  //          length, ribbons per block^3, speed mult, width, waviness, share that curl, colour, alpha
  gust:     { len: 6.5, dens: 0.0085, spd: 2.3, wid: 0.075, wob: 0.45, curl: 0.05, col: '#ffffff', a: 0.62 },
  current:  { len: 8.0, dens: 0.0075, spd: 1.7, wid: 0.11, wob: 0.9, curl: 0.0, col: '#9fd8ff', a: 0.5 },
  draft:    { len: 5.5, dens: 0.0075, spd: 1.9, wid: 0.07, wob: 0.6, curl: 0.05, col: '#ffd9a0', a: 0.5 },
  blizzard: { len: 5.5, dens: 0.0095, spd: 2.6, wid: 0.08, wob: 0.5, curl: 0.03, col: '#f4f8ff', a: 0.6 },
};
export const windSpeed = (z) => (STYLE[z.style] || STYLE.gust).spd;
const SEG = 26;

const VS = `
  uniform float t; uniform vec2 shaft; uniform float pxH; uniform float fadeFar;
  attribute vec4 aB; attribute vec4 aP; attribute vec4 aS; attribute vec3 aCol;
  varying float vA; varying vec2 vUv; flat varying vec3 vCol;
  // aB: base x, y, z, phase   aP: push x, z, speed, length   aS: waviness, alpha, width, curl (0 or 1)
  vec2 dir; float u0;
  vec3 at(float s){                                   // s: 0 head .. 1 tail
    float w = u0 - s * aP.w;                          // how far along its own path this bit is: the ribbon slides through its curve
    float str = max(0.0, s - aS.w * 0.4);
    vec3 p = vec3(0.0, sin(w * 0.55 + aB.w * 9.0) * aS.x, 0.0);
    p.xz = -dir * (str * aP.w) + vec2(-dir.y, dir.x) * cos(w * 0.41 + aB.w * 23.0) * aS.x * 0.8;
    if (aS.w > 0.5 && s < 0.4) {                      // the head rolls over into a loop
      float h = 1.0 - s / 0.4, an = h * 6.6, R = 0.85 * (1.0 - h * 0.62);
      p.xz += dir * sin(an) * R; p.y += 0.85 - cos(an) * R;
    }
    return p;
  }
  void main(){
    float L = max(length(aP.xy), 1e-3); dir = aP.xy / L;
    u0 = (t * aP.z + aB.w * 50.0) * max(L, 0.6);
    vec2 xz = mod(aB.xz + dir * u0, shaft);
    float s = position.x, e = 0.03;
    vec3 base = vec3(xz.x, aB.y, xz.y), p = base + at(s), q = base + at(min(1.0, s + e)), o = base + at(max(0.0, s - e));
    // fade near the walls (and where the ribbon wraps round), and breathe in and out along the way
    vec2 b = min(p.xz, shaft - p.xz), bh = min(xz, shaft - xz);
    float edge = smoothstep(0.0, 1.6, min(b.x, b.y)) * smoothstep(0.0, 2.2, min(bh.x, bh.y));
    float life = 0.45 + 0.55 * sin(t * (0.7 + aB.w) + aB.w * 40.0);
    vec3 eye = cameraPosition - p; float dist = length(eye);
    vec3 side = cross(normalize(o - q + vec3(1e-5)), eye / max(dist, 1e-3));
    side /= max(length(side), 0.15);
    float w = aS.z * (0.25 + 0.75 * pow(sin(3.14159 * clamp(s * 0.94 + 0.03, 0.0, 1.0)), 0.7));
    float px = w * projectionMatrix[1][1] * pxH * 0.5 / max(dist, 0.1);     // never thinner than a pixel: fade instead
    float grow = max(1.0, 0.9 / max(px, 1e-3)) * min(1.0, pxH * 0.0062 / max(px, 1e-3));   // and never a broad sash across the view
    p += side * w * grow * position.y;
    vUv = vec2(s, position.y); vCol = aCol;
    vA = aS.y * edge * life / pow(max(grow, 1.0), 0.7) * smoothstep(1.2, 5.0, dist) * (1.0 - smoothstep(fadeFar * 0.5, fadeFar, dist));
    gl_Position = vA < 0.006 ? vec4(0.0, 0.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(p, 1.0);
  }`;
const FS = `
  varying float vA; varying vec2 vUv; flat varying vec3 vCol;
  void main(){
    float y = 1.0 - vUv.y * vUv.y;
    float a = vA * y * y * smoothstep(0.0, 0.06, vUv.x) * (1.0 - smoothstep(0.3, 1.0, vUv.x) * 0.9);
    gl_FragColor = vec4(vCol * a, a * 0.45);           // half light, half body: shows on a pale sky and in the dark
  }`;

export class WindFx {
  constructor(level, group, zones, fadeFar = 120) {
    const W = level.W, D = level.D;
    const B = [], P = [], S = [], C = [];
    let rnd = 12345;
    const r = () => { rnd = (rnd * 1103515245 + 12345) & 0x7fffffff; return rnd / 0x7fffffff; };
    const c = new THREE.Color(), o = {};
    const quiet = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (const z of zones) {
      const st = STYLE[z.style] || STYLE.gust;
      try { c.set(z.color || st.col); } catch { c.set(st.col); }
      c.getRGB(o, THREE.SRGBColorSpace);
      const th = z.y1 - z.y0;
      const n = Math.round(Math.min(230, W * D * th * st.dens) * (0.45 + 0.55 * Q.particles) * (quiet ? 0.6 : 1));
      const L = Math.hypot(z.push[0], z.push[1]);
      for (let i = 0; i < n; i++) {
        const y = z.y0 + 1 + r() * Math.max(0.5, th - 2);
        const edge = Math.min(1, (y - z.y0) / 3, (z.y1 - y) / 3);       // fewer in the eased edges of the band
        B.push(r() * W, y, r() * D, r());
        P.push(z.push[0], z.push[1], st.spd * (0.8 + r() * 0.4) * (quiet ? 0.5 : 1), st.len * (0.6 + r() * 0.8) * Math.min(1.4, 0.5 + L / 4.5));
        S.push(st.wob * (0.5 + r()), st.a * (0.45 + r() * 0.55) * edge, st.wid * (0.6 + r() * 0.9), r() < st.curl ? 1 : 0);
        C.push(o.r, o.g, o.b);
      }
    }
    this.uni = { t: { value: 0 }, shaft: { value: new THREE.Vector2(W, D) }, fadeFar: { value: fadeFar }, pxH: { value: 720 } };
    if (!B.length) return;
    const g = new THREE.InstancedBufferGeometry(), pos = [], idx = [];
    for (let i = 0; i <= SEG; i++) { const s = (i / SEG) ** 1.6; pos.push(s, -1, 0, s, 1, 0); }   // more joints towards the head, where it may curl
    for (let i = 0; i < SEG; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
    const inst = (n, a, s) => g.setAttribute(n, new THREE.InstancedBufferAttribute(new Float32Array(a), s));
    inst('aB', B, 4); inst('aP', P, 4); inst('aS', S, 4); inst('aCol', C, 3);
    g.instanceCount = B.length / 4;
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: this.uni, vertexShader: VS, fragmentShader: FS,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, premultipliedAlpha: true,
    }));
    m.frustumCulled = false; m.renderOrder = 5;
    m.onBeforeRender = (rr) => { this.uni.pxH.value = rr.domElement.height; };
    group.add(m);
    this.mesh = m;
  }
  update(t) { this.uni.t.value = t; }
}
