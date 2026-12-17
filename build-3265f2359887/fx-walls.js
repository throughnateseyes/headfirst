// The painted shaft walls as real surfaces (docs/DEPTH.md section 36).
//   geometry   one small grid per detail step, drawn with a handful of instances ("tiles": a strip of one wall, TILE
//              blocks tall). The vertex shader reads the depth map and pushes every vertex OUTWARD, behind the wall
//              plane. Detail steps halve with distance and blend into each other, so nothing pops or cracks.
//   mask       where blocks, the floor, the deck or the doorway touch the wall, the relief rises back to the plane, so
//              nothing floats in front of a groove. The same texture carries the soft contact shade around blocks.
//   shading    the shared lamp and daylight (depth-glsl.js) over per-pixel normals, plus grooves that darken
//   life       each painting's grooves move in their own way (LIFE below), steered by the mark channel and height
// The same shading runs on wall-skinned blocks and the exit tunnel, so the picture stays one material.
//
// GLSL marked [SS] is from Shader Skills by gokayfem (MIT), https://github.com/gokayfem/shader-skills,
// skills/shader-art-coding/glsl/<file>. See docs/CREDITS.md.
import * as THREE from 'three';
import { DEPTH_GLSL, bindDepth } from './depth-glsl.js';
import { Q } from './quality.js';
import { WATER } from './build-util.js';
import { RU, REACT_HEAD, REACT_WALL } from './fx-react.js';

const TILE = 8;                        // blocks per tile, tall
const EXT = 2;                         // every wall runs on this far past its corners, so receding walls still meet
// side index as in LevelData.skin: 0 x = 0, 1 x = W, 2 z = 0, 3 z = D
const KEYS = ['-x', '+x', '-z', '+z'];

// ================================================================ GLSL
const NOISE = /* glsl */`
  // [SS] hash.glsl: pcgHash, uintToUnit, hash12
  uint pcgHash(uint v) { uint s = v * 747796405u + 2891336453u; uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u; return (w >> 22u) ^ w; }
  float hash12(vec2 p) { uvec2 q = uvec2(ivec2(floor(p))); return float(pcgHash(q.x + pcgHash(q.y)) >> 8u) * (1.0 / 16777216.0); }
  // [SS] noise.glsl: quinticFade, valueNoise (value only)
  float valueNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  // [SS] noise.glsl: fbm, two octaves over value noise, 0..1
  #ifdef CHEAP
    float fbm2(vec2 p) { p *= 2.6; return 0.5 + 0.25 * (sin(p.x + 1.7 * sin(p.y * 0.83)) + sin(p.y * 1.17 + 1.3 * sin(p.x * 0.71 + 2.0))); }
  #else
  float fbm2(vec2 p) { return valueNoise(p) * 0.66 + valueNoise(mat2(0.8, 0.6, -0.6, 0.8) * p * 2.01 + vec2(17.13, -3.71)) * 0.34; }
  #endif
`;
const FRAG_LIB = /* glsl */`
  // [SS] noise.glsl: interleavedGradientNoise
  float interleavedGradientNoise(vec2 pixel) { return fract(52.9829189 * fract(dot(pixel, vec2(0.06711056, 0.00583715)))); }
  // [SS] water.glsl: causticLace
  float causticLace(vec2 p, float time, float footprint) {
    vec2 q = p + 0.22 * vec2(sin(1.7 * p.y + time), cos(1.3 * p.x - 0.7 * time));
    float f = sin(2.9 * q.x + q.y) + 0.80 * sin(2.6 * q.y - 1.2 * q.x);
    float width = clamp(2.0 * footprint, 0.015, 0.30);
    return mix(1.0 - smoothstep(0.055, 0.055 + width, abs(f)), 0.085, smoothstep(0.08, 0.32, footprint));
  }
  // [SS] shading.glsl: fresnelSchlick, distributionGGX, visibilitySmithGGX, specularGGX
  vec3 specularGGX(vec3 n, vec3 v, vec3 l, float roughness, vec3 f0) {
    vec3 h = normalize(v + l);
    float NoL = clamp(dot(n, l), 0.0, 1.0), NoV = max(dot(n, v), 1e-4), NoH = clamp(dot(n, h), 0.0, 1.0), VoH = clamp(dot(v, h), 0.0, 1.0);
    float a = max(roughness, 0.045); a *= a; float a2 = a * a, d = NoH * NoH * (a2 - 1.0) + 1.0;
    float vis = 0.5 / max(NoL * sqrt(NoV * NoV * (1.0 - a2) + a2) + NoV * sqrt(NoL * NoL * (1.0 - a2) + a2), 1e-6);
    return a2 / (d * d) * vis * NoL * (f0 + (1.0 - f0) * pow(1.0 - VoH, 5.0));
  }
  // [SS] color.glsl: cosinePalette
  vec3 cosinePalette(float t, vec3 a, vec3 b, vec3 c, vec3 d) { return a + b * cos(6.28318 * (c * t + d)); }
  vec3 wHue(vec3 c, float ang) {                                  // rotate the hue, keep the brightness
    const vec3 k = vec3(0.57735); float cs = cos(ang);
    return max(c * cs + cross(k, c) * sin(ang) + k * dot(k, c) * (1.0 - cs), 0.0);
  }
  float wComet(float x, float tail) { x = fract(x); return exp(-x * tail) * smoothstep(0.0, 0.06, x) * 1.3; }   // sharp head, long tail
`;

// What moves, per painting (depth-style.js `flow`). In scope: alb painted colour (linear, untinted), col lit colour so
// far, h height 0..1, deep 1 at the bottom of grooves, mark (glowing things), halo (glow around them), crack (ink or
// groove), B position on the unrolled shaft in blocks, T clock * rate, A amount, gC glow colour, N, V, Lp to the lamp,
// near 1 close .. 0 far (fine detail fades out), px blocks per pixel. They write to col (lit) and glow (light of its own).
const LIFE = {
  // ice: a spark runs along each crack, crystals breathe, the surface glitters as the lamp passes
  glint: /* glsl */`
    float w1 = fbm2(B * 0.11 + 3.0);
    float run = wComet(B.y * 0.085 + w1 * 2.6 + T * 0.42, 7.0) + 0.8 * wComet(-B.y * 0.06 + B.x * 0.05 + w1 * 2.2 + T * 0.31, 9.0);
    glow += (gC + vec3(0.25) * run) * crack * run * 1.9 * A;
    col *= 1.0 - 0.35 * crack * (1.0 - min(run, 1.0));                                                   // dark between sparks, so they read
    float sweep = pow(0.5 + 0.5 * sin(B.y * 0.21 + B.x * 0.1 + w1 * 5.0 - T * 1.7), 14.0);                // a cold light passing through the ice
    col *= 1.0 + sweep * 0.4 * A; glow += gC * alb * sweep * 0.22 * A;
    glow += gC * deep * (0.07 + 0.07 * sin(T * 0.8 + w1 * 9.0) * A);
    float br = 0.5 + 0.5 * sin(T * 1.5 + hash12(floor(B / 5.0)) * 6.28);
    glow += (alb * 0.5 + gC * 0.35) * mark * (0.25 + 0.95 * br * br * A) + gC * halo * (0.1 + 0.3 * br * A);
    if (near > 0.0) {
      vec2 gq = B * 7.0; float hh = hash12(gq);
      float tw = fract(hh * 37.0 + dot(V, vec3(3.1, 5.3, 2.7)) * 1.7 + T * 0.25);
      glow += vec3(0.85, 0.96, 1.0) * step(0.965, hh) * smoothstep(0.86, 1.0, tw) * smoothstep(0.5, 0.1, length(fract(gq) - 0.5)) * near * (1.0 - deep) * 0.9;
    }`,
  // rock: a deep amber glow breathes in the finest cracks (never bright or wide: lava is a hazard), lanterns flicker, metal in the stone answers the lamp
  ember: /* glsl */`
    float n1 = fbm2(B * vec2(0.3, 0.22) - vec2(0.0, T * 0.35)), n2 = fbm2(B * 1.3 + vec2(T * 0.2, -T * 0.9));
    float heat = smoothstep(0.52, 0.86, n1 * 0.78 + n2 * 0.22) * ink * ink;
    glow += vec3(0.34, 0.13, 0.024) * heat * (0.6 + 0.3 * A);
    float warm = smoothstep(0.06, 0.4, alb.r - alb.b);
    float cell = hash12(B / 7.0);
    float fl = 0.72 + 0.28 * (valueNoise(vec2(T * 9.0, cell * 91.0)) * 1.4 + 0.35 * sin(T * 3.1 + cell * 40.0)) * (0.4 + 0.6 * A);
    glow += (alb * 0.75 + gC * 0.12) * mark * fl * 0.8;
    col *= 1.0 + halo * warm * fl * 1.5;
    glow += alb * gC * halo * fl * 1.1;
    float ore = warm * smoothstep(0.1, 0.35, max(alb.r, alb.g)) * (1.0 - mark);
    col += specularGGX(N, V, Lp, 0.34, alb * 1.6 + 0.04) * lampF * ore * 2.6;
    glow += alb * ore * 1.4 * pow(max(0.0, sin(B.x * 0.3 + B.y * 0.42 - T * 1.5 + n1 * 3.0)), 18.0) * A;`,
  // ribbons: colour runs along them, space behind them is far away
  ribbon: /* glsl */`
    float lum = max(alb.r, max(alb.g, alb.b));
    float body = smoothstep(0.12, 0.4, lum) * smoothstep(0.35, 0.65, h);
    
    #ifdef CHEAP
      float lane = (alb.r - alb.b) * 0.5;
    #else
      float lane = atan(alb.g - alb.b, alb.r - alb.g) * 0.35;                                            // each colour keeps its own pace
    #endif
    float fl = B.y * 0.13 + lane + sin(B.x * 0.35) * 0.25;
    col = mix(col, wHue(col, 0.75 * sin(fl * 3.0 + T * 1.3) * A), body);
    float run = wComet(fl + T * 0.45, 5.0) + 0.6 * wComet(-fl * 0.8 + T * 0.3 + 0.4, 8.0);
    col *= 1.0 + body * run * 0.8 * A; glow += alb * body * run * 0.65 * A;
    float gap = smoothstep(0.42, 0.12, h) * smoothstep(0.2, 0.08, lum);
    vec2 sv = clamp(vec2(dot(V, Rw), V.y) / max(dot(V, Gw), 0.3), -2.5, 2.5);
    if (gap > 0.0) for (int i = 0; i < STAR_LAYERS; i++) {                                                             // depths of stars behind the wall
      float z = 2.0 + 3.0 * float(i); vec2 q = (B - sv * z) * (0.9 + 0.35 * float(i)) + float(i) * 13.7;
      vec2 c = floor(q); float r = hash12(c); vec2 o = fract(q) - 0.2 - 0.6 * vec2(hash12(c + 71.0), hash12(c + 137.0));
      float tw = 0.55 + 0.45 * sin(T * (2.0 + 3.0 * r) + r * 40.0);
      float s = max(0.06, px * 1.2);
      glow += mix(vec3(0.75, 0.8, 1.0), gC, 0.35) * gap * step(0.72, r) * smoothstep(s, s * 0.3, length(o)) * tw * (0.06 / s) * 0.9;
    }`,
  // reef: light travels through the coral in slow waves, water light plays over everything
  pulse: /* glsl */`
    float lum = max(alb.r, max(alb.g, alb.b)), sat = (lum - min(alb.r, min(alb.g, alb.b))) / max(lum, 0.03);
    float live = smoothstep(0.08, 0.35, lum) * smoothstep(0.3, 0.6, sat);
    float w1 = fbm2(B * 0.16 + vec2(0.0, T * 0.05));
    float wave = pow(0.5 + 0.5 * sin(B.y * 0.34 + w1 * 7.0 - T * 1.5), 5.0) + 0.5 * pow(0.5 + 0.5 * sin(length(vec2(mod(B.x, 17.0) - 8.5, mod(B.y, 23.0) - 11.5)) * 0.9 - T * 2.1), 9.0);
    glow += alb * live * (0.16 + (0.3 + 1.1 * wave) * A * 0.8);
    glow += mix(gC, alb, 0.6) * mark * (0.2 + 0.8 * wave * A) + gC * halo * 0.2 * (0.4 + wave * A);
    glow += gC * crack * smoothstep(0.6, 0.9, w1 + 0.25 * sin(T + B.y * 0.2)) * 0.12 * A;
    float lace = causticLace(B * 0.42 + vec2(T * 0.12, T * 0.08), T * 0.9, 0.05 + px * 0.42);
    col += (alb + 0.03) * gC * lace * 0.9 * A * (0.3 + 0.7 * h);`,
  // drowned cathedral: an oily sheen creeps over the metal, something moves behind the glass
  oil: /* glsl */`
    float warm = smoothstep(0.03, 0.22, alb.r - alb.b) * (1.0 - mark);
    float w1 = fbm2(B * 0.22 + vec2(T * 0.07, -T * 0.11));
    float film = w1 * 2.2 + (1.0 - max(dot(N, V), 0.0)) * 1.1 + T * 0.1;
    vec3 ir = cosinePalette(film, vec3(0.5), vec3(0.5), vec3(1.0), vec3(0.0, 0.33, 0.62));
    float creep = smoothstep(0.45, 0.75, fbm2(B * 0.16 - vec2(T * 0.16, T * 0.1)));
    col += (alb * 0.8 + 0.02) * ir * warm * creep * 2.0 * A;
    col += specularGGX(N, V, Lp, 0.3, alb * 1.8 + 0.05) * lampF * warm * 3.0;
    float lamp = smoothstep(0.1, 0.3, alb.r - alb.b) * mark, glass = mark * (1.0 - lamp);
    float behind = fbm2(B * 0.5 + vec2(sin(T * 0.5) * 1.5, T * 0.35));
    glow += (alb * 1.1 + gC * 0.12) * glass * (0.2 + 1.3 * smoothstep(0.3, 0.8, behind) * (0.35 + 0.65 * A));
    glow += alb * lamp * (0.5 + 0.35 * valueNoise(vec2(T * 14.0, hash12(B / 6.0) * 50.0)));
    glow += mix(gC, vec3(1.0, 0.6, 0.25), clamp(lamp * 3.0, 0.0, 1.0)) * halo * 0.22 * (0.6 + 0.4 * behind);
    float lace = causticLace(B * 0.36 + vec2(T * 0.14, T * 0.09), T * 1.6, 0.09 + px * 0.36);
    col += (alb + 0.02) * (gC + 0.15) * lace * 1.2 * A * (0.35 + 0.65 * h);
    glow += gC * crack * wComet(B.y * 0.07 + w1 * 2.0 + T * 0.3, 8.0) * 0.6 * A;`,
  // sky: the clouds swell and sink, light moves across them; in a storm they flicker from inside
  drift: /* glsl */`
    float cloud = smoothstep(0.35, 0.75, h);
    float sh = fbm2(B * 0.09 + vec2(T * 0.22, T * 0.05));
    col = mix(alb * 1.06, col, 0.3 + 0.7 * cloud);                                                       // open sky stays clear
    col *= 1.0 + (sh - 0.5) * 0.45 * A * mix(0.35, 1.0, cloud);
    col += vec3(0.9, 0.95, 1.0) * pow(1.0 - max(dot(N, V), 0.0), 3.0) * cloud * 0.14;
    #ifdef STORM
      float k = floor(dTime * 0.8), ph = fract(dTime * 0.8);
      vec2 c = vec2(hash12(vec2(k, 3.0)) * uPeri, floor(dLampPos.y / 40.0) * 40.0 + (hash12(vec2(k, 9.0)) - 0.5) * 70.0);
      vec2 dv = B - c; dv.x = mod(dv.x + uPeri * 0.5, uPeri) - uPeri * 0.5;
      float f = step(0.35, hash12(vec2(k, 17.0))) * (smoothstep(0.0, 0.05, ph) * exp(-ph * 5.0));
      glow += gC * f * exp(-dot(dv, dv) / 160.0) * (0.25 + cloud * 0.6) * (0.5 + 0.5 * fbm2(B * 0.5)) * A;
    #endif`,
};

// The same movements for weak devices: one noise and one travelling light each. nv = how far the surface faces the lamp.
const LIFE_LITE = {
  glint: /* glsl */`
    float w1 = fbm2(B * 0.11 + 3.0), run = wComet(B.y * 0.085 + w1 * 2.6 + T * 0.42, 7.0);
    glow += (gC + vec3(0.25) * run) * crack * run * 1.9 * A + gC * deep * 0.07;
    col *= 1.0 - 0.35 * crack * (1.0 - min(run, 1.0));
    glow += (alb * 0.5 + gC * 0.35) * mark * (0.4 + 0.4 * sin(T * 1.5 + w1 * 12.0) * A);`,
  ember: /* glsl */`
    float n1 = fbm2(B * vec2(0.3, 0.22) - vec2(0.0, T * 0.35)), heat = smoothstep(0.52, 0.86, n1) * ink * ink;
    glow += vec3(0.34, 0.13, 0.024) * heat * (0.6 + 0.3 * A);
    float warm = smoothstep(0.06, 0.4, alb.r - alb.b), fl = 0.8 + 0.2 * sin(T * 9.0 + n1 * 8.0) * A;
    glow += (alb * 0.75 + gC * 0.12) * mark * fl * 0.8;
    float ore = warm * smoothstep(0.1, 0.35, max(alb.r, alb.g)) * (1.0 - mark);
    col += alb * ore * lit.y * 9.0; glow += alb * ore * wComet(B.x * 0.05 + B.y * 0.07 - T * 0.24, 9.0) * 0.8 * A;`,
  ribbon: /* glsl */`
    float lum = max(alb.r, max(alb.g, alb.b)), body = smoothstep(0.12, 0.4, lum) * smoothstep(0.35, 0.65, h);
    float fl = B.y * 0.13 + (alb.r - alb.b) * 0.5;
    col = mix(col, wHue(col, 0.75 * sin(fl * 3.0 + T * 1.3) * A), body);
    float run = wComet(fl + T * 0.45, 5.0);
    col *= 1.0 + body * run * 0.8 * A; glow += alb * body * run * 0.65 * A;
    float gap = smoothstep(0.42, 0.12, h) * smoothstep(0.2, 0.08, lum);
    if (gap > 0.0) {
      vec2 q = (B - clamp(vec2(dot(V, Rw), V.y) / max(dot(V, Gw), 0.3), -2.5, 2.5) * 3.0) * 0.9, o = fract(q) - 0.5; float r = hash12(q), s = max(0.06, px * 1.2);
      glow += mix(vec3(0.75, 0.8, 1.0), gC, 0.35) * gap * step(0.72, r) * smoothstep(s, s * 0.3, length(o + (r - 0.86) * 2.0)) * (0.055 / s);
    }`,
  pulse: /* glsl */`
    float lum = max(alb.r, max(alb.g, alb.b)), live = smoothstep(0.08, 0.35, lum) * smoothstep(0.3, 0.6, (lum - min(alb.r, min(alb.g, alb.b))) / max(lum, 0.03));
    float wave = 0.5 + 0.5 * sin(B.y * 0.34 + B.x * 0.2 + 2.0 * sin(B.x * 0.23) - T * 1.5); wave *= wave; wave *= wave;
    glow += alb * live * (0.16 + (0.3 + 1.1 * wave) * A * 0.8) + mix(gC, alb, 0.6) * mark * (0.2 + 0.8 * wave * A);
    col += (alb + 0.03) * gC * causticLace(B * 0.42 + vec2(T * 0.12, T * 0.08), T * 0.9, 0.05 + px * 0.42) * 0.9 * A * (0.3 + 0.7 * h);`,
  oil: /* glsl */`
    float warm = smoothstep(0.03, 0.22, alb.r - alb.b) * (1.0 - mark), w1 = fbm2(B * 0.22 + vec2(T * 0.07, -T * 0.11));
    col += (alb * 0.8 + 0.02) * cosinePalette(w1 * 2.2 + (1.0 - nv) * 1.1 + T * 0.1, vec3(0.5), vec3(0.5), vec3(1.0), vec3(0.0, 0.33, 0.62)) * warm * A;
    col += alb * warm * lit.y * 9.0;
    glow += (alb * 1.1 + gC * 0.08) * mark * (0.3 + 0.8 * w1 * A);
    col += (alb + 0.02) * (gC + 0.15) * causticLace(B * 0.36 + vec2(T * 0.14, T * 0.09), T * 1.6, 0.09 + px * 0.36) * 1.2 * A * (0.35 + 0.65 * h);`,
  drift: LIFE.drift,
};

const COMMON = /* glsl */`
  uniform sampler2D dMap; uniform sampler2D mMap;
  uniform vec4 uDims;        // W, H, D, texels per side of the depth map
  uniform float uRel;        // relief, blocks
  uniform vec3 uFlow;        // paint slide in uv per second, swell (share of the relief)
  uniform vec4 uMaskS;       // mask texels: per block, columns per wall, 1 / width, 1 / height
  vec2 wMask(float side, vec2 ay) {
    float c = clamp(ay.x * uMaskS.x, 0.5, uMaskS.y - 0.5) + side * uMaskS.y;
    return textureLod(mMap, vec2(c * uMaskS.z, ay.y * uMaskS.x * uMaskS.w), 0.0).rg;
  }
  vec3 wRight(float s) { return s < 0.5 ? vec3(0.0, 0.0, -1.0) : s < 1.5 ? vec3(0.0, 0.0, 1.0) : s < 2.5 ? vec3(1.0, 0.0, 0.0) : vec3(-1.0, 0.0, 0.0); }
  vec3 wInward(float s) { return s < 0.5 ? vec3(1.0, 0.0, 0.0) : s < 1.5 ? vec3(-1.0, 0.0, 0.0) : s < 2.5 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 0.0, -1.0); }
`;
const VARY = /* glsl */`
  varying vec3 vWP; varying vec2 vArt; varying vec2 vAY; varying float vMeshLod;
  flat varying float vSide;
  #ifdef CHEAP
    varying vec2 vMk;
  #endif
  #ifndef W_TILE
    varying vec3 vGn;
  #endif
`;
const VERT_TILE = /* glsl */`
  attribute vec4 aTile;      // wall side, y of the bottom edge, grid step, where this detail level ends
  ${NOISE}
  float wOut(float side, vec2 ay, float len, float lod) {
    float h = textureLod(dMap, vec2(ay.x / len, ay.y / uDims.x) + uFlow.xy * dTime, lod).b;
    #ifdef SWELL
      h = clamp(h + (valueNoise(vec2(ay.x + side * 31.0, ay.y) * 0.16 + vec2(dTime * 0.13, dTime * 0.06)) - 0.5) * uFlow.z, 0.0, 1.0);
    #endif
    return (1.0 - h) * uRel * (1.0 - wMask(side, ay).r);
  }
`;
const VERT_TILE_MAIN = /* glsl */`
  float side = aTile.x, len = side < 1.5 ? uDims.z : uDims.x, st = aTile.z;
  vec3 Rw = wRight(side), Gw = wInward(side);
  vec3 wo = vec3(side > 0.5 && side < 1.5 || side > 2.5 ? uDims.x : 0.0, 0.0, side < 0.5 || side > 2.5 ? uDims.z : 0.0);
  vec2 ay = vec2(min(position.x, len + ${EXT}.0), aTile.y + position.y);
  vec3 P0 = wo + Rw * ay.x + vec3(0.0, ay.y, 0.0);
  vec2 odd = vec2(mod(position.z, 2.0), floor(position.z * 0.5)) * st;
  float lod = max(0.0, log2(st * uDims.w / uDims.x) - 0.6);
  float far = smoothstep(aTile.w * 0.72, aTile.w * 0.97, distance(P0, cameraPosition));
  float d = far < 1.0 ? wOut(side, ay, len, lod) : 0.0;
  if (far > 0.0) d = mix(d, 0.5 * (wOut(side, ay - odd, len, lod + 1.0) + wOut(side, ay + odd, len, lod + 1.0)), far);
  vec3 transformed = P0 - Gw * d;
  vAY = ay; vSide = side; vArt = vec2(ay.x / len, ay.y / uDims.x);
  vWP = transformed; vMeshLod = lod + far;
  #ifdef CHEAP
    vMk = wMask(side, ay);
  #endif
`;
// wall-skinned blocks: find which wall the painting belongs to from the uv the builder wrote
const VERT_SKIN_MAIN = /* glsl */`
  vec3 transformed = position;
  vWP = (modelMatrix * vec4(position, 1.0)).xyz; vGn = normalize(mat3(modelMatrix) * normal);
  vec4 eu = vec4((uDims.z - vWP.z) / uDims.z, vWP.z / uDims.z, vWP.x / uDims.x, (uDims.x - vWP.x) / uDims.x);
  vec4 dw = vec4(vWP.x, uDims.x - vWP.x, vWP.z, uDims.z - vWP.z);
  vec4 cost = abs(eu - uv.x) * 60.0 + dw * 0.04;
  float side = 0.0, best = cost.x;
  if (cost.y < best) { best = cost.y; side = 1.0; } if (cost.z < best) { best = cost.z; side = 2.0; } if (cost.w < best) side = 3.0;
  vSide = side; vArt = vMapUv; vAY = vec2(uv.x * (side < 1.5 ? uDims.z : uDims.x), vWP.y); vMeshLod = 9.0;
`;
const VERT_MESH_MAIN = /* glsl */`
  vec3 transformed = position;
  vWP = (modelMatrix * vec4(position, 1.0)).xyz; vGn = normalize(mat3(modelMatrix) * normal);
  vSide = vGn.x > 0.5 ? 0.0 : vGn.x < -0.5 ? 1.0 : vGn.z > 0.5 ? 2.0 : 3.0;
  vArt = vMapUv; vAY = vArt * uDims.x; vMeshLod = 9.0;
`;

const FRAG_HEAD = /* glsl */`
  uniform vec3 uGlowC; uniform vec4 uLife;      // rate, strength, gloss, amount now
  uniform float glowNear; uniform float glowFar; uniform float uPeri; uniform float uPar; uniform float uShade;
  uniform vec4 uDoor;                           // side, centre along the wall, half width, spring height
  ${NOISE}${FRAG_LIB}${REACT_HEAD}
  vec3 wGlow;
`;

// One body for tiles, skins and the tunnel: works out the painted colour, the light on it and the light it gives.
const FRAG_BODY = (flow, life = LIFE[flow] || LIFE.glint) => /* glsl */`
  wGlow = vec3(0.0);
  vec2 gx = clamp(dFdx(vArt), -0.2, 0.2), gy = clamp(dFdy(vArt), -0.2, 0.2);
  #ifdef DOOR
    if (abs(vSide - uDoor.x) < 0.5 && vAY.y > 1.0) {
      vec2 dq = vec2(vAY.x - uDoor.y, max(vAY.y - uDoor.w, 0.0));
      if (length(dq) < uDoor.z) discard;
    }
  #endif
  if (vFogDepth > max(fogFar, glowFar)) { gl_FragColor = vec4(fogColor, 1.0); return; }
  vec3 Vv = cameraPosition - vWP; float dist = length(Vv); vec3 V = Vv / max(dist, 1e-3);
  vec3 Rw = wRight(vSide), Gw = wInward(vSide), Uw = vec3(0.0, 1.0, 0.0);
  float len = vSide < 1.5 ? uDims.z : uDims.x;
  vec2 art = vArt + uFlow.xy * dTime;
  float px = max(length(gx), length(gy)) * uDims.x;               // blocks per pixel
  vec3 Tu = Rw, Tv = Uw;
  #ifdef W_TILE
    #ifdef CHEAP
      vec2 mk = vMk;
    #else
      vec2 mk = wMask(vSide, vAY);
    #endif
    vec3 G = Gw; float rel = uRel * (1.0 - mk.r), contact = mk.g;
  #else
    vec3 G = normalize(vGn); float rel = uRel * 0.5, contact = 0.0;
  #endif
  #if PAR > 0 && defined(W_TILE)
    // the grid carries the big shapes; what is finer than the grid is searched for along the line of sight
    float pd = uPar * smoothstep(34.0, 16.0, dist) * rel;
    if (pd > 0.01) {
      vec2 dir = -vec2(dot(V, Rw), V.y) / max(dot(V, Gw), 0.28) * pd * 0.45 / vec2(len, uDims.x);   // uv travelled through the whole band
      vec2 stepv = dir / float(PAR), q = art - dir * 0.5 + stepv * 0.2 * (interleavedGradientNoise(gl_FragCoord.xy) - 0.5);
      float a0 = 1.0, b0 = 0.0, lay = 1.0;
      for (int i = 0; i < PAR; i++) {
        b0 = lay - clamp((textureGrad(dMap, q, gx, gy).b - textureLod(dMap, q, vMeshLod).b) / 0.45 + 0.5, 0.0, 1.0);
        if (b0 <= 0.0) break;
        a0 = b0; q += stepv; lay -= 1.0 / float(PAR);
      }
      if (b0 < 0.0) q += stepv * b0 / max(a0 - b0, 1e-3);
      art = q;
    }
  #endif
  #if PAR > 0
    #define W_TEX(t) textureGrad(t, art, gx, gy)
  #else
    #define W_TEX(t) texture(t, art)                              // the same picture, much cheaper on a phone
  #endif
  #ifdef W_SKIN
    // A block cut from the painting wears it on three sides at once: its front as the wall would show it there, its sides
    // and top with the painting running on from the wall along the depth. The three melt into each other by the normal, so
    // there is no seam on the worn edges nor where the block meets the wall. dw = how far this point stands out
    float dw = vSide < 0.5 ? vWP.x : vSide < 1.5 ? uDims.x - vWP.x : vSide < 2.5 ? vWP.z : uDims.z - vWP.z;
    vec3 gs = vec3(dot(G, Gw), dot(G, Rw), G.y), wt = gs * gs; wt *= wt; wt = max(wt / (wt.x + wt.y + wt.z) - 0.03, 0.0); wt /= wt.x + wt.y + wt.z;
    vec2 gd = clamp(vec2(dFdx(dw), dFdy(dw)), -4.0, 4.0);
    vec4 dm = vec4(0.0); vec3 alb = vec3(0.0), Ns = vec3(0.0);
    for (int i = 0; i < 3; i++) {
      float w = i == 0 ? wt.x : i == 1 ? wt.y : wt.z; if (w <= 0.0) continue;
      float sg = (i == 1 ? gs.y : gs.z) < 0.0 ? -1.0 : 1.0; vec2 ax = i == 0 ? vec2(0.0) : (i == 1 ? vec2(sg, 0.0) : vec2(0.0, sg)) / uDims.x;
      vec2 q = art - ax * dw, qx = gx - ax * gd.x, qy = gy - ax * gd.y;
      vec4 d = textureGrad(dMap, q, qx, qy); dm += d * w; alb += textureGrad(map, q, qx, qy).rgb * w;
      vec2 n2 = (d.rg * 2.0 - 1.0) * (1.0 - 2.0 * mod(floor(q), 2.0));
      Ns += ((i == 1 ? -Gw * sg : Tu) * n2.x + (i == 2 ? -Gw * sg : Tv) * n2.y) / sqrt(max(1.0 - dot(n2, n2), 0.08)) * w;
    }
  #else
    vec4 dm = W_TEX(dMap); vec3 alb = W_TEX(map).rgb;
  #endif
  float h = dm.b, blurLod = log2(uDims.w / uDims.x * 1.6);
  #if defined(LITE) || defined(W_SKIN)
    float wide = 0.62, halo = 0.0;
  #else
    #ifdef CHEAP
      vec4 soft = textureLod(dMap, art, blurLod - 1.7); float wide = soft.b;      // one read for the wide height and the slope
    #else
      vec4 soft = textureLod(dMap, art, blurLod - 2.5); float wide = textureLod(dMap, art, blurLod).b;
    #endif
    float halo = ${/halo/.test(LIFE[flow]) ? 'clamp(textureLod(dMap, art, blurLod + 1.2).a * 2.0 - 0.98, 0.0, 1.0)' : '0.0'};
  #endif
  float ink = dInk(dm), mark = dGlow(dm);
  // per-pixel normal in the wall's own frame; mirrored copies of the painting flip it
  #ifdef W_SKIN
    vec3 N = normalize(G + (Ns - G * dot(G, Ns)) * (rel / (0.06 * uDims.x)) * 1.25);
  #else
  vec2 nx = dm.rg * 2.0 - 1.0;
  vec2 sl = nx / sqrt(max(1.0 - dot(nx, nx), 0.08)) * (1.0 - 2.0 * mod(floor(art), 2.0)) * (rel / (0.06 * uDims.x)) * 1.25;
  vec3 N = normalize(G + Tu * sl.x + Tv * sl.y);
  #endif
  // steep sides of the relief wear the colour of the lip above them, softly: stretched pixels would comb
  #if !defined(LITE) && !defined(W_SKIN)
  vec2 cl = (soft.rg * 2.0 - 1.0) * (1.0 - 2.0 * mod(floor(art), 2.0));
  float st = length(cl), steep = smoothstep(${flow === 'ribbon' ? '0.2, 0.55' : '0.42, 0.82'}, st * min(rel, 1.4));
  if (steep > 0.0) alb = mix(alb, textureLod(map, art - cl / max(st, 1e-3) * 0.3 / uDims.x, 3.2).rgb * 0.8, steep * 0.9);
  #endif
  float deep = smoothstep(0.75, 0.15, h), cav = clamp((wide - h) * 2.4, 0.0, 1.0), edge = clamp((h - wide) * 2.2, 0.0, 1.0);
  float crack = clamp(max(ink, smoothstep(0.1, 0.55, cav) * 0.8), 0.0, 1.0);
  #ifdef CHEAP
    // the lamp is in the player's hand, so the way to the lamp is the way to the eye: one vector does for both
    vec3 Lp = V; float lampF = 1.0 / (1.0 + dist * dist / (dLampRange * dLampRange) * 4.0), nv = max(dot(N, V), 0.0), sp = nv * nv;
    sp *= sp; sp *= sp; sp *= sp;
    vec2 lit = vec2(clamp(1.0 + dot(N - G, dKey) * 0.75 + (nv - 0.55 * max(dot(G, V), 0.0)) * lampF * 0.9, 0.3, 1.9), sp * lampF * uLife.z * 0.6);
  #else
    vec2 lit = dLight(N, G, vWP, V, uLife.z);
    vec3 Lp = dLampPos - vWP; float lr = length(Lp); Lp /= max(lr, 1e-3);
    float lampF = 1.0 / (1.0 + lr * lr / (dLampRange * dLampRange) * 4.0);
  #endif
  float ao = mix(1.0, (1.0 - 0.5 * cav) * mix(0.5, 1.08, smoothstep(0.0, 0.85, h)), uShade) * (1.0 - 0.5 * contact);
  #if SHADE > 0 && !defined(W_SKIN)
    // daylight comes down the shaft: ledges shade what is under them
    float occ = 0.0;
    for (int i = 1; i <= SHADE; i++) { float s = 0.35 * float(i * i) + 0.15; occ = max(occ, textureLod(dMap, art + vec2(0.0, s / uDims.x), blurLod - 1.5).b - h - s * 0.16); }
    ao *= 1.0 - clamp(occ * 2.0, 0.0, 1.0) * 0.45 * uShade;
  #endif
  vec3 col = alb * lit.x * ao * (1.0 + 0.3 * edge);
  vec2 B = vec2(vAY.x + (vSide < 0.5 ? 2.0 * uDims.x + uDims.z : vSide < 1.5 ? uDims.x : vSide < 2.5 ? 0.0 : uDims.x + uDims.z), vAY.y);
  float T = dTime * uLife.x, A = uLife.y * uLife.w, near = smoothstep(26.0, 10.0, dist);
  vec3 gC = uGlowC, glow = vec3(0.0);
  { ${life}
  }
  ${REACT_WALL}
  col += (alb * 0.5 + 0.12) * lit.y * dLamp * (1.0 - 0.7 * deep);
  wGlow = glow * (1.0 - 0.6 * contact);
  diffuseColor.rgb *= col;
`;

// ================================================================ material
/**
 * Give a MeshBasicMaterial that shows the wall painting its relief shading and life.
 * kind: 'tile' (instanced relief), 'door' (tiles with the exit arch cut out), 'skin' (wall-skinned blocks), 'mesh' (exit tunnel).
 * S = { tier, flow, storm, swell, uniforms }, shared by every material of the stage (build-walls.js). Set mat.map first.
 */
export function patchWall(mat, kind, S) {
  const tile = kind === 'tile' || kind === 'door', hi = S.tier === 'high', lo = S.tier === 'low';
  mat.defines = { ...(mat.defines || {}), [tile ? 'W_TILE' : kind === 'skin' ? 'W_SKIN' : 'W_MESH']: 1, PAR: hi ? Q.parallax : 0, SHADE: hi ? 3 : 0, STAR_LAYERS: hi ? 3 : 1 };
  if (!hi) mat.defines.CHEAP = 1;
  if (lo) mat.defines.LITE = 1;
  if (kind === 'door') mat.defines.DOOR = 1;
  if (S.storm) mat.defines.STORM = 1;
  if (S.swell) mat.defines.SWELL = 1;
  mat.userData.depth = S.uniforms.dMap; mat.userData.mask = S.uniforms.mMap;      // where the loader looks for textures to upload
  mat.onBeforeCompile = (sh) => {
    bindDepth(sh); Object.assign(sh.uniforms, S.uniforms, RU);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float dTime;\n${COMMON}${VARY}${tile ? VERT_TILE : ''}`)
      .replace('#include <begin_vertex>', tile ? VERT_TILE_MAIN : kind === 'skin' ? VERT_SKIN_MAIN : VERT_MESH_MAIN);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${DEPTH_GLSL}${COMMON}${VARY}${FRAG_HEAD}`)
      .replace('#include <map_fragment>', FRAG_BODY(S.flow, lo ? LIFE_LITE[S.flow] || LIFE_LITE.glint : undefined))
      .replace('#include <fog_fragment>', `#include <fog_fragment>
        { vec3 g = wGlow * (1.0 - smoothstep(glowNear, glowFar, vFogDepth)); gl_FragColor.rgb += g / (1.0 + 0.35 * g) * (1.0 - 0.7 * gl_FragColor.rgb); }`);
  };
  mat.customProgramCacheKey = () => `wall:${kind}:${S.flow}:${S.tier}:${S.storm ? 1 : 0}`;
  mat.needsUpdate = true;
}

// ================================================================ mask: where the relief must meet the plane
const MS = 2;                                        // texels per block
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** R = how far the relief is held at the plane, G = contact shade around blocks. The four walls sit side by side. */
export function buildMask(level, exit, HH) {
  const { W, H, D, voxels } = level, cw = Math.max(W, D) * MS, rows = HH * MS, tw = cw * 4, WD = W * D;
  const px = new Uint8Array(tw * rows * 2), flat = new Uint8Array(cw * rows), soft = new Float32Array(cw * rows), tmp = new Float32Array(cw * rows);
  for (let s = 0; s < 4; s++) {
    const len = s < 2 ? D : W, n = len * MS;
    flat.fill(0); soft.fill(0);
    for (let y = 0; y < H; y++) for (let a = 0; a < len; a++) {
      const x = s === 0 ? 0 : s === 1 ? W - 1 : s === 2 ? a : W - 1 - a, z = s === 0 ? D - 1 - a : s === 1 ? a : s === 2 ? 0 : D - 1;
      const v = voxels[x + z * W + y * WD];
      if (!v || v === WATER) continue;
      for (let j = 0; j < MS; j++) for (let i = 0; i < MS; i++) { const k = (y * MS + j) * cw + a * MS + i; flat[k] = 1; soft[k] = 1; }
    }
    blurInto(soft, tmp, cw, n, rows, 2);
    const door = exit && exit.key === KEYS[s] ? (s === 0 ? D - exit.c : s === 3 ? W - exit.c : exit.c) : -99;
    for (let r = 0; r < rows; r++) {
      const y = (r + 0.5) / MS, fy = Math.max(1 - ss(1.0, 2.3, y), 1 - ss(0.6, 2.4, Math.abs(y - (H - 0.4))), ss(HH - 2, HH - 0.5, y));
      for (let c = 0; c < n; c++) {
        const k = r * cw + c;
        let f = flat[k];
        if (!f) f = (c > 0 && flat[k - 1]) || (c < n - 1 && flat[k + 1]) || (r > 0 && flat[k - cw]) || (r < rows - 1 && flat[k + cw]) ? 0.75 : Math.min(0.35, soft[k] * 0.45);
        if (door > -50 && y < 12) f = Math.max(f, 1 - ss(2.4, 3.8, Math.hypot((c + 0.5) / MS - door, Math.max(0, y - 3))));
        const o = (r * tw + s * cw + c) * 2;
        px[o] = 255 * Math.max(f, fy); px[o + 1] = 255 * Math.min(1, soft[k] * 1.5);
      }
    }
  }
  const t = new THREE.DataTexture(px, tw, rows, THREE.RGFormat);
  t.magFilter = t.minFilter = THREE.LinearFilter; t.generateMipmaps = false; t.needsUpdate = true;
  return { tex: t, dims: new THREE.Vector4(MS, cw, 1 / tw, 1 / rows) };
}
function blurInto(a, tmp, cw, n, rows, rad) {
  const k = 1 / (2 * rad + 1);
  for (let r = 0; r < rows; r++) {
    const o = r * cw; let sum = 0;
    for (let i = -rad; i <= rad; i++) sum += a[o + Math.min(n - 1, Math.max(0, i))];
    for (let c = 0; c < n; c++) { tmp[o + c] = sum * k; sum += a[o + Math.min(n - 1, c + rad + 1)] - a[o + Math.max(0, c - rad)]; }
  }
  for (let c = 0; c < n; c++) {
    let sum = 0;
    for (let i = -rad; i <= rad; i++) sum += tmp[Math.min(rows - 1, Math.max(0, i)) * cw + c];
    for (let r = 0; r < rows; r++) { a[r * cw + c] = sum * k; sum += tmp[Math.min(rows - 1, r + rad + 1) * cw + c] - tmp[Math.max(0, r - rad) * cw + c]; }
  }
}

// ================================================================ tiles
/** A grid `len` + 2 EXT wide and TILE tall; z says which vertices the next coarser grid leaves out (1 x, 2 y). */
function tileGeometry(len, step, max) {
  const nx = Math.round((len + 2 * EXT) / step), ny = Math.round(TILE / step), p = new Float32Array((nx + 1) * (ny + 1) * 3), idx = new Uint16Array(nx * ny * 6);
  let i = 0;
  for (let y = 0; y <= ny; y++) for (let x = 0; x <= nx; x++) { p[i++] = x * step - EXT; p[i++] = y * step; p[i++] = (x & 1) + (y & 1) * 2; }
  i = 0;
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) { const a = y * (nx + 1) + x, d = a + nx + 1; idx[i++] = a; idx[i++] = a + 1; idx[i++] = d + 1; idx[i++] = a; idx[i++] = d + 1; idx[i++] = d; }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1));
  const inst = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4); inst.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('aTile', inst); g.instanceCount = 0;
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  return g;
}

/** The relief tiles of one shaft: picks, each time the scene is drawn, which strips are in view and how fine. */
export class WallTiles {
  constructor(game, level, HH, mats) {
    this.W = level.W; this.D = level.D; this.mats = mats; this.rows = Math.ceil(HH / TILE);
    this.door = game.exit ? KEYS.indexOf(game.exit.key) : -1;
    this.group = new THREE.Group(); this.group.matrixAutoUpdate = false;
    this.fr = new THREE.Frustum(); this.m4 = new THREE.Matrix4(); this.box = new THREE.Box3();
    this.grids = new Map();
    this.setQuality();
    // runs inside renderer.render, after the camera has moved, whoever calls it
    const base = this.group.updateMatrixWorld.bind(this.group);
    this.group.updateMatrixWorld = (f) => { this.pick(game.camera); base(f); };
  }
  /** Grids are tiny and kept once made, so changing the detail level mid-fall costs nothing. */
  setQuality() {
    const s0 = 1 / Q.wallNear, reach = Q.tier !== 'high' ? 20 : Math.max(this.W, this.D) > 30 ? 22 : 26;
    this.steps = [s0, s0 * 2, Math.min(2, s0 * 4)].filter((v, i, a) => a.indexOf(v) === i);
    this.ends = this.steps.map((_, i) => (i === this.steps.length - 1 ? 1e6 : reach * [1, 2.6][i]));
    for (const g of this.grids.values()) for (const m of g) m.visible = false;
    this.use = this.steps.map((s) => this.grid(s));
  }
  grid(step) {
    if (this.grids.has(step)) return this.grids.get(step);
    const out = [];
    for (let k = 0; k < 2; k++) {
      const m = new THREE.Mesh(tileGeometry(Math.max(this.W, this.D), step, k ? 1 : this.rows * 4), this.mats[k]);
      m.frustumCulled = false; m.matrixAutoUpdate = false; m.visible = false; this.group.add(m);
      m.renderOrder = 1;                                 // after the blocks: what they cover is never shaded
      out.push(m);
    }
    this.grids.set(step, out);
    return out;
  }
  pick(cam) {
    cam.updateMatrixWorld();
    this.fr.setFromProjectionMatrix(this.m4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const c = cam.position, { W, D, box, use, steps, ends, rows } = this;
    let warm = false;                                  // the loading screen shows everything once: draw every grid then
    for (const g of use) for (const m of g) { if (m.visible && !m.geometry.instanceCount) warm = true; m.geometry.instanceCount = 0; }
    const r0 = Math.max(0, Math.floor((c.y - cam.far) / TILE)), r1 = Math.min(rows - 1, Math.floor((c.y + cam.far) / TILE));
    const ry = Math.min(rows - 1, Math.max(0, Math.floor(c.y / TILE)));
    // nearest strips first, so nearer relief hides what is behind it
    for (let k = 0; k <= Math.max(ry - r0, r1 - ry); k++) for (let q = k ? 0 : 1; q < 2; q++) {
      const r = q ? ry - k : ry + k;
      if (r < r0 || r > r1) continue;
      for (let s = 0; s < 4; s++) {
        box.min.set(s === 1 ? W : -EXT, r * TILE, s === 3 ? D : -EXT); box.max.set(s === 0 ? 0 : W + EXT, (r + 1) * TILE, s === 2 ? 0 : D + EXT);
        if (!this.fr.intersectsBox(box)) continue;
        const d = box.distanceToPoint(c); let l = 0; while (d >= ends[l]) l++;
        const g = use[l][s === this.door && r === 0 ? 1 : 0].geometry, a = g.attributes.aTile, A = a.array, o = g.instanceCount++ * 4;
        if (A[o] !== s || A[o + 1] !== r * TILE || A[o + 2] !== steps[l] || A[o + 3] !== Math.fround(ends[l])) { A[o] = s; A[o + 1] = r * TILE; A[o + 2] = steps[l]; A[o + 3] = ends[l]; a.needsUpdate = true; }
      }
    }
    for (const g of use) for (const m of g) { if (warm && !m.geometry.instanceCount) m.geometry.instanceCount = 1; m.visible = m.geometry.instanceCount > 0; }
  }
}
