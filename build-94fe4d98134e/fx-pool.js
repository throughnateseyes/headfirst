// The pool: a deep basin seen through moving water, with the light beam that stands over it (docs/DEPTH.md section 36).
// Functions marked [SS] (in WATER_GLSL, fx-floor.js) are adapted from Shader Skills by gokayfem (MIT, docs/CREDITS.md).
import * as THREE from 'three';
import { HASH, WATER_GLSL } from './fx-floor.js';

// vL: position with the middle of the water surface as origin. half3: half width, half of the water's depth, half length.
const POOL_COMMON = HASH + WATER_GLSL + /* glsl */`
  uniform float t; uniform vec3 col, beam, half3, air, mid; uniform sampler2D stone; uniform float stoneScale, splash, tier;
  varying vec3 vL;
  vec4 surf(vec2 p, float fp) {
    vec4 w = waterWaveD(p, t, vec2(0.8, 0.6), 1.5, 0.020, 2.0, fp) + waterWaveD(p, t, vec2(-0.5, 0.866), 0.9, 0.012, 2.0, fp)
           + waterWaveD(p, t, vec2(0.28, -0.96), 0.5, 0.006, 2.0, fp) + waterWaveD(p, t, vec2(-0.96, -0.28), 0.27, 0.0025, 2.0, fp);
    if (splash < 5.0) { float r = length(p), f = splash * 3.2 - r; w.yz += p / max(r, 0.05) * cos(f * 9.0) * exp(-f * f * 4.0) * exp(-splash * 1.4) * 0.9; }
    return w; }
  // colour of the basin at a point on its walls or bottom
  vec3 basin(vec3 p, vec3 n) {
    vec2 q = abs(n.y) > 0.5 ? p.xz : abs(n.x) > 0.5 ? p.zy : p.xy;
    vec3 s = texture2D(stone, q / stoneScale * 2.2 + 0.13).rgb; float l = dot(s, vec3(0.3, 0.59, 0.11));
    float ca = caustics(q * 1.5 + n.xz * 2.0 + p.y * 0.3, t * 1.4, 0.3);
    vec3 hue = col / max(max(col.r, max(col.g, col.b)), 0.05); hue *= hue;      // the pool's own colour, at full strength
    vec3 b = mix(vec3(l), s, 0.25) * (0.1 + 1.15 * hue) + (hue * 0.8 + 0.25) * ca * 0.95 * exp(p.y * 0.24);
    float edge = min(min(half3.x - abs(p.x), half3.z - abs(p.z)) + (1.0 - abs(n.y)) * 9.0, p.y + half3.y * 2.0);
    return b * (0.55 + 0.45 * smoothstep(0.0, 0.5, edge)); }`;

export function waterMaterial(U) {
  return new THREE.ShaderMaterial({
    uniforms: U, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: 'varying vec3 vL; void main() { vL = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: POOL_COMMON + /* glsl */`
      float plane(float p, float r, float h) { return ((r > 0.0 ? h : -h) - p) / (abs(r) < 1e-4 ? (r > 0.0 ? 1e-4 : -1e-4) : r); }
      void main() {
        vec3 eye = cameraPosition - mid, V = eye - vL; float dist = length(V), fp = dist * 0.0016; V /= dist;
        vec2 p = vL.xz; vec4 w = surf(p, fp); vec3 N = normalize(vec3(-w.y, 1.0, -w.z));
        float edge = min(half3.x - abs(p.x), half3.z - abs(p.y)), c = dot(N, V);
        vec3 o;
        if (eye.y > 0.0) {
          float F = fresnelDielectric(max(c, 0.02), 1.0, 1.333); vec3 R = refract(-V, N, 0.75);
          vec3 tt = vec3(plane(p.x, R.x, half3.x), -half3.y * 2.0 / min(R.y, -1e-3), plane(p.y, R.z, half3.z));
          float d = min(tt.x, min(tt.y, tt.z)); vec3 hit = vec3(p.x, 0.0, p.y) + R * d, n = d == tt.y ? vec3(0.0, 1.0, 0.0) : d == tt.x ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0);
          vec3 tr = beerTransmittance((1.25 - col) * 0.42 + 0.03, d), scat = mix(col * col * 0.2, col * 0.7, exp(hit.y * 0.5)) * (0.75 + 0.35 * exp(-dot(hit.xz, hit.xz) * 0.8));
          o = basin(hit, n) * exp(hit.y * 0.16) * tr + scat * (1.0 - tr);
          o += col * 0.22 * smoothstep(0.45, 0.95, vn(vec2(atan(hit.z, hit.x) * 3.0, t * 0.35))) * (1.0 - tr.b);      // light shafts under the surface
          o = mix(o, mix(air * 0.8, beam, 0.25), F * 0.8);
          o += vec3(1.0, 0.98, 0.92) * pow(max(dot(N, normalize(V + normalize(vec3(0.35, 1.0, 0.22)))), 0.0), 240.0) * 1.2;
          o *= 1.0 + w.x * 5.0;
        } else o = mix(col * 0.9 + 0.25, col * 0.25, smoothstep(0.55, 0.75, 1.0 - abs(c))) + col * causticLace(p * 2.2, t, 0.04) * 0.5;
        // foam: a living ring along the rim, and a wave of it after a splash
        float lace = vn(p * 8.0 + vec2(t * 0.5, -t * 0.3)) * 0.45 + (1.0 - abs(vn(p * 17.0 - t * 0.4) * 2.0 - 1.0)) * 0.4 + vn(p * 46.0 + t * 0.6) * 0.15, reach = 0.11 + 0.05 * sin(t * 1.7 + atan(p.y, p.x) * 3.0);
        float foam = smoothstep(reach, 0.0, edge - (lace - 0.5) * 0.2) * (0.45 + 0.55 * lace);
        o += (col * 0.8 + 0.1) * exp(-edge * 5.0) * 0.35;      // light caught in the lip of the water
        if (splash < 5.0) { float fr = splash * 3.2 - length(p); foam = max(foam, exp(-fr * fr * 6.0) * exp(-splash * 1.6) * lace * 1.6); }
        o = mix(o, vec3(0.9, 0.97, 1.0) * 0.75 + col * 0.35, clamp(foam, 0.0, 1.0) * 0.85);
        o = mix(o, o * 1.1 + col * 0.22, smoothstep(15.0, 70.0, dist));      // from high up it is the brightest thing on the ground
        gl_FragColor = vec4(o, 0.96);
        #include <colorspace_fragment>
      }`,
  });
}
export function basinMaterial(U) {
  return new THREE.ShaderMaterial({
    uniforms: U, side: THREE.BackSide,
    vertexShader: 'varying vec3 vL; varying vec3 vNn; void main() { vL = position; vNn = normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: POOL_COMMON + /* glsl */`
      varying vec3 vNn;
      void main() {
        vec3 c = basin(vL, abs(normalize(vNn))), tr = beerTransmittance((1.25 - col) * 0.3, length(cameraPosition - mid - vL) * 0.6);
        gl_FragColor = vec4(c * tr + col * 0.45 * (1.0 - tr), 1.0);
        #include <colorspace_fragment>
      }`,
  });
}
/** The landing beam. Colour meaning is the engine's: the pool's own colour, or red while the lid is locked. */
export function beamMaterial(U) {
  return new THREE.ShaderMaterial({
    uniforms: U, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: 'varying vec2 vUv; varying vec3 vN, vW; void main(){ vUv = uv; vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: HASH + /* glsl */`
      uniform float t; uniform vec3 col; varying vec2 vUv; varying vec3 vN, vW;
      void main(){
        float y = vUv.y * 80.0, a = pow(1.0 - vUv.y, 2.4) * smoothstep(-0.15, 2.2, vUv.y * 80.0), ang = vUv.x * 6.2832;
        vec3 V = normalize(cameraPosition - vW); float c = abs(dot(normalize(vN.xz), normalize(V.xz + 1e-4)));
        float body = mix(0.1, 1.0, c * c), up = 1.0 - smoothstep(0.86, 0.99, abs(V.y));
        float veil = vn(vec2(cos(ang) * 2.2 + 5.0 + sin(ang) * 1.7, y * 0.22 - t * 0.9 + sin(ang) * 1.7)), fine = vn(vec2(sin(ang) * 5.0 + 9.0, y * 0.9 - t * 2.6 + cos(ang) * 5.0));
        float s = 0.62 + 0.5 * veil + 0.25 * (fine - 0.5);
        vec2 g = vec2(vUv.x * 15.0, y * 0.8 - t * 1.6), id = floor(g);
        float mote = step(0.86, h12(id)) * smoothstep(0.2, 0.02, length((fract(g) - 0.5 - (h22(id) - 0.5) * 0.5) * vec2(0.6, 1.0)));
        gl_FragColor = vec4(col * 1.25 + 0.22, a * (0.46 * s * mix(1.0, body, up) + mote * 0.7));
      }`,
  });
}
