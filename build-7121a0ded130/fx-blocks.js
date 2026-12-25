// The block surface (docs/DEPTH.md section 36): one shader family for the voxel skin, the start deck, the exit floor and
// the mover bodies. The blocks painting is world-mapped on three planes and melts from one to the next, its depth map
// gives per-pixel relief, cavities and (close up, at high quality) parallax; chisel facets, bevels and living cracks
// come on top. Vertex colours still say what a block IS.
//
// Adapted functions (MIT, gokayfem): see the comment at each one and docs/CREDITS.md.
import * as THREE from 'three';
import { loadDepth } from './depthmap.js';
import { depthStyle } from './depth-style.js';
import { DEPTH_GLSL, bindDepth } from './depth-glsl.js';
import { LOOKS } from './skin-looks.js';
import { Q } from './quality.js';
import { bakeLean, leanShader } from './fx-lean.js';
import { RU, REACT_HEAD, REACT_BLOCK } from './fx-react.js';

// the world answering a fall (fx-react.js): blocks that do not move light in a ring just ahead of the player
function react(sh, lean, local) {
  if (local) return;
  Object.assign(sh.uniforms, RU);
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\n${REACT_HEAD}${REACT_BLOCK}`)
    .replace('#include <opaque_fragment>', `outgoingLight = r_block(${lean ? 'vP' : 'bP'}, outgoingLight);\n#include <opaque_fragment>`);
}

export const FLOWS = ['none', 'glint', 'ember', 'ribbon', 'drift', 'pulse', 'oil'];
const artOf = (url) => (typeof url === 'string' ? url.split('/').slice(-2)[0] : '');
export const looksFor = (level) => LOOKS[artOf(level.theme && level.theme.textures && level.theme.textures.blocks)] || LOOKS.default;
const qualityLevel = () => (Q.tier === 'high' ? 2 : Q.tier === 'mid' ? 1 : 0);

const flat = (r, g, b, a, space) => { const t = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1); t.colorSpace = space; t.needsUpdate = true; t.userData.shared = true; return t; };
let WHITE = null, FLAT = null;

/** The level's blocks painting and its depth map, loaded once and shared by everything that wears it (game._blk). */
export function blockSurface(game, level) {
  if (game._blk && game._blk.level === level) return game._blk;
  const th = level.theme || {}, url = th.textures && th.textures.blocks, look = looksFor(level).shade, st = depthStyle(level, 'blocks');
  WHITE ||= flat(226, 226, 226, 255, THREE.SRGBColorSpace); FLAT ||= flat(128, 128, 140, 128, THREE.NoColorSpace);
  const scale = th.texScale > 0 ? th.texScale : 14, own = [];
  // dark stages: what faces the open shaft above catches the light, so ledges stand out far below. 0 in daylight .. 1
  const lin = (c, d) => new THREE.Color(typeof c === 'string' ? c : d), amb = lin(th.ambient, '#8899bb'), sun = lin(th.sun, '#ffffff');
  const lum = (c) => c.r * 0.3 + c.g * 0.59 + c.b * 0.11, lift = THREE.MathUtils.clamp((0.3 - lum(amb)) / 0.16, 0, 1) * (th.visibility ? 0.35 : 1);      // a stage that is dark on purpose stays dark
  // cloud: the brightest of the colourless materials, and the light and shade of this sky on it
  let white = 0.02;
  for (const m of level.materials || []) if (m && !(m.emissive > 0.3)) { const c = lin(m.color, '#000'), x = Math.max(c.r, c.g, c.b); if ((x - Math.min(c.r, c.g, c.b)) / Math.max(x, 1e-3) < 0.5) white = Math.max(white, x); }
  const day = 1 - lift, hi = sun.clone().lerp(new THREE.Color(0.97, 0.98, 1), 0.7 * day + 0.12).multiplyScalar(0.96), lo = amb.clone().multiplyScalar(0.8).lerp(new THREE.Color(0.36, 0.56, 0.9), 0.85 * day);
  const U = {
    bMap: { value: WHITE }, bDep: { value: FLAT }, bLean: { value: WHITE }, bLod: { value: 512 / scale * 2 * Math.tan(THREE.MathUtils.degToRad(game.camera ? game.camera.fov / 2 : 38)) / Math.max(360, game.renderer ? game.renderer.domElement.height : 720) }, bS: { value: 1 / scale }, bQ: { value: qualityLevel() },
    bK1: { value: new THREE.Vector4(look.crisp, look.facet, look.amt, look.geo) },
    bK2: { value: new THREE.Vector4(look.bump, th.depth && Number.isFinite(+th.depth.gloss) ? +th.depth.gloss : look.gloss, look.ink, look.alive) },
    bTall: { value: look.tall || 1 }, bGlow: { value: new THREE.Vector3(st.glow.r, st.glow.g, st.glow.b) }, bRate: { value: st.rate || 1 },
    bMean: { value: new THREE.Vector3(0.76, 0.76, 0.76) }, bLift: { value: new THREE.Vector4(sun.r, sun.g, sun.b, lift) },
    bSky: { value: new THREE.Vector4(hi.r, hi.g, hi.b, white) }, bShade: { value: new THREE.Vector4(lo.r, lo.g, lo.b, look.calm ?? 0.35) },
  };
  const B = game._blk = { level, U, look, flow: Math.max(0, FLOWS.indexOf(look.flow)) };
  const onQ = () => { U.bQ.value = qualityLevel(); };
  Q.onChange.add(onQ);
  // high keeps paint and depth apart; mid and low read one texture where both are baked together (src/fx-lean.js)
  const lean = Q.tier !== 'high'; let paint = null, depth = null, settled = !url;
  const bake = () => { if (!lean || !paint || !settled || game._blk !== B) return; U.bLean.value = bakeLean(paint, depth, look.ink); own.push(U.bLean.value); paint = null; };
  game._loadTex(url, (tex) => {
    const t = soften(tex, game.maxAniso); U.bMean.value.copy(t.userData.mean);
    if (lean) { paint = t.image; t.dispose(); bake(); } else { U.bMap.value = t; own.push(t); }
    tex.dispose();
  });
  if (url) { const p = loadDepth(url).then((d) => { settled = true; if (game._blk !== B) return; if (lean) { depth = d; bake(); } else if (d) U.bDep.value = d.tex; }); if (game._texWait) game._texWait.push(p); }
  game.parts.push({ dispose() { Q.onChange.delete(onQ); for (const t of own) t.dispose(); if (game._blk === B) game._blk = null; } });
  return B;
}

// The paintings are pixel art: at 1024 px every art pixel is a hard 6 px square. Resampled to 512 and filtered, the
// steps melt into brush strokes, and the texture costs a quarter of the memory.
function soften(tex, aniso) {
  const img = tex.image, S = 512, c = document.createElement('canvas'); c.width = c.height = S;
  // it is read back here: kept off the graphics card, or the read waits for it
  const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, S, S);
  const t = new THREE.CanvasTexture(c), one = document.createElement('canvas'); one.width = one.height = 1;
  const g1 = one.getContext('2d', { willReadFrequently: true }); g1.imageSmoothingQuality = 'high'; g1.drawImage(c, 0, 0, 1, 1);
  const px = g1.getImageData(0, 0, 1, 1).data, mean = new THREE.Color().setRGB(px[0] / 255, px[1] / 255, px[2] / 255, THREE.SRGBColorSpace);
  t.userData.mean = new THREE.Vector3(mean.r, mean.g, mean.b);      // what the pattern calms down to with distance
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.MirroredRepeatWrapping; t.anisotropy = Math.min(8, aniso || 1);
  t.userData.shared = true;             // freed by the part above, not once per material
  return t;
}

const BLOCK_GLSL = /* glsl */`
  uniform sampler2D bMap; uniform sampler2D bDep; uniform float bS; uniform float bQ; uniform vec4 bK1; uniform vec4 bK2; uniform vec3 bGlow; uniform float bRate; uniform float bTall;
  uniform vec3 bMean; uniform vec4 bLift; uniform vec4 bSky; uniform vec4 bShade;
  varying vec3 bP; varying vec3 bNv; varying vec4 bC; varying float bA;
  ${DEPTH_GLSL}
  // hash13 / hash12: GLSL Studies, sculpt/lib/00_common.glsl (after David Hoskins, MIT)
  float bH13(vec3 q) { q = fract(q * 0.1031); q += dot(q, q.zyx + 31.32); return fract((q.x + q.y) * q.z); }
  // 3D value noise: GLSL Studies, sculpt/lib/00_common.glsl
  float bVN(vec3 p) {
    vec3 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(bH13(i), bH13(i + vec3(1, 0, 0)), f.x), mix(bH13(i + vec3(0, 1, 0)), bH13(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(bH13(i + vec3(0, 0, 1)), bH13(i + vec3(1, 0, 1)), f.x), mix(bH13(i + vec3(0, 1, 1)), bH13(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
  // value noise with its exact gradient (xyz), w the value: Shader Skills glsl/noise.glsl (valueNoiseD),
  // carried from 2D to 3D with a smoothstep fade
  vec4 bVND(vec3 p) {
    vec3 i = floor(p), f = p - i, u = f * f * (3.0 - 2.0 * f), du = 6.0 * f * (1.0 - f);
    float a = bH13(i), b = bH13(i + vec3(1, 0, 0)), c = bH13(i + vec3(0, 1, 0)), d = bH13(i + vec3(1, 1, 0));
    float e = bH13(i + vec3(0, 0, 1)), g = bH13(i + vec3(1, 0, 1)), h = bH13(i + vec3(0, 1, 1)), k = bH13(i + vec3(1, 1, 1));
    float k1 = b - a, k2 = c - a, k3 = e - a, k4 = a - b - c + d, k5 = a - c - e + h, k6 = a - b - e + g, k7 = b - a + c - d + e - g - h + k;
    return vec4(du * vec3(k1 + k4 * u.y + k6 * u.z + k7 * u.y * u.z, k2 + k5 * u.z + k4 * u.x + k7 * u.z * u.x, k3 + k6 * u.x + k5 * u.y + k7 * u.x * u.y),
      a + k1 * u.x + k2 * u.y + k3 * u.z + k4 * u.x * u.y + k5 * u.y * u.z + k6 * u.z * u.x + k7 * u.x * u.y * u.z);
  }
  // Gradient of one octave of facetNoise, GLSL Studies sculpt/lib/12_facetnoise.glsl: values interpolated linearly over
  // the tetrahedra of a skewed lattice, so the surface breaks into true flat facets with no grid of its own.
  // Here: gradient only (4 hashes); w carries a value that is constant per facet.
  vec4 bFacet(vec3 x) {
    vec3 s = x + dot(x, vec3(1.0 / 3.0)), i = floor(s), f = s - i;
    vec3 g = vec3(step(f.yz, f.xy), 1.0 - step(f.z, f.x)), l = 1.0 - g;
    vec3 i1 = min(g, l.zxy), i2 = max(g, l.zxy);
    vec4 h = vec4(bH13(i), bH13(i + i1), bH13(i + i2), bH13(i + 1.0));
    vec3 gs = (h.y - h.x) * i1 + (h.z - h.y) * (i2 - i1) + (h.w - h.z) * (1.0 - i2);
    return vec4(gs + (gs.x + gs.y + gs.z) / 3.0, fract(dot(h, vec4(0.7548, 0.5698, 0.3141, 0.8619)) * 13.7));
  }
  // One projection plane. uv in blocks * bS, gx / gy its pixel footprint, vt the eye direction in plane axes (u, v, out).
  // Returns the painting; d = depth texel, n = slope in plane axes.
  vec3 bPlane(vec2 uv, vec2 gx, vec2 gy, vec3 vt, float par, out vec4 d, out vec2 n) {
    if (par > 0.0) {                                    // short parallax: march down to the painted groove
      vec2 st = vt.xy / max(vt.z, 0.4) * bS * par * 0.25; float h = 1.0;
      for (int k = 0; k < 4; k++) { float q = textureGrad(bDep, uv, gx, gy).b; if (q >= h) break; uv -= st * min(1.0, (h - q) * 2.0); h -= 0.25; }
    }
    d = textureGrad(bDep, uv, gx, gy);
    n = (d.rg * 2.0 - 1.0) * (1.0 - 2.0 * mod(floor(uv), 2.0));          // mirrored tiles turn the slope around
    return textureGrad(bMap, uv, gx, gy).rgb;
  }
`;

// What lives in the cracks, per flow. In: ink (0..1 groove), P, N, V, T, tex colour c. Adds to bLive / multiplies c.
const LIVE = {
  none: '',
  // ice: light caught under the surface at grazing angles, and slow sparkles
  glint: `float lv = pow(1.0 - max(dot(N, V), 0.0), 2.0); bLive += bGlow * c * lv * 0.35;
    vec3 sc = floor(P * 5.0); float sh = bH13(sc);
    if (sh > 0.955) { vec3 sp = fract(P * 5.0) - 0.5; float tw = pow(0.5 + 0.5 * sin(T * 1.7 + sh * 900.0), 10.0); bLive += bGlow * tw * smoothstep(0.35, 0.0, length(sp)) * 1.1 * near; }`,
  // rock and timber: embers breathing deep in the joints
  ember: `float em = smoothstep(0.52, 0.82, bVN(P * 0.45 + vec3(0.0, -T * 0.25, T * 0.1))); bLive += bGlow * ink * ink * em * (0.5 + 0.5 * bVN(P * 3.0 + T)) * 0.9;`,
  // ribbon: a slow band of light running through the weave
  ribbon: `float rb = pow(0.5 + 0.5 * sin(dot(P, vec3(0.31, 0.43, 0.27)) - T * 1.3), 14.0); bLive += (c * 0.5 + 0.08) * bGlow * rb * (0.35 + 0.65 * ink);`,
  // cloud: light and shadow of the sky drifting over
  drift: `c *= 0.93 + 0.16 * bVN(vec3(P.xz * 0.14 + T * 0.12, P.y * 0.1));`,
  // coral: a pulse that climbs the mass
  pulse: `float pu = pow(0.5 + 0.5 * sin(P.y * 0.5 - T * 2.0 + bVN(P * 0.35) * 5.0), 8.0); bLive += (bGlow * 0.6 + c * 0.4) * pu * (0.08 + 0.5 * ink);`,
  // brass under water: an oil film that changes colour with the angle (Shader Skills glsl/color.glsl, cosinePalette)
  oil: `vec3 Rm = reflect(-V, N); float hz = Rm.y + 0.3 * bVN(Rm * 2.5 + P * 0.15) - 0.15;
    c *= 0.66 + 0.5 * smoothstep(-0.12, 0.1, hz) + 0.4 * smoothstep(0.35, 0.9, hz) - 0.22 * smoothstep(0.12, 0.35, hz); bLive += c * c * smoothstep(0.75, 1.0, hz) * 0.3;
    float fi = dot(N, V) * 5.0 + h * 2.5 + bVN(P * 0.5) * 3.0 + T * 0.15; bLive += (0.5 + 0.5 * cos(fi + vec3(0.0, 2.1, 4.2))) * (0.04 + 0.22 * pow(1.0 - max(dot(N, V), 0.0), 3.0)) * (0.3 + c);`,
};

// main body, placed where three.js would read the colour map. Writes diffuseColor, bN (world normal), bHi, bLive.
const body = (o) => /* glsl */`
  vec3 bN, bLive = vec3(0.0); float bHi = 0.0;
  {
    vec3 P = bP, V = cameraPosition - P; float dist = length(V); V /= max(dist, 1e-3);
    float T = dTime * bRate, near = smoothstep(46.0, 14.0, dist), far = 1.0 - smoothstep(40.0, 110.0, dist);
    vec3 gN = normalize(bNv), c, N;
    #ifdef B_BACK
      if (!gl_FrontFacing) gN = -gN;
    #endif
    // bevel: the smooth normal snaps to the block's axes except near the worn edge
    vec3 sN = normalize(sign(gN) * pow(abs(gN) + 1e-4, vec3(bK1.x)));
    vec3 fN = cross(dFdx(P), dFdy(P)); fN /= max(length(fN), 1e-9); fN *= sign(dot(fN, V) + 1e-6);
    sN = normalize(mix(sN, fN, bK1.w * step(0.2, dot(fN, gN))));
    float ink = 0.0, h = 0.5, facetId = 0.5;
    vec3 base = sN;
    ${o.low ? '' : `if (bK1.y > 0.0 && far > 0.0) { vec4 fc = bFacet(P * bK1.y); facetId = fc.w; sN = normalize(sN - (fc.xyz - sN * dot(fc.xyz, sN)) * bK1.z * far); }`}
    vec3 w = pow(abs(gN) + 1e-3, vec3(${o.low ? '24.0' : '7.0'})); w /= w.x + w.y + w.z; w = max(w - 0.06, 0.0); w /= w.x + w.y + w.z;
    vec3 tex = vec3(0.0), bump = vec3(0.0);
    ${o.low ? `
    vec2 q = w.x > 0.5 ? P.zy : w.y > 0.5 ? P.xz : P.xy;
    vec3 gx3 = dFdx(P) * bS, gy3 = dFdy(P) * bS;
    tex = textureGrad(bMap, q * bS${o.scroll ? ' + ' + o.scroll : ''}, w.x > 0.5 ? gx3.zy : w.y > 0.5 ? gx3.xz : gx3.xy, w.x > 0.5 ? gy3.zy : w.y > 0.5 ? gy3.xz : gy3.xy).rgb;
    N = sN;` : `
    vec3 px = P * bS, gx = dFdx(px), gy = dFdy(px), up1 = vec3(1.0, bTall, 1.0), ps = px * up1, gxs = gx * up1, gys = gy * up1;
    float par = bQ > 1.5 ? 0.13 * smoothstep(16.0, 7.0, dist) : 0.0; vec4 d; vec2 n;
    ${o.scroll ? `px += vec3(1.0, 1.0, 1.0) * 0.0; vec2 sc2 = ${o.scroll};` : 'const vec2 sc2 = vec2(0.0);'}
    if (w.x > 0.0) { tex += w.x * bPlane(ps.zy + sc2, gxs.zy, gys.zy, vec3(V.zy, abs(V.x)), par, d, n); bump += w.x * vec3(0.0, n.y, n.x); ink += w.x * dInk(d); h += w.x * (d.b - 0.5); }
    if (w.y > 0.0) { tex += w.y * bPlane(px.xz + sc2, gx.xz, gy.xz, vec3(V.xz, abs(V.y)), par, d, n); bump += w.y * vec3(n.x, 0.0, n.y); ink += w.y * dInk(d); h += w.y * (d.b - 0.5); }
    if (w.z > 0.0) { tex += w.z * bPlane(ps.xy + sc2, gxs.xy, gys.xy, vec3(V.xy, abs(V.z)), par, d, n); bump += w.z * vec3(n.x, n.y, 0.0); ink += w.z * dInk(d); h += w.z * (d.b - 0.5); }
    N = normalize(sN + bump * bK2.x * (0.35 + 0.65 * far) * (1.0 - bShade.w * smoothstep(7.0, 38.0, dist))${o.balloon ? ' * 0.25' : ''});`}
    // with distance the painted pattern calms down to its mean colour: far away the shape matters, not the ornament
    float calm = bShade.w * smoothstep(7.0, 38.0, dist); if (bTall < 1.0) calm = max(calm, 0.85 * smoothstep(0.3, 0.06, abs(dot(sN, V)))); tex = mix(tex, bMean, calm); ink *= 1.0 - calm; h = mix(h, 0.5, calm);
    // colour: the painting tints the material, slow patches and facets break the repeat
    vec3 mcol = bC.rgb * diffuseColor.rgb;
    ${o.balloon ? `
    // envelope: upright stripes of cloth, each one puffed out between two seams, a cap on top and a skirt below
    { // the cubes only stand in for it: slide along the line of sight onto the true round surface (Newton steps)
      float es = floor(vE.w) * 0.01, turn = (fract(vE.w) - 0.01) / 0.49, eR = 4.5 * es, eu = 5.0 * es + 0.6, ed = 4.5 * es, tt = 0.0, r; vec3 p, g;
      for (int k = 0; k < 4; k++) {
        p = vE.xyz - V * tt; float q; r = max(length(p.xz), 1e-3);
        if (p.y >= 0.0) { float y1 = min(0.985, p.y / eu); q = sqrt(1.0 - y1 * y1); g = vec3(p.x / r, eR * y1 / (q * eu), p.z / r); q *= eR; }
        else { float y1 = min(1.0, -p.y / ed) * 1.5707963; q = 1.2 + (eR - 1.2) * cos(y1); g = vec3(p.x / r, -(eR - 1.2) * sin(y1) * 1.5707963 / ed, p.z / r); }
        if (k < 3) tt = clamp(tt + clamp((r - q) / max(dot(g, V), 0.3), -0.6, 0.6), -1.0, 1.0);
      }
      N = mix(N, normalize(g), step(0.0, dot(g, N)));
      float go = (atan(p.z, p.x) / 6.2831853 + 1.0) * vG.w * 255.0 + turn, gi = floor(go), gf = go - gi, px1 = max(dist * 0.0018, 0.012);
      float arc = min(gf, 1.0 - gf) * 6.2831853 * r / (vG.w * 255.0), odd = mod(gi, 2.0);
      vec3 cb = vG.rgb * vG.rgb * 2.0, other = mix(cb, mcol, odd); mcol = mix(mix(mcol, cb, odd), other, 0.5 - 0.5 * smoothstep(0.0, px1 * 1.5, arc));
      float cap = smoothstep(px1, -px1, r - 1.15) * step(0.0, p.y); mcol = mix(mcol, cb * 0.8, cap);
      float seam = smoothstep(0.05 + px1, 0.0, arc) * (1.0 - cap) * smoothstep(60.0, 12.0, dist); mcol *= 1.0 - 0.38 * seam;
      vec3 tg = normalize(vec3(-N.z, 0.0, N.x) + 1e-5); N = normalize(N + tg * (gf - 0.5) * 0.75 * smoothstep(0.6, 2.2, r));
      tex = mix(bMean, tex, 0.15) / max(max(bMean.r, bMean.g), bMean.b) * 0.92; sN = N; base = N; fN = N; }` : ''}
    ${o.mode === 'cliff' ? `float cl = dot(tex, vec3(0.3, 0.59, 0.11)); c = mcol * mix(vec3(1.0), tex / max(cl, 0.04), 0.3) * (0.25 + 1.25 * cl);` : 'c = mcol * tex;'}
    ${o.low ? '' : `c *= 0.88 + 0.24 * bVN(P * 0.31) ; c *= 1.0 + (facetId - 0.5) * 0.28 * bK1.z * far;`}
    ${o.flow === 'drift' && o.mode === 'lit' && !o.balloon ? `
    // the white masses of the sky stages are cloud, not cloth: no pattern, round soft billows, lit by the sky alone
    float cmx = max(mcol.r, max(mcol.g, mcol.b)), cloud = 1.0 - smoothstep(0.52, 0.66, (cmx - min(mcol.r, min(mcol.g, mcol.b))) / max(cmx, 1e-3)); cloud *= smoothstep(0.5, 0.68, cmx / bSky.w);
    if (cloud > 0.0) {
      vec3 B = sN; float puff = 0.5;
      ${o.low ? '' : `vec4 p1 = bVND(P * 0.34), p2 = bVND(P * 0.85 + 7.0); vec3 pg = p1.xyz * 0.5 + p2.xyz * 0.26 * smoothstep(90.0, 25.0, dist); B = normalize(sN - (pg - sN * dot(pg, sN)) * 0.8); puff = p1.w * 0.6 + p2.w * 0.4;`}
      float sky = smoothstep(-0.5, 0.85, dot(B, normalize(vec3(0.42, 0.8, 0.34)))), rim = pow(1.0 - max(dot(B, V), 0.0), 3.0);
      vec3 cc = mix(bShade.rgb, bSky.rgb, sky * (0.35 + 0.65 * bA)) * (0.88 + 0.14 * puff) * mix(0.9, 1.0, smoothstep(0.7, 1.0, cmx / bSky.w));
      cc += bSky.rgb * rim * mix(0.06, 0.28, bLift.w);                      // silver lining
      bLive += cc * cloud; c = mix(c, mcol * 0.04, cloud); N = normalize(mix(N, B, cloud)); ink *= 1.0 - cloud; h = mix(h, 0.5, cloud);
    }` : 'const float cloud = 0.0;'}
    c *= (1.0 - bK2.z * ink) * (0.86 + 0.28 * h);
    ${o.gain ? `c *= ${o.gain};` : ''}
    vec3 n2 = mix(sN, N, 0.5); n2 *= n2;
    float shade = dot(n2, vec3(0.88, N.y > 0.0 ? 1.0 : 0.6, 0.76)) / (n2.x + n2.y + n2.z);
    shade = mix(shade, 0.84 + 0.22 * N.y + 0.1, cloud);
    float wear = bC.a;
    ${o.low ? 'vec2 L = vec2(1.0, 0.0);' : 'vec2 L = dLight(N, normalize(mix(base, fN, 0.5)), P, V, bK2.y);'}
    ${o.mode === 'glow' ? `
    // a lit body: facets catch the eye differently, the light sits inside (hot core where you look straight in, deeper
    // colour towards the rim), creases still dark so the form reads. Balanced to stay as bright as a flat face was.
    float fc2 = max(dot(N, V), 0.0), core = fc2 * fc2 * fc2;
    vec3 R = reflect(-V, sN); float cut = 0.5 + 0.5 * sin(dot(R, vec3(2.3, 3.1, 1.7)) * 2.0 + facetId * 6.28);
    // colours above 1 would clip to a flat sticker: the body stays under the limit, the surplus goes into a white-hot core
    float pk = max(max(mcol.r, mcol.g), max(mcol.b, 1.0)), tl = max(max(c.r, c.g), max(c.b, 1e-3)); vec3 hue = c / max(tl, pk * 0.35);
    float lum = min(1.0, tl / pk * 1.15) * (0.7 + 0.3 * shade) * mix(1.0, bA, 0.5) * mix(1.0, L.x, 0.6) * (0.56 + 0.5 * core) * (0.8 + 0.36 * cut) * (1.0 + 0.22 * wear);
    c = hue * lum * (0.85 + 0.3 * pk);
    c += (vec3(0.5) + hue * 0.5) * core * (0.22 + 0.5 * cut * cut) * 0.62 * (pk - 0.45) + hue * hue * pow(1.0 - fc2, 3.0) * 0.12;
    bHi = L.y * 0.6;` : `
    vec3 lc = c;
    c *= shade * bA * L.x * (1.0 + 0.2 * wear * (0.4 + 0.6 * h));
    bHi = L.y;
    if (bLift.w > 0.0) {                                   // moonlit tops and edges
      float top = smoothstep(0.15, 0.95, sN.y), rm = pow(1.0 - max(dot(sN, V), 0.0), 3.0) * (0.4 + 0.6 * top); float lm = max(lc.r, max(lc.g, lc.b));
      vec3 up3 = lc / max(lm, 1e-3) * sqrt(lm);                // same hue and grain, dark materials gain the most
      bLive += up3 * (0.02 + top * (0.17 + 0.1 * wear) + (0.06 + 0.3 * bLift.rgb) * rm * 0.6) * bLift.w * bA${o.flow === 'drift' && !o.balloon ? ' * (1.0 - cloud)' : ''}${o.balloon ? ' * 0.8' : ''};
    }`}
    ${o.low || o.mode === 'cliff' ? '' : `{ float al = bK2.w; vec3 keep = bLive; ${LIVE[o.flow] || ''} bLive = keep + (bLive - keep) * al * far; }`}
    bN = N; diffuseColor.rgb = c;
  }
`;

// animated materials (materials[i].anim): brightness over time and how the painting slides
export const ANIM_GAIN = {
  lava: '(0.55 + 0.75 * smoothstep(0.25, 0.9, 0.5 + 0.5 * sin(AP.x * 2.3 + sin(AP.z * 1.9 + AT * 0.9) * 2.0 + AP.y * 1.7 - AT * 1.1))) * (0.95 + 0.1 * sin(AT * 2.1))',
  water: '(0.9 + 0.15 * sin(AT * 2.5 + AP.x * 1.3 + AP.z * 0.9 + AP.y))',
  pulse: '(0.6 + 0.6 * (0.5 + 0.5 * sin(AT * 3.2)))',
  flicker: '(0.55 + 0.6 * step(0.35, fract(sin(floor(AT * 11.0) * 12.9898 + floor(AP.x) * 78.233 + floor(AP.y) * 37.719 + floor(AP.z) * 4.11) * 43758.5453)))',
};
export const ANIM_SCROLL = { lava: 'vec2(sin(AT * 0.7 + AP.y) * 0.01, -AT * 0.035)', water: 'vec2(AT * 0.02, AT * 0.013)' };

/**
 * A block material.
 *   mode   'lit' | 'glow' (unlit, shines) | 'cliff' (cut side of painted terrain: the paint's colour, the blocks' grain)
 *   anim   one of ANIMS   plain  the mesh has no skin attributes: colour from the material, no occlusion
 *   local  map in the mesh's own space through the aL attribute (things that move)
 *   balloon  the envelope of a hot-air balloon (src/skin-balloons.js)
 *   vcol   plain + ordinary vertex colours   glowU  { near, far } own fade distance (glowing things in the dark)
 */
export function blockMaterial(game, level, { mode = 'lit', anim = null, plain = false, local = false, vcol = false, color = null, glowU = null, side = THREE.FrontSide, balloon = false } = {}) {
  const S = blockSurface(game, level), low = !Q.round, lit = mode !== 'glow';
  const m = lit ? new THREE.MeshLambertMaterial({ side }) : new THREE.MeshBasicMaterial({ side });
  if (color) m.color.copy(color);
  const at = (s) => s && s.replace(/AT/g, 'dTime').replace(/AP/g, 'bP');
  const opt = { mode, low, balloon, flow: FLOWS[S.flow], gain: anim ? at(ANIM_GAIN[anim]) : '', scroll: anim ? at(ANIM_SCROLL[anim]) : '' };
  const defs = `${side !== THREE.FrontSide ? '#define B_BACK\n' : ''}`;
  const lean = Q.tier !== 'high', own = (sh) => { react(sh, lean, local); if (glowU) sh.fragmentShader = sh.fragmentShader.replace('#include <fog_fragment>', `#ifdef USE_FOG
        gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, smoothstep(glowNear, glowFar, vFogDepth));
      #endif`); };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, S.U); bindDepth(sh);
    if (glowU) { sh.uniforms.glowNear = glowU.near; sh.uniforms.glowFar = glowU.far; }
    if (lean) {
      const fix = (s) => s && s.replace(/bP/g, 'vP');
      leanShader(sh, { mode, low, flow: FLOWS[S.flow], gloss: S.U.bK2.value.y, geo: S.look.geo, plain, vcol, local, balloon, gain: fix(opt.gain), scroll: fix(opt.scroll), far: glowU ? 'glowFar' : '', back: side !== THREE.FrontSide });
      if (glowU) sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float glowNear; uniform float glowFar;');
      own(sh); return;
    }
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 bP; varying vec3 bNv; varying vec4 bC; varying float bA;
        ${plain ? '' : 'attribute vec4 aN; attribute vec4 aC;'} ${local ? 'attribute vec3 aL; attribute vec3 aLn;' : ''} ${plain && vcol ? 'attribute vec4 aV;' : ''} ${balloon ? 'attribute vec4 aE; attribute vec4 aG; varying vec4 vE; varying vec4 vG;' : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        ${balloon ? 'vE = aE; vG = aG;' : ''} bP = (modelMatrix * vec4(position, 1.0)).xyz; bNv = mat3(modelMatrix) * normal;
        ${plain ? (vcol ? 'bC = vec4(aV.rgb, 0.4); bA = aV.a;' : 'bC = vec4(1.0, 1.0, 1.0, 0.3); bA = 1.0;') : 'bC = vec4(aC.rgb * aC.rgb * 2.0, aC.a); bA = aN.w;'}`);
    let body1 = body(opt);
    if (local) {                                  // moving bodies: painting and facets stay glued to the body
      sh.vertexShader = sh.vertexShader.replace('varying float bA;', 'varying float bA; varying vec3 vL; varying vec3 vLn;').replace('bP = (modelMatrix', 'vL = aL; vLn = aLn; bP = (modelMatrix');
      body1 = body1.replace('vec3 P = bP, V = cameraPosition - P;', 'vec3 P = vL, V = cameraPosition - bP;');
      body1 = localise(body1).replace('vec3 px = P * bS', 'vec3 px = P * bS * 2.0').replace('P * bK1.y', 'P * bK1.y * 1.6');       // bodies are small: the painting at half size
    }
    sh.fragmentShader = defs + sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${BLOCK_GLSL}${local ? '\nvarying vec3 vL; varying vec3 vLn;' : ''}${balloon ? '\nvarying vec4 vE; varying vec4 vG;' : ''}${glowU ? '\nuniform float glowNear; uniform float glowFar;' : ''}`)
      .replace('#include <map_fragment>', body1)
      .replace('#include <normal_fragment_maps>', lit ? 'normal = normalize((viewMatrix * vec4(bN, 0.0)).xyz);' : '#include <normal_fragment_maps>')
      .replace('#include <opaque_fragment>', `outgoingLight += bLive${lit ? ' + (vec3(0.35) + diffuseColor.rgb * 1.2) * bHi * dLamp' : ' + (vec3(0.3) + diffuseColor.rgb) * bHi * 0.6'};\n#include <opaque_fragment>`);
    own(sh);
  };
  const key = ['blk', lean ? 'lean' + S.U.bK2.value.y + S.look.geo : '', mode, anim, plain, local, vcol, low, balloon, opt.flow, !!glowU, side].join('|');
  m.customProgramCacheKey = () => key;
  m.userData.block = true;
  return m;
}

// For turning bodies: shading happens in body space, so eye, lamp and key light are brought into it, and the final
// normal is brought back. The turn is about +y only; its angle follows from the two normals, or on flat tops from how
// both positions change across the pixel.
function localise(src) {
  return src
    .replace('vec3 gN = normalize(bNv), c, N;', `vec3 gN = normalize(vLn), c, N; vec3 wN = normalize(bNv);
      vec2 rA = dFdx(vL).xz, rB = dFdx(bP).xz; if (dot(gN.xz, gN.xz) > 0.04) { rA = gN.xz; rB = wN.xz; }
      vec2 rot = vec2(dot(rA, rB), rA.x * rB.y - rA.y * rB.x); rot = dot(rot, rot) > 1e-16 ? normalize(rot) : vec2(1.0, 0.0);
      vec3 Vw = V; V = vec3(rot.x * V.x + rot.y * V.z, V.y, rot.x * V.z - rot.y * V.x);`)
    .replace('bN = N; diffuseColor.rgb = c;', 'bN = vec3(rot.x * N.x - rot.y * N.z, N.y, rot.y * N.x + rot.x * N.z); diffuseColor.rgb = c;')
    .replace(/dLight\(N, normalize\(mix\(base, fN, 0\.5\)\), P, V, bK2\.y\)/, 'dLight(vec3(rot.x * N.x - rot.y * N.z, N.y, rot.y * N.x + rot.x * N.z), wN, bP, Vw, bK2.y)');
}
