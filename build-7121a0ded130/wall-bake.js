// The wall paintings, redrawn once per painting on the GPU while the stage loads (docs/DEPTH.md section 36).
// The paintings are pixel art: a smooth line is a staircase and a soft blend is a pattern of dots. Next to carved rock and
// smooth blocks that looks like another game, so the stairs become brush strokes and the dots become the blend they stand
// for. The shapes stay where they are, so relief, marks and blocks cut from the painting still fit.
//   1 dots    a checkerboard of two near colours becomes their mean; an open sky is blended as a whole, clouds left alone
//   2 dir     which way the strokes run   3 along   smooth along them   4 across   sharpen across them
// 2 to 4 are the method of src/fx-floor.js (GroundBake): Kyprianidis and Kang, "Image and Video Abstraction by
// Coherence-Enhancing Filtering" (2011). The depth map is smoothed along the same strokes, or light would show the stairs.
import * as THREE from 'three';

const ENC = 'vec3 enc(vec3 c) { return pow(max(c, 0.0), vec3(1.0 / 2.2)); }\n';
const DOTS = ENC + /* glsl */`
  uniform sampler2D src, dep; uniform float cell, sky;
  vec3 S(vec2 u) { return enc(textureLod(src, u, 0.0).rgb); }
  float cloud(vec2 u) { return smoothstep(0.06, 0.2, textureLod(dep, u, 0.0).b); }
  void main() {
    vec3 c = S(vUv);
    if (sky > 0.5) {
      float k = 1.0 - cloud(vUv); vec3 s = c; float w = 1.0;
      if (k > 0.0) for (int j = -4; j <= 4; j++) for (int i = -3; i <= 3; i++) {
        vec2 u = vUv + vec2(float(i) * 1.37 + float(j) * 0.31, float(j) * 1.43) * cell; vec3 p = S(u), d = p - c;
        float g = (1.0 - smoothstep(0.1, 0.2, length(d))) * (1.0 - cloud(u)); s += p * g; w += g; }
      c = mix(c, s / w, k);
    } else {
      // a dot of the pattern differs from the four beside it and matches the four at its corners and the four two steps away
      vec2 x = vec2(cell, 0.0), y = vec2(0.0, cell);
      vec3 a0 = S(vUv + x), a1 = S(vUv - x), a2 = S(vUv + y), a3 = S(vUv - y), a = 0.25 * (a0 + a1 + a2 + a3);
      vec3 d0 = S(vUv + x + y), d1 = S(vUv - x + y), d2 = S(vUv + x - y), d3 = S(vUv - x - y);
      float gap = length(c - a), own = max(max(length(d0 - c), length(d1 - c)), max(length(d2 - c), length(d3 - c)));
      float four = max(max(length(a0 - a), length(a1 - a)), max(length(a2 - a), length(a3 - a)));
      float dots = smoothstep(0.03, 0.06, gap) * (1.0 - smoothstep(0.45, 0.8, max(own, four) / max(gap, 1e-3))) * (1.0 - smoothstep(0.55, 0.8, gap));
      c = mix(c, 0.5 * c + 0.5 * a, dots);
    }
    o = vec4(pow(c, vec3(2.2)), 1.0); }`;
const DIR = ENC + /* glsl */`
  uniform sampler2D src; uniform float cell;      // cell: one painted pixel, in uv
  vec3 S(vec2 u) { return enc(textureLod(src, u, 0.0).rgb); }
  void main() {
    vec3 J = vec3(0.0); float h = cell * 0.75;
    for (int j = -3; j <= 3; j++) for (int i = -3; i <= 3; i++) {
      vec2 d = vec2(float(i), float(j)), u = vUv + d * cell * 0.95; float w = exp(-dot(d, d) / 7.0);
      vec3 gx = S(u + vec2(h, 0.0)) - S(u - vec2(h, 0.0)), gy = S(u + vec2(0.0, h)) - S(u - vec2(0.0, h));
      J += w * vec3(dot(gx, gx), dot(gy, gy), dot(gx, gy)); }
    float tr = J.x + J.y, df = sqrt((J.x - J.y) * (J.x - J.y) + 4.0 * J.z * J.z), l1 = 0.5 * (tr + df), an = df / max(tr, 1e-4);
    vec2 t = vec2(l1 - J.x, -J.z); t = length(t) > 1e-5 ? normalize(t) : J.x > J.y ? vec2(0.0, 1.0) : vec2(1.0, 0.0);
    o = vec4(t * 0.5 + 0.5, an * smoothstep(0.0, 0.02, tr), 1.0); }`;
const ALONG = (data) => ENC + /* glsl */`
  uniform sampler2D src, dir; uniform float cell, soft;
  ${data ? 'vec4 P(vec2 u) { return textureLod(src, u, 0.0); }' : 'vec4 P(vec2 u) { return vec4(enc(textureLod(src, u, 0.0).rgb), 1.0); }'}
  vec4 S(vec2 u) { float e = cell * soft; return 0.25 * (P(u + vec2(e, e)) + P(u + vec2(-e, e)) + P(u + vec2(e, -e)) + P(u - vec2(e, e))); }
  vec2 D(vec2 u, vec2 p) { vec2 t = textureLod(dir, u, 0.0).rg * 2.0 - 1.0; return dot(t, p) < 0.0 ? -t : t; }
  void main() {
    vec4 d0 = textureLod(dir, vUv, 0.0); vec2 t0 = d0.rg * 2.0 - 1.0; float len = mix(0.12, 0.62, d0.b) * cell;
    vec4 c = S(vUv); float w = 1.0;
    for (int k = 0; k < 2; k++) { vec2 t = k == 0 ? t0 : -t0, u = vUv;
      for (int i = 1; i <= 7; i++) { u += t * len; t = D(u, t); float g = exp(-float(i * i) / 18.0); c += S(u) * g; w += g; } }
    c /= w; o = ${data ? 'c' : 'vec4(pow(c.rgb, vec3(2.2)), 1.0)'}; }`;
const ACROSS = ENC + /* glsl */`
  uniform sampler2D src, dir; uniform float cell;
  void main() {
    vec2 t = textureLod(dir, vUv, 0.0).rg * 2.0 - 1.0, n = vec2(-t.y, t.x) * cell;
    vec3 c = enc(textureLod(src, vUv, 0.0).rgb), lo = c, hi = c, av = c; float w = 1.0;
    for (int i = 1; i <= 4; i++) { float r = float(i) * 0.24, g = exp(-r * r * 1.6); vec3 p = enc(textureLod(src, vUv + n * r, 0.0).rgb), q = enc(textureLod(src, vUv - n * r, 0.0).rgb);
      lo = min(lo, min(p, q)); hi = max(hi, max(p, q)); av += (p + q) * g; w += 2.0 * g; }
    o = vec4(pow(clamp(c + (c - av / w) * 5.0, lo, hi), vec3(2.2)), 1.0); }`;
const F = { dots: DOTS, dir: DIR, along: ALONG(false), across: ACROSS, data: ALONG(true) };

// size of one painted pixel in the 1024 image, by the painting's folder; a new painting gets the usual size
const CELL = { 'chroma-vortex': 5.2, 'neon-reef': 5.2 }, USUAL = 2.7;

let kit = null;
function setup() {
  if (kit) return kit;
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  kit = { scene: new THREE.Scene(), cam: new THREE.Camera(), mesh: new THREE.Mesh(g), mats: {}, done: new Map() };
  kit.mesh.frustumCulled = false; kit.scene.add(kit.mesh);
  for (const k in F) kit.mats[k] = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false,
    uniforms: Object.fromEntries(['src', 'dep', 'dir', 'cell', 'sky', 'soft'].map((n) => [n, { value: null }])),
    vertexShader: 'precision highp float; in vec3 position; out vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: 'precision highp float; precision highp int; in vec2 vUv; out vec4 o;\n' + F[k] });
  return kit;
}
/** Hands the shaders to the driver, which compiles them while the painting is still on its way. */
export function prepareWallBake(renderer, tier) {
  if (kit) return;
  setup();
  // a lost context takes the baked pictures with it
  renderer.domElement.addEventListener('webglcontextlost', () => { for (const e of kit.done.values()) drop(e); kit.done.clear(); });
  for (const k in F) if (tier !== 'low' || k === 'dots') { kit.mesh.material = kit.mats[k]; renderer.compile(kit.scene, kit.cam); }
}
const drop = (e) => { for (const t of e.rts) t.dispose(); };
function target(size, srgb, mips, aniso = 1) {
  const t = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false, generateMipmaps: mips, minFilter: mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter, magFilter: THREE.LinearFilter,
    wrapS: THREE.MirroredRepeatWrapping, wrapT: THREE.MirroredRepeatWrapping, anisotropy: aniso });
  t.texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.texture.userData.shared = true;                  // outlives the stage: a restart finds it ready
  return t;
}

/**
 * The painting without stairs and dots: { art, depth } textures (depth null when it was not redrawn), or null when there is
 * nothing to do on this tier. tex: the painting as loaded; depth: from depthmap.js or null; sky: an open sky between clouds.
 */
export function bakeWall(renderer, url, tex, depth, { tier, sky, aniso }) {
  if (tier === 'low' && !(sky && depth)) return null;
  const K = setup(), key = url + tier, had = K.done.get(key);
  if (had) { K.done.delete(key); K.done.set(key, had); return had; }
  const cell = (CELL[url.split('/').slice(-2)[0]] || USUAL) / 1024, size = tier === 'high' ? 2048 : 1024, full = tier !== 'low';
  const old = renderer.getRenderTarget(), ac = renderer.autoClear;
  const pass = (to, k, u) => { const m = K.mats[k]; for (const n in u) m.uniforms[n].value = u[n]; K.mesh.material = m; renderer.setRenderTarget(to); renderer.render(K.scene, K.cam); };
  renderer.autoClear = false;
  const e = { art: null, depth: null, rts: [] };
  try {
    const A = target(size, true, true, aniso), first = full ? target(1024, true, false) : A;
    e.rts.push(A); e.art = A.texture;
    pass(first, 'dots', { src: tex, dep: depth && depth.tex, cell, sky: sky && depth ? 1 : 0 });
    if (full) {
      const dir = target(512, false, false), tmp = target(size, true, false);
      pass(dir, 'dir', { src: first.texture, cell });
      pass(tmp, 'along', { src: first.texture, dir: dir.texture, cell, soft: 0.42 });
      pass(A, 'across', { src: tmp.texture, dir: dir.texture, cell });
      if (depth) { const N = target(tier === 'high' ? 1024 : depth.size, false, true, tier === 'high' ? aniso : 1); e.rts.push(N); e.depth = N.texture; pass(N, 'data', { src: depth.tex, dir: dir.texture, cell, soft: 0.42 }); }
      for (const t of [first, dir, tmp]) t.dispose();
    }
  } finally { renderer.setRenderTarget(old); renderer.autoClear = ac; for (const k in K.mats) for (const n of ['src', 'dep', 'dir']) K.mats[k].uniforms[n].value = null; }
  K.done.set(key, e);
  if (K.done.size > 2) { const [k0, e0] = K.done.entries().next().value; K.done.delete(k0); drop(e0); }      // this stage and the one before
  return e;
}
