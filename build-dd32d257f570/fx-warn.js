// Painted warning surfaces (docs/DEPTH.md section 36): mover edges and caps, timed gates, the hatch frame, the exit arch.
// They shine on their own so their colour never depends on the light, yet read as solid: stripes or chevrons, a worn
// bevel along each edge, and more light on what faces up or towards you.
import * as THREE from 'three';

export const WARN_GLSL = /* glsl */`
  float wH(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  float wBand(float s, float p, float fw) { float d = abs(fract(s / p) - 0.5) * 2.0, w = clamp(fw / p * 1.6, 0.02, 1.0); return smoothstep(0.5 - w, 0.5 + w, d); }
  // Stripes that never melt into a flat colour: when one gets thinner than about 8 pixels the pattern doubles in size.
  float wStripe(float s, float p, float fw) {
    float l = max(0.0, log2(fw * 16.0 / p)), i = floor(l), q = p * exp2(i);
    return mix(wBand(s, q, fw), wBand(s, q * 2.0, fw), smoothstep(0.65, 1.0, l - i));
  }
  // uv in blocks, f = (point from the face's middle, half its size) in blocks, up = how far the face looks up (-1..1),
  // facing = dot(normal, eye), dark = brightness of the dark stripe. chev: 1 arrows along uv.y, 0 slanted stripes.
  vec3 wPaint(vec3 col, vec2 uv, vec4 f, float up, float facing, float dark, float chev, float dist) {
    vec2 a = fwidth(uv); float fw = max(a.x, a.y);
    float s = wStripe(mix(uv.x + uv.y, uv.y + abs(f.x), chev), 0.9, fw);
    float near = smoothstep(40.0, 8.0, dist);
    float worn = mix(1.0, 0.86 + 0.2 * wH(floor(uv * 9.0)) * (0.6 + 0.4 * wH(floor(uv * 23.0))), near);
    vec3 c = mix(col * dark, col, s) * worn;
    vec2 e = f.zw - abs(f.xy); float m = min(e.x, e.y), b = clamp(0.16 * min(f.z, f.w), 0.015, 0.12);
    float side = e.x < e.y ? sign(f.x) : sign(f.y);                                  // two lit edges, two in shade
    float bev = (1.0 - smoothstep(b * 0.75, b, m)) * step(0.001, f.z);
    c = mix(c, (c + col * 0.05) * (side > 0.0 ? 1.5 : 0.5), bev * 0.8);
    c += col * 0.22 * smoothstep(0.02, 0.0, abs(m - b)) * near * step(0.001, f.z);
    return c * (0.84 + 0.16 * up + 0.14 * facing);
  }
`;

/**
 * Unlit warning paint for ordinary meshes. The mesh has uv in blocks (times uvScale), normals, and if face is true an
 * attribute aF (vec4: point from the face's middle, half its size, in blocks).
 */
export function warnMaterial({ color = null, vcol = false, face = false, chev = 0, dark = 0.06, uvScale = 1, side = THREE.FrontSide, fog = true } = {}) {
  const m = new THREE.MeshBasicMaterial({ vertexColors: vcol, side, fog });
  if (color) m.color.copy(color);
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec2 wUv; varying vec4 wF; varying vec3 wN, wP; ${face ? 'attribute vec4 aF;' : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nwUv = uv * ${uvScale.toFixed(4)}; wF = ${face ? 'aF' : 'vec4(0.0)'}; wN = mat3(modelMatrix) * normal; wP = (modelMatrix * vec4(position, 1.0)).xyz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec2 wUv; varying vec4 wF; varying vec3 wN, wP;\n${WARN_GLSL}`)
      .replace('#include <opaque_fragment>', `{ vec3 wV = cameraPosition - wP; float wd = length(wV); vec3 wn = normalize(wN); outgoingLight = wPaint(outgoingLight, wUv, wF, wn.y, abs(dot(wn, wV / max(wd, 1e-3))), ${dark.toFixed(3)}, ${chev.toFixed(1)}, wd); }\n#include <opaque_fragment>`);
  };
  const key = ['warn', face, chev, dark, uvScale].join('|');
  m.customProgramCacheKey = () => key;
  return m;
}

/**
 * The brand ring around the hatch (src/brand3d.js): same shape and colours, but cut from thick blocks. A worn bevel on
 * the outer and inner edge, joints between the blocks, a lip that gets darker downwards. h = hatch, c = block size,
 * box = [x0, z0, x1, z1] outer edge, y = height of the top face.
 */
export function carveRing(m, h, c, box, y) {
  const v4 = (a) => `vec4(${a.map((q) => q.toFixed(3)).join(', ')})`;
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 rP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nrP = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 rP;\n${WARN_GLSL}`).replace('#include <opaque_fragment>', `{
      const vec4 I = ${v4([h.x0, h.z0, h.x1, h.z1])}, O = ${v4(box)}; const float C = ${c.toFixed(3)};
      float dist = length(cameraPosition - rP), px = max(dist * 0.002, 0.012), k = 1.0;
      if (rP.y > ${(y - 0.004).toFixed(3)}) {
        vec4 o = vec4(rP.xz - O.xy, O.zw - rP.xz); float eo = min(min(o.x, o.y), min(o.z, o.w));
        vec2 q = max(I.xy - rP.xz, rP.xz - I.zw); float ei = max(q.x, q.y);
        float lit = eo < ei ? (min(o.x, o.y) < min(o.z, o.w) ? 1.28 : 0.66) : (dot(rP.xz - (I.xy + I.zw) * 0.5, vec2(1.0)) > 0.0 ? 1.28 : 0.66);
        float e = min(eo, ei); k = mix(lit, 1.0, smoothstep(0.13, 0.13 + px, e));
        k *= 1.0 + 0.3 * smoothstep(0.03 + px, 0.0, abs(e - 0.15));
        vec2 j = abs(fract((rP.xz - I.xy) / C + 0.5) - 0.5) * C; float jd = min(j.x, j.y);
        k *= mix(0.62, 1.0, smoothstep(0.02, 0.05 + px, jd)) * (1.0 + 0.16 * smoothstep(0.05, 0.0, abs(jd - 0.085)));
      } else {
        float dn = ${y.toFixed(3)} - rP.y; vec2 s = abs(rP.x - I.x) < 0.05 || abs(rP.x - I.z) < 0.05 ? vec2(rP.z - I.y, 0.0) : vec2(rP.x - I.x, 0.0);
        k = mix(1.35, 1.0, smoothstep(0.05, 0.12 + px, dn)) * mix(1.0, 0.55, smoothstep(0.1, 1.1, dn)) * (1.0 - 0.3 * smoothstep(0.05 + px, 0.0, abs(dn - 0.62)));
        k *= mix(0.6, 1.0, smoothstep(0.02, 0.05 + px, abs(fract(s.x / C + 0.5) - 0.5) * C));
      }
      k *= 0.93 + 0.14 * wH(floor(rP.xz * 6.0) + floor(rP.y * 6.0));
      outgoingLight *= k;
    }\n#include <opaque_fragment>`);
  };
  const key = ['ring', h.x0, h.z0, h.x1, h.z1, ...box, y].join('|');
  m.customProgramCacheKey = () => key;
  return m;
}
