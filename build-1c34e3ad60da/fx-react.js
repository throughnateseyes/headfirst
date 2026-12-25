// HEADFIRST worlds that react (docs/DEPTH.md section 38): the world notices a player falling past, and greets a landing.
// Pure decoration: nothing here is read by physics, nothing hides a hazard or the way down, no hazard red or yellow, no
// key gold, never a flash over the whole screen nor more than 3 a second, and prefers-reduced-motion calms all of it.
//
// How it works: one set of uniforms (RU) that every reacting shader shares, filled once a frame here.
//   rE        the eye now (x, y, z) and how fast it falls (0..1): a "bow" that travels down with you
//   rP / rV   the last 6 passes (x, y, z, level time) and how hard (0..1): rings and wakes that spread behind; friends
//             falling past add theirs, from the positions the game already has (no new packets)
//   rL / rLk  the landing (x, y, z, time) and [strength, speed of the wave, world signature, 0]
//   rB / rBc  the colour band last entered (rainbow stages); rF a far flash (storm); rK bursts of dust or glints
// The shader pieces are injected into the walls (fx-walls.js), the floor (fx-floor.js, fx-floor-lean.js), the air and its
// halos (fx-air-glsl.js), the creatures (fx-life.js) and the flames (fx.js). They are the same text at every tier, so
// nothing compiles late. This module adds two small meshes of its own (bursts, and frost at the edge of the view on ice),
// built with the level and drawn once by the warm-up while hidden.
// The tables of what each world does are data only, in src/react-table.js; the sounds are in src/react-sound.js.
import * as THREE from 'three';
import { reactFor, BAND_H, TUNE, BAND_COLOURS, SIG } from './react-table.js';
import { ReactSound, note } from './react-sound.js';

const N = 6;
const QUIET = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const V4 = () => new THREE.Vector4(0, -1e4, 0, -1e4);

/** The shared uniforms. One object for the whole page: materials keep pointing at it from level to level. */
export const RU = {
  rT: { value: 0 }, rE: { value: new THREE.Vector4() },
  rP: { value: Array.from({ length: N }, V4) }, rV: { value: new Array(N).fill(0) },
  rL: { value: V4() }, rLk: { value: new THREE.Vector4() }, rLc: { value: new THREE.Vector3(1, 1, 1) },
  rS: { value: new THREE.Vector4(8, 1.4, 1.6, 0.8) }, rM: { value: new THREE.Vector4(1, 0.3, 0.05, 1) },
  rA: { value: new THREE.Vector4(2.5, 2, 1.5, 1) }, rA2: { value: new THREE.Vector4(1, 0, 0, 0) },
  rC: { value: new THREE.Vector3(1, 1, 1) }, rC2: { value: new THREE.Vector3(1, 1, 1) },
  rB: { value: new THREE.Vector4(0, 0, -1e4, 0) }, rBc: { value: new THREE.Vector3(1, 1, 1) }, rF: { value: V4() },
  rK: { value: Array.from({ length: 3 }, V4) }, rKc: { value: new THREE.Vector4(1, 1, 1, 0) }, rKs: { value: new THREE.Vector4(0, 0.06, 0, 0) },
};

// ---------------------------------------------------------------- GLSL
export const REACT_HEAD = /* glsl */`
  uniform float rT; uniform vec4 rE; uniform vec4 rP[${N}]; uniform float rV[${N}]; uniform vec4 rL; uniform vec4 rLk; uniform vec3 rLc;
  uniform vec4 rS; uniform vec4 rM; uniform vec4 rA; uniform vec4 rA2; uniform vec3 rC; uniform vec3 rC2; uniform vec4 rB; uniform vec3 rBc; uniform vec4 rF;
  float r_ramp(float a, float b, float x) { x = clamp((x - a) / (b - a), 0.0, 1.0); return x * x * (3.0 - 2.0 * x); }
  // rises quickly, dies slowly
  float r_env(float a, float up, float down) { return (1.0 - exp(-a * up)) * exp(-a * down); }
  // rings of light that run out from the recent passes: x the bright front, y the dimming just ahead of it
  vec2 r_ring(vec3 p) {
    vec2 o = vec2(0.0);
    for (int i = 0; i < ${N}; i++) {
      float a = rT - rP[i].w; if (a < 0.0 || a > rS.z) continue;
      vec3 d = p - rP[i].xyz; d.y *= 1.3; float f = length(d) - 0.8 - a * rS.x, fade = 1.0 - a / rS.z; fade *= fade * rV[i];
      o.x += exp(-f * f / (rS.y * rS.y)) * fade; o.y += r_ramp(0.0, 1.0, f) * r_ramp(5.0, 1.5, f) * fade * step(a, rS.z * 0.6);
    }
    return min(o, vec2(1.4, 1.0));
  }
  // the landing wave: x its front, y the ground it has passed (fading)
  vec2 r_land(vec3 p) {
    float a = rT - rL.w; if (a < 0.0 || a > 4.5) return vec2(0.0);
    // a shock ring that slows as it spreads (starting at rLk.y blocks a second), widening and fading
    float R = 0.6 + rLk.y * (1.0 - exp(-a * 0.5)) / 0.5, w = 0.45 + 0.07 * R, f = (length(p.xz - rL.xz) - R) / w, fade = rLk.x * (1.0 - a / 4.5);
    return vec2(exp(-f * f) * fade, r_ramp(0.5, -3.0, f) * fade * exp(-a * 0.6));
  }
  // the colours of the rainbow stages, round and round (pink, violet, blue, cyan, green: no red, yellow or gold)
  vec3 r_band(float x) {
    x = fract(x) * 5.0; float i = floor(x), f = smoothstep(0.0, 1.0, fract(x));
    vec3 c0 = i < 0.5 ? vec3(1.0, 0.37, 0.78) : i < 1.5 ? vec3(0.69, 0.42, 1.0) : i < 2.5 ? vec3(0.37, 0.55, 1.0) : i < 3.5 ? vec3(0.22, 0.84, 1.0) : vec3(0.25, 0.91, 0.69);
    vec3 c1 = i < 0.5 ? vec3(0.69, 0.42, 1.0) : i < 1.5 ? vec3(0.37, 0.55, 1.0) : i < 2.5 ? vec3(0.22, 0.84, 1.0) : i < 3.5 ? vec3(0.25, 0.91, 0.69) : vec3(1.0, 0.37, 0.78);
    return mix(c0, c1, f);
  }
`;

// walls: after the painting's own life (fx-walls.js FRAG_BODY). Uses vWP, glow, col, alb, mark, crack, deep.
export const REACT_WALL = /* glsl */`
  { float body = mark * rM.x + crack * rM.y + rM.z;
    // the bow: the walls answer a falling player a moment before they arrive, all round the shaft. Far ahead they hold
    // their breath (dim), nearer they flare, and the light stays a moment behind (ahead grows with speed: always in view)
    vec3 rd = vWP - rE.xyz; float near = rE.w * rM.w * r_ramp(rA2.y, rA2.y * 0.6, length(rd.xz)), ah = 4.0 + 14.0 * rE.w;
    float bow = near * r_ramp(-ah - 7.0, -ah * 0.45, rd.y) * r_ramp(5.0, 0.0, rd.y), pre = near * r_ramp(-ah - 24.0, -ah - 15.0, rd.y) * r_ramp(-ah - 4.0, -ah - 9.0, rd.y);
    vec2 rg = r_ring(vWP);
    float fl = bow * 0.8 + rg.x, dm = min(1.0, pre + rg.y * 0.5);
    vec3 tint = mix(rC, rC2, 0.5 + 0.5 * sin(vWP.y * 0.21 + vWP.x * 0.13 + vWP.z * 0.11));
    // the painting itself lights up in its own colours, what glows in it flares in the colours of the world
    float lift = fl * rS.w;
    col *= (1.0 - 0.3 * dm) * (1.0 + lift * (0.3 + 0.7 * body)); glow = glow * (1.0 - 0.5 * dm) + tint * alb * smoothstep(0.04, 0.3, alb) * body * lift * 3.4;
    // the colour band you are in lights up all round the shaft
    if (rB.w > 0.0) { float a = rT - rB.z, inb = r_ramp(rB.x - 1.5, rB.x + 1.0, vWP.y) * r_ramp(rB.y + 1.5, rB.y - 1.0, vWP.y);
      glow += rBc * (alb * 0.6 + 0.3) * (0.35 + crack * 0.8 + mark * 0.6) * inb * r_env(max(a, 0.0), 14.0, 1.3) * 1.3; }
    // a soft flash far below: twice, then gone
    { float a = rT - rF.w; if (a > 0.0 && a < 1.2) { float p = exp(-pow((a - 0.06) * 16.0, 2.0)) + 0.55 * exp(-pow((a - 0.36) * 13.0, 2.0)), dd = length(vWP - rF.xyz);
      glow += rC2 * (alb * 0.9 + 0.1) * p * 1.6 / (1.0 + dd * dd * 0.0012); } }
  }
`;

// blocks (fx-blocks.js, before the pixel is written): the ring of the world's light that keeps just ahead of a falling
// player, and the rings after each pass. What is bright and coloured in the blocks (veins, corals, lamps) lights in the
// world's colours, plain stone only a little; red and yellow (hazards) are never touched.
export const REACT_BLOCK = /* glsl */`
  vec3 r_block(vec3 P, vec3 c) {
    if (rA2.z <= 0.0) return c;
    { float a = rT - rF.w; if (a > 0.0 && a < 1.2) { float p = exp(-pow((a - 0.06) * 16.0, 2.0)) + 0.55 * exp(-pow((a - 0.36) * 13.0, 2.0)), dd = length(P - rF.xyz);
      c += rC2 * (dot(c, vec3(0.33)) * 0.8 + 0.04) * p * 1.4 / (1.0 + dd * dd * 0.0012); } }
    vec3 rd = P - rE.xyz; float ah = 4.0 + 14.0 * rE.w;
    // a bright front a little ahead, and a softer glow all the way up to you (most of what you see when looking down)
    float lead = r_ramp(-ah - 12.0, -ah - 5.0, rd.y) * r_ramp(-ah + 2.0, -ah - 2.0, rd.y), body = r_ramp(-ah - 6.0, -ah * 0.3, rd.y) * r_ramp(3.0, -1.0, rd.y);
    float k = rE.w * max(lead, body * 0.18) * r_ramp(rA2.y, rA2.y * 0.6, length(rd.xz)) + r_ring(P).x * 0.5;
    if (k < 0.003) return c;
    float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
    if ((c.r > c.g * 2.0 && c.r > c.b * 2.2) || (c.b < 0.3 * min(c.r, c.g) && c.g > 0.5 * c.r)) return c;   // hazard red and yellow stay as they are
    // each surface takes whichever of the two colours of the world is nearer its own (pink corals magenta, blue veins cyan)
    vec3 cn = c / max(mx, 1e-3); vec3 tint = dot(cn - rC, cn - rC) < dot(cn - rC2, cn - rC2) ? rC : rC2;
    float w = 0.12 + 0.88 * smoothstep(0.06, 0.4, mx - mn) * smoothstep(0.05, 0.3, mx);
    // richer in its own colours, then the light of the world in what already shines; never whiter (the least of the
    // three channels, its whiteness, climbs only a little)
    float lum = dot(c, vec3(0.299, 0.587, 0.114)); k = min(k, 1.0);
    vec3 o = mix(c, max(vec3(0.0), vec3(lum) + (c - lum) * 1.7) * 1.15, k * min(1.0, rA2.z * 0.6));
    o += tint * k * w * (0.05 + mx * 0.9) * rA2.z;
    float m0 = min(c.r, min(c.g, c.b)), m1 = min(o.r, min(o.g, o.b));
    return o - vec3(max(0.0, m1 - m0 - 0.1));
  }
`;

// the floor: emitted light of the landing wave, per world. g groove 0..1, cr crest 0..1, top flat 0..1; may change paint
export const REACT_FLOOR = /* glsl */`
  // The landing on the floor: a thin crisp front and a glow that trails behind it in the grooves. The floor's own colours get
  // richer (its own hue, deeper), then lean towards the world's light; nothing goes towards white.
  vec3 r_floor(vec3 P, float g, float cr, float top, inout vec3 paint) {
    float a = rT - rL.w; if (a < 0.0 || a > 4.5) return vec3(0.0);
    float sg = rLk.z, r = length(P.xz - rL.xz), R = 0.6 + rLk.y * (1.0 - exp(-a * 0.5)) / 0.5, f = r - R, fade = rLk.x * (1.0 - a / 4.5);
    float edge = exp(-pow(f / (0.2 + 0.025 * R), 2.0)) * fade;
    float trail = r_ramp(0.3, -0.8, f) * exp(max(f, -16.0) * 0.22) * fade * exp(-a * 0.35);
    float gr = smoothstep(0.12, 0.65, g), lum = dot(paint, vec3(0.299, 0.587, 0.114));
    vec3 rich = max(vec3(0.0), vec3(lum) + (paint - lum) * 1.9) * 1.12, lc = rLc, e = vec3(0.0);
    float push = 0.0, tint = 0.0;
    if (sg < 1.5) {                                                       // reef: cyan to magenta life running in the coral lines
      lc = mix(rC, rC2, 0.5 + 0.5 * sin(r * 0.45 - a * 2.5));
      float rip = pow(max(0.0, sin(r * 1.5 - a * 5.0)), 4.0);
      push = edge * 0.6 + trail * 0.5 * gr; tint = push * 0.5;
      e = lc * (edge * (0.5 + 0.6 * gr) + trail * (0.25 + 0.9 * gr) * (0.6 + 0.8 * rip));
    } else if (sg < 2.5) {                                                // ice: light races ahead along the cracks (as before)
      vec2 lw = r_land(P); float R2 = 0.6 + rLk.y * 1.6 * (1.0 - exp(-a * 0.5)) / 0.5, f2 = r - R2;
      float dk = 1.0 - smoothstep(0.06, 0.5, dot(paint, vec3(0.333))), amp = mix(0.55, 3.0, dk);
      e = lc * lw.x * (0.15 + 0.8 * cr) * amp + lc * smoothstep(0.25, 0.85, g) * r_ramp(2.0, -0.5, f2) * r_ramp(-9.0, -1.0, f2) * exp(-a * 0.8) * rLk.x * amp * 1.4;
    } else if (sg < 3.5) {                                                // mine: lantern light / molten glow through the cracks, rims flaring
      push = edge * 0.5 + trail * 0.45 * (gr + cr * 0.5); tint = push * 1.3;
      e = lc * (edge * (0.45 + 0.6 * gr + 0.5 * cr) + trail * (0.15 + gr * 1.1 + cr * 0.35));
    } else if (sg < 4.5) {                                                // cathedral: warm light in the joints, the stone stays stone
      push = trail * 0.3; tint = push * 0.5;
      e = lc * (edge * 0.2 * (0.3 + gr) + trail * gr * 0.45);
    } else if (sg < 6.5) {                                                // grass: pressed flat behind the front, springing back with a sheen
      float pr = exp(-pow((f + 1.2) / (0.9 + 0.07 * R), 2.0)) * fade, sh = exp(-pow((f + 3.6) / (1.3 + 0.09 * R), 2.0)) * fade;
      paint *= 1.0 - 0.5 * pr * top; push = sh * 0.8;
      e = rich * edge * 0.35;
    } else {                                                              // rainbow: every painted ring lights in its own pure colour as the front reaches it
      push = min(1.0, edge * 1.4 + trail * 0.9);
      vec3 pure = rich / max(max(rich.r, max(rich.g, rich.b)), 0.05);
      e = pure * (edge * 0.9 + trail * 0.35) * (0.6 + 0.4 * gr);
    }
    paint = mix(paint, rich, clamp(push, 0.0, 1.0) * top);
    paint *= mix(vec3(1.0), lc / max(max(lc.r, max(lc.g, lc.b)), 1e-3), clamp(tint, 0.0, 1.0) * top);
    // never a white-out: the added light stays inside what the colour has left
    // (whiteness is what the least of the three channels reaches: pure colour may get bright, grey may not go white)
    float wm = min(paint.r, min(paint.g, paint.b)), we = min(e.r, min(e.g, e.b));
    e = max(vec3(0.0), e - vec3(max(0.0, wm + we - 0.42)));
    return e * top;
  }
`;

// the air (fx-air-glsl.js AIR_VS, after the eddies): p the speck, kind, al its alpha
export const REACT_AIR = /* glsl */`
  if (kind != 6.0 && kind != 7.0) {
    float glo = 0.0;
    // the bow: what lies just ahead of a falling eye is pushed aside and turned
    vec3 d = p - rE.xyz; float h = length(d.xz);
    float ah = rE.w * r_ramp(-10.0, -2.0, d.y) * r_ramp(1.5, -0.5, d.y) * exp(-h * h / (rA.x * rA.x * 1.6));
    if (ah > 0.001) { vec2 o = h > 0.02 ? d.xz / h : vec2(1.0, 0.0); float an = ah * rA.y * 0.35, c = cos(an), s = sin(an);
      p.xz = rE.xz + mat2(c, s, -s, c) * (p.xz - rE.xz) + o * ah * rA2.x * 1.3; glo += ah * 0.6; }
    // the wake: behind every recent pass the air turns over in an eddy and is drawn down after it
    for (int i = 0; i < ${N}; i++) {
      float a = rT - rP[i].w; if (a < 0.0 || a > 3.0) continue;
      vec3 q = p - rP[i].xyz; float hh = length(q.xz), em = kind == 2.0 ? 2.2 : 1.0, k = exp(-hh * hh / (rA.x * rA.x * em * em)) * r_ramp(7.0 * em, 1.0, abs(q.y + 1.0)) * r_env(a, 7.0, 1.1) * rV[i];
      if (k < 0.002) continue;
      float an = k * rA.y * (0.6 + a), c = cos(an), s = sin(an);
      p.xz = rP[i].xz + mat2(c, s, -s, c) * q.xz + (hh > 0.02 ? q.xz / hh : vec2(0.0)) * k * rA2.x * 0.6; p.y -= k * rA.z * (0.4 + a * 0.6) * em * em; glo += k;
    }
    al *= 1.0 + min(glo, 1.5) * rA.w * (kind == 5.0 || kind == 2.0 || kind == 4.0 ? 1.0 : 0.25);
  }
`;

// halos round everything that shines (HALO_VS): they flare as you go by, and in a wave after a landing
export const REACT_HALO = /* glsl */`
  { vec3 d = aB.xyz - rE.xyz; float ah = 4.0 + 14.0 * rE.w;
    // close by, and in the ring a little ahead (where a player looking down sees them light as they come up)
    float near = rE.w * max(r_ramp(9.0, 2.0, length(d.xz)) * r_ramp(-16.0, -3.0, d.y) * r_ramp(5.0, 0.0, d.y), r_ramp(-ah - 14.0, -ah - 6.0, d.y) * r_ramp(-ah + 3.0, -ah - 2.0, d.y) * 0.8);
    float fl = near * 0.9 + r_ring(aB.xyz).x * 0.8;
    vec2 dv = aB.xz - rL.xz; float la = rT - rL.w - length(dv) / max(rLk.y, 1.0) * 0.5 - (atan(dv.y, dv.x) / 6.2832 + 0.5) * 1.1;
    float lf = la > 0.0 && la < 4.0 ? r_env(la, 10.0, 1.1) * rLk.x * r_ramp(34.0, 12.0, aB.y) : 0.0;
    a *= 1.0 + fl * rS.w * 1.4 + lf * 1.6; }
`;

// creatures (fx-life.js, after they make way): w the member, h1 its random number, way / side / out2 from making way
export const REACT_LIFE = /* glsl */`
  vec3 r_life(vec3 w, float h1, float way, float side, vec2 out2, float fall) {
    vec3 o = vec3(0.0), jit = normalize(vec3(cos(h1 * 91.0), 0.7 * sin(h1 * 57.0), sin(h1 * 91.0)) + 1e-4);
    #if KIND == 0 || KIND == 3 || KIND == 4
      // a school or a flock bursts every which way, not only aside
      float burst = fall * min(1.0, way) * (1.0 - r_ramp(2.0, 9.0, side)) * (0.5 + 0.5 * rE.w);
      o += (vec3(out2.x, 0.0, out2.y) * 0.6 + jit * 1.2) * 2.2 * burst;
      float s = 2.4;
    #else
      float s = 0.9;
    #endif
    for (int i = 0; i < ${N}; i++) {
      float a = rT - rP[i].w; if (a < 0.0 || a > 3.5) continue;
      vec3 q = w - rP[i].xyz; float k = exp(-dot(q, q) / 30.0) * r_env(a, 5.0, 1.0) * rV[i];
      o += (normalize(q + jit * 0.8 + 1e-4) * s + vec3(0.0, -0.8, 0.0)) * k;
    }
    // the landing: the wave lifts the creatures of the hall and scatters them a little
    vec2 lw = r_land(w); o += (jit * 0.6 + vec3(0.0, 1.0, 0.0)) * (lw.x + lw.y * 0.8) * s * 0.8 * r_ramp(30.0, 12.0, w.y) * (rLk.z > 4.5 && rLk.z < 6.5 ? 3.0 : 1.0);
    return o;
  }
`;

// flames (fx.js FIRE_VS): they lean away from the wind of the fall and wobble back (in the flame's own units, at most 0.35)
export const REACT_FIRE = /* glsl */`
  vec2 r_lean(vec3 b) {
    vec3 d = b - rE.xyz; float h = length(d.xz);
    vec2 o = (h > 0.05 ? d.xz / h : vec2(0.0)) * rE.w * r_ramp(7.0, 1.5, h) * r_ramp(-12.0, -2.0, d.y) * r_ramp(3.0, 0.0, d.y) * 0.25;
    for (int i = 0; i < ${N}; i++) {
      float a = rT - rP[i].w; if (a < 0.0 || a > 3.0) continue;
      vec3 q = b - rP[i].xyz; float hh = length(q.xz), k = r_ramp(7.0, 1.0, hh) * r_ramp(8.0, 1.0, abs(q.y)) * rV[i];
      o += (hh > 0.05 ? q.xz / hh : vec2(1.0, 0.0)) * k * 0.3 * (1.0 - exp(-a * 14.0)) * exp(-a * 1.6) * cos(a * 6.0);
    }
    return clamp(o, vec2(-0.35), vec2(0.35));
  }
`;

// ---------------------------------------------------------------- the two meshes of its own
const BURST_VS = /* glsl */`
  ${REACT_HEAD}
  uniform vec4 rK[3]; uniform vec4 rKc; uniform vec4 rKs;      // colour, glint   fall, size
  attribute vec4 aS; attribute float aE;
  varying vec2 vUv; varying float vA;
  void main(){
    vec4 e = aE < 0.5 ? rK[0] : aE < 1.5 ? rK[1] : rK[2]; float a = rT - e.w;
    if (a < 0.0 || a > 2.4) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
    vec3 dir = normalize(aS.xyz * 2.0 - 1.0 + 1e-3), p = e.xyz + dir * (0.25 + 0.9 * aS.w) * (1.0 + rKs.z) * (1.0 - exp(-a * 3.0)); p.y += rKs.z * 0.6 * (1.0 - exp(-a * 2.0)) * (0.4 + aS.y);
    p.y -= 0.5 * rKs.x * a * a * (0.6 + 0.8 * aS.w);
    p.xz += vec2(sin(a * 2.0 + aS.x * 9.0), cos(a * 1.7 + aS.z * 9.0)) * 0.15 * a;
    vA = (1.0 - smoothstep(1.2, 2.4, a)) * smoothstep(0.0, 0.08, a) * (1.0 - rKc.w + rKc.w * pow(0.5 + 0.5 * sin(a * (9.0 + aS.y * 9.0) + aS.x * 30.0), 3.0));
    vUv = position.xy; float s = rKs.y * (0.7 + 0.6 * aS.y);
    vec4 mv = viewMatrix * vec4(p, 1.0); mv.xy += position.xy * s;
    vA *= smoothstep(0.4, 1.5, -mv.z);
    gl_Position = projectionMatrix * mv;
  }`;
const BURST_FS = /* glsl */`
  uniform vec4 rKc; varying vec2 vUv; varying float vA;
  void main(){ float d = length(vUv); if (d > 1.0) discard;
    float star = max(0.0, 1.0 - 6.0 * abs(vUv.x * vUv.y) - d * 0.8) * rKc.w, a = (exp(-d * d * 5.0) + star) * vA;
    gl_FragColor = vec4(rKc.rgb * a, a * 0.4); }`;
// frost that creeps in from the very edge of the view: a frame, never the middle of the screen
const FROST_VS = 'varying vec2 vUv; void main(){ vUv = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const FROST_FS = /* glsl */`
  uniform float k; uniform float aspect; varying vec2 vUv;
  float fh(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
  float fv(vec2 p) { vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f); return mix(mix(fh(i), fh(i + vec2(1.0, 0.0)), u.x), mix(fh(i + vec2(0.0, 1.0)), fh(i + vec2(1.0, 1.0)), u.x), u.y); }
  void main(){
    vec2 q = vUv * vec2(aspect, 1.0);
    float n = fv(q * 6.0) * 0.55 + fv(q * 14.0) * 0.3 + fv(q * 31.0) * 0.15;
    float edge = 1.0 - max(abs(vUv.x), abs(vUv.y));                      // 0 at the border
    float cover = k * 0.16, f = smoothstep(cover + 0.015, cover - 0.035, edge - (n - 0.5) * 0.1);
    // feathers: thin bright lines that grow inwards from the edge
    vec2 g = q * 26.0; float fe = 1.0 - smoothstep(0.0, 0.12, abs(fract(g.x + g.y * 0.6 + n * 3.0) - 0.5) * abs(fract(g.y - g.x * 0.7 - n * 2.0) - 0.5) * 4.0);
    float a = f * (0.22 + 0.3 * n + 0.25 * fe) * min(1.0, k * 1.5);
    if (a < 0.003) discard;
    gl_FragColor = vec4(mix(vec3(0.78, 0.9, 1.0), vec3(1.0), fe * 0.7) * a, a);
  }`;

function frameGeometry(inner) {
  const i = inner, g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0, -i, -i, 0, i, -i, 0, i, i, 0, -i, i, 0], 3));
  g.setIndex([0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]);
  return g;
}
const srgb = (hex) => { const c = new THREE.Color(hex), o = {}; c.getRGB(o, THREE.SRGBColorSpace); return new THREE.Vector3(o.r, o.g, o.b); };

// ---------------------------------------------------------------- the part
export class React {
  constructor(game, level) {
    this.game = game; this.level = level;
    const air = game.air && game.air.air, R = this.R = reactFor(level.id, air), G = R.gl, U = RU;
    this.world = R.world; this.sig = SIG[R.world] || 0; this.calm = QUIET ? 0.45 : 1;
    this.sound = game.sfx ? (game._reactSound ||= new ReactSound(game.sfx)) : null;
    // reset the shared uniforms for this stage (the level clock starts again)
    for (const v of U.rP.value) v.set(0, -1e4, 0, -1e4);
    U.rV.value.fill(0); U.rL.value.set(0, -1e4, 0, -1e4); U.rF.value.set(0, -1e4, 0, -1e4); U.rB.value.set(0, 0, -1e4, 0);
    for (const v of U.rK.value) v.set(0, -1e4, 0, -1e4);
    U.rS.value.set(G.ring[0] * (QUIET ? 0.6 : 1), G.ring[1], G.ring[2], G.ring[3] * (QUIET ? 0.6 : 1));
    U.rM.value.set(...G.weights);
    U.rA.value.set(G.wake[0], G.wake[1] * (QUIET ? 0.4 : 1), G.wake[2] * (QUIET ? 0.4 : 1), G.wake[3]); U.rA2.value.set((G.wake[4] || 0) * (QUIET ? 0.5 : 1), Math.max(level.W, level.D) * 0.8, (G.block || 0) * (QUIET ? 0.6 : 1), 0);
    U.rC.value.copy(srgb(G.c1)); U.rC2.value.copy(srgb(G.c2)); U.rLc.value.copy(srgb(G.land));
    const b = G.burst || {}; this.burstBand = b.colour === 'band';
    U.rKc.value.set(...(this.burstBand ? [1, 1, 1] : srgb(b.colour || '#ffffff').toArray()), b.glint || 0); U.rKs.value.set(b.fall || 0, (b.size || 0.06) * 1.6, 0, 0);
    this.passAt = 0; this.track = new Map(); this.kAt = 0;
    this.cool = { whoosh: 0, burst: 0, chime: 0, hum: 0, flash: 0, flutter: 0, bloop: 0 };
    this.heard = new Set(); this.band = null; this.fallSpeed = 0; this.landT = -1e4; this.landK = 0; this.mode = game.mode;
    this.frostK = 0;
    // the meshes (hidden until needed; the warm-up draws them once)
    const group = game.levelGroup, M = 3 * 24, S = new Float32Array(M * 4 * 4), E = new Float32Array(M * 4), P = new Float32Array(M * 4 * 3), I = [];
    let seed = 99; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < M; i++) {
      const s = [rnd(), rnd(), rnd(), rnd()];
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([x, y], c) => { const v = i * 4 + c; P.set([x, y, 0], v * 3); S.set(s, v * 4); E[v] = Math.floor(i / 24); });
      I.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
    }
    const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.BufferAttribute(P, 3)); bg.setAttribute('aS', new THREE.BufferAttribute(S, 4)); bg.setAttribute('aE', new THREE.BufferAttribute(E, 1)); bg.setIndex(I);
    this.burst = new THREE.Mesh(bg, new THREE.ShaderMaterial({ uniforms: U, vertexShader: BURST_VS, fragmentShader: BURST_FS, transparent: true, depthWrite: false, premultipliedAlpha: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor }));
    this.burst.frustumCulled = false; this.burst.renderOrder = 6; this.burst.matrixAutoUpdate = false; this.burst.visible = false; this.burst.name = 'react:burst';
    group.add(this.burst);
    if (G.frost) {
      this.frostU = { k: { value: 0 }, aspect: { value: 1.78 } };
      this.frost = new THREE.Mesh(frameGeometry(0.62), new THREE.ShaderMaterial({ uniforms: this.frostU, vertexShader: FROST_VS, fragmentShader: FROST_FS, transparent: true, depthTest: false, depthWrite: false,
        premultipliedAlpha: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor }));
      this.frost.frustumCulled = false; this.frost.renderOrder = 901; this.frost.matrixAutoUpdate = false; this.frost.visible = false; this.frost.name = 'react:frost';
      group.add(this.frost);
    }
    // things that shine, sorted by height (for chimes and hums), and the creatures (for their calls)
    const lights = (game.air && game.air.haloSrc) || [];
    this.shine = lights.map((s) => ({ x: s.x, y: s.y, z: s.z })).sort((a, b) => a.y - b.y);
    this.groups = (game.life && game.life.groups || []).map((g, i) => ({ i, name: g.name, y: g.y, c: g.m.geometry.boundingSphere.center, r: g.m.geometry.boundingSphere.radius }));
    if (game.lfx) game.lfx.flare = (s) => this._lightFlare(s);
    const top = level.H; this.topBand = Math.floor(top / BAND_H);
  }

  _push(x, y, z, t, k) {
    const U = RU, i = this.passAt = (this.passAt + 1) % N;
    U.rP.value[i].set(x, y, z, t); U.rV.value[i] = Math.min(1, k) * this.calm;
  }
  _sample(id, p, sp, t, gain) {
    let s = this.track.get(id);
    if (!s) this.track.set(id, s = { y: p.y, t: -1e4 });
    if (sp < 4) { s.y = p.y; return; }
    const gap = Math.min(8, Math.max(2.5, sp * 0.15));
    if (Math.abs(p.y - s.y) < gap && t - s.t < 0.6) return;
    s.y = p.y; s.t = t;
    this._push(p.x, p.y, p.z, t, (0.3 + 0.7 * Math.min(1, sp / 45)) * gain);
  }
  _burst(x, y, z, t) {
    const k = this.kAt = (this.kAt + 1) % 3; RU.rK.value[k].set(x, y, z, t); this.burstUntil = t + 2.5;
  }
  _say(name, g = 1, p, delay = 0) { if (this.sound && !this.game.paused) this.sound.play(name, g, p, delay); }

  // the nearest solid cell within 2.2 blocks across, at the height of the body (null if none): what you skim
  _skim(p) {
    const L = this.level, { W, D, voxels } = L; if (!voxels) return null;
    const WD = W * D, yi = Math.floor(p.y), x0 = Math.floor(p.x), z0 = Math.floor(p.z);
    let best = null, bd = 2.2 * 2.2;
    for (let y = yi - 1; y <= yi + 1; y++) {
      if (y < 1 || y >= L.H) continue;
      for (let z = z0 - 2; z <= z0 + 2; z++) for (let x = x0 - 2; x <= x0 + 2; x++) {
        if (x < 0 || z < 0 || x >= W || z >= D) continue;
        const v = voxels[x + z * W + y * WD]; if (!v || v > 254) continue;
        const dx = Math.max(x - p.x, 0, p.x - x - 1), dz = Math.max(z - p.z, 0, p.z - z - 1), d = dx * dx + dz * dz;
        if (d < bd) { bd = d; best = { x: Math.min(Math.max(p.x, x), x + 1), y: y + 0.5, z: Math.min(Math.max(p.z, z), z + 1), d: Math.sqrt(d) }; }
      }
    }
    return best;
  }

  /** The local player hits the water. */
  land(x, y, z) {
    const sp = this.fallSpeed, k = 0.45 + 0.75 * Math.min(1, sp / 50), t = this.t || 0;
    this._landAt(x, y, z, k, t);
    this._push(x, y, z, t, 1);
    const A = this.game.air; if (A && A.sp && A.sp.pw) A.sp.pw.value = 0.6 + 0.6 * Math.min(1.2, sp / 45);
    this.landT = t; this.landK = k;
    this._say('land_' + this.world, 0.55 + 0.45 * k);
    // grass: petals and seeds (or rain) thrown up where the ring of wind passes; storm: one soft far flash answers
    const lb = this.R.gl.landBurst;
    if (lb) { this.lb = { t0: t, n: 0, x, z, ang: (x * 7.1 + z * 3.3) % 6.2832 }; RU.rKc.value.set(...srgb(lb.colour).toArray(), 0); RU.rKs.value.set(lb.fall, lb.size * 1.6, lb.spread * (QUIET ? 0.5 : 1), 0); }
    if (this.R.gl.flash) { this.flashAt = t + 1.4; this._say('thunder', 0.6, 0, 2.2); }
  }
  _landAt(x, y, z, k, t) { RU.rL.value.set(x, y, z, t); RU.rLk.value.set(k * this.calm, (this.R.landing.speed || 7) * (QUIET ? 0.7 : 1), this.sig, 0); }

  _lightFlare(s) {
    const U = RU, e = U.rE.value, dx = s.x - e.x, dz = s.z - e.z, dy = s.y - e.y, h = Math.hypot(dx, dz);
    let f = e.w * Math.max(0, 1 - h / 9) * (dy < 5 && dy > -16 ? 1 : 0) * 0.6;
    const a = U.rT.value - U.rL.value.w;
    if (a > 0 && a < 4.5 && s.y < 34) { const R = 0.6 + U.rLk.value.y * (1 - Math.exp(-a * 0.5)) / 0.5, fr = (Math.hypot(s.x - U.rL.value.x, s.z - U.rL.value.z) - R) / (0.7 + 0.1 * R); f += Math.exp(-fr * fr * 0.5) * U.rLk.value.x * 1.4 * (1 - a / 4.5); }
    return 1 + f * U.rS.value.w;
  }

  warm() { return [this.burst, this.frost].filter(Boolean); }

  update({ game, t, dt, camera }) {
    const U = RU; this.t = t; U.rT.value = t;
    if (this.off) { U.rE.value.w = 0; U.rV.value.fill(0); U.rL.value.w = U.rF.value.w = U.rB.value.z = -1e4; this.burst.visible = false; if (this.frost) this.frost.visible = false; return; }   // look.mjs: the same frame without reactions
    const falling = game.mode === 'playing' && !game._deathCam && !game.paused, p = game.pos;
    const sp = falling ? Math.max(0, -game.vel.y) : 0, k = Math.min(1, sp / 45);
    if (falling) this.fallSpeed = sp;
    const e = falling ? p : camera.position;                       // the body, not a camera that may be looking from elsewhere
    U.rE.value.set(e.x, e.y + (falling ? 0.7 : 0), e.z, k * this.calm);
    if (game.mode !== this.mode) { if (game.mode === 'deck' || game.mode === 'idle') { this.heard.clear(); this.band = null; } this.mode = game.mode; }
    // passes: mine and my friends'
    if (falling) this._sample('me', p, sp, t, 1);
    for (const r of game.remotes.values()) {
      if (!r.obj.visible) continue;
      if (!r.standing) this._sample(r.id, r.obj.position, -r.vel.y, t, 0.75);
      if (r.mode === 'landed' && r._reactMode === 'playing' && t - (U.rL.value.w) > 4) this._landAt(r.target.x, r.target.y, r.target.z, 0.45, t);   // only a real fall into the pool   // a friend's splash, quieter, silent
      r._reactMode = r.mode;
    }
    // the camera settles a little after a landing (no slow motion, no loss of control)
    const la = t - this.landT; game._landDip = !QUIET && la >= 0 && la < 0.55 ? 0.2 * this.landK * Math.sin(Math.PI * la / 0.55) : 0;
    if (falling && sp > 8) this._near(game, p, sp, t);
    // frost at the edge of the view at high speed, melting away
    if (this.frost) {
      const want = falling ? Math.min(1, Math.max(0, (sp - 36) / 16)) : 0;
      this.frostK += (want - this.frostK) * Math.min(1, dt * (want > this.frostK ? 0.9 : 0.6));
      this.frostU.k.value = this.frostK * (QUIET ? 0.6 : 1); this.frostU.aspect.value = game.renderer.domElement.width / Math.max(1, game.renderer.domElement.height);
      this.frost.visible = this.frostK > 0.01;
    }
    if (this.lb) {
      const L = this.lb, a = t - L.t0, due = [0.12, 0.42, 0.75];
      while (L.n < 3 && a >= due[L.n]) {
        const R = 0.6 + RU.rLk.value.y * (1 - Math.exp(-a * 0.5)) / 0.5 + 0.8, an = L.ang + L.n * 2.4, bx = L.x + Math.cos(an) * R, bz = L.z + Math.sin(an) * R;
        this._burst(bx, (game.ground ? game.ground.heightAt(bx, bz) : 1) + 0.4, bz, t); L.n++;
      }
      if (a > 3.2) { const b = this.R.gl.burst || {}; RU.rKc.value.set(...srgb(b.colour || '#ffffff').toArray(), b.glint || 0); RU.rKs.value.set(b.fall || 0, (b.size || 0.06) * 1.6, 0, 0); this.lb = null; }
    }
    if (this.flashAt && t >= this.flashAt) {
      this.flashAt = 0; const W = this.level.W, D = this.level.D, e = RU.rL.value, far = e.x < W / 2 ? W - 0.5 : 0.5;
      RU.rF.value.set(far, e.y + 34, D * 0.5, t);
    }
    this.burst.visible = t < (this.burstUntil || 0);
  }

  // what is near the falling player: walls and ledges skimmed, lamps and crystals, schools, colour bands
  _near(game, p, sp, t) {
    const C = this.cool, G = this.R.gl, sk = this._skim(p);
    if (sk && sk.d < 1.5) {
      if (t > C.whoosh) { C.whoosh = t + 0.5; this._say('whoosh', 0.4 + 0.5 * Math.min(1, sp / 50)); }
      if (t > C.burst) { C.burst = t + 0.35; this._burst(sk.x, sk.y, sk.z, t); }
    }
    if (sk) {
      if (G.flash && sp > 25 && t > C.flash) {                   // the storm answers a close pass: far below, then thunder
        C.flash = t + 7; const W = this.level.W, D = this.level.D, side = Math.floor(t * 7.3) % 4;
        RU.rF.value.set(side === 0 ? 0.5 : side === 1 ? W - 0.5 : W * (0.3 + 0.4 * ((t * 3.1) % 1)), Math.max(8, p.y - 30), side === 2 ? 0.5 : side === 3 ? D - 0.5 : D * 0.5, t);
        this._say('thunder', 0.8, 0, 0.9);
      }
    }
    // lamps, crystals, windows: a chime on ice, a bell in the cathedral
    if (this.world === 'ice' || this.world === 'cathedral') {
      const S = this.shine; let lo = 0, hi = S.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (S[m].y < p.y - 3) lo = m + 1; else hi = m; }
      for (let i = lo; i < S.length && S[i].y < p.y + 3; i++) {
        const s = S[i]; if (this.heard.has(s) || Math.hypot(s.x - p.x, s.z - p.z) > 6) continue;
        this.heard.add(s);
        if (this.world === 'ice' && t > C.chime) { C.chime = t + 0.3; this._say('chime', 0.8, note(5 + Math.floor((s.x * 7 + s.z * 3) % 5), 1046.5)); }
        if (this.world === 'cathedral' && t > C.hum) { C.hum = t + 4; this._say('hum', 0.8, 98 + 12 * ((s.y | 0) % 3)); }
      }
    }
    // creatures: a school bursts, a flock or colony flutters away, a drake turns and calls once
    for (const g of this.groups) {
      if (this.heard.has(g) || Math.abs(g.y - p.y) > 7 || Math.hypot(g.c.x - p.x, g.c.z - p.z) > g.r - 2) continue;
      this.heard.add(g);
      if (g.name === 'drake') this._say('call', 0.9, 0.9 + 0.2 * ((g.i * 0.37) % 1), 0.15);
      else if ((g.name === 'fish') && t > C.bloop) { C.bloop = t + 1.2; this._say('bloop', 0.8, 0.9 + 0.3 * ((g.i * 0.61) % 1)); }
      else if ((g.name === 'bird' || g.name === 'bat') && t > C.flutter) { C.flutter = t + 1.5; this._say('flutter', 0.8, g.name === 'bat' ? 1.3 : 1); }
    }
    // rainbow: every band you enter lights up and plays its note
    if (G.bands) {
      const b = Math.floor(p.y / BAND_H);
      if (this.band !== null && b !== this.band && b >= 0) {
        const c = BAND_COLOURS[((b % BAND_COLOURS.length) + BAND_COLOURS.length) % BAND_COLOURS.length];
        RU.rB.value.set(b * BAND_H, (b + 1) * BAND_H, t, 1); RU.rBc.value.copy(srgb(c));
        if (this.burstBand) RU.rKc.value.set(...srgb(c).toArray(), RU.rKc.value.w);
        this._say('note', 0.8, note(TUNE[(this.topBand - b) % TUNE.length]));
      }
      this.band = b;
    }
  }

  dispose() { if (this.game.lfx && this.game.lfx.flare) this.game.lfx.flare = null; this.game._landDip = 0; }
}
