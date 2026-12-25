// How each painting behaves as a real surface (docs/DEPTH.md section 36). Keyed by the folder the art came from, so
// a remix stage inherits its painting's behaviour and only its colours change. A recipe may override any field in
// theme.depth. Shared by walls, blocks, floor and air, so one stage reads as one material.
import * as THREE from 'three';

const STYLES = {
  //  wall: how deep the grooves go behind the wall plane, blocks      round: corner radius of blocks, blocks (0.06 crisp .. 0.3 worn)
  //  rough: how far a block surface wanders inward, blocks            gloss: 0 matt .. 1 wet / glass
  //  flow: what travels along the grooves (glint, ember, ribbon, drift, pulse, oil)   glow: its colour   rate: its speed
  //  floor: height of the painted relief on the landing floor, blocks   air: what hangs in the shaft
  'chroma-vortex': { kind: 'ribbon', wall: 1.1, round: 0.16, rough: 0.0, gloss: 0.55, flow: 'ribbon', glow: '#ffffff', rate: 1.0, floor: 0.16, air: 'spark' },
  'balloon-sky': { kind: 'cloud', wall: 1.6, round: 0.3, rough: 0.1, gloss: 0.0, flow: 'drift', glow: '#ffffff', rate: 0.6, floor: 0.16, air: 'wisp' },
  'deep-mine': { kind: 'rock', wall: 1.4, round: 0.14, rough: 0.14, gloss: 0.15, flow: 'ember', glow: '#ff8a2a', rate: 0.7, floor: 0.2, air: 'dust' },
  'frost-watchers': { kind: 'ice', wall: 1.6, round: 0.2, rough: 0.1, gloss: 0.8, flow: 'glint', glow: '#8ff4ff', rate: 0.8, floor: 0.22, air: 'snow' },
  'the-night-before': { kind: 'ice', wall: 0.9, round: 0.26, rough: 0.05, gloss: 0.12, flow: 'glint', glow: '#ffe2c4', rate: 0.6, floor: 0.16, air: 'snow' },
  'geode-heart': { kind: 'crystal', wall: 0.8, round: 0.16, rough: 0.04, gloss: 0.3, flow: 'glint', glow: '#ffc8ec', rate: 0.8, floor: 0.2, air: 'glitter' },
  'neon-reef': { kind: 'coral', wall: 1.4, round: 0.26, rough: 0.12, gloss: 0.35, flow: 'pulse', glow: '#19f3ff', rate: 0.9, floor: 0.2, air: 'plankton' },
  'sunken-clockwork-cathedral': { kind: 'brass', wall: 1.2, round: 0.08, rough: 0.03, gloss: 0.6, flow: 'oil', glow: '#7fe0ff', rate: 0.5, floor: 0.16, air: 'bubbles' },
};
const DEFAULT = { kind: 'rock', wall: 1.2, round: 0.14, rough: 0.06, gloss: 0.25, flow: 'glint', glow: '#ffffff', rate: 0.6, floor: 0.16, air: 'dust' };
const artOf = (url) => (typeof url === 'string' ? url.split('/').slice(-2)[0] : '');

/** Style for one slot ('wall' | 'blocks' | 'floor') of a level. `glow` comes back as a THREE.Color. */
export function depthStyle(level, slot = 'wall') {
  const th = level.theme || {}, base = STYLES[artOf(th.textures && th.textures[slot])] || DEFAULT;
  const s = { ...base, ...(th.depth || {}) };
  const tinted = !(th.depth && th.depth.glow) && th.wallAnim && th.wallAnim.color;      // remixes already carry their own accent
  s.glow = new THREE.Color(tinted ? th.wallAnim.color : s.glow);
  return s;
}
