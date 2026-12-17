// Shaders for src/fx-air.js. Functions adapted from Shader Skills (gokayfem, MIT) name their file; see docs/CREDITS.md.
// All colours here are display values (sRGB), the same space the engine blends its transparent things in.
import { REACT_HEAD, REACT_AIR, REACT_HALO } from './fx-react.js';

// interleavedGradientNoise: shader-skills noise.glsl (Jimenez 2014)
const IGN = 'float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }';
// phaseHG: shader-skills volume.glsl, without the 1 / 4 pi (an art value, not radiance)
const HG = 'float phaseHG(float mu, float g){ float g2 = g * g; return (1.0 - g2) / pow(max(1.0 + g2 - 2.0 * g * mu, 1e-4), 1.5); }';
// pcgHash, hash12: shader-skills hash.glsl; latticeGradient, gradientNoiseD, curlNoise: shader-skills noise.glsl
const CURL = `
  uint pcgHash(uint v){ uint s = v * 747796405u + 2891336453u; uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u; return (w >> 22u) ^ w; }
  float hash12(vec2 p){ uvec2 q = uvec2(ivec2(floor(p))); return float(pcgHash(q.x + pcgHash(q.y)) >> 8u) / 16777216.0; }
  vec2 latticeGradient(vec2 c){ float a = 6.2831853 * hash12(c); return vec2(cos(a), sin(a)); }
  vec3 gradientNoiseD(vec2 p){
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0), du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
    vec2 ga = latticeGradient(i), gb = latticeGradient(i + vec2(1.0, 0.0)), gc = latticeGradient(i + vec2(0.0, 1.0)), gd = latticeGradient(i + vec2(1.0));
    float va = dot(ga, f), vb = dot(gb, f - vec2(1.0, 0.0)), vc = dot(gc, f - vec2(0.0, 1.0)), vd = dot(gd, f - vec2(1.0)), k = va - vb - vc + vd;
    return vec3(va + u.x * (vb - va) + u.y * (vc - va) + u.x * u.y * k,
      ga + u.x * (gb - ga) + u.y * (gc - ga) + u.x * u.y * (ga - gb - gc + gd) + du * (vec2(vb - va, vc - va) + u.yx * k));
  }
  vec2 curlNoise(vec2 p){ vec3 n = gradientNoiseD(p); return vec2(n.z, -n.y); }`;

// ---------------------------------------------------------------- fog (every material that uses the scene fog)
// The fog keeps its near and far, so nothing is hidden sooner; only its colour now depends on height, the way
// heightFog (shader-skills volume.glsl) thickens towards the ground: paler up towards the hatch, deeper and richer
// below. viewMatrix[1] dotted with a view-space point is its height above the eye, so no new uniform is needed.
export function patchFog(C) {
  C.fog_pars_vertex = '#ifdef USE_FOG\n varying float vFogDepth; varying float vFogH;\n#endif';
  C.fog_vertex = '#ifdef USE_FOG\n vFogDepth = - mvPosition.z; vFogH = dot(viewMatrix[1].xyz, mvPosition.xyz);\n#endif';
  C.fog_pars_fragment = `#ifdef USE_FOG
    uniform vec3 fogColor; varying float vFogDepth; varying float vFogH;
    #ifdef FOG_EXP2
      uniform float fogDensity;
    #else
      uniform float fogNear; uniform float fogFar;
    #endif
    vec3 airTint(vec3 c, float h){
      float m = max(c.r, max(c.g, c.b));
      vec3 deep = mix(c, c * c / max(m, 1e-3), 0.45) * mix(vec3(0.78), vec3(0.8, 0.89, 0.98), m);   // richer, a little darker; white turns blue, not grey
      return h > 0.0 ? mix(c, c * 1.12 + 0.02, min(h, 1.0)) : mix(c, deep, min(-h, 1.0));
    }
    float airDither(vec2 p){ return (fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0; }   // interleavedGradientNoise, shader-skills noise.glsl
  #endif`;
  C.fog_fragment = `#ifdef USE_FOG
    #ifdef FOG_EXP2
      float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
    #else
      float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
    #endif
    gl_FragColor.rgb = mix( max( gl_FragColor.rgb, vec3( 0.0 ) ), airTint( fogColor, vFogH / fogFar * 1.4 ), fogFactor ) + airDither( gl_FragCoord.xy );
  #endif`;
}

// ---------------------------------------------------------------- particles
export const AIR_VS = `
  uniform float t; uniform vec3 vel; uniform vec2 shaft; uniform vec2 fogR; uniform vec2 glowR; uniform float bias; uniform vec2 res;
  uniform vec4 zone[3]; uniform vec4 veil[2]; uniform vec3 veilC[2]; uniform float lineK; uniform float lineD; uniform float lamp; uniform float topY; uniform float clearY; uniform float eddy;
  attribute vec4 aS; attribute vec4 aK; attribute vec4 aV; attribute vec3 aC;
  varying vec2 vP; flat varying float vL; flat varying vec4 vC; flat varying vec4 vI;
  ${CURL}${REACT_HEAD}
  void main(){
    // aS: four random numbers   aK: kind, box width (0 = the shaft), box height, size   aV: rise, sway, alpha, additive
    float kind = aK.x, by = aK.z, al = aV.z, emit = 0.0, stretch = 1.0, maxR = 0.02 * res.y, minR = 0.75;
    vec3 col = aC, v = vec3(0.0, aV.x, 0.0), cam = cameraPosition;
    float ph = aS.w * 6.2832;
    vec3 q = aS.xyz * (aK.y > 0.0 ? vec3(aK.y, by, aK.y) : vec3(shaft.x, by, shaft.y));
    q.y += aV.x * t;
    q.xz += aV.y * vec2(sin(t * (0.4 + aS.x * 0.7) + ph), cos(t * (0.35 + aS.z * 0.6) + ph * 1.7));
    float cy = cam.y + bias * by, y = cy + mod(q.y - cy + 0.5 * by, by) - 0.5 * by;
    al *= 1.0 - smoothstep(0.82, 1.0, abs(y - cy) / (by * 0.5));
    // wind zones carry everything along their push; the jump at a band's edge hides in a short fade
    float blown = 0.0;
    for (int i = 0; i < 3; i++) {
      float inz = min(y - zone[i].x, zone[i].y - y);
      if (inz > 0.0) { q.xz += zone[i].zw * t; v.xz += zone[i].zw; blown = 1.0; }
      al *= smoothstep(0.0, 1.2, abs(inz));
    }
    vec3 p = vec3(0.0, y, 0.0);
    if (aK.y > 0.0) p.xz = cam.xz + mod(q.xz - cam.xz + 0.5 * aK.y, aK.y) - 0.5 * aK.y;
    else p.xz = mod(q.xz, shaft);
    // air turns over where it meets the wall: eddies along it, from divergence-free noise
    vec2 w2 = min(p.xz, shaft - p.xz);
    float nearWall = exp(-max(min(w2.x, w2.y), 0.0) * 0.55) * (1.0 - blown);
    if (eddy > 0.0 && kind != 6.0 && kind != 9.0 && nearWall > 0.02) {
      vec2 c = curlNoise(vec2((p.x + p.z) * 0.22 + aS.w * 0.6, p.y * 0.2 - t * 0.55)) * nearWall * 2.4;
      if (w2.x < w2.y) p.z += c.x; else p.x += c.x;
      p.y += c.y;
    }
    ${REACT_AIR}
    w2 = min(p.xz, shaft - p.xz);
    al *= smoothstep(-0.05, 0.35, min(w2.x, w2.y)) * smoothstep(1.0, 2.2, p.y) * (1.0 - smoothstep(topY + 8.0, topY + 11.0, p.y));
    al *= 1.0 - smoothstep(clearY - 4.0, clearY, p.y);                 // nothing drifts in front of the name on the title
    float lat = length(p.xz - cam.xz);

    if (kind == 2.0) { emit = 1.0; al *= 0.6 + 0.4 * sin(t * (5.0 + 6.0 * aS.x) + ph); stretch = 0.45; minR = 1.1; maxR = 0.012 * res.y; }
    else if (kind == 3.0) { stretch = 0.03; maxR = 0.022 * res.y; p.xz += 0.12 * vec2(sin(t * 5.0 + ph), cos(t * 4.3 + ph)); }
    else if (kind == 4.0) { emit = 1.0; al *= 0.35 + 0.65 * pow(0.5 + 0.5 * sin(t * (1.6 + 2.6 * aS.x) + ph), 3.0); stretch = 0.6; }
    else if (kind == 5.0) { emit = 0.7; al *= 0.4 + 0.6 * pow(0.5 + 0.5 * sin(t * (0.8 + aS.x) + ph + p.y * 0.1), 2.0); stretch = 0.3; minR = 1.1; maxR = 0.014 * res.y; }
    else if (kind == 6.0) {                                            // speed lines: how fast you fall
      al *= lineK * step(aS.w, lineD) * smoothstep(1.1, 1.9, lat); emit = 1.0; stretch = 6.4 * (0.55 + 0.9 * aS.x); minR = 0.6;
    } else if (kind == 7.0) {                                          // puffs: the body of a veil rushing past the eye
      float in0 = min(y - veil[0].x, veil[0].y - y), in1 = min(y - veil[1].x, veil[1].y - y);
      if (max(in0, in1) <= 0.0) al = 0.0;
      else { col = in0 > 0.0 ? veilC[0] : veilC[1]; al *= smoothstep(0.0, 2.5, max(in0, in1)) * (in0 > 0.0 ? veil[0].z : veil[1].z); }
      stretch = 0.35; maxR = 0.3 * res.y; al *= smoothstep(1.0, 4.0, lat);
    } else if (kind == 8.0) { stretch = 0.35; maxR = 0.16 * res.y; al *= smoothstep(1.5, 5.0, lat); }
    else if (kind == 9.0) { stretch = 1.9; minR = 0.55; }
    else if (kind == 1.0) { stretch = 0.7; }
    else if (kind == 10.0) { stretch = 0.5; }
    else if (kind == 11.0) { al *= blown; stretch = 1.5; }
    if (al < 0.004) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }

    // the trail: where this speck was, seen from the moving eye, a short exposure ago
    vec3 tr = (v - vel) * stretch / 62.0;
    if (kind == 10.0) tr += normalize(vec3(sin(t * 0.7 + ph), 0.8 * cos(t * 0.5 + ph * 2.0), cos(t * 0.6 + ph)) + 1e-4) * (0.5 + aS.x * 0.8);
    vec4 a = viewMatrix * vec4(p, 1.0), b = viewMatrix * vec4(p - tr, 1.0);
    if (a.z > -0.3 || b.z > -0.3) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
    float dist = length(a.xyz), far = -a.z;
    float f1 = 1.0 - smoothstep(fogR.x * 0.8, fogR.y * 0.95, far), f2 = 1.0 - smoothstep(glowR.x, glowR.y, far);
    if (kind == 7.0) f1 = 1.0 - smoothstep(fogR.y * 0.5, fogR.y * 1.3, far);
    al *= mix(f1, f2, emit) * smoothstep(0.5, 2.4, dist);
    // what does not shine by itself is lit by the lamp you carry, over a little light from the shaft
    float lit = mix(lamp + (1.35 - lamp) / (1.0 + dist * dist / 70.0), 1.0, emit);
    vec4 ca = projectionMatrix * a, cb = projectionMatrix * b;
    vec2 sa = ca.xy / ca.w * res * 0.5, sb = cb.xy / cb.w * res * 0.5, d = sb - sa;
    float r = aK.w * projectionMatrix[1][1] * res.y * 0.5 / ca.w, L = length(d);
    vec2 dir = L > 0.05 ? d / L : vec2(1.0, 0.0);
    L = min(L, 0.34 * res.y);
    if (r < minR) { al *= r / minR; r = minR; }                        // smaller than a pixel: fade, do not flicker
    r = min(r, maxR);
    if (kind != 6.0 && kind != 9.0 && kind != 10.0) al /= 1.0 + 0.28 * min(L / (2.0 * r), 8.0);   // the same light over a longer trail
    float e = position.x, rr = r * (kind == 6.0 || kind == 9.0 ? mix(1.0, 0.45, e) : 1.0);
    vP = vec2(e < 0.5 ? -1.0 : L / r + 1.0, position.y); vL = L / r;
    vC = vec4(col * (kind == 7.0 ? 1.0 : lit), al); vI = vec4(kind, aV.w, aS.w, r);
    vec2 s = sa + dir * (e < 0.5 ? -r : L + r) + vec2(-dir.y, dir.x) * position.y * rr;
    gl_Position = vec4(s / (res * 0.5), mix(ca.z / ca.w, cb.z / cb.w, e), 1.0);
  }`;

export const AIR_FS = `
  precision highp sampler3D;
  uniform sampler3D noise; uniform float t;
  varying vec2 vP; flat varying float vL; flat varying vec4 vC; flat varying vec4 vI;
  void main(){
    // vP: along the trail in radii (head at 0), across it   vI: kind, additive, random, radius in pixels
    float kind = vI.x, dx = vP.x - clamp(vP.x, 0.0, vL), d = length(vec2(dx, vP.y));
    if (d > 1.0) discard;
    float tail = vL > 0.5 ? clamp(vP.x / vL, 0.0, 1.0) : 0.0;
    vec3 c = vC.rgb; float a;
    if (kind == 6.0 || kind == 9.0) {                                  // a hair of light: soft across, tapering at both ends
      float y = 1.0 - vP.y * vP.y;
      a = y * smoothstep(0.0, 0.22, tail) * (1.0 - smoothstep(0.35, 1.0, tail));
    } else if (kind >= 7.0 && kind <= 8.0) {                           // a puff: noise inside a soft ball (7.5: thins out where it meets the floor)
      vec4 n = texture(noise, vec3(vP * 0.17, t * 0.02) + vI.z * 7.0);
      float b = 1.0 - d;
      a = b * b * (3.0 - 2.0 * b) * smoothstep(0.3, 0.7, n.r * 0.75 + n.g * 0.35 - 0.12);
      c *= 0.7 + 0.55 * (1.0 - n.b);                                   // lit tops, shaded hollows
      if (kind == 7.5) a *= smoothstep(0.0, 0.45, vP.y + vI.w);
    } else if (kind == 3.0) {                                          // bubble: a thin bright skin, a highlight, nothing in the middle
      float rim = smoothstep(0.55, 0.9, d) * (1.0 - smoothstep(0.9, 1.0, d));
      float hi = 1.0 - smoothstep(0.0, 0.3, length(vP - vec2(-0.32, 0.36)));
      a = mix(0.45 * (1.0 - smoothstep(0.5, 1.0, d)), rim * 0.8 + hi * 0.9 + 0.05, smoothstep(2.0, 5.0, vI.w));
    } else if (kind == 4.0) {                                          // spark: a small star
      float star = max(0.0, 1.0 - 5.0 * abs(vP.x) * abs(vP.y) - d), core = exp(-d * d * 9.0);
      a = vL < 1.5 ? core + star * 0.7 : core * (1.0 - tail * 0.8);
      c = mix(c, vec3(1.0), core * 0.5);
    } else if (kind == 2.0 || kind == 5.0) {                           // ember, plankton: a hot point in its own glow
      float core = exp(-d * d * 14.0);
      a = (core + 0.3 * (1.0 - d) * (1.0 - d)) * (1.0 - tail * 0.75);
      c = mix(c, vec3(1.0, 0.95, 0.85), core * core * 0.3);
    } else {                                                           // flakes and motes: soft and round
      a = (1.0 - smoothstep(0.15, 1.0, d)) * (1.0 - tail * 0.7);
      if (kind == 0.0 && vI.w > 5.0 && vL < 2.5) {                     // close by and slow, a flake shows its six arms
        float arm = abs(sin((atan(vP.y, vP.x) + vI.z * 6.0) * 3.0));
        a *= mix(1.0, 0.55 + 0.75 * (1.0 - smoothstep(0.0, 0.55, arm)), smoothstep(5.0, 9.0, vI.w) * smoothstep(0.1, 0.5, d));
      }
    }
    a *= vC.a;
    if (a < 0.003) discard;
    gl_FragColor = vec4(c * a, a * (1.0 - vI.y));
  }`;

// ---------------------------------------------------------------- daylight: long ribbons that turn to face the eye, brightest looking up into them
export const SHAFT_VS = `
  attribute vec4 aB; attribute vec4 aD;       // top x, y, z, half width   lean x, z, length, random
  varying vec2 vUv; varying float vDist; varying vec3 vW; flat varying vec2 vS;
  void main(){
    vec3 top = aB.xyz, ax = vec3(aD.x, -1.0, aD.y); float len = aD.z;
    vec3 ctr = top + ax * clamp(top.y - cameraPosition.y, 0.0, len);
    vec3 side = cross(normalize(ax), cameraPosition - ctr); side /= max(length(side), 1e-3);
    vec3 p = top + ax * (position.y * len) + side * position.x * aB.w * (1.0 + position.y * 1.6);
    vUv = position.xy; vW = p; vS = vec2(aD.w, length(cameraPosition.xz - ctr.xz));
    vec4 mv = viewMatrix * vec4(p, 1.0); vDist = -mv.z;
    gl_Position = projectionMatrix * mv;
  }`;
export const SHAFT_FS = `
  precision highp sampler3D;
  uniform sampler3D noise; uniform float t; uniform vec3 col; uniform float str; uniform float waver; uniform vec2 fogR; uniform float clearY;
  varying vec2 vUv; varying float vDist; varying vec3 vW; flat varying vec2 vS;
  ${IGN} ${HG}
  void main(){
    float u = 1.0 - vUv.x * vUv.x, fall = exp(-vUv.y * 2.6) * (1.0 - smoothstep(0.75, 1.0, vUv.y)) * smoothstep(0.0, 0.012, vUv.y);
    vec4 n = texture(noise, vec3(vUv.x * 0.22 + vS.x * 3.0, vW.y * 0.021 - t * 0.02, vS.x * 7.0 + t * 0.013));
    float strands = smoothstep(0.2, 0.85, texture(noise, vec3(vUv.x * 0.5 + vS.x, vW.y * 0.003, vS.x * 5.0 + t * 0.02)).g);
    float beat = 1.0 - waver * (0.5 + 0.5 * sin(t * 0.9 + vS.x * 40.0 + vW.y * 0.06));
    float a = str * u * u * fall * (0.45 + 0.9 * n.r) * (0.35 + 0.9 * strands) * beat * mix(1.0, min(phaseHG(normalize(vW - cameraPosition).y, 0.35), 2.4), 0.55);
    a *= smoothstep(0.8, 6.0, vDist) * smoothstep(0.4, 2.6, vS.y) * (1.0 - smoothstep(fogR.x, fogR.y * 1.15, vDist));
    a *= 1.0 - smoothstep(clearY - 9.0, clearY, vW.y);                 // on the title the light starts under the name
    a += (ign(gl_FragCoord.xy) - 0.5) / 255.0;
    if (a < 0.002) discard;
    gl_FragColor = vec4(col * a, 0.0);
  }`;

// ---------------------------------------------------------------- halos
export const HALO_VS = `
  uniform vec2 glowR; uniform float t; uniform float str; uniform float clearY;
  attribute vec4 aB; attribute vec4 aC; attribute float aF;       // x, y, z, radius   colour, flicker (0 = steady)   height of the ground there
  varying vec2 vUv; varying float vH; flat varying vec4 vC;
  ${REACT_HEAD}
  void main(){
    vec4 c = viewMatrix * vec4(aB.xyz, 1.0); float d = length(c.xyz), r = aB.w;
    float a = str * smoothstep(r * 0.5, r * 2.2, d) * (1.0 - smoothstep(glowR.x, glowR.y, d));
    a *= 1.0 - step(clearY - 3.0, aB.y);
    if (aC.w > 0.0) a *= 0.82 + 0.12 * sin(t * 11.0 + aC.w * 9.0) * sin(t * 4.1 + aC.w * 3.0);
    ${REACT_HALO}
    if (a < 0.004 || c.z > 0.5) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
    c.xyz *= 1.0 - min(r * 0.35, d * 0.3) / d;                          // a little nearer than its source, so the source does not cut it
    vH = (aB.y - aF + dot(vec3(position.xy * r, 0.0), (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz)) / min(1.6, 0.25 + aB.y - aF);
    c.xy += position.xy * r;
    vUv = position.xy; vC = vec4(aC.rgb, a);
    gl_Position = projectionMatrix * c;
  }`;
export const HALO_FS = `
  varying vec2 vUv; varying float vH; flat varying vec4 vC;
  ${IGN}
  void main(){
    float d = length(vUv); if (d > 1.0) discard;
    // (it fades out just above the ground, so the ground never cuts it along a straight line)
    float a = (1.0 - d) * (1.0 - d) * (0.4 + 0.6 * exp(-d * d * 6.0)) * smoothstep(0.0, 1.0, vH) * vC.a + (ign(gl_FragCoord.xy) - 0.5) / 255.0;
    gl_FragColor = vec4(vC.rgb * max(a, 0.0), 0.0);
  }`;

// ---------------------------------------------------------------- grade: blended as 2 * this * picture, so 0.5 leaves a pixel alone
export const GRADE_VS = 'varying vec2 vUv; void main(){ vUv = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }';
export const GRADE_FS = `
  uniform vec3 edge; uniform float k; uniform float lift; uniform float aspect; uniform float amt;
  varying vec2 vUv;
  ${IGN}
  // vignette: shader-skills post.glsl (cos^4 falloff of a pinhole camera)
  float vignette(vec2 uv, float focal){ float f2 = focal * focal, q = f2 / (f2 + dot(uv, uv)); return q * q; }
  void main(){
    float v = vignette(vec2(vUv.x * mix(1.0, aspect, 0.35), vUv.y), 1.9);
    vec3 m = mix(mix(vec3(1.0), edge, k), vec3(lift), smoothstep(0.35, 0.95, v));
    m = mix(vec3(1.0), m, amt);
    gl_FragColor = vec4(m * 0.5 + (ign(gl_FragCoord.xy) - 0.5) / 255.0, 1.0);
  }`;

// ---------------------------------------------------------------- splash: droplets, mist and bubbles (drawn with AIR_FS)
export const SPLASH_VS = `
  uniform float age; uniform vec3 at; uniform vec2 res; uniform vec3 col; uniform float pw;      // pw: how hard the landing was
  attribute vec4 aS; attribute vec2 aK;       // four random numbers   kind (0 droplet, 1 mist, 2 bubble), size
  varying vec2 vP; flat varying float vL; flat varying vec4 vC; flat varying vec4 vI;
  void main(){
    float an = aS.x * 6.2832, al = 1.0, r = aK.y; vec2 d = vec2(cos(an), sin(an)); vec3 p, v = vec3(0.0);
    if (aK.x < 0.5) {                         // droplets leave the crown's rim as it rises, then fall back
      float a = age - aS.y * 0.2, o = (1.5 + aS.z * 3.2) * (0.6 + 0.4 * pw), up = (4.6 + aS.w * 5.6) * pw;
      p = at + vec3(d.x, 0.0, d.y) * (1.05 + o * a) + vec3(0.0, up * a - 11.0 * a * a, 0.0);
      v = vec3(d.x * o, up - 22.0 * a, d.y * o);
      al = step(0.0, a) * step(at.y - 0.1, p.y) * (1.0 - smoothstep(1.2, 1.7, age));
    } else if (aK.x < 1.5) {                  // mist hangs and drifts out
      p = at + vec3(d.x, 0.0, d.y) * (0.8 + (2.6 + 2.6 * aS.z) * (1.0 - exp(-age * 2.2))) + vec3(0.0, (0.5 + 2.0 * aS.w) * (1.0 - exp(-age * 3.0)) - 0.2 * age * age, 0.0);
      r *= 0.5 + 1.1 * age; al = 0.6 * smoothstep(0.0, 0.12, age) * (1.0 - smoothstep(0.5, 2.0, age));
    } else {                                  // air dragged under, fizzing back up
      float a = age - aS.y * 0.35;
      p = at + vec3(d.x, 0.0, d.y) * (0.25 + 0.75 * aS.z) + vec3(sin(age * 9.0 + an) * 0.05, -(0.6 + 2.9 * aS.w) * exp(-a * 0.5) + (1.1 + aS.z) * a, 0.0);
      al = step(0.0, a) * (1.0 - step(at.y - 0.06, p.y)) * 0.8;
    }
    vec4 a4 = viewMatrix * vec4(p, 1.0), b4 = viewMatrix * vec4(p - v / 40.0, 1.0);
    if (a4.z > -0.12 || b4.z > -0.12 || al < 0.01) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
    al *= smoothstep(0.15, 0.8, -a4.z);
    vec4 ca = projectionMatrix * a4, cb = projectionMatrix * b4;
    vec2 sa = ca.xy / ca.w * res * 0.5, sb = cb.xy / cb.w * res * 0.5, e = sb - sa;
    float L = length(e), R = clamp(r * projectionMatrix[1][1] * res.y * 0.5 / ca.w, 0.8, (aK.x == 1.0 ? 0.35 : 0.03) * res.y);
    vec2 dir = L > 0.05 ? e / L : vec2(1.0, 0.0); L = min(L, 0.2 * res.y);
    vP = vec2(position.x < 0.5 ? -1.0 : L / R + 1.0, position.y); vL = L / R;
    vC = vec4(mix(col, vec3(1.0), 0.62), al); vI = vec4(aK.x == 1.0 ? 7.5 : aK.x == 2.0 ? 3.0 : 1.0, 0.35, aS.w, R);
    if (aK.x == 1.0) vI.w = (p.y - at.y - 0.1) / max(r * abs(viewMatrix[1][1]), 1e-3);   // how far under the puff's middle the floor is
    vec2 s = sa + dir * (position.x < 0.5 ? -R : L + R) + vec2(-dir.y, dir.x) * position.y * R;
    gl_Position = vec4(s / (res * 0.5), ca.z / ca.w, 1.0);
  }`;

// the crown: a sheet of water thrown up round the hole, scalloped at the rim, thinning as it opens
export const CROWN_VS = `
  uniform float age; uniform vec3 at; uniform float pw;
  varying vec2 vUv; varying vec3 vN; varying vec3 vE;
  void main(){
    float an = position.x * 6.2832, h = position.y, k = age / 0.95;
    float lobes = 0.5 + 0.5 * sin(an * 11.0 + sin(an * 3.0) * 1.6), spikes = lobes * lobes * 0.75 + 0.25 * sin(an * 5.0 + 1.0);
    float H = (1.75 + spikes * 0.85) * max(0.0, 4.0 * k * (1.0 - k)) * (1.0 - 0.25 * k) * pw;
    float R = 0.95 + 1.15 * (0.7 + 0.3 * pw) * sqrt(max(k, 0.0)) + h * h * (0.3 + 0.75 * k) + h * 0.06 * lobes;
    vec3 d = vec3(cos(an), 0.0, sin(an)), p = at + d * R + vec3(0.0, H * h - 0.05, 0.0);
    vUv = vec2(position.x, h); vN = normalize(d + vec3(0.0, -0.5 * h, 0.0)); vE = cameraPosition - p;
    gl_Position = k > 1.0 ? vec4(0.0, 0.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(p, 1.0);
  }`;
export const CROWN_FS = `
  precision highp sampler3D;
  uniform sampler3D noise; uniform float age; uniform vec3 col;
  varying vec2 vUv; varying vec3 vN; varying vec3 vE;
  void main(){
    float k = age / 0.95, fr = pow(1.0 - abs(dot(normalize(vE), normalize(vN))), 2.0);
    vec4 n = texture(noise, vec3(vUv.x * 3.0, vUv.y * 0.35 - age * 0.9, 0.3));
    float streaks = smoothstep(0.35, 0.75, n.g), lip = smoothstep(0.72, 0.97, vUv.y);
    float hold = smoothstep(k * 1.15 - 0.35, k * 1.15, n.r * 0.6 + 0.4 - vUv.y * 0.25);     // the sheet tears as it thins
    float a = min((0.14 + 0.5 * fr + 0.28 * streaks + 0.6 * lip) * hold * (1.0 - smoothstep(0.65, 1.0, k)) * smoothstep(0.35, 1.1, length(vE)), 0.85);
    vec3 c = mix(col, vec3(1.0), clamp(0.25 + lip * 0.6 + streaks * 0.35 + fr * 0.3, 0.0, 1.0));
    gl_FragColor = vec4(c * a, a * 0.8);
  }`;
