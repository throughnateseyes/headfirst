// The landing scene for phones and weak graphics cards (tiers mid and low; docs/DEPTH.md section 36).
// Same geometry and the same baked painting as fx-floor.js, but everything that can be worked out ahead is:
//   in the paint    grooves, crests, grain, cracks, glowing veins (one more bake pass, see LEAN_A)
//   per corner      all lamps, the player's lamp, the beam, shade (the land has several corners per block)
// What is left per pixel is two texture reads and a few multiplications. fx-floor.js stays the full version.
import * as THREE from 'three';
import { RU, REACT_HEAD, REACT_FLOOR } from './fx-react.js';

// colour with the relief painted in, alpha = things that glow. Kept as a square root in a plain texture: cheaper to read than sRGB
export const LEAN_A = /* glsl */`
  uniform sampler2D src, nm, mt, tile; uniform vec2 size; uniform float lift, micro, ice; uniform vec3 shade, dark, vein, air, tint;
  float vn(vec2 p) { vec2 i = floor(p), f = fract(p); return textureLod(tile, (i + f * f * (3. - 2. * f) + .5) / 1024., 0.).a; }
  void main() {
    vec4 a = textureLod(src, vUv, 0.0), n = textureLod(nm, vUv, 0.0), m = textureLod(mt, vUv, 0.0); vec2 p = vec2(vUv.x, 1.0 - vUv.y) * size;
    vec3 c = a.rgb * tint * mix(lift, 1.0, smoothstep(0.08, 0.5, dot(a.rgb, vec3(0.333))));
    float cav = n.a - 0.5, groove = clamp(-cav * 3.0, 0.0, 1.0), crest = clamp(cav * 3.0, 0.0, 1.0), dry = (1.0 - m.r) * (1.0 - m.g);
    vec4 d1 = textureLod(tile, p * 0.43, 2.5), d2 = textureLod(tile, p.yx * 0.17 + 0.37, 1.5);
    c *= 1.0 + ((d1.r - 0.5) * 1.4 + (d2.g - 0.5) * 0.7) * min(micro, 1.2) * dry;
    if (micro > 1.0) { float k = (micro - 1.0) * 2.0 * dry; c *= (1.0 - 0.9 * k * d1.b) * (1.0 + k * 0.5 * (vn(p * 5.3) * 0.5 + vn(p * 1.7) * 0.5 - 0.5)); }
    c = mix(c, c * mix(vec3(1.0), shade * 1.6 + 0.12, 0.75), groove * m.a * 0.8);
    c *= mix(1.0, 0.42, groove) * (1.0 + 0.22 * crest); c += air * 0.1 * crest * dark.y * dry;
    if (ice > 0.0) { float k = ice * m.b * (1.0 - a.a), c1 = textureLod(tile, p * 0.115, 2.5).b, c2 = textureLod(tile, p.yx * 0.083 + 0.31, 2.5).b; c = mix(c, c * 0.7, min(c2 * 1.6, 1.0) * k * 0.6); c += (c * 0.6 + vec3(0.12, 0.24, 0.3) * ice) * min(c1 * 1.5, 1.0) * k * 0.45; }
    if (dark.x > 0.0) { float w = vn(p * 0.37);
      float crack = 0.85 * smoothstep(0.14, 0.52, textureLod(tile, p * 0.19 + (w - 0.5) * 0.05, 2.0).b) * smoothstep(0.35, 0.62, vn(p * 0.8 + 9.0)) * (1.0 - a.a) * dry * dark.x;
      c = mix(c, vein * 1.4, crack); a.a = max(a.a, crack); }
    o = vec4(sqrt(clamp(c, 0.0, 1.0)), a.a);
  }`;
// normal.xy, height, and one value for what moves: 1 water, 0.5 dry, 0 molten
export const LEAN_N = /* glsl */`
  uniform sampler2D nm, mt;
  void main() { vec4 n = textureLod(nm, vUv, 0.0), m = textureLod(mt, vUv, 0.0); o = vec4(n.rgb, 0.5 + 0.5 * m.r - 0.5 * m.g); }`;

const VERT = /* glsl */`
  #include <common>
  #include <lights_pars_begin>
  attribute vec4 aG;
  uniform sampler2D gN; uniform vec3 gAmp, gBeam, gDark, gAir, gSplash, dLamp, dLampPos, dKey; uniform vec2 gInv; uniform vec4 gPool, gLook; uniform float dLampRange;
  varying vec3 vP, vN, vE; varying vec2 vL; varying float vFogDepth;
  #ifdef USE_FOG
    uniform float fogFar;
  #endif
  float lum(vec3 c) { return dot(c, vec3(0.333)); }
  void main() {
    vec3 P = position, G = normalize(normal);
    float gh = textureLod(gN, vec2(P.x * gInv.x, 1.0 - P.z * gInv.y), gAmp.z).b;
    P.y += clamp((gh - gAmp.y) * gAmp.x * 1.5, -0.27, 0.16) * aG.x * smoothstep(0.5, 0.9, G.y);
    vec4 mv = modelViewMatrix * vec4(P, 1.0); gl_Position = projectionMatrix * mv;
    vP = P; vN = G; vFogDepth = -mv.z; vE = vec3(0.0); vL = vec2(0.0);
    #ifdef USE_FOG
      if (vFogDepth > fogFar + 2.0) return;       // nobody sees what the lamps do there
    #endif
    // all lamps: how much light, and from which side it mostly comes (that is what picks out the relief)
    vec3 E = ambientLightColor, gv = normalize((viewMatrix * vec4(G, 0.0)).xyz); vec2 side = vec2(0.0);
    #if NUM_HEMI_LIGHTS > 0
      for (int i = 0; i < NUM_HEMI_LIGHTS; i++) E += getHemisphereLightIrradiance(hemisphereLights[i], gv);
    #endif
    vec3 sx = viewMatrix[0].xyz, sz = viewMatrix[2].xyz;      // the world's x and z as the camera sees them
    #if NUM_DIR_LIGHTS > 0
      for (int i = 0; i < NUM_DIR_LIGHTS; i++) { vec3 d = directionalLights[i].direction, c = directionalLights[i].color; E += c * max(dot(gv, d), 0.0); side += lum(c) * vec2(dot(d, sx), dot(d, sz)); }
    #endif
    #if NUM_POINT_LIGHTS > 0
      for (int i = 0; i < NUM_POINT_LIGHTS; i++) { vec3 d = pointLights[i].position - mv.xyz; float r = length(d); d /= r;
        vec3 c = pointLights[i].color * getDistanceAttenuation(r, pointLights[i].distance, pointLights[i].decay); E += c * max(dot(gv, d), 0.0); side += lum(c) * vec2(dot(d, sx), dot(d, sz)); }
    #endif
    E *= RECIPROCAL_PI; side *= RECIPROCAL_PI;
    float ao = mix(0.34, 1.0, aG.y * aG.y) * mix(0.62, 1.0, aG.z); E *= ao * 1.12; side *= ao * 1.12;
    // the player's lamp (dLight in depth-glsl.js)
    vec3 d = dLampPos - P; float r = length(d); d /= max(r, 1e-3); float fall = 1.0 / (1.0 + r * r / (dLampRange * dLampRange) * 4.0), k = clamp(1.0 + 0.4 * max(dot(G, d), 0.0) * fall, 0.3, 1.9);
    E *= k; side = side * k + lum(E) * (dKey.xz * 0.75 + d.xz * fall * 0.9);
    // the beam over the pool
    vec2 c = gPool.xy - P.xz; float r2 = dot(c, c); vec3 bl = normalize(vec3(c.x, 1.6, c.y));
    vec3 B = gBeam * (2.0 / (6.0 + r2)) * aG.y; if (gDark.z > 0.0) B += (gBeam + gAir * 0.5) * gDark.z * aG.y * 14.0 / (60.0 + r2);
    E += B * max(dot(G, bl), 0.0) + gAir * (0.9 * gDark.y + 0.12 * gLook.x) * aG.z; side += lum(B) * bl.xz;
    if (gSplash.z < 6.0) { float q = length(P.xz - gSplash.xy), f = gSplash.z * 9.0 - q; E += gBeam * exp(-f * f * 0.5) * exp(-gSplash.z * 1.1) * 2.2; }
    vE = E; vL = side / max(lum(E), 0.02) * 1.25;
  }`;
const FRAG = /* glsl */`
  #include <common>
  ${REACT_HEAD}${REACT_FLOOR}
  uniform sampler2D gA, gN, gB; uniform vec2 gInv, gCliff; uniform vec3 gBeam, gAir; uniform vec4 gPool, gLook2; uniform float gT0;
  varying vec3 vP, vN, vE; varying vec2 vL;
  #include <fog_pars_fragment>
  void main() {
    // the target around the pool: one ring and two pulses that run out from it. From high up it is drawn over the fog
    vec2 c = gPool.xy - vP.xz, q = max(abs(c) - gPool.z, 0.0); float ring = 0.0, far = 0.0, rr = dot(q, q);
    if (rr < 20.0) { rr = sqrt(rr); far = smoothstep(14.0, 38.0, vFogDepth); float w = mix(5.0, 1.9, far);
      ring = max(0.0, 1.0 - abs(rr - 0.45) * w);
      float p1 = fract(gT0 * 0.45), p2 = fract(gT0 * 0.45 + 0.5);
      ring += max(0.0, 1.0 - abs(rr - 0.5 - p1 * 3.0) * w * 0.8) * (1.0 - p1) * 0.6 + max(0.0, 1.0 - abs(rr - 0.5 - p2 * 3.0) * w * 0.8) * (1.0 - p2) * 0.6;
      ring = min(ring * ring, 1.0) * gPool.w; }
    vec3 over = gBeam * 1.15 + 0.16;
    #ifdef USE_FOG
      float fog = smoothstep(fogNear, fogFar, vFogDepth);
      if (fog > 0.998) { gl_FragColor = vec4(far > 0.0 ? mix(fogColor, sqrt(min(over, 1.0)), ring * far * 0.85) : fogColor, 1.0); return; }
    #endif
    vec2 uv = vec2(vP.x * gInv.x, 1.0 - vP.z * gInv.y); float T = gT0, top = smoothstep(0.5, 0.8, vN.y);
    vec4 N = texture2D(gN, uv); float w = 0.0, hot = 0.0;
    #ifdef WET
      w = clamp(N.a * 2.0 - 1.0, 0.0, 1.0);
    #endif
    #ifdef HOT
      hot = clamp(1.0 - N.a * 2.0, 0.0, 1.0);
    #endif
    #if defined(WET) || defined(HOT)
      float s1 = 0.0, s2 = 0.0;
      if (w + hot > 0.02) { s1 = sin(vP.z * 2.3 + vP.x * 0.8 + T * 1.7); s2 = sin(vP.x * 2.1 - vP.z * 0.7 - T * 1.5); uv += vec2(s1, s2) * (w * 0.05 + hot * 0.07) * gInv; }
    #endif
    vec4 A = texture2D(gA, uv, (1.0 - top) * 4.0 - 0.6);      // a little sharp, in place of anisotropic filtering
    vec3 paint = A.rgb * A.rgb, emit = vec3(0.0);
    #ifdef STONE
      if (top < 0.98) { vec3 s = texture2D(gB, (abs(vN.x) > abs(vN.z) ? vP.zy : vP.xy) * gCliff.x).rgb;
        paint = mix(paint * (0.45 + 1.5 * sqrt(dot(s, vec3(0.3, 0.59, 0.11)))) * (1.0 + 0.16 * sin(vP.y * 9.0 + vP.x + vP.z)), paint, top); }
    #else
      if (top < 0.98) paint *= 1.0 + (0.2 * sin(vP.y * 9.0 + vP.x * 0.7 + vP.z * 0.9) + 0.14 * sin(vP.y * 23.0 - vP.x)) * (1.0 - top);
    #endif
    vec2 tn = (N.rg * 2.0 - 1.0) * top * (1.0 - w);
    vec3 col = paint * vE * clamp(1.0 + tn.x * vL.x - tn.y * vL.y, 0.3, 2.0);
    #ifdef LACE
      // light through moving water, over everything in a drowned stage
      vec2 l = vP.xz * 0.55 + vP.y * 0.4; float la = max(0.0, 1.0 - 2.6 * abs(sin(l.x * 2.9 + l.y + 0.8 * sin(l.y * 1.7 + T * 0.8)) + 0.8 * sin(l.y * 2.6 - l.x * 1.2 - T * 0.5)));
      col *= 1.0 + la * la * (gLook2.z * top + w * 0.5) * 1.5;
    #endif
    #ifdef WET
      if (w > 0.02) { float g = s1 * s2; col = mix(col, col * (0.95 + 0.25 * s1) + gAir * 0.07, w); g = max(g, 0.0); g *= g; g *= g; emit += (paint + gAir * 0.4) * g * 0.6 * w; }
    #endif
    #ifdef HOT
      if (hot > 0.02) { emit += mix(vec3(0.5, 0.05, 0.0), vec3(1.0, 0.55, 0.12), min(paint.r * 1.3, 1.0)) * hot * (0.75 + 0.15 * s1 + 0.1 * s2); col *= 1.0 - 0.6 * hot; }
    #endif
    float gl = A.a * top; emit += paint * gl * (0.55 + 0.25 * sin(T * 1.6 + (vP.x + vP.z) * 0.7)); col *= 1.0 - 0.65 * gl;
    emit += (gBeam * 0.95 + 0.06) * ring * (1.0 - far) * top * 0.5;
    { vec3 pp = paint; emit += r_floor(vP, clamp((0.5 - N.a) * 3.0, 0.0, 1.0), clamp((N.a - 0.5) * 3.0, 0.0, 1.0), top, pp); col *= pp / max(paint, vec3(1e-4)); }
    col += emit; vec3 hi = max(col - 0.5, 0.0); col = min(col, vec3(0.5)) + 0.48 * hi / (hi + 0.6);
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
    #ifdef USE_FOG
      gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fog);
    #endif
    if (far > 0.0) gl_FragColor.rgb = mix(gl_FragColor.rgb, sqrt(min(over, 1.0)), ring * far * 0.85);
  }`;

/** has: { wet, hot, lace, stone } parts this stage needs; the others are left out of the shader. */
export function leanGround(U, DU, has) {
  const defines = {}; if (has.wet) defines.WET = 1; if (has.hot) defines.HOT = 1; if (has.lace) defines.LACE = 1; if (has.stone) defines.STONE = 1;
  return new THREE.ShaderMaterial({ defines, lights: true, fog: true,
    uniforms: { ...THREE.UniformsUtils.merge([THREE.UniformsLib.lights, THREE.UniformsLib.fog]), ...U, ...DU, ...RU },
    vertexShader: VERT, fragmentShader: FRAG });
}

// ---------------------------------------------------------------- the pool
/** Still refracts down to the walls and the bottom, with colour by depth instead of stone, light nets and foam. */
export function leanWater(U) {
  return new THREE.ShaderMaterial({ uniforms: U, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: 'varying vec3 vL; void main() { vL = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */`
      uniform float t, splash; uniform vec3 col, half3, mid, air; varying vec3 vL;
      void main() {
        vec3 V = cameraPosition - mid - vL; float dist = length(V); V /= dist; vec2 p = vL.xz;
        float a = sin(p.x * 3.1 + p.y * 1.2 + t * 2.3), b = sin(p.y * 3.7 - p.x * 1.1 - t * 1.9), edge = min(half3.x - abs(p.x), half3.z - abs(p.y)); vec3 o;
        if (V.y > 0.0) {
          vec3 R = vec3(-V.x * 0.75 + a * 0.06, -max(V.y, 0.66), -V.z * 0.75 + b * 0.06);
          vec2 s = (sign(R.xz) * half3.xz - p) / (R.xz + sign(R.xz) * 1e-3); float dn = half3.y * 2.0 / -R.y, d = min(dn, min(s.x, s.y)), y = -R.y * d;
          vec3 hue = col / max(max(col.r, max(col.g, col.b)), 0.05); hue *= hue; float wall = d < dn ? (s.x < s.y ? 0.85 : 0.65) : 1.0;
          o = mix(hue * 0.05 + col * col * 0.3, hue * (0.05 + 0.5 * wall * wall) + col * 0.3 + 0.05, exp(-y * 0.45)); float k = max(0.0, 1.0 - 1.6 * abs(a + b)); o += (hue * 0.5 + 0.1) * k * k * exp(-y * 0.3) * 0.6;
          o = mix(o, air * 0.6 + col * 0.2, pow(1.0 - V.y, 4.0) * 0.6);
        } else o = mix(col * 0.9 + 0.25, col * 0.3, smoothstep(0.25, 0.45, 1.0 + V.y));
        o += (col * 0.6 + 0.35) * max(0.0, 1.0 - edge * (6.0 + 1.5 * a)) * 0.7;
        if (splash < 4.0) { float f = splash * 3.2 - length(p); o += vec3(0.6) * max(0.0, 1.0 - f * f * 6.0) * exp(-splash * 1.6); }
        o = mix(o, o * 1.1 + col * 0.22, smoothstep(15.0, 70.0, dist));
        gl_FragColor = vec4(o, 0.97);
        #include <colorspace_fragment>
      }` });
}
/** The walls of the pool, only drawn while the eye is under water. */
export function leanBasin(U) {
  return new THREE.ShaderMaterial({ uniforms: U, side: THREE.BackSide,
    vertexShader: 'varying vec3 vL, vNn; void main() { vL = position; vNn = normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */`
      uniform float t; uniform vec3 col, half3; varying vec3 vL, vNn;
      void main() { vec2 q = abs(vNn.y) > 0.5 ? vL.xz : abs(vNn.x) > 0.5 ? vL.zy : vL.xy;
        float k = max(0.0, 1.0 - 1.6 * abs(sin(q.x * 3.1 + q.y + t * 1.3) + sin(q.y * 2.7 - q.x * 1.2 - t)));
        gl_FragColor = vec4(col * (0.3 + 0.45 * exp(vL.y * 0.4)) + (col * 0.5 + 0.15) * k * k * 0.5 * exp(vL.y * 0.24), 1.0);
        #include <colorspace_fragment>
      }` });
}
export function leanBeam(U) {
  return new THREE.ShaderMaterial({ uniforms: U, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: `varying vec2 vUv; varying vec2 vB;
      void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vec3 V = normalize(cameraPosition - w.xyz), n = normalize(mat3(modelMatrix) * normal);
        float c = abs(dot(normalize(n.xz), normalize(V.xz + 1e-4))); vB = vec2(mix(0.15, 1.0, c * c), 1.0 - smoothstep(0.86, 0.99, abs(V.y))); gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */`
      uniform float t; uniform vec3 col; varying vec2 vUv, vB;
      void main() { float y = 1.0 - vUv.y, h = vUv.y * 80.0; if (y < 0.06) discard;
        float s = 0.62 + 0.2 * sin(h * 0.75 - t * 3.0 + vUv.x * 12.566) + 0.12 * sin(vUv.x * 37.7 + t * 2.0);
        gl_FragColor = vec4(col * 1.25 + 0.22, y * y * smoothstep(-0.15, 2.2, h) * 0.5 * s * mix(1.0, vB.x, vB.y)); }` });
}
