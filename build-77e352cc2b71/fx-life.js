// HEADFIRST life (docs/DEPTH.md section 36, "Life"): creatures that belong to each world. Fish, rays and jellyfish in the
// reefs, birds in the sky, bats in the mines, moths in the ice, butterflies and ribbon eels in the rainbow stages.
// A stage may have its own list (STAGE, by level id) instead of the one of its air: drakes (small winged dragons, the
// hero creature, laid along their loop like an eel and beating or gliding slowly) in blast-shift and rimeglass-rift,
// fireflies (soft blinking points that wander) in the mines, the frost and over the storm fields.
// Pure decoration: nothing here is read by physics, and it must never be taken for something that kills. So
//   - a group flies a closed loop that was tested to be free of blocks, models and every place a mover can reach;
//   - it parts in front of a falling player, and steps aside for one who walks;
//   - the big ones keep to the open hall at the bottom; nothing wears the red and yellow of hazards or the gold of keys.
// Everything moves in the vertex shader from the level clock, so friends in one room see the same school. One draw per
// group, and only the groups near the player are drawn.
// The loop, the swimming of a fish and the flap of a manta are adapted from Shader Skills worlds/dive (gokayfem, MIT).
import * as THREE from 'three';
import { Q } from './quality.js';
import { lifeShape } from './life-mesh.js';
import { moverReach } from './movers.js';
import { depthStyle } from './depth-style.js';
import { safeColor } from './build-util.js';
import { KIND, STAGE, lifeRows } from './life-table.js';
import { RU, REACT_HEAD, REACT_LIFE } from './fx-react.js';

const TAU = Math.PI * 2;
const QUIET = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// the tables of which creatures live where are data only, in src/life-table.js
// A drake's wing tips reach 0.62 of its length from the spine, and it keeps this much more room for making way
const DRAKE_REACH = 0.62, DRAKE_SLACK = 1.4;
// how many members each detail level keeps
const SHARE = { high: 1, mid: 0.7, low: 0.4 };

// ---------------------------------------------------------------- shaders
const MOVE = [
  // fish: the body swings from side to side, more towards the tail (Shader Skills worlds/dive shaders.js, vsFish)
  'float bt = t * (5.0 + 3.0 * h2) + h1 * 50.0; l.x += sin(bt + l.z * 5.0) * 0.2 * (0.28 - l.z) * 0.8; n.z += cos(bt + l.z * 5.0) * 0.25 * n.x;',
  // manta: a slow wave runs out along the wings (vsManta)
  'float fp = t * 1.25 + h1 * 5.0 - au * 1.2; l.y += 0.36 * pow(au, 1.6) * sin(fp) - 0.1 * sin(t * 1.25 + h1 * 5.0); float sl = (0.576 * pow(au, 0.6) * sin(fp) - 0.43 * pow(au, 1.6) * cos(fp)) * sign(l.x); if (aM.x < 1.5) { n = vec3(n.x - sl * n.y, n.y + sl * n.x, n.z); } else l.x += sin(t * 0.8 + l.z * 2.0) * 0.12 * ramp(-0.5, -1.9, l.z);',
  // jellyfish: the bell closes with a push and opens slowly, the threads trail behind
  'float q = fract(t * (0.34 + 0.12 * h2) + h1), pu = q < 0.3 ? ramp(0.0, 0.3, q) : 1.0 - ramp(0.3, 1.0, q); float rim = aM.x < 1.0 ? ramp(0.5, -0.1, l.z) : 1.0; l.xy *= 1.0 - 0.3 * pu * rim; l.z += 0.1 * pu; if (aM.x > 1.5) { float f = aM.z; l.xy += vec2(sin(t * 1.3 + f * 4.0 + h1 * 30.0), cos(t * 1.1 + f * 3.6 + h1 * 17.0)) * 0.16 * f * (1.0 + pu); }',
  // birds flap in bouts and glide between them; bats never rest
  'float rest = ramp(-0.25, 0.35, sin(t * 0.7 + h1 * 40.0)); float fp = t * (9.0 + 3.0 * h2) + h1 * 60.0; WING(mix(0.06, 0.5, rest), 0.12)',
  'float fp = t * (13.0 + 4.0 * h2) + h1 * 60.0; WING(0.62, 0.05)',
  // butterflies clap their wings together above the back
  'float fp = t * (8.0 + 5.0 * h2) + h1 * 60.0, fl = 0.62 + 0.78 * sin(fp) + 0.12 * aM.w; if (aM.x > 0.5) { float r = abs(l.x), s = sign(l.x); l.x = s * r * cos(fl); l.y += r * sin(fl); n = vec3(-s * sin(fl), cos(fl), 0.0); } l.y += 0.18 * sin(fp - 1.2);',
  // eel: the spine lies along the loop (see main); a wave runs down it and grows towards the tail
  '',
  // drake: bouts of slow, deep beats between long glides. The beat runs out along the wing, the hand folds a little on the
  // way up, and the body dips as the wings rise. fold (1 = wings drawn in) is worked out in main when someone comes close.
  `float beat = ramp(-0.3, 0.35, sin(t * 0.37 + h1 * 40.0)), fp = t * BEAT + h1 * 60.0;
   if (aM.x > 0.5 && aM.x < 1.5) {
     float r = abs(l.x), s = sign(l.x), sp = clamp(r / 0.6, 0.0, 1.0), ph = fp - sp * 1.3, y0 = l.y, nx = n.x * s;
     float ang = mix(mix(0.07 + 0.05 * sin(t * 0.8 + h1 * 9.0), 0.1 + 0.62 * sin(ph), beat) * (0.3 + 0.7 * sp), 0.55 * sp, fold);
     r *= (1.0 - 0.14 * beat * sp * sp * max(0.0, cos(ph))) * (1.0 - 0.5 * fold * sp);
     float ca = cos(ang), sa = sin(ang);
     l.x = s * (r * ca - y0 * sa); l.y = r * sa + y0 * ca; l.z += (0.035 * beat * cos(ph) + 0.12 * fold) * sp;
     n = vec3(s * (nx * ca - n.y * sa), nx * sa + n.y * ca, n.z);
   }
   l.y -= 0.022 * beat * (1.0 - fold) * sin(fp + 0.7); if (l.z > -0.12) l.y += 0.012 * sin(t * 0.7 + h1 * 20.0) * ramp(-0.12, 0.0, l.z);`,
  // firefly: a square that faces the eye (see main)
  '',
].map((s) => s.replace(/WING\((.+), ([\d.]+)\)/, 'float am = $1; if (aM.x > 0.5 && aM.x < 1.5) { float w = sin(fp - au * 1.3); l.y += am * pow(au, 1.25) * w + $2 * au; l.x *= 1.0 - 0.22 * abs(w) * am * 2.0 * au; float sl = am * 1.25 * pow(au, 0.25) * w * sign(l.x); n = vec3(-sl, 1.0, 0.0); } else l.y -= am * 0.12 * sin(fp);'));

// smoothstep that may also run downwards (GLSL leaves that undefined)
const RAMP = 'float ramp(float a, float b, float x){ x = clamp((x - a) / (b - a), 0.0, 1.0); return x * x * (3.0 - 2.0 * x); }';

const VS = /* glsl */`
  ${RAMP}
  attribute vec4 aM;
  attribute vec4 aP;      // the loop: centre, x radius
  attribute vec4 aQ;      // z radius, rise and fall, angular speed, start angle
  attribute vec4 aO;      // this one's place in the group: sideways, up, behind (radians), size
  attribute vec4 aC;      // colour, random number
  uniform float t; uniform vec3 eye; uniform float ahead; uniform vec2 shaft; uniform float fall;
  ${REACT_HEAD}${REACT_LIFE}
  varying vec3 vN; varying vec3 vW; varying vec3 vL; varying vec4 vM; varying vec3 vC; varying float vS; varying float vA;
  #include <fog_pars_vertex>
  vec3 loopAt(float a){ return aP.xyz + vec3(aP.w * cos(a), aQ.y * sin(2.0 * a + aC.w * 0.8), aQ.x * sin(a)); }
  void main(){
    float h1 = aC.w, h2 = fract(aC.w * 7.31), dir = sign(aQ.z), ta = t * aQ.z + aQ.w - aO.z * dir;
    vec3 l = position, n = normal; float au = abs(l.x);
    #if KIND == 7
      // a drake rides its spine along the loop like the eel; the wings ride on the shoulders. When a player comes close it
      // draws its wings in, which frees room to make way (it never leaves the room its loop was tested for)
      float back = aM.x > 0.5 && aM.x < 1.5 ? -0.3 : position.z, a = ta + back * aO.w * dir / max(aP.w, aQ.x);
      // (only for someone falling at it from above: a camera that just looks at it from close by sees it fly on)
      vec3 d7 = loopAt(a) - eye; float s7 = length(d7.xz);
      float way7 = fall * ramp(ahead, ahead * 0.25, -d7.y) * step(-0.5, -d7.y) * (1.0 - ramp(0.5 + 0.62 * aO.w, 2.0 + aO.w, s7));
      float fold = ramp(0.05, 0.6, way7);
    #endif
    $MOVE
    #if KIND == 7
      l.z -= back;
    #else
      float back = KIND == 6 ? l.z : 0.0, a = ta;
    #endif
    #if KIND == 6
      a += back * aO.w * dir / max(aP.w, aQ.x); l.z = 0.0;
    #endif
    vec3 P = loopAt(a), T = (loopAt(a + 0.02 * dir) - P); T = normalize(T + vec3(1e-5, 0.0, 0.0));
    #if KIND == 2
      T = normalize(vec3(0.16 * sin(t * 0.3 + h1 * 20.0), 1.0, 0.16 * cos(t * 0.27 + h1 * 31.0)));      // jellyfish hang upright
      vec3 S = normalize(cross(vec3(0.0, 0.0, 1.0), T)), U = cross(T, S);
      vec3 w = P + vec3(aO.x, aO.y + 0.5 * sin(t * 0.5 + h1 * 40.0), aO.x * sin(h1 * 50.0));
    #else
      vec3 S = normalize(cross(vec3(0.0, 1.0, 0.0), T)), U = cross(T, S);
      #if KIND == 7
        vec3 w = P + vec3(0.0, 0.15 * sin(t * 0.5 + h1 * 31.0), 0.0);
        float tl = ramp(-0.32, -1.0, back);                                     // the tail swings and the body rolls with the beat
        w += (S * sin(back * 6.0 + t * 1.3 + h1 * 30.0) * 0.07 + U * 0.04 * sin(back * 5.0 - t * 1.7 + h1 * 11.0)) * aO.w * tl;
      #elif KIND == 8
        // fireflies wander about a slowly drifting cloud
        vec3 w = P + S * aO.x + vec3(0.0, aO.y, 0.0) + vec3(sin(t * 0.31 + h1 * 71.0) + 0.5 * sin(t * 0.73 + h1 * 13.0), 0.6 * sin(t * 0.42 + h1 * 37.0), cos(t * 0.27 + h1 * 53.0) + 0.5 * cos(t * 0.67 + h1 * 29.0)) * 0.85;
      #else
        vec3 w = P + S * (aO.x + 0.3 * sin(t * 0.6 + h1 * 40.0)) + vec3(0.0, aO.y + 0.25 * cos(t * 0.5 + h1 * 31.0), 0.0);
      #endif
      #if KIND == 5
        w += vec3(sin(t * 1.7 + h1 * 70.0), 0.7 * sin(t * 2.3 + h1 * 50.0), cos(t * 1.4 + h1 * 90.0)) * 0.45;   // they tumble
        float y = 0.8 * sin(t * 1.1 + h1 * 60.0), cy = cos(y), sy = sin(y); vec3 T2 = T * cy + S * sy; S = S * cy - T * sy; T = T2;
      #endif
      #if KIND == 6
        float wave = sin(back * 9.0 + t * 3.2 + h1 * 30.0); w += (S * wave + U * 0.35 * cos(back * 6.0 + t * 2.1)) * (0.12 - back * 0.38);
      #endif
      float bk = KIND == 3 || KIND == 4 || KIND == 1 || KIND == 7 ? 0.3 * dir : 0.0, cb = cos(bk), sb = sin(bk); vec3 S2 = S * cb + U * sb; U = U * cb - S * sb; S = S2;
    #endif
    // make way: the group parts in front of whoever falls towards it, and steps aside for whoever walks up to it
    #if KIND == 7
      vec3 d = d7; float side = s7;                                              // the whole ring moves as one
    #else
      vec3 d = w - eye; float side = length(d.xz);
    #endif
    float way = ramp(ahead, ahead * 0.25, -d.y) * step(-0.5, -d.y) + ramp(3.0, 0.5, abs(d.y)) * step(-d.y, -0.5);
    vec2 out2 = side > 0.05 ? d.xz / side : vec2(cos(h1 * 99.0), sin(h1 * 99.0));
    float body = KIND == 1 ? 2.6 : KIND == 6 ? 1.2 : KIND == 7 ? aO.w : 0.0;
    float push = (3.6 + body) * min(1.0, way) * (1.0 - ramp(1.0, 6.0 + body, side));
    #if KIND == 7
      push = (aO.y + 0.3 * aO.w * fold) * way7;                                // never further than its loop has room for
    #endif
    w.xz += out2 * push;
    #if KIND != 7
      w += r_life(w, h1, way, side, out2, fall);                           // the world noticing you (fx-react.js)
    #endif
    w.xz = clamp(w.xz, vec2(0.5), shaft - 0.5);
    float size = KIND == 6 ? 0.42 * aO.w / 4.0 : aO.w;
    #if KIND == 7
      // a drake notices you: its neck and head turn to follow whoever comes close (the film camera is too far: d7)
      if (aM.x < 0.5 || aM.x > 1.5) { float hd = ramp(-0.32, -0.12, position.z);
        if (hd > 0.0) { vec3 e7 = -d7; float look = ramp(24.0, 9.0, length(e7)) * hd, L7 = (position.z + 0.32) * aO.w, fx = dot(e7, S), fz = dot(e7, T);
          float yaw = clamp(atan(fx, max(fz, 0.5)), -1.0, 1.0) * look, pit = clamp(atan(dot(e7, U), length(vec2(fx, fz))), -0.5, 0.5) * look;
          w += (S * sin(yaw) + T * (cos(yaw) - 1.0) + U * sin(pit)) * L7; } }
    #endif
    #if KIND == 8
      w += (vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]) * l.x + vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]) * l.y) * size;
    #else
      w += (S * l.x + U * l.y + T * l.z) * size;
    #endif
    vN = normalize(S * n.x + U * n.y + T * n.z); vW = w; vL = position; vM = aM; vC = aC.rgb; vS = h1;
    vA = KIND == 7 ? ramp(0.35, 0.8, distance(w, eye)) : ramp(1.1, 2.2, distance(w, eye));   // never a wing across the lens (a drake may be filmed close)
    vec4 mvPosition = viewMatrix * vec4(w, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;

// colour by species: c is the creature's colour, k its belly colour. Bold shapes and drawn outlines, like the paintings.
const LOOK = [
  `float up = ramp(-0.07, 0.07, vL.y); col = mix(mix(k, c, 0.4), c, up); float band = ramp(0.03, 0.0, abs(vL.y - 0.015)); col = mix(col, vec3(1.0), band * 0.3 * step(vM.x, 0.5));
   float sc = sin(vL.z * 46.0 + sin(vL.y * 60.0) * 1.4); col *= 1.0 - 0.12 * ramp(0.2, 0.9, sc) * step(vM.x, 0.5); if (vM.x > 0.5) { col = mix(c, c * 0.55, 0.5 + 0.5 * sin(vL.y * 60.0 - vL.z * 30.0)); }
   float e = length(vec2(vL.z - 0.35, vL.y - 0.035)); if (vM.x < 0.5) { col = mix(vec3(0.02), mix(vec3(1.0), col, ramp(0.03, 0.04, e)), ramp(0.013, 0.02, e)); }`,
  `float top = ramp(-0.2, 0.25, n.y), au = abs(vL.x); vec3 back = mix(c, c * 0.6, ramp(0.2, 0.9, au)); float sp = ramp(0.42, 0.5, sin(vL.x * 17.0) * sin(vL.z * 19.0 + 1.0)); back = mix(back, k, sp * 0.75 * ramp(0.1, 0.25, au));
   back = mix(back, k, ramp(0.25, 0.0, abs(au - 0.26) * 3.5 + abs(vL.z - 0.12) * 5.0) * 0.8); vec3 belly = k * 0.92; float gill = ramp(0.25, 0.0, abs(au - 0.13) * 8.0) * ramp(0.04, 0.12, vL.z) * ramp(0.34, 0.26, vL.z) * ramp(0.2, 0.8, sin(vL.z * 110.0)); belly *= 1.0 - 0.6 * gill; col = mix(belly, back, top); lit = sp * top;`,
  `float ray = 0.5 + 0.5 * cos(vM.w * 6.2832 * 12.0); float core = 1.0 - vM.z; col = mix(c, c * c * 0.7, 0.55 * ray * (1.0 - vM.y)); col = mix(col, mix(c, k, 0.65), vM.x > 0.5 ? 0.25 : max(vM.y, 0.7 * pow(core, 3.0))); lit = vM.x > 0.5 ? 0.3 : 0.15 + 0.4 * vM.y + 0.3 * core; a = vM.x > 0.5 ? 0.6 * (1.0 - vM.z * 0.8) : 0.42 + 0.2 * ray + 0.3 * vM.y;`,
  `float top = ramp(-0.3, 0.3, n.y); col = mix(k, c, vM.x > 0.5 ? 0.35 + 0.65 * top : ramp(-0.03, 0.05, vL.y)); if (vM.x > 0.5) { float f = vM.x < 1.5 ? sin(vM.z * 44.0 + vM.w * 4.0) : sin(vL.x * 70.0); col *= 1.0 - 0.28 * ramp(0.5, 1.0, f) * ramp(0.25, 0.6, vM.w); col = mix(col, c * 0.45, ramp(0.72, 0.95, vM.z) * step(vM.x, 1.5) * 0.8); }
   if (vM.x < 0.5) { float e = length(vec2(vL.z - 0.37, vL.y - 0.028)); col = mix(vec3(0.03), col, ramp(0.012, 0.02, e)); col = mix(col, vec3(0.95, 0.55, 0.3), ramp(0.42, 0.44, vL.z)); }`,
  `col = vM.x > 0.5 ? mix(c, k, 0.25 + 0.35 * (1.0 - vM.w)) : c; if (vM.x > 0.5) { float bone = abs(fract(vM.z * 3.1 + 0.15) - 0.5); col = mix(c * 0.4, col, ramp(0.02, 0.1, bone)); col *= 0.8 + 0.3 * sin(vM.w * 3.1); } else { float e = length(vec2(vL.z - 0.28, vL.y - 0.05)); col = mix(vec3(1.0, 0.9, 0.7), col, ramp(0.012, 0.022, e)); }`,
  `if (vM.x > 0.5) { float r = vM.z; vec2 q = vec2(abs(vL.x), vL.z); float an = atan(q.y, q.x); col = mix(k, c, ramp(0.1, 0.55, r)); col *= 1.0 - 0.75 * ramp(0.86, 1.0, sin(an * 15.0)) * ramp(0.1, 0.3, r); float eyeS = length(q - (vM.w > 0.5 ? vec2(0.5, -0.4) : vec2(0.68, 0.42))); col = mix(mix(vec3(0.05, 0.03, 0.12), k, ramp(0.1, 0.07, abs(eyeS - 0.0))), col, ramp(0.1, 0.13, eyeS)); col = mix(col, c * 0.2, ramp(0.8, 0.9, r)); float dt = ramp(0.75, 0.9, sin(an * 26.0)) * ramp(0.035, 0.0, abs(r - 0.9)); col = mix(col, k, dt); lit = 0.4 * (1.0 - ramp(0.75, 0.9, r)); } else col = c * 0.25;`,
  `float st = sin(vM.z * 64.0); col = vM.x > 0.5 ? mix(k, c, 0.35 + 0.4 * sin(vM.z * 120.0)) : mix(c, c * 0.45, ramp(0.1, 0.5, st) * ramp(0.2, 0.5, vM.w)); col = mix(col, k, ramp(0.35, 0.1, vM.w) * step(vM.x, 0.5)); lit = vM.x > 0.5 ? 0.5 : 0.15; if (vM.x < 0.5 && vM.z < 0.06) { float e = length(vec2((vM.z - 0.028) * 26.0, (vM.w - 0.66) * 3.0)); col = mix(vec3(0.02), mix(vec3(1.0), col, ramp(0.4, 0.5, e)), ramp(0.2, 0.28, e)); }`,
  // drake: c the hide, k the skin of the wings and the fire inside. Overlapping scales in rows, plates under the belly,
  // lit eyes with a slit, a glow in the mouth and the nostrils, horns of bone, and warm light through the wings between the
  // finger bones (brightest where the skin is thinnest, at the trailing edge)
  `vec3 eyeC = mix(k * 1.6, vec3(1.0, 0.9, 0.6), 0.3); float zz = -vL.z, eyeL = 2.6;
   #ifdef FROST
     eyeC = vec3(0.32, 0.82, 1.1); eyeL = 1.7;
   #endif
   if (vM.x < 0.5) {
     float rw = vM.w, bel = ramp(0.2, 0.08, min(rw, 1.0 - rw));
     vec2 q = vec2(zz * 52.0, rw * 18.0); q.y += 0.5 * floor(q.x); vec2 f = fract(q) - vec2(0.3, 0.5); float sc = length(f * vec2(1.0, 1.25));
     float pale = dot(c, vec3(0.3, 0.59, 0.11));
     col = c * (0.86 + mix(0.36, 0.14, pale) * ramp(0.55, 0.1, sc)); col = mix(col, c * mix(0.42, 0.8, pale), ramp(0.4, 0.56, sc));
     col = mix(col, c * 0.6, ramp(0.06, 0.0, abs(rw - 0.5)) * step(0.11, zz));
     float pl = fract(zz * 70.0);
     #ifdef FROST
       vec3 bc = vec3(0.8, 0.86, 0.92) * 
     #else
       vec3 bc = mix(c, k, 0.22) * 
     #endif
       (0.85 + 0.22 * ramp(0.0, 0.25, pl)) * (1.0 - 0.5 * ramp(0.82, 1.0, pl));
     col = mix(col, bc, bel); lit = 0.05 + 0.35 * ramp(-0.1, -0.9, n.y) * bel;
     #ifdef FROST
       col = mix(col, mix(col, bc, 0.6), ramp(0.3, 0.12, min(rw, 1.0 - rw)) * (1.0 - bel));      // pale flanks down to the belly
       vec3 fc = floor(vL * 700.0); float fh = fract(sin(dot(fc, vec3(12.99, 78.23, 37.72))) * 43758.55);
       float fr = step(0.965, fh) * ramp(0.1, 0.01, abs(rw - 0.5)) * (0.4 + 0.6 * pow(0.5 + 0.5 * sin(t * 3.0 + fh * 60.0), 3.0));
       col = mix(col, vec3(0.85, 0.96, 1.0), fr); lit += 1.6 * fr;                              // frost glints on the ridge
     #endif
     if (zz < 0.13) {
       vec3 e3 = vec3(abs(vL.x) - 0.029, vL.y - 0.0487, vL.z + 0.063); float ed = length(e3) / 0.0105;
       col = mix(col, c * 0.35, ramp(1.6, 1.0, ed) * step(0.0, e3.y + 0.004));                // the brow over the eye
       col = mix(col, c * 0.15, ramp(1.25, 1.0, ed));
       float eye = ramp(1.0, 0.85, ed), slit = ramp(0.0022, 0.0012, abs(e3.z)) * ramp(0.9, 0.6, ed);
       col = mix(col, mix(eyeC, vec3(0.02, 0.03, 0.08), slit), eye); lit = mix(lit, eyeL * (1.0 - slit), eye);
       float no = ramp(0.004, 0.0024, length(vec3(abs(vL.x) - 0.0085, vL.y - 0.0303, vL.z + 0.01)));
       float mo = 0.7 * ramp(0.018, 0.0, abs(min(rw, 1.0 - rw) - 0.21)) * ramp(0.006, 0.02, zz) * ramp(0.095, 0.08, zz);
       #ifdef FROST
         mo *= 0.35;
       #endif
       col = mix(col, k * 1.3, max(no, mo) * 0.9); lit = max(lit, 1.4 * max(no, mo));
     }
   } else if (vM.x > 1.5) {
     vec3 bone = mix(vec3(0.74, 0.69, 0.6), c, 0.35);
     if (zz > 0.9 && abs(vL.y) < 0.004) { col = mix(c * 0.9, k, 0.55 * vM.z); lit = 0.3 + 0.5 * vM.z; col *= 1.0 - 0.35 * ramp(0.6, 0.75, vM.y); }   // the spade
     else if (abs(vL.x) < 0.001) {
       col = mix(c * 0.7, mix(c, k, 0.55), vM.z); lit = 0.35 * vM.z;
       #ifdef FROST
         col = mix(c * 0.8, vec3(0.78, 0.92, 1.0), vM.z); lit = 0.6 * vM.z;                       // rimed spines
       #endif
     }                                                // spines
     else { col = mix(c * 0.85, bone, ramp(0.1, 0.9, vM.z)); lit = 0.05; }                                                                        // horns and claws
   } else if (vM.w < -0.5) {
     col = c * 1.25 + 0.025; lit = 0.06;
     #ifdef FROST
       col = c * 0.5; lit = 0.02;
     #endif
   }                                                                                   // the bones in the wing
   else {
     float g = fract(vM.w), between = sin(3.14159 * g), thin = between * (0.45 + 0.55 * vM.z);
     float vein = ramp(0.7, 1.0, sin(g * 3.14159 * 5.0 + vM.z * 3.0)) * 0.14 * (1.0 - vM.z);
     float glw = thin * thin; col = mix(c * 0.62, k * 0.95, 0.06 + 0.8 * glw) * (1.0 - vein); col *= 1.0 - 0.45 * ramp(0.5, 0.75, vM.y);
     lit = 0.04 + 2.1 * glw;
     #ifdef FROST
       col = mix(k * 0.34, vec3(0.45, 0.76, 0.95), 0.04 + 0.34 * ramp(0.3, 1.0, vM.z) + 0.3 * glw) * (1.0 - vein);   // glacier blue, lighter to the free edge
       col *= 1.0 - 0.4 * ramp(0.5, 0.75, vM.y); lit = 0.04 + 1.0 * glw;
     #endif
   }`,
  '',
];
const FS = /* glsl */`
  ${RAMP}
  uniform float t; uniform vec3 eye; uniform vec3 belly; uniform vec3 sunC; uniform vec3 airC; uniform float shine; uniform vec2 glowR; uniform float dark;
  varying vec3 vN; varying vec3 vW; varying vec3 vL; varying vec4 vM; varying vec3 vC; varying float vS; varying float vA;
  #include <common>
  #include <fog_pars_fragment>
  void main(){
    float keep = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));   // interleavedGradientNoise, shader-skills noise.glsl
    if (vA < keep) discard;
    #if KIND == 8
      // a firefly: a hot core in a soft halo that flashes now and then (it only breathes with reduced motion)
      float r2 = dot(vL.xy, vL.xy); if (r2 > 1.0) discard;
      float bp = t * (0.45 + 0.4 * fract(vS * 13.7)) + vS * 40.0;
      #ifdef CALM
        float on = 0.55 + 0.25 * sin(bp * 2.0);
      #else
        float on = 0.1 + 0.9 * pow(max(0.0, sin(bp * 6.2832)), 6.0) + 0.12 * ramp(0.2, 1.0, sin(bp * 2.1 + 1.0));
      #endif
      vec3 glo = (belly * exp(-r2 * 46.0) * 1.1 + vC * (exp(-r2 * 4.0) - 0.018) * 0.95) * on;
      gl_FragColor = vec4(glo * (1.0 - ramp(glowR.x, glowR.y, vFogDepth)), 1.0);
      return;
    #endif
    vec3 V = eye - vW; float r = length(V); V /= max(r, 1e-3);
    vec3 n = normalize(vN); if (vM.x > 0.5 && dot(n, V) < 0.0) n = -n;
    vec3 c = vC, k = belly, col = c; float lit = 0.3, a = 1.0;
    $LOOK
    float nv = max(dot(n, V), 0.0), lamp = 1.0 / (1.0 + r * r * 0.006), sky = 0.5 + 0.5 * n.y;
    vec3 L = mix(airC, sunC, sky) * (0.62 + 0.38 * sky) + lamp * 0.35 * nv;
    L = max(L, vec3(0.16));
    float rim = pow(1.0 - nv, 3.0);
    vec3 glow = col * shine * (0.35 + lit);
    vec3 o = col * L + glow + rim * mix(sunC, c, 0.5) * 0.3;
    #if KIND != 2
      o *= mix(1.0, 0.22, ramp(0.72, 1.0, vM.y));                   // the drawn outline
      $BODYINK
    #else
      o = col * (0.5 + 0.35 * L) + glow * 0.45 + c * rim * 0.45; a = min(1.0, a + rim * 0.45);
    #endif
    gl_FragColor = vec4(min(o, vec3(1.0)), a);
    #if KIND == 2
      float f = ramp(glowR.x, glowR.y, vFogDepth); gl_FragColor.a *= 1.0 - f;       // light in the water, seen as far as other glowing things
    #else
      vec3 own = gl_FragColor.rgb;
      #include <fog_fragment>
      float f = ramp(glowR.x, glowR.y, vFogDepth); gl_FragColor.rgb += own * shine * 0.6 * dark * max(0.0, fogFactor - f);
    #endif
  }`;

// ---------------------------------------------------------------- where they can fly
/**
 * Tells whether a box around (x, y, z) with half size r touches nothing: no block, no model, no place a mover ever reaches.
 * With rv it is an egg instead (r across, rv up and down), measured to the nearest point of every block and model.
 */
function openSpace(game, level) {
  const { W, H, D, voxels } = level, WD = W * D, B = 8, boxes = new Map(), movers = [];
  for (const b of (game.models && game.models.boxes) || []) for (let k = Math.floor(b[1] / B); k <= Math.floor(b[4] / B); k++) { if (!boxes.has(k)) boxes.set(k, []); boxes.get(k).push(b); }
  for (const m of Array.isArray(level.movers) ? level.movers : []) if (m) movers.push(moverReach(m));
  const gap = (v, a, b) => (v < a ? a - v : v > b ? v - b : 0);
  return (x, y, z, r, rv = 0) => {
    const ry = rv || r, egg = (dx, dy, dz) => !rv || (dx * dx + dz * dz) / (r * r) + (dy * dy) / (ry * ry) < 1;
    if (x < r + 0.4 || z < r + 0.4 || x > W - r - 0.4 || z > D - r - 0.4 || y < ry + 1 || y > H - ry) return false;
    const x1 = Math.floor(x + r), y1 = Math.floor(y + ry), z1 = Math.floor(z + r);
    for (let Y = Math.floor(y - ry); Y <= y1; Y++) for (let Z = Math.floor(z - r); Z <= z1; Z++) for (let X = Math.floor(x - r); X <= x1; X++) if (voxels[X + Z * W + Y * WD] && egg(gap(x, X, X + 1), gap(y, Y, Y + 1), gap(z, Z, Z + 1))) return false;
    for (let k = Math.floor((y - ry) / B); k <= Math.floor((y + ry) / B); k++) for (const b of boxes.get(k) || []) if (x + r > b[0] && x - r < b[3] && y + ry > b[1] && y - ry < b[4] && z + r > b[2] && z - r < b[5] && egg(gap(x, b[0], b[3]), gap(y, b[1], b[4]), gap(z, b[2], b[5]))) return false;
    for (const m of movers) if (y + ry > m.y0 && y - ry < m.y1 && m.minDist(x, z) < r) return false;
    return true;
  };
}

export class Life {
  constructor(game, level) {
    this.game = game; this.level = level; this.groups = [];
    const th = level.theme || {}, group = game.levelGroup, air = game.air, own = !!STAGE[level.id], rows = lifeRows(level.id, air && air.air);
    if (!rows || (th.life === false)) return;
    let seed = 977 + level.H * 31 + level.W;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const free = openSpace(game, level), taken = [], t0 = performance.now();
    const srgb = (c) => { const o = {}; c.getRGB(o, THREE.SRGBColorSpace); return new THREE.Vector3(o.r, o.g, o.b); };
    const sun = srgb(safeColor(th.sun, '#ffffff')), amb = srgb(safeColor(th.ambient, '#8899bb')), accent = depthStyle(level, 'wall').glow, dark = game._vis ? 1 : 0;
    const shared = {
      t: { value: 0 }, eye: { value: new THREE.Vector3() }, ahead: { value: 6 }, fall: { value: 0 }, shaft: { value: new THREE.Vector2(level.W, level.D) }, dark: { value: dark },
      glowR: air ? air.u.glowR : { value: new THREE.Vector2(30, 160) },
      sunC: { value: sun.clone().lerp(new THREE.Vector3(1, 1, 1), 0.35).multiplyScalar(dark ? 0.75 : 1) }, airC: { value: amb.clone().lerp(new THREE.Vector3(1, 1, 1), 0.15).multiplyScalar(dark ? 0.6 : 0.95) },
    };
    this.u = shared;
    const floorTop = (x, z) => (game.ground ? game.ground.heightAt(x, z) : 1);
    const span = level.H - 34 - 34;                                              // clear of the title's name above, of the hall below
    rows.forEach(([name, where, groups, count, size, spread, speed, cols, belly, shine, look], ri) => {
      let mat = null;
      const palette = cols.map((c) => safeColor(c)), tint = !own && (th.remix || (th.wallAnim && th.wallAnim.color));
      if (tint) for (const c of palette) c.lerp(accent, 0.3);                    // a remix stage has its own accent: its creatures take some of it
      // the room a loop must have all round its middle line
      const room = name === 'manta' ? 2.6 : name === 'eel' ? 1.3 : name === 'drake' ? DRAKE_REACH * size + DRAKE_SLACK : name === 'firefly' ? spread + 1.4 : spread;
      for (let g = 0; g < groups; g++) {
        const y0 = where === 'top' ? level.H - 40 : where === 'shaft' ? 34 + (span * (g + 0.15 + 0.7 * rnd()) + span * ((ri * 0.37) % 1)) / groups % span : where === 'hall' ? 8 + 12 * rnd() : 3.4;
        let path = null, len = size;
        if (name === 'drake') for (const f of [1, 0.88, 0.76]) { len = size * f; if ((path = this._drakeLoop(free, floorTop, rnd, y0, where, len, taken))) break; }
        else path = this._loop(free, floorTop, rnd, y0, where, room, name === 'jelly', taken);
        if (!path) continue;
        mat ||= this._material(name, srgb(safeColor(belly)), shine, shared, look);
        const m = this._group(name, path, mat, { count: QUIET ? Math.ceil(count / 2) : count, size: len, spread: Math.min(spread, path.r), speed, palette, rnd, srgb });
        group.add(m); taken.push(path);
        this.groups.push({ m, y: path.y, n: m.geometry.instanceCount, name, L: name === 'drake' ? len : undefined });
      }
    });
    this.stats = { groups: this.groups.length, ms: +(performance.now() - t0).toFixed(1) };
    this._tune = () => { for (const g of this.groups) g.m.geometry.instanceCount = Math.max(1, Math.round(g.n * (SHARE[Q.tier] ?? 1))); };
    Q.onChange.add(this._tune); this._tune();
  }

  // A closed loop that stays in the open: try some at random near this height, largest first, then narrower ones.
  _loop(free, land, rnd, y0, where, spread, still, taken) {
    const { W, D } = this.level, shaft = where === 'shaft' || where === 'top';
    for (const r of [spread + 0.7, spread * 0.75 + 0.5, spread * 0.5 + 0.4]) for (let k = 0; k < 90; k++) {
      const f = 1 - k / 115, big = Math.max(2, Math.min(W, D) / 2 - r - 0.8);
      const rx = still ? 0.6 + rnd() : Math.max(1.8, big * f * (0.55 + 0.45 * rnd())), rz = still ? 0.6 + rnd() : Math.max(1.8, big * f * (0.55 + 0.45 * rnd()));
      const cx = rx + r + 0.5 + rnd() * Math.max(0, W - 2 * (rx + r + 0.5)), cz = rz + r + 0.5 + rnd() * Math.max(0, D - 2 * (rz + r + 0.5));
      let y = shaft ? y0 + (rnd() - 0.5) * (where === 'top' ? 6 : 22) : where === 'hall' ? y0 + (rnd() - 0.5) * 6 : 0;
      const N = still ? 5 : 26, pts = [];
      for (let i = 0; i < N; i++) { const a = (i / N) * TAU; pts.push([cx + Math.cos(a) * rx, cz + Math.sin(a) * rz]); }
      if (!shaft) y = Math.max(y, Math.max(...pts.map(([x, z]) => land(x, z))) + r + (where === 'low' ? 0.5 + k / 18 : 2));            // low ones rise a little with every failed try, over the tree tops
      if (y > this.level.H - 30 || (!shaft && y > 30)) continue;
      if (taken.some((q) => Math.abs(q.y - y) < 4 && Math.hypot(q.x - cx, q.z - cz) < 5)) continue;
      const pool = this.game.pool;                                               // the beam over the pool marks the goal: keep it clear
      if (!shaft && pool && pts.some(([x, z]) => Math.hypot(x - (pool.x0 + pool.x1) / 2, z - (pool.z0 + pool.z1) / 2) < r + 1.2)) continue;
      if (pts.every(([x, z]) => free(x, y, z, r))) return { x: cx, y, z: cz, rx, rz, r: Math.max(0.3, r - 0.5) };
    }
    return null;
  }

  // A drake flies a tight circle (its body bends round it) in a pocket of open air. Its room is an egg: the wing tips
  // reach DRAKE_REACH of its length sideways with DRAKE_SLACK to spare for making way, and a little over half its length
  // up and down while it beats and banks. 0.5 more all round for the loop's own rise and fall.
  _drakeLoop(free, land, rnd, y0, where, L, taken) {
    const { W, D, H } = this.level, shaft = where === 'shaft', r = DRAKE_REACH * L + DRAKE_SLACK + 0.5, rv = 0.55 * L + 0.7;
    for (let k = 0; k < 700; k++) {
      const rx = 2.8 + rnd() * (shaft ? 2.4 : 4.6), rz = 2.8 + rnd() * (shaft ? 2.4 : 4.6);    // in the hall it may circle the light over the pool
      if (W < 2 * (rx + r + 0.5) || D < 2 * (rz + r + 0.5)) continue;
      const cx = rx + r + 0.5 + rnd() * (W - 2 * (rx + r + 0.5)), cz = rz + r + 0.5 + rnd() * (D - 2 * (rz + r + 0.5)), pts = [];
      for (let i = 0; i < 28; i++) { const a = (i / 28) * TAU; pts.push([cx + Math.cos(a) * rx, cz + Math.sin(a) * rz]); }
      let y = shaft ? y0 + (rnd() - 0.5) * 30 : 0;
      if (!shaft) y = Math.max(...pts.map(([x, z]) => land(x, z))) + rv + 1.5 + rnd() * rnd() * 12;      // low over the floor, now and then higher
      if (y > H - 30 || (shaft && y < 34) || (!shaft && y > 30)) continue;
      if (taken.some((q) => Math.abs(q.y - y) < rv + 3 && Math.hypot(q.x - cx, q.z - cz) < r + 3)) continue;
      const pool = this.game.pool;
      if (!shaft && pool && pts.some(([x, z]) => Math.hypot(x - (pool.x0 + pool.x1) / 2, z - (pool.z0 + pool.z1) / 2) < DRAKE_REACH * L + 1.0)) continue;
      if (pts.every(([x, z]) => free(x, y, z, r, rv))) return { x: cx, y, z: cz, rx, rz, r: r - 0.5 };
    }
    return null;
  }

  _material(name, belly, shine, shared, look) {
    const kind = KIND[name], clear = name === 'jelly' || name === 'firefly';
    const body = kind === 0 || kind === 3 || kind === 4 || kind === 6 ? 'if (vM.x < 0.5) o *= mix(0.3, 1.0, smoothstep(0.12, 0.42, nv));'
      : kind === 7 ? 'if (vM.x < 0.5) o *= mix(0.45, 1.0, smoothstep(0.08, 0.4, nv));' : '';
    const defines = { KIND: kind, BEAT: QUIET ? '2.0' : '3.1' };
    if (QUIET) defines.CALM = 1;
    if (look === 'frost') defines.FROST = 1;                                   // a frost drake: blue-grey hide, glacier-blue wings
    return new THREE.ShaderMaterial({
      defines, side: THREE.DoubleSide, fog: true, transparent: clear, depthWrite: !clear, blending: name === 'firefly' ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { ...shared, ...RU, belly: { value: belly }, shine: { value: shine }, fogColor: { value: new THREE.Color() }, fogNear: { value: 1 }, fogFar: { value: 100 } },
      vertexShader: VS.replace('$MOVE', () => MOVE[kind]), fragmentShader: FS.replace('$LOOK', () => LOOK[kind]).replace('$BODYINK', () => body),
    });
  }

  _group(name, path, mat, { count, size, spread, speed, palette, rnd, srgb }) {
    const shape = lifeShape(name), g = new THREE.InstancedBufferGeometry(), P = [], Qv = [], O = [], C = [];
    g.index = shape.index; for (const k of ['position', 'normal', 'aM']) g.setAttribute(k, shape.attributes[k]);
    const R = Math.max(path.rx, path.rz), w = (speed / R) * (rnd() < 0.5 ? -1 : 1) * (QUIET ? 0.5 : 1), a0 = rnd() * TAU, amp = Math.min(0.35, path.r * 0.3), c0 = Math.floor(rnd() * palette.length);
    const flock = name === 'bird' || name === 'bat';
    for (let i = 0; i < count; i++) {
      const u = Math.sqrt(rnd()) * spread * (count === 1 ? 0 : 1), v = rnd() * TAU, s = size * (0.78 + 0.44 * rnd());
      P.push(path.x, path.y, path.z, path.rx); Qv.push(path.rz, amp, w, a0);
      // a school is an egg, a flock is loose and long, butterflies and jellyfish are scattered all round
      const lag = name === 'butterfly' || name === 'firefly' ? rnd() * TAU * 0.5 : name === 'jelly' ? rnd() * TAU : name === 'eel' || name === 'drake' ? (i / count) * TAU : ((rnd() + rnd() - 1) * (flock ? 4.2 : 3.0)) / R;
      // a drake keeps to the middle line: x 0, y the room it has to spare for making way (see the vertex shader)
      if (name === 'drake') O.push(0, Math.max(0.3, path.r - DRAKE_REACH * size), lag, size);
      else O.push(Math.cos(v) * u, Math.sin(v) * u * 0.7, lag, s);
      const c = srgb(palette[name === 'fish' ? (c0 + (rnd() < 0.14 ? 1 : 0)) % palette.length : Math.floor(rnd() * palette.length)]);   // a school has one colour and a few strays
      C.push(c.x, c.y, c.z, rnd());
    }
    for (const [k, a] of [['aP', P], ['aQ', Qv], ['aO', O], ['aC', C]]) g.setAttribute(k, new THREE.InstancedBufferAttribute(new Float32Array(a), 4));
    g.instanceCount = count;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(path.x, path.y, path.z), R + spread + 6 + (name === 'drake' ? size : 0));
    const m = new THREE.Mesh(g, mat);
    m.matrixAutoUpdate = false; m.renderOrder = mat.transparent ? 2 : 0; m.userData.throughFog = true; m.name = 'life:' + name;
    return m;
  }

  update({ game, t, camera }) {
    if (!this.groups.length) return;
    const U = this.u, falling = game.mode === 'playing' && !game._deathCam, y = camera.position.y, seen = Math.min(150, Math.max(game.scene.fog.far, U.glowR.value.y) + 4);
    U.t.value = t; U.eye.value.copy(camera.position);
    const want = falling ? Math.min(34, Math.max(6, -game.vel.y * 0.62)) : 5;     // about 0.6 s of warning at any speed
    U.ahead.value += (want - U.ahead.value) * 0.15;
    U.fall.value += ((falling ? 1 : 0) - U.fall.value) * 0.15;
    for (const g of this.groups) g.m.visible = g.y - y < 14 && y - g.y < seen;
  }
  dispose() { if (this._tune) Q.onChange.delete(this._tune); }
}
