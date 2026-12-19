// Looks of the landing scene (docs/DEPTH.md section 36): the painted ground as a real surface (snow, ice, grass, rock,
// enamel, sand, marble, water, molten rock). The pool and its beam are in fx-pool.js.
//
// The painting is baked once per stage on the GPU into three maps, so the ground itself stays cheap to draw:
//   A  colour with the pixel stairs smoothed into strokes, alpha = things that glow
//   N  normal.xy, height, and the fine relief left over once the wide shapes are taken out (grooves dark, ridges light)
//   M  what each spot is made of: water, molten, glossy, soft
// Functions marked [SS] are adapted from Shader Skills, [GS] from GLSL Studies, both by gokayfem (MIT, docs/CREDITS.md).
import * as THREE from 'three';
import { DEPTH_GLSL, bindDepth } from './depth-glsl.js';
import { depthStyle } from './depth-style.js';
import { LEAN_A, LEAN_N } from './fx-floor-lean.js';
import { RU, REACT_HEAD, REACT_FLOOR } from './fx-react.js';
import { Q } from './quality.js';

// ---------------------------------------------------------------- how each painted floor behaves
// hsv windows are [h0, h1, s0, s1, v0, v1] with hue in degrees (h0 > h1 wraps past red); they say which painted colours
// are soft (snow, sand, grass), which shine (ice, brass, enamel) and which give off light (crystals, lanterns, glass).
const ANY = [0, 360, 0, 1, 0, 1], NONE = [0, 0, 2, 2, 2, 2];
const LOOKS = {
  //  px: size of one painted pixel in the 1024 image (2.4 when left out)
  //  amp: height of the painted relief, blocks   ref: the painted height that lies on the walking surface
  //  micro: grain close up   swell: slow waves of the land   ledge: how broken steep faces are   metal: highlight takes the paint's colour
  //  lift: brightness of the paint
  //  tint: a colour the whole painting is multiplied by (left out: as painted), for a borrowed painting at another hour
  //  dark: [glow in the grooves, light on the crests, how far the light of the pool carries], for scenes whose paint is nearly black
  //  crisp: 0 = steps melt into slopes, 1 = they keep their edge (laid stone)
  //  water: which paint is water inside the floor mask (its average colour when left out; the rest of the mask turns wet)
  //  cliff: [how much of the blocks painting, how much layered earth] steep faces show
  //  ice: how far you see into it   sparkle: glitter on soft areas   shade: colour of the shade on soft areas   mark: how well it takes footprints
  'frost-watchers': { px: 5, cliff: [0.6, 0.6], amp: 0.34, ref: 0.55, gloss: 0.2, shine: ANY, soft: [170, 230, 0, 0.42, 0.72, 1], glow: [165, 190, 0.35, 1, 0.82, 1], micro: 0.55, swell: 0.06, ledge: 0.2, ice: 1, sparkle: 1, metal: 0, shade: '#5f9fe8', mark: 1 },
  'balloon-sky': { water: [190, 230, 0.4, 1, 0.3, 1], cliff: [0.15, 1], amp: 0.26, ref: 0.5, gloss: 0.05, shine: NONE, soft: [40, 160, 0.3, 1, 0.2, 1], glow: NONE, micro: 0.9, swell: 0.09, ledge: 0.22, ice: 0, sparkle: 0, metal: 0, shade: '#3d7a3a', mark: 0 },
  'storm-front': { px: 5, lift: 2.8, dark: [0, 0.6, 3], water: [180, 236, 0.15, 1, 0.15, 1], cliff: [0.25, 1], amp: 0.28, ref: 0.5, gloss: 0.25, shine: NONE, soft: [40, 160, 0.25, 1, 0.15, 1], glow: [20, 60, 0.7, 1, 0.85, 1], micro: 0.9, swell: 0.09, ledge: 0.22, ice: 0, sparkle: 0, metal: 0, shade: '#2a3050', mark: 0.5 },
  'deep-mine': { lift: 1.5, cliff: [0.7, 0.8], amp: 0.32, ref: 0.45, gloss: 0.2, shine: [35, 55, 0.45, 1, 0.5, 1], soft: NONE, glow: [20, 50, 0.6, 1, 0.8, 1], micro: 1.5, swell: 0.07, ledge: 0.22, ice: 0, sparkle: 0, metal: 0.7, shade: '#2a1c14', mark: 0.4 },
  'blast-shift': { lift: 1.5, water: NONE, crisp: 0.5, cliff: [0.7, 0.8], amp: 0.32, ref: 0.45, gloss: 0.18, shine: [200, 260, 0, 0.3, 0.3, 0.7], soft: NONE, glow: [12, 52, 0.7, 1, 0.75, 1], micro: 1.5, swell: 0.07, ledge: 0.22, ice: 0, sparkle: 0, metal: 0.4, shade: '#2a1410', mark: 0.4 },
  'geode-heart': { px: 4, crisp: 0.6, lift: 1.25, water: NONE, cliff: [1, 0], amp: 0.2, ref: 0.5, gloss: 0.55, shine: ANY, soft: NONE, glow: [20, 46, 0.2, 1, 0.75, 1], micro: 0.4, swell: 0.02, ledge: 0.1, ice: 0.35, sparkle: 0.6, metal: 0.1, shade: '#2a1650', mark: 0 },
  'neon-reef': { px: 3, lift: 2.4, dark: [0.9, 0.5, 1.2], cliff: [0.5, 0.9], amp: 0.34, ref: 0.5, gloss: 0.3, shine: NONE, soft: [200, 250, 0, 1, 0, 0.45], glow: [160, 330, 0.4, 1, 0.7, 1], micro: 0.8, swell: 0.12, ledge: 0.22, ice: 0, sparkle: 0, metal: 0, shade: '#1a3a7a', mark: 0.8 },
  'sunken-clockwork-cathedral': { crisp: 1, cliff: [0.8, 0.3], amp: 0.2, ref: 0.55, gloss: 0.3, shine: [25, 62, 0.36, 1, 0.3, 1], soft: NONE, glow: NONE, micro: 0.7, swell: 0.02, ledge: 0.08, ice: 0, sparkle: 0, metal: 0.85, shade: '#3a5560', mark: 0 },
  'midnight-cathedral': { crisp: 1, lift: 1.8, dark: [0, 0.4, 1.2], cliff: [0.8, 0.3], amp: 0.06, ref: 0.55, gloss: 0.75, shine: ANY, soft: NONE, glow: [265, 325, 0.5, 1, 0.5, 1], micro: 0.35, swell: 0.01, ledge: 0.06, ice: 0.25, sparkle: 0, metal: 0.1, shade: '#20305a', mark: 0 },
  'chroma-vortex': { crisp: 0.7, cliff: [0.1, 0.65], amp: 0.26, ref: 0.62, gloss: 0.6, shine: ANY, soft: NONE, glow: NONE, micro: 0.3, swell: 0.03, ledge: 0.1, ice: 0, sparkle: 0, metal: 0.15, shade: '#3a2a6a', mark: 0 },
};
const BY_KIND = { ice: 'frost-watchers', cloud: 'balloon-sky', rock: 'deep-mine', coral: 'neon-reef', brass: 'sunken-clockwork-cathedral', ribbon: 'chroma-vortex' };
export function floorLook(level) {
  const th = level.theme || {}, tx = th.textures || {}, dir = typeof tx.floor === 'string' ? tx.floor.split('/').slice(-2)[0] : '';
  const st = depthStyle(level, 'floor');
  return { ...(LOOKS[dir] || LOOKS[BY_KIND[st.kind]] || LOOKS['deep-mine']), ...(th.ground || {}), style: st };
}

// ---------------------------------------------------------------- GLSL shared by the bakes, the ground and the pool
export const HASH = /* glsl */`
  #define TAU 6.28318531
  float h12(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  vec2 h22(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
  float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
    return mix(mix(h12(i), h12(i + vec2(1, 0)), f.x), mix(h12(i + vec2(0, 1)), h12(i + 1.), f.x), f.y); }`;
// the ground reads its soft noise from the detail tile: a fraction of the arithmetic, and the shader compiles in half the time
const HASH_TEX = HASH.slice(0, HASH.indexOf('float vn(')) + /* glsl */`uniform sampler2D gT;
  float vn(vec2 p) { vec2 i = floor(p), f = fract(p); return textureLod(gT, (i + f * f * (3. - 2. * f) + .5) * (1. / 1024.), 0.).a; }`;
export const WATER_GLSL = /* glsl */`
  // [SS] glsl/water.glsl waterDispersion
  float waterDispersion(float k, float depth, float gravity) { float e = exp(-min(2.0 * k * max(depth, 0.0), 12.0)); return sqrt(gravity * k * (1.0 - e) / (1.0 + e)); }
  // [SS] glsl/water.glsl waterWaveD: vec4(height, dh/dx, dh/dz, laplacian) of one sine wave; footprint fades waves under a few pixels
  vec4 waterWaveD(vec2 xz, float time, vec2 dir, float wavelength, float amplitude, float depth, float footprint) {
    float k = TAU / wavelength, keep = smoothstep(2.0, 6.0, wavelength / max(footprint, 1e-6));
    float ph = k * dot(dir, xz) - waterDispersion(k, depth, 9.81) * time, h = amplitude * keep * sin(ph);
    return vec4(h, amplitude * keep * k * cos(ph) * dir, -k * k * h);
  }
  // [SS] glsl/water.glsl causticLace: bright filaments on whatever lies under moving water
  float causticLace(vec2 p, float time, float footprint) {
    vec2 q = p + 0.22 * vec2(sin(1.7 * p.y + time), cos(1.3 * p.x - 0.7 * time));
    float f = sin(2.9 * q.x + q.y) + 0.80 * sin(2.6 * q.y - 1.2 * q.x);
    float width = clamp(2.0 * footprint, 0.015, 1.2), line = 1.0 - smoothstep(0.0, 0.055 + width, abs(f));      // here: a soft flank on the line
    return mix(line * line, 0.085, smoothstep(0.5, 1.2, footprint));
  }
  // two laces sliding over each other read as light through a moving surface; w: softness of the lines
  float caustics(vec2 p, float t, float w) { float a = causticLace(p, t, w), b = causticLace(p.yx * 1.37 + 4.1, t * 0.83, w); return 0.45 * (a + b) + 1.2 * a * b; }
  // [SS] glsl/water.glsl fresnelDielectric
  float fresnelDielectric(float c, float ei, float et) {
    float s2 = ei * ei / (et * et) * max(0.0, 1.0 - c * c); if (s2 >= 1.0) return 1.0;
    float ct = sqrt(1.0 - s2), rs = (ei * c - et * ct) / (ei * c + et * ct), rp = (et * c - ei * ct) / (et * c + ei * ct);
    return clamp(0.5 * (rs * rs + rp * rp), 0.0, 1.0);
  }
  // [SS] glsl/water.glsl beerTransmittance
  vec3 beerTransmittance(vec3 extinction, float path) { return exp(-max(extinction, vec3(0.0)) * max(path, 0.0)); }`;

// ---------------------------------------------------------------- the bake
let FS = null;
function bakeMaterial(frag) {
  let m = FS.mats.get(frag);
  if (!m) {
    const names = [...frag.matchAll(/uniform\s+\w+\s+([^;]+);/g)].flatMap((u) => u[1].split(',').map((n) => n.trim()));
    m = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, uniforms: Object.fromEntries(names.map((k) => [k, { value: null }])),
      vertexShader: 'precision highp float; in vec3 position; out vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: 'precision highp float; precision highp int; in vec2 vUv; out vec4 o;\n' + frag });
    FS.mats.set(frag, m);
  }
  return m;
}
/** Once per visit: hands all bake shaders to the driver, which compiles them side by side while the paintings load. */
export function prepareBake(renderer, again = false) {
  if (again) FS = null;             // after a lost graphics context
  if (FS) return;
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  FS = { scene: new THREE.Scene(), cam: new THREE.Camera(), mesh: new THREE.Mesh(g), mats: new Map() };
  FS.mesh.frustumCulled = false; FS.scene.add(FS.mesh);
  for (const f of [BAKE_DIR, BAKE_ALONG, BAKE_ACROSS, BAKE_N, BAKE_M, BAKE_T, ...(Q.tier === 'high' ? [] : [LEAN_A, LEAN_N])]) { FS.mesh.material = bakeMaterial(f); renderer.compile(FS.scene, FS.cam); }
}
function pass(renderer, target, frag, uniforms) {
  prepareBake(renderer);
  const m = bakeMaterial(frag);
  for (const k in uniforms) m.uniforms[k].value = uniforms[k];
  FS.mesh.material = m;
  const old = renderer.getRenderTarget(), ac = renderer.autoClear;
  renderer.autoClear = false; renderer.setRenderTarget(target); renderer.render(FS.scene, FS.cam); renderer.setRenderTarget(old); renderer.autoClear = ac;
}
const rt = (size, srgb, wrap, aniso) => {
  const t = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: wrap, wrapT: wrap, anisotropy: aniso });
  t.texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  return t;
};
const HSV = /* glsl */`
  vec3 hsv(vec3 c) { float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b)), d = mx - mn, h = 0.0;
    if (d > 1e-4) h = mx == c.r ? mod((c.g - c.b) / d, 6.0) : mx == c.g ? (c.b - c.r) / d + 2.0 : (c.r - c.g) / d + 4.0;
    return vec3(h * 60.0, d / max(mx, 1e-4), mx); }
  float band(float x, float a, float b, float w) { return smoothstep(a - w, a + w * 0.2, x) * (1.0 - smoothstep(b - w * 0.2, b + w, x)); }
  float inside(vec3 c, vec3 a, vec3 b) {       // a = (h0, s0, v0), b = (h1, s1, v1)
    if (a.y > 1.5) return 0.0;
    float span = b.x - a.x; if (span < 0.0) span += 360.0;
    float dh = mod(c.x - a.x + 720.0, 360.0), hue = span > 359.0 ? 1.0 : max(1.0 - smoothstep(span, span + 12.0, dh), smoothstep(348.0, 360.0, dh));
    if (a.y <= 0.0) hue = max(hue, 1.0 - smoothstep(0.04, 0.1, c.y));      // greys have no hue
    return hue * band(c.y, a.y, b.y, 0.07) * band(c.z, a.z, b.z, 0.07); }`;
// Colour. The paintings are pixel art, so a smooth line is a staircase, which looks like a low-res photo under your feet.
// Three passes turn the stairs back into brush strokes: find which way the strokes run, smooth along them, sharpen across.
// Technique: Kyprianidis and Kang, "Image and Video Abstraction by Coherence-Enhancing Filtering" (2011).
const ENC = 'vec3 enc(vec3 c) { return pow(max(c, 0.0), vec3(1.0 / 2.2)); }\n';
const BAKE_DIR = ENC + /* glsl */`
  uniform sampler2D src; uniform float cell;      // cell: one art pixel, in uv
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
const BAKE_ALONG = ENC + /* glsl */`
  uniform sampler2D src, dir; uniform float cell, soft;
  vec3 S(vec2 u) { float e = cell * soft; return 0.25 * (enc(textureLod(src, u + vec2(e, e), 0.0).rgb) + enc(textureLod(src, u + vec2(-e, e), 0.0).rgb) + enc(textureLod(src, u + vec2(e, -e), 0.0).rgb) + enc(textureLod(src, u - vec2(e, e), 0.0).rgb)); }
  vec2 D(vec2 u, vec2 p) { vec2 t = textureLod(dir, u, 0.0).rg * 2.0 - 1.0; return dot(t, p) < 0.0 ? -t : t; }
  void main() {
    vec4 d0 = textureLod(dir, vUv, 0.0); vec2 t0 = d0.rg * 2.0 - 1.0; float len = mix(0.12, 0.62, d0.b) * cell;
    vec3 c = S(vUv); float w = 1.0;
    for (int k = 0; k < 2; k++) { vec2 t = k == 0 ? t0 : -t0, u = vUv;
      for (int i = 1; i <= 7; i++) { u += t * len; t = D(u, t); float g = exp(-float(i * i) / 18.0); c += S(u) * g; w += g; } }
    o = vec4(pow(c / w, vec3(2.2)), 1.0); }`;
const BAKE_ACROSS = ENC + HSV + /* glsl */`
  uniform sampler2D src, dir, dep; uniform float cell, useMark; uniform vec3 g0, g1;
  void main() {
    vec2 t = textureLod(dir, vUv, 0.0).rg * 2.0 - 1.0, n = vec2(-t.y, t.x) * cell;
    vec3 c = enc(textureLod(src, vUv, 0.0).rgb), lo = c, hi = c, av = c; float w = 1.0;
    for (int i = 1; i <= 4; i++) { float r = float(i) * 0.24, g = exp(-r * r * 1.6); vec3 p = enc(textureLod(src, vUv + n * r, 0.0).rgb), q = enc(textureLod(src, vUv - n * r, 0.0).rgb);
      lo = min(lo, min(p, q)); hi = max(hi, max(p, q)); av += (p + q) * g; w += 2.0 * g; }
    c = clamp(c + (c - av / w) * 5.0, lo, hi);
    float glow = inside(hsv(c), g0, g1);
    if (useMark > 0.5) glow = max(glow, smoothstep(0.55, 0.9, textureLod(dep, vUv, 0.0).a));
    o = vec4(pow(c, vec3(2.2)), glow); }`;
// Relief: the depth map for the shapes, the filtered painting for the fine lines in them.
const BAKE_N = /* glsl */`
  uniform sampler2D src, dep; uniform float px, slope, fine;
  float lum(vec2 u, float l) { return pow(dot(textureLod(src, u, l).rgb, vec3(0.3, 0.59, 0.11)), 0.4545); }
  float H(vec2 u) { float d = textureLod(dep, u, 0.0).b; return d + fine * (lum(u, 0.0) - lum(u, 4.0)); }
  void main() {
    float h = H(vUv), a = 0.0, b = 0.0;
    float gx = (H(vUv + vec2(px, 0.0)) - H(vUv - vec2(px, 0.0))) * 0.67 + (H(vUv + vec2(2.5 * px, 0.0)) - H(vUv - vec2(2.5 * px, 0.0))) * 0.2;
    float gy = (H(vUv + vec2(0.0, px)) - H(vUv - vec2(0.0, px))) * 0.67 + (H(vUv + vec2(0.0, 2.5 * px)) - H(vUv - vec2(0.0, 2.5 * px))) * 0.2;
    for (int i = 0; i < 8; i++) { float t = float(i) * 0.7853982; vec2 d = vec2(cos(t), sin(t)) * px; a += H(vUv + d * 7.0); b += H(vUv + d * 18.0); }
    float cav = h - (a * 0.6 + b * 0.4) / 8.0;
    vec3 n = normalize(vec3(-gx * slope, -gy * slope, 1.0));
    o = vec4(n.xy * 0.5 + 0.5, clamp(h, 0.0, 1.0), clamp(0.5 + cav * 1.4, 0.0, 1.0));
  }`;
// A sculpted floor (DEPTH.md 37): the true slopes of the map, and only a breath of the paint's own lines.
const BAKE_S = BAKE_N.replace('textureLod(dep, u, 0.0).b', 'textureLod(dep, u, 0.6).r');
// Material: the floor mask says which cells are water or molten, the paint gives them their true outline.
const BAKE_M = HSV + /* glsl */`
  uniform sampler2D src, cells; uniform float hasCells, spread, useWet; uniform vec3 w0, w1; uniform vec3 a0, a1, b0, b1, wet;
  vec3 cel(vec2 p) { return texture(cells, vec2(p.x, 1.0 - p.y)).rgb; }
  float near(vec3 c, vec3 t) { vec3 x = c / (dot(c, vec3(0.333)) + 0.05), y = t / (dot(t, vec3(0.333)) + 0.05); return 1.0 - smoothstep(0.28, 0.62, length(x - y) + 0.35 * abs(dot(c - t, vec3(0.333)))); }
  void main() {
    vec3 c = pow(textureLod(src, vUv, 1.0).rgb, vec3(0.4545)), h = hsv(c), m = vec3(0.0);
    if (hasCells > 0.5) {
      m = cel(vUv) * 2.0; for (int i = 0; i < 4; i++) { vec2 d = vec2(float(i & 1) * 2.0 - 1.0, float(i >> 1) * 2.0 - 1.0) * spread; m += cel(vUv + d); }
      m /= 6.0; }
    float water = smoothstep(0.12, 0.4, m.r) * (useWet > 0.5 ? inside(h, w0, w1) : max(near(c, wet), smoothstep(0.93, 1.0, m.r)));
    float molten = smoothstep(0.1, 0.5, m.g) * smoothstep(0.3, 0.55, c.r - c.b * 0.7);
    float soft = inside(h, a0, a1) * (1.0 - water) * (1.0 - molten);
    float shine = max(max(inside(h, b0, b1), m.b * 0.6), smoothstep(0.3, 0.7, m.r) * 0.75) * (1.0 - soft) * (1.0 - water);
    o = vec4(water, molten, shine, soft);
  }`;
// A repeating detail tile for close up: grain normal, a network of cracks, random glints.
const BAKE_T = HASH + /* glsl */`
  float pn(vec2 p, float per) { vec2 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6. - 15.) + 10.);
    return mix(mix(h12(mod(i, per)), h12(mod(i + vec2(1, 0), per)), f.x), mix(h12(mod(i + vec2(0, 1), per)), h12(mod(i + 1., per)), f.x), f.y); }
  float H(vec2 u) { return pn(u * 12., 12.) * .5 + pn(u * 26. + 3., 26.) * .26 + pn(u * 57. + 7., 57.) * .16 + pn(u * 121., 121.) * .08; }
  // [SS] glsl/noise.glsl voronoiBorder: true distance to the cell walls, made to repeat
  float border(vec2 p, float per) {
    vec2 ip = floor(p), fp = fract(p), mg = vec2(0.), mr = vec2(0.); float md = 8.;
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { vec2 g = vec2(float(i), float(j)), r = g + .86 * h22(mod(ip + g, per) + 3.7) - fp; float d = dot(r, r); if (d < md) { md = d; mr = r; mg = g; } }
    md = 8.;
    for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) { vec2 g = mg + vec2(float(i), float(j)), r = g + .86 * h22(mod(ip + g, per) + 3.7) - fp; if (dot(mr - r, mr - r) > 1e-5) md = min(md, dot(.5 * (mr + r), normalize(r - mr))); }
    return md; }
  void main() {
    float e = 1. / 700.; vec2 u = vUv;
    vec2 n = vec2(H(u - vec2(e, 0.)) - H(u + vec2(e, 0.)), H(u - vec2(0., e)) - H(u + vec2(0., e))) * 5.;
    vec2 w = (vec2(pn(u * 9. + 2., 9.), pn(u * 9. + 5., 9.)) - .5) * .12 + (vec2(pn(u * 40., 40.), pn(u * 40. + 9., 40.)) - .5) * .02;
    float c1 = border((u + w) * 4., 4.), c2 = border((u + w * .6) * 9., 9.);
    float crack = max(1. - smoothstep(.0, .016, c1), .55 * (1. - smoothstep(.0, .03, c2)) * smoothstep(.35, .7, pn(u * 5. + 1., 5.)));
    o = vec4(n * .5 + .5, crack, h12(floor(u * 1024.)));
  }`;
const one = (r, g, b, a) => { const t = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1); t.needsUpdate = true; return t; };
const BLANK = { n: one(128, 128, 140, 128), m: one(0, 0, 0, 0), w: one(128, 128, 128, 255) };
const tiny = (S) => (S > 1024 ? 1024 : 512);
const V3 = (w, k) => new THREE.Vector3(w[k], w[k + 2], w[k + 4]);

export class GroundBake {
  /** lean: fold the maps into two for the cheap ground. */
  constructor(renderer, size, lean = false) { this.r = renderer; this.size = size; this.lean = lean; this.rts = []; this.keep = []; }
  /** Fills U (the ground's uniforms) with the baked maps. tex: painting, dep: Depth or null, cells: floor mask texture or null */
  run(U, tex, dep, cells, look, level, wet, cut = null) {       // cut: { tex, range } of a sculpted floor
    this.dispose();
    const W = level.W, wrap = THREE.MirroredRepeatWrapping, an = Math.min(8, this.r.capabilities.getMaxAnisotropy()), S = this.size;
    const A = rt(S, true, wrap, an), N = rt(1024, false, wrap, 4), Mm = rt(512, false, wrap, 1);
    this.rts = [A, N, Mm];
    const d = dep ? dep.tex : BLANK.n;
    // pass by pass; the scratch maps are gone when the stage starts
    const cell = (look.px || 2.4) / 1024, dir = rt(tiny(S), false, wrap, 1), tmp = rt(S, true, wrap, 1), mark = { dep: d, g0: V3(look.glow, 0), g1: V3(look.glow, 1), useMark: dep && !dep.derived ? 1 : 0 };
    pass(this.r, dir, BAKE_DIR, { src: tex, cell });
    pass(this.r, tmp, BAKE_ALONG, { src: tex, dir: dir.texture, cell, soft: 0.42 });
    pass(this.r, A, BAKE_ACROSS, { src: tmp.texture, dir: dir.texture, cell, ...mark });
    if (S > 1024) { pass(this.r, tmp, BAKE_ALONG, { src: A.texture, dir: dir.texture, cell, soft: 0.2 }); pass(this.r, A, BAKE_ACROSS, { src: tmp.texture, dir: dir.texture, cell, ...mark }); }
    dir.dispose(); tmp.dispose();
    if (cut) pass(this.r, N, BAKE_S, { src: A.texture, dep: cut.tex, px: 1 / 1024, slope: cut.range * 1024 / 2.34 / W * 1.15, fine: 0.035 * (look.grain ?? 1) / cut.range });
    else pass(this.r, N, BAKE_N, { src: A.texture, dep: d, px: 1.5 / 1024, slope: look.amp * 1024 / 3 / W * 1.5, fine: 0.35 });
    pass(this.r, Mm, BAKE_M, { src: A.texture, cells: cells || BLANK.m, hasCells: cells ? 1 : 0, spread: 0.7 / W, a0: V3(look.soft, 0), a1: V3(look.soft, 1), b0: V3(look.shine, 0), b1: V3(look.shine, 1), wet, useWet: look.water ? 1 : 0, w0: V3(look.water || NONE, 0), w1: V3(look.water || NONE, 1) });
    U.gA.value = A.texture; U.gN.value = N.texture; U.gM.value = Mm.texture;
    if (this.lean) {      // fold it all into two maps (fx-floor-lean.js)
      const A2 = rt(S, false, wrap, 1), N2 = rt(1024, false, wrap, 1), L = U.gDark.value, B = U.gBeam.value, g = U.gVein.value;
      pass(this.r, A2, LEAN_A, { src: A.texture, nm: N.texture, mt: Mm.texture, tile: U.gT.value, size: new THREE.Vector2(W, level.D), lift: look.lift || 1, tint: U.gTint.value, micro: look.micro, ice: look.ice, shade: U.gShade.value, dark: L, air: U.gAir.value,
        vein: new THREE.Vector3(g.r * 0.55 + B.x * 0.45, g.g * 0.55 + B.y * 0.45, g.b * 0.55 + B.z * 0.45) });
      pass(this.r, N2, LEAN_N, { nm: N.texture, mt: Mm.texture });
      for (const t of this.rts) t.dispose();
      this.rts = [A2, N2]; U.gA.value = A2.texture; U.gN.value = N2.texture; U.gM.value = BLANK.m;
    }
  }
  /** The blocks painting with its pixel stairs smoothed, for steep faces and the pool's walls. */
  stone(tex) {
    const wrap = THREE.MirroredRepeatWrapping, cell = 2.6 / 1024, dir = rt(512, false, wrap, 1), tmp = rt(1024, true, wrap, 1), B = rt(1024, true, wrap, 4), n = V3(NONE, 0);
    pass(this.r, dir, BAKE_DIR, { src: tex, cell }); pass(this.r, tmp, BAKE_ALONG, { src: tex, dir: dir.texture, cell, soft: 0.42 });
    pass(this.r, B, BAKE_ACROSS, { src: tmp.texture, dir: dir.texture, cell, dep: BLANK.n, g0: n, g1: n, useMark: 0 });
    dir.dispose(); tmp.dispose(); this.keep.push(B); return B.texture;
  }
  dispose(all = false) { for (const t of this.rts) t.dispose(); this.rts = []; if (all) { for (const t of this.keep) t.dispose(); this.keep = []; } }
}
let TILE = null;          // one for the whole game
export function detailTile(renderer, again = false) {
  if (again && TILE) { TILE.dispose(); TILE = null; }
  if (!TILE) { TILE = rt(1024, false, THREE.RepeatWrapping, 4); pass(renderer, TILE, BAKE_T, {}); }
  return TILE.texture;
}

// ---------------------------------------------------------------- footprints
export const MARKS = 1024;
const PATCH = 40;
/** Prints pressed into soft ground. One byte map for the whole floor; a step uploads only the patch around the foot. */
export class Footprints {
  constructor(level, renderer, U) {
    this.W = level.W; this.D = level.D; this.r = renderer; this.map = new Uint8Array(MARKS * MARKS);
    const T = (d, n) => { const t = new THREE.DataTexture(d, n, n, THREE.RedFormat); t.unpackAlignment = 1; t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t; };
    this.tex = T(this.map, MARKS); this.patch = T(new Uint8Array(PATCH * PATCH), PATCH); this.at = new THREE.Vector2(); this.last = null; this.side = 1;
    U.gMark.value = this.tex;
  }
  walk(x, z) {
    if (!this.last) { this.last = [x, z]; this.press(x, z, 1, 0, 0.42, 0.42); return; }       // where you dropped in or climbed out
    const dx = x - this.last[0], dz = z - this.last[1], l = Math.hypot(dx, dz); if (l < 0.62) return;
    this.last = [x, z]; this.side = -this.side;
    if (l < 3) this.press(x - dz / l * 0.16 * this.side, z + dx / l * 0.16 * this.side, dx / l, dz / l, 0.22, 0.12);
  }
  /** A soft oval dent; (dx, dz) is the walking direction, len and wid its half sizes in blocks. */
  press(x, z, dx, dz, len, wid) {
    const sx = MARKS / this.W, sz = MARKS / this.D, x0 = Math.round(x * sx) - PATCH / 2, z0 = Math.round(z * sz) - PATCH / 2;
    if (x0 < 0 || z0 < 0 || x0 + PATCH > MARKS || z0 + PATCH > MARKS) return;
    const P = this.patch.image.data;
    for (let j = 0; j < PATCH; j++) for (let i = 0; i < PATCH; i++) {
      const ex = (x0 + i + 0.5) / sx - x, ez = (z0 + j + 0.5) / sz - z, a = (ex * dx + ez * dz) / len, b = (ez * dx - ex * dz) / wid, w = 1 + 0.18 * a;
      const r = Math.sqrt(a * a + b * b / (w * w)), v = r < 0.7 ? 1 : r < 1.15 ? (1.15 - r) / 0.45 : 0, k = x0 + i + (z0 + j) * MARKS;
      P[i + j * PATCH] = this.map[k] = Math.max(this.map[k], v * v * (3 - 2 * v) * 255);
    }
    this.patch.needsUpdate = true; this.r.copyTextureToTexture(this.at.set(x0, z0), this.patch, this.tex);
  }
  dispose() { this.tex.dispose(); this.patch.dispose(); }
}

// ---------------------------------------------------------------- the ground
export function groundUniforms(level, look, tier) {
  const th = level.theme || {}, shade = new THREE.Color(look.shade), V = (v) => ({ value: v });
  return {
    gA: V(BLANK.w), gN: V(BLANK.n), gM: V(BLANK.m), gT: V(BLANK.n), gB: V(BLANK.w), gBD: V(BLANK.n), gMark: V(BLANK.m),
    gInv: V(new THREE.Vector2(1 / level.W, 1 / level.D)), gT0: V(0), gTier: V(tier),
    gAmp: V(new THREE.Vector3(look.amp, look.ref, Math.log2(1024 / level.W / 4))),
    gLook: V(new THREE.Vector4(look.gloss, look.metal, look.ice, look.micro)),
    gLook2: V(new THREE.Vector4(look.sparkle, look.mark, th.wallAnim && th.wallAnim.mode === 'caustics' ? (th.wallAnim.strength || 0.4) : 0, th.texScale > 0 ? th.texScale : 14)),
    gCliff: V(new THREE.Vector2(...(look.cliff || [0.6, 0.7]))), gShade: V(new THREE.Vector3(shade.r, shade.g, shade.b)), gAir: V(new THREE.Color(th.ambient || '#8899bb')),
    gLift: V(look.lift || 1), gTint: V(new THREE.Color(look.tint || '#ffffff')), gDark: V(new THREE.Vector3(...(look.dark || [0, 0, 0]))), gVein: V(look.style.glow), gPool: V(new THREE.Vector4(0, 0, 1, 1)), gBeam: V(new THREE.Vector3(0.2, 0.7, 1)), gSplash: V(new THREE.Vector3(0, 0, 99)),
  };
}

const GROUND_V_HEAD = /* glsl */`
  attribute vec4 aG; varying vec4 vG; varying vec3 vP; varying vec3 vN;
  uniform sampler2D gN; uniform vec3 gAmp; uniform vec2 gInv;`;
const GROUND_V = /* glsl */`
  #include <begin_vertex>
  { float gh = textureLod(gN, vec2(position.x * gInv.x, 1.0 - position.z * gInv.y), gAmp.z).b;
    transformed.y += clamp((gh - gAmp.y) * gAmp.x * 1.5, -0.27, 0.16) * aG.x * smoothstep(0.5, 0.9, normal.y); }
  vG = aG; vP = transformed; vN = normal;`;
const GROUND_F_HEAD = HASH_TEX + '\n' + WATER_GLSL + DEPTH_GLSL + REACT_HEAD + REACT_FLOOR + /* glsl */`
  varying vec4 vG; varying vec3 vP; varying vec3 vN;
  uniform sampler2D gA, gN, gM, gB, gBD, gMark; uniform vec2 gInv; uniform float gT0, gTier, gLift; uniform vec3 gTint, gDark, gVein, gAmp, gShade, gBeam, gSplash, gAir; uniform vec4 gLook, gLook2, gPool; uniform vec2 gCliff;
  vec3 gNw, gEmit, gMulA; float gGloss, gRing;
  vec2 gUV(vec2 p) { return vec2(p.x * gInv.x, 1.0 - p.y * gInv.y); }
  vec3 marks(vec2 p) { float e = 1.0 / ${MARKS}.0; vec2 u = p * gInv;
    return vec3(texture2D(gMark, u + vec2(e, 0.0)).r - texture2D(gMark, u - vec2(e, 0.0)).r, texture2D(gMark, u + vec2(0.0, e)).r - texture2D(gMark, u - vec2(0.0, e)).r, texture2D(gMark, u).r); }
  // the light column over the pool, mirrored in anything wet or polished
  float beamMirror(vec3 P, vec3 R, float rough) {
    vec2 c = gPool.xy - P.xz, r = R.xz; float l = max(length(r), 1e-3), along = dot(c, r) / l; if (along < 0.0) return 0.0;
    float off = abs(c.x * r.y - c.y * r.x) / l, w = gPool.z + rough * along, hgt = P.y + R.y * along / l;
    return exp(-off * off / (w * w)) * (gPool.z / w) * (gPool.z / w) * smoothstep(0.0, 1.5, hgt) * exp(-hgt * 0.035); }`;
const GROUND_F_MAP = /* glsl */`
  vec3 gG = normalize(vN), gV = cameraPosition - vP; float gDist = length(gV); gV /= gDist;
  float gTop = gG.y > 0.97 ? 1.0 : smoothstep(0.5, 0.8, gG.y + (vn(vP.xz * 4.3) - 0.5) * 0.3), gNear = 1.0 - smoothstep(9.0, 24.0, gDist), T = gT0;
  vec2 uv = gUV(vP.xz), ux = dFdx(uv), uy = dFdy(uv); vec3 px = dFdx(vP), py = dFdy(vP); float foot = max(length(px), length(py));
  vec4 M = texture2D(gM, uv);
  // ---- fine relief: step along the sight line until it meets the painted height
  if (gTier > 0.5 && gAmp.x > 0.0 && gNear > 0.01 && gTop > 0.5) {
    vec2 st = gV.xz / max(gV.y, 0.22) * gAmp.x * 0.85 * gNear * vG.x * smoothstep(0.8, 0.96, gG.y) * (1.0 - M.r); st = vec2(st.x * gInv.x, -st.y * gInv.y);
    float n = gTier > 1.5 ? 8.0 : 4.0, dt = 1.0 / n, r = 0.5, pr = r, ph = 0.5; vec2 q = uv + st * r;
    for (float i = 0.0; i < 8.0; i += 1.0) { if (i >= n) break;
      float h = textureGrad(gN, q, ux * 3.0, uy * 3.0).a - 0.5;
      if (h >= r) { float a = h - r, b = pr - ph; q += st * dt * (a / max(a + b, 1e-4)); break; }
      pr = r; ph = h; r -= dt; q = uv + st * r; }
    uv = q; M = textureGrad(gM, uv, ux, uy);
  }
  vec4 Nn = textureGrad(gN, uv, ux, uy);
  // ---- painted water and molten rock: the picture itself moves
  vec2 wob = vec2(0.0); vec4 wv = vec4(0.0);
  if (M.r > 0.01) {
    wv = waterWaveD(vP.xz, T, vec2(0.8, 0.6), 2.1, 0.016, 1.0, foot) + waterWaveD(vP.xz, T, vec2(-0.37, 0.929), 1.27, 0.010, 1.0, foot);
    wv += waterWaveD(vP.xz, T, vec2(0.96, -0.28), 0.73, 0.005, 1.0, foot) + waterWaveD(vP.xz, T, vec2(-0.8, -0.6), 0.41, 0.0022, 1.0, foot);
    wob = wv.yz * M.r * 0.55; uv += vec2(wob.x * gInv.x, -wob.y * gInv.y);
  }
  float crawl = 0.0;
  if (M.g > 0.01) { crawl = vn(vP.xz * 0.9 + vec2(T * 0.11, -T * 0.07)) * 0.6 + vn(vP.xz * 2.6 - vec2(T * 0.06, T * 0.15)) * 0.4; uv += (crawl - 0.5) * M.g * 0.12 * gInv; }
  vec4 A = textureGrad(gA, uv, ux, uy);
  vec3 paint = A.rgb * gTint * mix(gLift, 1.0, smoothstep(0.08, 0.5, dot(A.rgb, vec3(0.333)))); float cav = Nn.a - 0.5, groove = clamp(-cav * 3.0, 0.0, 1.0), crest = clamp(cav * 3.0, 0.0, 1.0);
  vec2 tn = (Nn.rg * 2.0 - 1.0) * mix(0.75, 1.0, gNear) * (gAmp.x > 0.0 ? 1.0 : vG.x), tg = tn;
  vec4 d1 = texture2D(gT, vP.xz * 0.43);
  vec4 d2 = texture2D(gT, vP.zx * 1.71 + 0.37);
  float micro = gLook.w * (1.0 - M.r);
  tn += ((d1.rg * 2.0 - 1.0) * 0.5 + (d2.rg * 2.0 - 1.0) * 0.5 * gNear) * micro * 0.75;
  paint *= 1.0 + ((d1.r + d2.g * gNear + d2.a * 0.35 * gNear) - 0.5 - 0.675 * gNear) * 0.3 * micro;
  if (gNear > 0.0) { vec2 g = vP.xz * 16.0; float pk = gNear * (1.0 - smoothstep(0.2, 0.6, foot * 16.0)) * (1.0 - M.r); float p1 = h12(floor(g)), p2 = h12(floor(g * 0.5) + 31.0); paint *= 1.0 + (p1 * 0.6 + p2 * 0.4 - 0.5) * 0.17 * pk * (0.5 + 0.5 * min(gLook.w, 1.0)); }
  // loose rock: cracks between the stones, grit of two sizes
  if (gLook.w > 1.0) { float k = (gLook.w - 1.0) * 2.0 * (1.0 - M.r) * (1.0 - M.g); paint *= (1.0 - 0.55 * k * d1.b) * (1.0 + k * 0.5 * (vn(vP.xz * 5.3) * 0.5 + vn(vP.xz * 1.7) * 0.5 - 0.5)); tn += (d1.rg - 0.5) * k * 0.6; }
  // ---- footprints in anything soft
  if (gLook2.y > 0.0 && gNear > 0.0) { vec3 mk = marks(vP.xz) * gLook2.y * smoothstep(0.1, 0.6, M.a + 0.25 * (1.0 - gLook.x)) * gNear; tn += vec2(mk.x, -mk.y) * 0.9; paint *= 1.0 - 0.28 * mk.z; }
  gGloss = clamp(max(gLook.x, M.b * 0.85) * (1.0 - M.a), 0.0, 1.0);
  gEmit = vec3(0.0); gRing = 0.0;
  // ---- ice: the painting lies on top, darker cracks and cloudy depths lie under it
  float ice = gLook.z * M.b * gTop;
  if (ice > 0.02 && gTier > 0.5) {
    vec3 R = refract(-gV, normalize(vec3(tn.x * 0.25, 1.0, -tn.y * 0.25)), 0.76); vec2 dir = R.xz / max(-R.y, 0.2);
    vec3 deep = textureLod(gA, gUV(vP.xz + dir * 1.1), 3.5).rgb;
    float c1 = texture2D(gT, (vP.xz + dir * 0.35) * 0.115).b, c2 = texture2D(gT, (vP.zx + dir.yx * 0.95) * 0.083 + 0.31).b;
    float fog1 = vn((vP.xz + dir * 0.7) * 0.8);
    vec3 body = mix(paint, deep * vec3(0.22, 0.52, 0.92), 0.5 * mix(1.0, 0.6, gNear));
    body = mix(body, body * 0.45, c2 * 0.55); body += (deep * 0.5 + vec3(0.12, 0.24, 0.3) * gLook.z) * c1 * 0.34 * gNear; body *= 0.82 + 0.36 * fog1;
    float bub = smoothstep(0.986, 1.0, texture2D(gT, (vP.xz + dir * 0.5) * 0.11).a) * gNear; body += vec3(0.5, 0.75, 0.85) * bub * 0.35;
    paint = mix(paint, body, ice * (1.0 - A.a));
  }
  // ---- soft ground: snow, sand, grass
  paint = mix(paint, paint * mix(vec3(1.0), gShade * 1.6 + 0.12, 0.75), groove * M.a * 0.8);
  // ---- steep faces wear the rock of the shaft, coloured by the paint above them
  vec3 fN = gG;
  if (gTop < 0.99) {
    float ts = gLook2.w / 1.6; vec3 w = pow(abs(gG) + 0.001, vec3(3.0)); w.xz /= w.x + w.z;
    vec2 a = vP.zy / ts, b = vP.xy / ts;
    vec3 ta = textureGrad(gB, a, px.zy / ts, py.zy / ts).rgb, tb = textureGrad(gB, b, px.xy / ts, py.xy / ts).rgb;
    vec4 na = textureGrad(gBD, a, px.zy / ts, py.zy / ts), nb = textureGrad(gBD, b, px.xy / ts, py.xy / ts);
    vec3 rock = ta * w.x + tb * w.z; float l = dot(rock, vec3(0.3, 0.59, 0.11)), rh = na.b * w.x + nb.b * w.z;
    vec3 tint = textureLod(gA, gUV(vP.xz - gG.xz * 0.3), 5.0).rgb; tint = mix(tint, vec3(dot(tint, vec3(0.333))), 0.2) + 0.012;
    // beds of rock: wide ones that wander, thin ones between, each with its own shade and its own lip
    float along = dot(vP.xz, vec2(0.71, 0.70)), by = vP.y + (vn(vP.xz * 0.55) - 0.5) * 0.7;
    float b0 = vn(vec2(by * 3.4, along * 0.16)), b1 = vn(vec2(by * 11.0, along * 0.5)), e = 0.045;
    float db = (vn(vec2((by + e) * 3.4, along * 0.16)) - b0) * 1.4 + (vn(vec2((by + e) * 11.0, along * 0.5)) - b1) * 0.5;
    float chip = vn(vec2(along * 2.3, vP.y * 1.9)) * 0.6 + vn(vec2(along * 6.1, vP.y * 5.3)) * 0.4;
    vec4 dw = texture2D(gT, vec2(along, vP.y) * 0.55), dv = dw;
    dv = texture2D(gT, vec2(vP.y, along) * 1.6 + 0.2);
    vec3 earth = tint * (0.42 + 0.75 * b0 + 0.35 * b1) * mix(0.75, 1.2, chip) * (1.0 + ((dw.r - 0.5) * 1.1 + (dv.g - 0.5) * 0.9 * gNear)) * (1.0 - 0.45 * dw.b);
    vec3 face = mix(tint * 0.8, earth, gCliff.y);
    face = mix(face, face * mix(vec3(1.0), rock / max(l, 0.03), 0.4) * (0.35 + 1.5 * sqrt(l)) * (0.6 + 0.7 * rh), gCliff.x);
    vec2 n2 = ((na.rg * 2.0 - 1.0) * w.x + (nb.rg * 2.0 - 1.0) * w.z) * 1.6 * gCliff.x; n2.y -= db * 5.0 * gCliff.y * gNear;
    fN = normalize(gG + (abs(gG.x) > abs(gG.z) ? vec3(0.0, n2.y, n2.x) : vec3(n2.x, n2.y, 0.0)) * 0.8 + vec3(dw.r - 0.5, (dw.g - 0.5) + (dv.g - 0.5) * gNear, dv.r - 0.5) * 1.1 * min(gLook.w, 1.0));
    paint = mix(face, paint, gTop); gGloss = mix(min(gGloss, 0.35) + 0.3 * gLook.z, gGloss, gTop); groove *= gTop; crest *= gTop;
  }
  gNw = normalize(mix(fN, normalize(vec3(gG.x + tn.x * 1.25, gG.y, gG.z - tn.y * 1.25)), gTop));
  // ---- splash: one ring runs out over the ground
  if (gSplash.z < 6.0) { vec2 d = vP.xz - gSplash.xy; float r = length(d), f = gSplash.z * 9.0 - r, env = exp(-f * f * 0.5) * exp(-gSplash.z * 1.1);
    gNw = normalize(gNw + vec3(d.x, 0.0, d.y) / max(r, 0.1) * env * cos(f * 3.0) * 0.8); gEmit += gBeam * paint * env * 2.2; }
  gEmit += r_floor(vP, groove, crest, gTop, paint);                  // the landing wave, in the look of the world (fx-react.js)
  vec3 gS = normalize(mix(fN, normalize(vec3(gG.x + (tg.x * 0.8 + tn.x * 0.2) * 1.1, gG.y, gG.z - (tg.y * 0.8 + tn.y * 0.2) * 1.1)), gTop));
  vec3 wN = normalize(vec3(-wv.y, 1.0, -wv.z)); if (M.r > 0.01) gNw = normalize(mix(gNw, wN, M.r * gTop));
  // ---- light
  float ao = vG.y * vG.y;
  gMulA = vec3(mix(0.34, 1.0, ao)) * mix(0.62, 1.0, vG.z) * mix(1.0, 0.42, groove) * (1.0 + 0.22 * crest);
  gMulA = mix(gMulA, gMulA * (0.7 + 0.6 * gShade), (1.0 - vG.z) * 0.35 * M.a);
  vec2 L = dLight(gNw, gG, vP, gV, gGloss * (0.75 + 0.25 * gNear));
  gMulA *= L.x; 
  L.y = min(L.y, dLight(gS, gG, vP, gV, gGloss).y);
  vec3 R = reflect(-gV, gS); float nv = max(dot(gS, gV), 0.0), fr = 0.03 + 0.97 * pow(1.0 - nv, 5.0);
  vec3 sc = mix(vec3(1.0), paint * 2.2, gLook.y * M.b);
  gEmit += sc * dLamp * L.y * L.y * 0.4 * ao;
  // the beam: grazing light that picks out every ridge, and its mirror image in gloss
  { vec2 c = gPool.xy - vP.xz; float r2 = dot(c, c); vec3 bl = normalize(vec3(c.x, 1.6, c.y));
    float occ = 1.0;
    if (gTier > 1.5 && gNear > 0.2 && gTop > 0.5) { vec2 s = vec2(bl.x * gInv.x, -bl.z * gInv.y);
      occ = 1.0 - 2.4 * gNear * clamp(max(textureGrad(gN, uv + s * 0.16, ux, uy).a, textureGrad(gN, uv + s * 0.34, ux, uy).a) - Nn.a - 0.05, 0.0, 0.25); }
    gEmit += gBeam * (paint * 0.9 + 0.04 * sc) * max(dot(gNw, bl), 0.0) * occ * vG.y * 2.2 / (6.0 + r2);
    // dark scenes: the pool lights more of the land, crests catch it, and light runs outwards through the grooves
    if (gDark.z > 0.0) { float d = sqrt(r2), up = gTop * (1.0 - M.r) * vG.z, w = vn(vP.xz * 0.37);
      gEmit += (gBeam + gAir * 0.5) * (paint + 0.02 + 0.07 * crest) * max(dot(gNw, bl), 0.0) * gDark.z * vG.y * 14.0 / (60.0 + r2);
      gEmit += (gAir * (paint + 0.012) * 0.9 + (paint * 0.8 + gAir * 0.12) * crest) * gDark.y * up;
      float run = 0.5 + 0.5 * sin(d * 1.1 - T * 1.5 + w * 6.0);
      float crack = smoothstep(0.3, 0.75, texture2D(gT, vP.xz * 0.19 + (w - 0.5) * 0.05).b) * smoothstep(0.35, 0.62, vn(vP.xz * 0.8 + 9.0));
      gEmit += mix(gVein, gBeam, 0.45) * max(crack, 0.5 * smoothstep(0.6, 1.0, groove) * crack + 0.06 * groove) * (0.15 + 0.85 * run * run) * (1.0 - A.a) * gDark.x * up * vG.y; }
    if (gGloss > 0.3) gEmit += (gBeam + 0.15) * sc * beamMirror(vP, R, mix(0.5, 0.05, gGloss)) * (0.10 + fr) * smoothstep(0.3, 0.9, gGloss) * (1.0 - M.r) * (1.0 - 0.8 * groove) * 0.9;
    // landing rings: slow pulses that run out from the rim, in the colour of the beam
    float rr = length(max(abs(c) - gPool.z, 0.0)); if (rr < 5.0) {
      // from high up the target is drawn over the fog, so the way down is never lost in the dark
      float far = smoothstep(14.0, 38.0, gDist);
      if (far > 0.0) { gRing = exp(-(rr - 0.55) * (rr - 0.55) * 14.0); for (float i = 0.0; i < 2.0; i += 1.0) { float k = fract(T * 0.45 + i / 2.0), q = rr - 0.8 - k * 2.6; gRing += exp(-q * q * 12.0) * (1.0 - k) * 0.55; } gRing = min(gRing, 1.0) * far * gTop * gPool.w; }
      float ring = exp(-abs(rr - 0.38) * 16.0) * (0.7 + 0.3 * sin(T * 4.0));
    for (float i = 0.0; i < 3.0; i += 1.0) { float k = fract(T * 0.45 + i / 3.0); ring += exp(-abs(rr - 0.4 - k * 3.4) * 9.0) * (1.0 - k) * 0.6; }
    gEmit += (gBeam * 0.95 + 0.06) * (1.0 - 0.55 * dot(paint, vec3(0.333))) * ring * gTop * (0.75 + crest * 0.6 - 0.3 * groove) * gPool.w; } }
  // reflections of the air above
  gEmit += (gAir * 0.3 + paint * 0.35 + 0.02) * sc * fr * gGloss * ao * (1.0 - M.r) * 0.7;
  // ---- sparkles: tiny mirrors, each lit from one direction only
  if (gLook2.x > 0.0 && M.a > 0.05 && gNear > 0.0) {
    vec2 g = vP.xz * 38.0, id = floor(g); float rnd = h12(id); vec3 f = normalize(vec3(h22(id + 7.0) * 2.0 - 1.0, 1.1).xzy);
    float tw = pow(max(dot(normalize(gV + vec3(0.2, 1.0, 0.3)), f), 0.0), 60.0), dotk = smoothstep(0.32, 0.05, length(fract(g) - 0.5));
    gEmit += vec3(0.85, 0.95, 1.0) * step(0.72, rnd) * tw * dotk * gLook2.x * M.a * gNear * 1.6 * ao; }
  // ---- water body
  if (M.r > 0.01) {
    float F = fresnelDielectric(max(dot(wN, gV), 0.0), 1.0, 1.333), ca = caustics(vP.xz * 1.15 + wob * 2.0, T * 1.3, 0.28 + foot * 1.5);
    vec3 bed = paint * (0.6 + 0.25 * d1.r) + (paint + gAir * 0.1) * ca * 0.8 * (gTier > 0.5 ? 1.0 : 0.6);
    vec3 gn = normalize(wN + vec3(d1.r - 0.5, 0.0, d1.g - 0.5) * 0.5 + vec3(d2.g - 0.5, 0.0, d2.r - 0.5) * 0.5); float gl = pow(max(dot(gn, normalize(gV + normalize(vec3(0.35, 1.0, 0.22)))), 0.0), 500.0) * 3.0 * dot(gAir, vec3(0.333));
    vec3 wc = mix(bed, gAir * 0.75 + 0.08, F * 0.85);
    float shore = smoothstep(0.02, 0.35, M.r) * (1.0 - smoothstep(0.35, 0.85, M.r)), foam = 0.0;
    foam = shore * smoothstep(0.35, 0.8, vn(vP.xz * 7.0 + T * 0.4) * 0.6 + 0.4 * sin(T * 1.3 + vP.x * 1.7 + vP.z));
   
    paint = mix(paint, wc + foam * 0.35, M.r * gTop); gEmit += (gl * vec3(1.0, 0.97, 0.9) * vG.z + gBeam * beamMirror(vP, reflect(-gV, wN), 0.12) * (0.12 + F) * 1.4) * M.r * gTop;
  }
  // caustics over the whole ground of a drowned stage
  if (gLook2.z > 0.0) gMulA *= 1.0 + caustics(vP.xz * 0.55 + vP.y * 0.4, T * 0.8, 0.3 + foot) * gLook2.z * 1.1 * vG.z * max(gNw.y, 0.0);
  // ---- molten rock
  if (M.g > 0.01) { float pulse = 0.82 + 0.18 * sin(T * 1.9 + crawl * 5.0), k = M.g * gTop;
    vec2 lp = vP.xz * 0.8 + vec2(T * 0.035, -T * 0.022) + (crawl - 0.5) * 0.35; vec4 l1 = texture2D(gT, lp * 0.27);
    float plate = vn(lp * 1.3 + 4.0) * 0.65 + vn(lp * 4.1) * 0.35, vein = clamp(smoothstep(0.62, 0.36, plate) + l1.b * 0.9, 0.0, 1.0);
    vec3 hot = mix(vec3(0.75, 0.06, 0.0), vec3(1.0, 0.55, 0.1), vein * crawl * 1.5); gEmit += (paint * 0.25 + hot * (0.12 + 1.0 * vein)) * k * pulse; paint = mix(paint, vec3(0.05, 0.02, 0.016) * (0.6 + l1.r), k * (1.0 - vein * 0.6)); gNw = normalize(gNw + vec3(l1.r - 0.5, 0.0, l1.g - 0.5) * k * (1.0 - vein)); }
  // ---- things that glow breathe slowly
  gEmit += paint * A.a * gTop * (0.5 + 0.22 * sin(T * 1.6 + (vP.x + vP.z) * 0.7)) * (1.0 - M.r);
  diffuseColor.rgb = paint * gMulA * 1.12 * (1.0 - 0.65 * A.a * gTop);`;

export function groundMaterial(U) {
  const m = new THREE.MeshLambertMaterial({ color: '#ffffff' });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U, RU); bindDepth(sh);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + GROUND_V_HEAD).replace('#include <begin_vertex>', GROUND_V);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + GROUND_F_HEAD)
      .replace('#include <map_fragment>', GROUND_F_MAP)
      .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(gNw, 0.0)).xyz);')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += gEmit;')
      // [GS] ice/lib/07_snowmelt_sun_cups.glsl resolveSnow: a soft shoulder, so bright snow keeps its shape; what is cut off whitens the colour
      .replace('#include <opaque_fragment>', `{ vec3 hi = max(outgoingLight - 0.5, 0.0); outgoingLight = min(outgoingLight, vec3(0.5)) + 0.45 * (1.0 - exp(-hi / 0.6)); outgoingLight += (1.0 - outgoingLight) * (1.0 - exp(-dot(hi, vec3(0.12)))) * 0.4; }
      #include <opaque_fragment>`)
      .replace('#include <fog_fragment>', '#include <fog_fragment>\n gl_FragColor.rgb = mix(gl_FragColor.rgb, pow(clamp(gBeam * 1.15 + 0.16, 0.0, 1.0), vec3(0.4545)), gRing * 0.85);');
  };
  m.customProgramCacheKey = () => 'ground';
  return m;
}
