// Shared shading for surfaces that use a depth map (docs/DEPTH.md section 36): one light model for walls, blocks and
// floor, so a groove catches the light the same way everywhere. The player carries a soft lamp, so light slides
// across every groove as you fall: that movement is what makes painted relief read as real.
import * as THREE from 'three';

/** One set of uniforms for the whole game. The engine updates them once per frame (updateDepthLight). */
export const DU = {
  dTime: { value: 0 },                                   // level clock, the same for every player
  dLamp: { value: new THREE.Vector3(0.9, 0.92, 1.0) },   // lamp colour * strength
  dLampPos: { value: new THREE.Vector3() },              // world position (the camera)
  dLampRange: { value: 26 },                             // blocks
  dKey: { value: new THREE.Vector3(0.22, 0.95, 0.2) },   // direction TO the key light (daylight from the hatch)
};
export function updateDepthLight(t, camera) { DU.dTime.value = t; DU.dLampPos.value.copy(camera.position); }
export const bindDepth = (sh) => Object.assign(sh.uniforms, DU);

export const DEPTH_GLSL = /* glsl */`
  uniform float dTime; uniform vec3 dLamp; uniform vec3 dLampPos; uniform float dLampRange; uniform vec3 dKey;
  // packed map (src/depthmap.js): rg normal, b height, a mark (0 ink line, 0.5 plain, 1 glowing thing)
  vec3 dUnpack(vec4 d, float k) { vec2 n = (d.rg * 2.0 - 1.0) * k; return normalize(vec3(n, 1.0)); }
  float dInk(vec4 d) { return clamp(1.0 - d.a * 2.0, 0.0, 1.0); }
  float dGlow(vec4 d) { return clamp(d.a * 2.0 - 1.0, 0.0, 1.0); }
  // x: multiplier for the painted colour (about 1 on a flat surface far from the lamp), y: highlight to add
  // N surface normal, G flat normal of the face (both world space), P world position, V towards the eye
  vec2 dLight(vec3 N, vec3 G, vec3 P, vec3 V, float gloss) {
    float key = dot(N, dKey) - dot(G, dKey);
    vec3 L = dLampPos - P; float r = length(L); L /= max(r, 1e-3);
    float fall = 1.0 / (1.0 + (r * r) / (dLampRange * dLampRange) * 4.0);
    float lamp = (max(dot(N, L), 0.0) - 0.55 * max(dot(G, L), 0.0)) * fall;
    vec3 H = normalize(L + V);
    float pw = mix(12.0, 90.0, gloss);
    float spec = pow(max(dot(N, H), 0.0), pw) * fall * gloss;
    float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0) * gloss * 0.12;
    return vec2(clamp(1.0 + key * 0.75 + lamp * 0.9, 0.3, 1.9), spec * 0.8 + rim);
  }
`;
