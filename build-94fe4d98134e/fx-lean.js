// The lean surface of blocks, movers and models for phones and weak graphics (quality mid and low, docs/DEPTH.md
// section 36). The carved mesh is dense, so whatever changes slowly is worked out once per vertex: all lights, occlusion,
// patches, moonlit tops, what lives in the cracks. A pixel reads ONE texture, where paint, cavities and the slope of the
// relief are baked together, on one plane instead of three; past the reach of the pattern it reads none, and in full fog
// it does nothing at all.
import * as THREE from 'three';

const SIZE = 512;
/** paint (canvas, SIZE x SIZE) + depth map (src/depthmap.js, or null) -> rgb paint with its cavities, a slope up the picture. */
export function bakeLean(canvas, depth, ink) {
  const p = canvas.getContext('2d').getImageData(0, 0, SIZE, SIZE).data, out = new Uint8Array(SIZE * SIZE * 4), d = depth && depth.tex.image.data, S = depth ? depth.size : 0;
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const i = ((SIZE - 1 - y) * SIZE + x) * 4, o = (y * SIZE + x) * 4;
    let k = 1, a = 128;
    if (d) {
      const j = ((y * S / SIZE | 0) * S + (x * S / SIZE | 0)) * 4, groove = Math.max(0, 1 - d[j + 3] / 127.5);
      k = Math.pow((1 - ink * groove) * (0.86 + 0.28 * d[j + 2] / 255), 1 / 2.2); a = d[j + 1];
    }
    out[o] = Math.min(255, p[i] * k); out[o + 1] = Math.min(255, p[i + 1] * k); out[o + 2] = Math.min(255, p[i + 2] * k); out[o + 3] = a;
  }
  const t = new THREE.DataTexture(out, SIZE, SIZE, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.MirroredRepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapNearestFilter;
  t.generateMipmaps = true; t.needsUpdate = true; t.userData.shared = true;
  return t;
}

// All lights of the scene on one point, as MeshLambertMaterial adds them up (vp and n in view space).
const LIGHT = /* glsl */`
  vec3 leanLight(vec3 vp, vec3 n) {
    vec3 s = ambientLightColor, d; float q;
    #if NUM_HEMI_LIGHTS > 0
      #pragma unroll_loop_start
      for ( int i = 0; i < NUM_HEMI_LIGHTS; i ++ ) {
        s += mix(hemisphereLights[ i ].groundColor, hemisphereLights[ i ].skyColor, 0.5 * dot(n, hemisphereLights[ i ].direction) + 0.5);
      }
      #pragma unroll_loop_end
    #endif
    #if NUM_DIR_LIGHTS > 0
      #pragma unroll_loop_start
      for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {
        s += directionalLights[ i ].color * max(dot(n, directionalLights[ i ].direction), 0.0);
      }
      #pragma unroll_loop_end
    #endif
    #if NUM_POINT_LIGHTS > 0
      #pragma unroll_loop_start
      for ( int i = 0; i < NUM_POINT_LIGHTS; i ++ ) {
        d = pointLights[ i ].position - vp; q = length(d);
        s += pointLights[ i ].color * (getDistanceAttenuation(q, pointLights[ i ].distance, pointLights[ i ].decay) * max(dot(n, d) / max(q, 1e-3), 0.0));
      }
      #pragma unroll_loop_end
    #endif
    return s * RECIPROCAL_PI;
  }
`;
// smooth noise for vertices: hash13 of GLSL Studies (after David Hoskins, MIT), value noise of Shader Skills glsl/noise.glsl
const NOISE = /* glsl */`
  float nH(vec3 q) { q = fract(q * 0.1031); q += dot(q, q.zyx + 31.32); return fract((q.x + q.y) * q.z); }
  float nV(vec3 p) {
    vec3 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(nH(i), nH(i + vec3(1, 0, 0)), f.x), mix(nH(i + vec3(0, 1, 0)), nH(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(nH(i + vec3(0, 0, 1)), nH(i + vec3(1, 0, 1)), f.x), mix(nH(i + vec3(0, 1, 1)), nH(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
`;
const UNIFORMS = 'uniform float dTime; uniform vec4 bK1; uniform vec4 bK2; uniform float bRate; uniform vec4 bLift; uniform vec4 bSky; uniform vec4 bShade; uniform vec3 bMean;';

// per vertex: how strongly the cracks live here, per flow (0..1)
const ALIVE = {
  ember: 'smoothstep(0.52, 0.82, nV(P * 0.45 + vec3(0.0, -T * 0.25, T * 0.1)))',
  ribbon: 'pow(0.5 + 0.5 * sin(dot(P, vec3(0.31, 0.43, 0.27)) - T * 1.3), 14.0)',
  pulse: 'pow(0.5 + 0.5 * sin(P.y * 0.5 - T * 2.0 + nV(P * 0.35) * 5.0), 8.0)',
  oil: 'nV(P * 0.5)',
};
// per pixel: ink (0..1 groove), col (lit colour), N, V, nv = facing. Adds to \`live\`
const LIVE = {
  glint: 'live += bGlow * col * (1.0 - nv) * (1.0 - nv) * 0.35;',
  ember: 'live += bGlow * (ink * ink * vM.w * 0.7);',
  ribbon: 'live += (col * 0.5 + 0.08) * bGlow * (vM.w * (0.35 + 0.65 * ink));',
  pulse: 'live += (bGlow * 0.6 + col * 0.4) * (vM.w * (0.08 + 0.5 * ink));',
  oil: `float hz = 2.0 * nv * N.y - V.y + 0.3 * vM.w - 0.15; col *= 0.66 + 0.5 * smoothstep(-0.12, 0.1, hz) + 0.3 * smoothstep(0.3, 0.9, hz); live += col * col * max(hz - 0.7, 0.0);
    float rim = 1.0 - nv; live += (0.5 + 0.5 * cos(nv * 5.0 + vM.w * 3.0 + dTime * 0.15 + vec3(0.0, 2.1, 4.2))) * (0.04 + 0.22 * rim * rim * rim) * (0.3 + col);`,
};

/**
 * Rewrites a MeshLambertMaterial / MeshBasicMaterial shader into the lean one.
 *   o  { mode: 'lit' | 'glow' | 'cliff' | 'model' | 'modelGlow', low, flow, gloss, geo, plain, vcol, local, balloon, gain, scroll, far (glsl: fog distance) }
 * The head of the shader (uniforms other patches added) and everything from the output on (fog) stay as they were.
 */
export function leanShader(sh, o) {
  const model = o.mode === 'model' || o.mode === 'modelGlow', glow = o.mode === 'glow' || o.mode === 'modelGlow', lit = !glow;
  const cloud = o.flow === 'drift' && o.mode === 'lit' && !o.balloon, low = o.low, pix = lit && o.plain && !o.vcol;      // big plain quads: lights per pixel
  const alive = !low && !model && o.mode !== 'cliff' && !cloud, A = alive && ALIVE[o.flow];
  const vary = `varying vec3 vP; varying vec3 vN; varying vec3 vCol; varying vec4 vM; ${o.local ? 'varying vec3 vQ; varying vec3 vQn;' : ''} ${o.balloon ? 'varying vec4 vE; varying vec4 vG; varying vec3 vCa;' : ''}`;
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', `#include <common>
      ${model ? 'uniform float dTime; attribute float aGloss;' : UNIFORMS} ${vary} uniform vec3 diffuse;
      #ifdef USE_FOG
      uniform float ${o.far || 'fogFar'};
      #endif
      ${o.plain || model ? '' : 'attribute vec4 aN; attribute vec4 aC;'} ${o.local ? 'attribute vec3 aL; attribute vec3 aLn;' : ''} ${o.plain && o.vcol ? 'attribute vec4 aV;' : ''} ${o.balloon ? 'attribute vec4 aE; attribute vec4 aG;' : ''}
      ${lit && !pix ? `#include <lights_pars_begin>\n${LIGHT}` : ''} ${NOISE}`)
    .replace('#include <project_vertex>', `#include <project_vertex>
      {
        vec3 P = (modelMatrix * vec4(position, 1.0)).xyz, n = normalize(mat3(modelMatrix) * normal), V = normalize(cameraPosition - P);
        vP = P; vN = n; vM = vec4(0.0); vCol = vec3(0.0);${o.balloon ? ' vE = aE; vG = aG; vCa = vec3(0.0);' : ''}${o.local ? ' vQ = aL; vQn = aLn;' : ''}
        #ifdef USE_FOG
        if (-mvPosition.z < ${o.far || 'fogFar'} + 3.0)           // in full fog there is nothing to light
        #endif
        {
        ${model ? `vec3 c = color * diffuse; vM.y = aGloss; float ao = 1.0, wear = 0.0;`
    : `${o.plain ? (o.vcol ? 'vec3 c = aV.rgb * diffuse; float ao = aV.a, wear = 0.4;' : 'vec3 c = diffuse; float ao = 1.0, wear = 0.3;') : 'vec3 c = aC.rgb * aC.rgb * 2.0 * diffuse; float ao = aN.w, wear = aC.a;'}
        ${o.local ? 'vec3 Pn = aL;' : 'vec3 Pn = P;'} float T = dTime * bRate;
        ${o.plain && !o.local ? '' : 'c *= 0.88 + 0.24 * nV(Pn * 0.31);'}
        ${A ? `vM.w = ${A.replace(/\bP\b/g, 'Pn')} * ${o.flow === 'oil' ? '1.0' : '(1.0 - smoothstep(40.0, 110.0, -mvPosition.z)) * bK2.w'};` : ''}`}
        // flat sides stay flat: the normal leans towards the block's own axes
        vec3 s = ${model ? 'n' : 'normalize(sign(n) * pow(abs(n) + 1e-4, vec3(bK1.x)))'}, s2 = s * s;
        float shade = dot(s2, vec3(0.88, s.y > 0.0 ? 1.0 : 0.6, 0.76));
        ${cloud ? `
        float cmx = max(c.r, max(c.g, c.b)), cl = 1.0 - smoothstep(0.52, 0.66, (cmx - min(c.r, min(c.g, c.b))) / max(cmx, 1e-3)); cl *= smoothstep(0.5, 0.68, cmx / bSky.w);
        if (cl > 0.0) {                          // soft billows: the normal rolls with a slow noise
          ${low ? 'float puff = nV(P * 0.34) * 1.6 - 1.2 + 0.7 * s.y * step(0.0, s.y) - 0.5 * abs(s.x);' : `vec3 q = P * 0.34; float puff = nV(q); vec3 pg = vec3(nV(q + vec3(0.4, 0.0, 0.0)), nV(q + vec3(0.0, 0.4, 0.0)), nV(q + vec3(0.0, 0.0, 0.4))) - puff; vN = mix(n, normalize(n - (pg - n * dot(pg, n)) * 1.6), cl);`}
          vM = vec4(cl, ao, (0.88 + 0.14 * puff) * mix(0.9, 1.0, smoothstep(0.7, 1.0, cmx / bSky.w)), 0.0);
        }` : ''}
        ${glow ? `vCol = c; ${model ? '' : 'vM.x = (0.7 + 0.3 * shade) * mix(1.0, ao, 0.5) * (1.0 + 0.22 * wear);'}` : `
        ${o.balloon ? 'vCa = c; c = vec3(1.0);' : ''}
        vec3 light = ${pix ? 'vec3(1.0)' : 'leanLight(mvPosition.xyz, normalize((viewMatrix * vec4(s, 0.0)).xyz))'};
        vCol = c * light * (shade * ao${model ? '' : ' * (1.0 + 0.14 * wear)'});
        ${model || o.mode === 'cliff' ? '' : `if (bLift.w > 0.0) {                 // moonlit tops and edges
          float top = smoothstep(0.15, 0.95, s.y), rm = pow(1.0 - max(dot(s, V), 0.0), 3.0) * (0.4 + 0.6 * top), lm = max(c.r, max(c.g, c.b)) * 0.76;
          vCol += c / max(lm, 1e-3) * sqrt(lm) * (0.02 + top * (0.17 + 0.1 * wear) + (0.06 + 0.3 * bLift.rgb) * rm * 0.6) * (bLift.w * ao${cloud ? ' * (1.0 - vM.x)' : ''});
        }`}`}
        }
      }`);
  // ---- the pixel
  const src = sh.fragmentShader, at = src.indexOf('void main()'), out = src.indexOf('#include <opaque_fragment>');
  const gloss = model ? 1 : o.gloss, sharp = model ? 5 : gloss > 0.6 ? 6 : gloss > 0.3 ? 5 : 4;         // highlight: nv to the power of 2^sharp
  const stripes = o.balloon ? `
    { // the cubes stand in for a round envelope: slide along the line of sight onto it, then paint upright stripes
      float es = floor(vE.w) * 0.01, turn = (fract(vE.w) - 0.01) / 0.49, eR = 4.5 * es, eu = 5.0 * es + 0.6, ed = 4.5 * es, r; vec3 p = vE.xyz;
      r = max(length(p.xz), 1e-3); float q;
      if (p.y >= 0.0) { float y1 = min(0.985, p.y / eu); q = eR * sqrt(1.0 - y1 * y1); } else q = 1.2 + (eR - 1.2) * cos(min(1.0, -p.y / ed) * 1.5707963);
      p -= V * clamp((r - q) / max(dot(g, V), 0.3), -0.6, 0.6); r = max(length(p.xz), 1e-3);
      float go = (atan(p.z, p.x) / 6.2831853 + 1.0) * vG.w * 255.0 + turn, gi = floor(go), gf = go - gi, px1 = max(D * 0.0018, 0.012), arc = min(gf, 1.0 - gf) * 6.2831853 * r / (vG.w * 255.0);
      vec3 cb = vG.rgb * vG.rgb * 2.0, own = mix(vCa, cb, mod(gi, 2.0)); own = mix(mix(cb, vCa, mod(gi, 2.0)), own, 0.5 + 0.5 * smoothstep(0.0, px1 * 1.5, arc));
      own = mix(own, cb * 0.8, smoothstep(px1, -px1, r - 1.15) * step(0.0, p.y));
      col = vCol * own * (0.9 - 0.34 * smoothstep(0.05 + px1, 0.0, arc) * step(1.2, r));
    }` : '';
  sh.fragmentShader = `${src.slice(0, at).replace('#include <common>', `#include <common>\n${vary} ${model ? 'uniform vec3 dLamp; uniform float dLampRange; uniform vec3 dKey;' : `uniform sampler2D bLean; uniform float bS; uniform float bLod; uniform float bTall; uniform vec3 bGlow; uniform vec3 dLamp; uniform float dLampRange; uniform vec3 dKey; ${UNIFORMS}`}`)}
    ${pix ? LIGHT : ''}
    void main() {
      vec4 diffuseColor = vec4(1.0, 1.0, 1.0, opacity); vec3 outgoingLight = vec3(0.0), live = vec3(0.0); float D = 1.0 / gl_FragCoord.w;
      #ifdef USE_FOG
      if (D < ${o.far || 'fogFar'})
      #endif
      {
        vec3 V = normalize(cameraPosition - vP), g = normalize(vN), N = g, col = vCol, tex = vec3(1.0); float ink = 0.0;
        ${o.back ? 'if (!gl_FrontFacing) { g = -g; N = g; }' : ''}
        ${!low && o.geo > 0 && !o.local ? `vec3 f = cross(dFdx(vP), dFdy(vP)); f *= sign(dot(f, V)) * inversesqrt(max(dot(f, f), 1e-12)); if (dot(f, g) > 0.2) { g = normalize(mix(g, f, ${(o.geo * 0.9).toFixed(2)})); N = g; }` : ''}
        ${model ? '' : `
        tex = bMean; float k = 1.0 - smoothstep(26.0, 52.0, D);
        if (k > 0.0) {                          // the painting, on the plane this pixel faces most
          vec3 ${o.local ? 'Q = vQ * 2.0, a = abs(vQn)' : 'Q = vP, a = abs(g)'}; bool X = a.x > max(a.y, a.z), Y = a.y > a.z;
          vec2 q = (X ? Q.zy : Y ? Q.xz : Q.xy) * bS${o.scroll ? ` + ${o.scroll}` : ''};
          if (!Y) q.y *= bTall;
          vec4 t = textureLod(bLean, q, log2(D * bLod${o.local ? ' * 2.0' : ''} / max(dot(g, V), 0.2)));
          k *= 1.0 - bShade.w * smoothstep(7.0, 30.0, D); if (bTall < 1.0) k *= 0.15 + 0.85 * smoothstep(0.06, 0.3, abs(dot(g, V))); tex = mix(bMean, t.rgb, k);
          ${low ? '' : `float sl = (t.a * 2.0 - 1.004) * (1.0 - 2.0 * mod(floor(q.y), 2.0)) * k * bK2.x${o.balloon ? ' * 0.25' : ''};
          if (!Y) N.y += sl; ${o.local ? '' : 'else N.z += sl;'} N = normalize(N);
          ink = clamp(1.0 - dot(tex, vec3(0.33)) / dot(bMean, vec3(0.28)), 0.0, 1.0) * k;`}
        }`}
        float nv = max(dot(N, V), 0.0);
        ${o.balloon ? stripes : o.mode === 'cliff' ? 'float cl = dot(tex, vec3(0.3, 0.59, 0.11)); col *= mix(vec3(1.0), tex / max(cl, 0.04), 0.3) * (0.25 + 1.25 * cl);' : 'col *= tex;'}
        ${pix ? 'col *= leanLight((viewMatrix * vec4(vP, 1.0)).xyz, normalize((viewMatrix * vec4(N, 0.0)).xyz));' : ''}
        ${o.gain ? `col *= ${o.gain};` : ''}
        ${low ? (glow && !model ? 'col *= vM.x * (0.62 + 0.5 * nv);' : '') : `
        float fall = 1.0 / (1.0 + D * D * 4.0 / (dLampRange * dLampRange)), L = clamp(1.0 + dot(N - g, dKey) * 0.75 + (nv - 0.55 * max(dot(g, V), 0.0)) * fall * 0.9, 0.3, 1.9);
        ${o.mode === 'glow' ? `
        // a lit body: the light sits inside, hot where you look straight in, deeper towards the rim; brighter colours get a white core
        float core = nv * nv * nv, pk = max(max(vCol.r, vCol.g), max(vCol.b, 1.0)), tl = max(max(col.r, col.g), max(col.b, 1e-3)); vec3 hue = col / max(tl, pk * 0.35);
        col = hue * (min(1.0, tl / pk * 1.15) * vM.x * mix(1.0, L, 0.6) * (0.56 + 0.5 * core) * (0.85 + 0.3 * pk)) + (vec3(0.5) + hue * 0.5) * (core * 0.22 * (pk - 0.45));`
    : o.mode === 'modelGlow' ? 'col /= max(1.0, max(col.r, max(col.g, col.b))); col = col * (0.73 + 0.34 * nv) + (col * 0.5 + 0.5) * nv * nv * nv * 0.1;' : 'col *= L;'}
        ${gloss > 0.05 ? `float hi = nv; ${'hi *= hi; '.repeat(sharp)} live += (vec3(0.35) + col) * dLamp * (hi * fall * ${model ? 'vM.y' : gloss.toFixed(2)} * ${glow ? '0.4' : '0.8'});` : ''}
        ${alive && LIVE[o.flow] ? LIVE[o.flow] : ''}`}
        ${cloud ? `if (vM.x > 0.01) {
          float sky = smoothstep(-0.5, 0.85, dot(g, vec3(0.426, 0.812, 0.345))), rim = 1.0 - max(dot(g, V), 0.0);
          vec3 cc = mix(bShade.rgb, bSky.rgb, sky * (0.35 + 0.65 * vM.y)) * vM.z + bSky.rgb * (rim * rim * rim * mix(0.06, 0.28, bLift.w));
          col = mix(col, cc, vM.x); live *= 1.0 - vM.x;
        }` : ''}
        outgoingLight = col + live;
      }
      ${src.slice(out)}`;
}
