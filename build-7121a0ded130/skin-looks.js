// How the blocks of each painting are carved and shaded (docs/DEPTH.md section 36). Pure data, shared by the mesher, the
// block material and tools/check-skin.mjs. Keyed by the folder the blocks painting comes from.
//   mesh   edge / corner: how far a convex edge / corner is worn in, blocks per axis (at most 0.3)   rough: how far flat
//          faces wander inward   fill: rise in creases (at most 0.05)   soft: 0 crisp steps .. 1 shading follows the mass
//          blend: neighbouring colours run together
//   coarse overrides for the one-quad-per-face mesh (low quality)
//   shade  crisp: 1 round .. 8 sharp bevels   facet: chisel facets per block, amt: their tilt
//          geo: 0 smooth .. 1 the true flat facets of the mesh   bump: painting relief   gloss   ink: cavity darkening
//          flow: what lives in the cracks (glint, ember, ribbon, drift, pulse, oil), alive: how strong
//          calm: how far the painted pattern fades to its mean colour with distance (default 0.35)
//          tall: the painting on upright faces, stretched upwards (1 = not; a falling eye sees them foreshortened)
const mesh = (edge, corner, rough, soft, blend = true, fill = 0.04) => ({ edge, corner, rough, fill, soft, blend });
const coarse = { edge: 0.13, corner: 0.15, rough: 0.03 };
export const LOOKS = {
  'frost-watchers': { mesh: mesh(0.24, 0.28, 0.12, 0.45), coarse, shade: { crisp: 1.4, facet: 0.62, amt: 0.5, geo: 0.6, bump: 1.0, gloss: 0.85, ink: 0.5, flow: 'glint', alive: 1 } },
  'geode-heart': { mesh: mesh(0.1, 0.12, 0.0, 0.0, false, 0), coarse, shade: { crisp: 6, facet: 0.15, amt: 0.28, geo: 0, bump: 0.2, gloss: 0.45, ink: 0.05, flow: 'glint', alive: 1, calm: 0.5 } },
  'deep-mine': { mesh: mesh(0.15, 0.19, 0.09, 0.2), coarse, shade: { crisp: 2.6, facet: 0.8, amt: 0.22, geo: 0.35, bump: 1.4, gloss: 0.18, ink: 0.6, flow: 'ember', alive: 1 } },
  'neon-reef': { mesh: mesh(0.25, 0.28, 0.12, 0.65), coarse, shade: { crisp: 1, facet: 0, amt: 0, geo: 0, bump: 1.3, gloss: 0.4, ink: 0.45, flow: 'pulse', alive: 1, calm: 0.78, tall: 0.4 } },
  'balloon-sky': { mesh: mesh(0.27, 0.3, 0.07, 0.9), coarse, shade: { crisp: 1, facet: 0, amt: 0, geo: 0, bump: 0.35, gloss: 0, ink: 0, flow: 'drift', alive: 1 } },
  'sunken-clockwork-cathedral': { mesh: mesh(0.09, 0.11, 0.03, 0.1, false, 0.02), coarse: { edge: 0.08, corner: 0.1, rough: 0.02 }, shade: { crisp: 5, facet: 0, amt: 0, geo: 0, bump: 0.75, gloss: 0.45, ink: 0.55, flow: 'oil', alive: 0.7 } },
  'chroma-vortex': { mesh: mesh(0.2, 0.24, 0.0, 0.5, false), coarse, shade: { crisp: 1.6, facet: 0, amt: 0, geo: 0, bump: 1.2, gloss: 0.6, ink: 0.4, flow: 'ribbon', alive: 1 } },
  // knitted wool on what is made or grown; anything white is snow (the 'drift' look: soft, no pattern)
  'the-night-before': { mesh: mesh(0.25, 0.28, 0.05, 0.75), coarse, shade: { crisp: 1.2, facet: 0, amt: 0, geo: 0, bump: 0.7, gloss: 0.1, ink: 0.35, flow: 'drift', alive: 1, calm: 0.6 } },
};
// a stage that names no blocks painting: plain colour on smooth, water-worn stone
LOOKS[''] = { mesh: mesh(0.27, 0.3, 0.1, 0.85), coarse, shade: { crisp: 1, facet: 0, amt: 0, geo: 0, bump: 0, gloss: 0, ink: 0, flow: 'none', alive: 0 } };
LOOKS.default = { mesh: mesh(0.18, 0.22, 0.08, 0.4), coarse, shade: { crisp: 2, facet: 0.7, amt: 0.3, geo: 0.4, bump: 1, gloss: 0.25, ink: 0.5, flow: 'glint', alive: 0.6 } };
