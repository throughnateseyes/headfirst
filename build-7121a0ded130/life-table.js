// HEADFIRST life tables (docs/DEPTH.md section 36, "Life"): which creatures live in which world. Data only, no three.js,
// so tools and other agents can read it without a renderer. src/fx-life.js builds and moves them.
//
// A row: [species, where, groups, members, size, spread (blocks), speed (blocks/s), colours (back), belly colour,
//         shine 0..1 of its own light, look (optional: 'frost' for a frost drake)]
// where: 'shaft' spread over the fall, 'top' near the opening at the top, 'hall' the open room at the bottom, 'low' just
//        above the ground
// Nothing may wear the red and yellow of hazards or the gold of keys.

// By the air of a stage (game.air.air): the default list.
export const LIFE = {
  plankton: [
    ['fish', 'shaft', 5, 30, 0.7, 1.5, 3.0, ['#12c8ff', '#ff3fd0', '#5cf06a', '#8a5bff'], '#eafcff', 0.4],
    ['jelly', 'shaft', 3, 4, 0.95, 1.6, 0.5, ['#c07bff', '#35e6ff', '#ff78d4'], '#ffffff', 0.7],
    ['manta', 'hall', 2, 1, 2.5, 0.3, 2.2, ['#1a3f8f', '#4a2a96'], '#9ff4ff', 0.45],
    ['fish', 'hall', 2, 34, 0.6, 1.5, 2.6, ['#12c8ff', '#ff3fd0', '#5cf06a'], '#eafcff', 0.4],
    ['jelly', 'hall', 1, 5, 1.0, 2.0, 0.45, ['#c07bff', '#35e6ff'], '#ffffff', 0.7],
  ],
  bubbles: [
    ['fish', 'shaft', 5, 28, 0.74, 1.5, 2.8, ['#4f86c9', '#2f9e97', '#8fb7d6'], '#f2fbff', 0.2],
    ['jelly', 'shaft', 2, 4, 0.95, 1.6, 0.45, ['#6fc4ff', '#62e6c8', '#b79cff'], '#ffffff', 0.45],
    ['manta', 'hall', 1, 1, 2.6, 0.3, 2.0, ['#274a63'], '#d9f1f2', 0.12],
    ['eel', 'hall', 1, 2, 4.2, 1.2, 2.4, ['#3f8f86', '#4b6fa8'], '#dff7e8', 0.25],
    ['fish', 'hall', 2, 30, 0.62, 1.4, 2.4, ['#4f86c9', '#8fb7d6', '#2f9e97'], '#f2fbff', 0.2],
  ],
  snow: [
    ['bird', 'shaft', 4, 9, 0.8, 1.6, 5.0, ['#2c4f8c', '#27407a'], '#ffffff', 0.1],
    ['butterfly', 'shaft', 4, 13, 0.55, 1.6, 1.5, ['#a66bff', '#ff8ad8', '#4fd8ff'], '#f4ffff', 0.6],
    ['bird', 'hall', 2, 8, 0.8, 1.7, 4.6, ['#2c4f8c', '#27407a'], '#ffffff', 0.1],
    ['butterfly', 'low', 2, 14, 0.5, 1.6, 1.2, ['#a66bff', '#ff8ad8', '#4fd8ff'], '#f4ffff', 0.6],
  ],
  // dust (mines, caves): bats and fireflies, never butterflies (a dark dusty shaft has no flowers)
  dust: [
    ['bat', 'shaft', 5, 9, 0.85, 1.6, 4.6, ['#8d6a56', '#75596a'], '#d9a884', 0.12],
    ['firefly', 'shaft', 3, 14, 0.3, 1.8, 0.5, ['#e4f58c', '#f2ee9a'], '#fffbe6', 1],
    ['bat', 'hall', 2, 8, 0.85, 1.6, 4.2, ['#8d6a56', '#75596a'], '#d9a884', 0.12],
    ['firefly', 'low', 3, 16, 0.28, 2.0, 0.35, ['#e4f58c', '#f2ee9a'], '#fffbe6', 1],
  ],
  wisp: [
    ['bird', 'shaft', 5, 10, 0.82, 1.7, 5.4, ['#3b5f9e', '#2f4f86', '#4a78b8'], '#fff6ea', 0.1],
    ['bird', 'hall', 2, 9, 0.82, 1.8, 4.6, ['#3b5f9e', '#4a78b8'], '#fff6ea', 0.1],
    ['butterfly', 'low', 3, 14, 0.5, 1.7, 1.3, ['#ff9ad0', '#7cc4ff', '#ffffff', '#c79bff'], '#ffffff', 0.15],
  ],
  rain: [
    ['bird', 'shaft', 5, 9, 0.82, 1.7, 5.8, ['#c9cbe6', '#aab0d8'], '#ffffff', 0.12],
    ['bird', 'hall', 2, 9, 0.82, 1.8, 5.0, ['#c9cbe6', '#aab0d8'], '#ffffff', 0.12],
    ['butterfly', 'low', 2, 12, 0.48, 1.6, 1.2, ['#bfc6ff', '#e6d2ff'], '#ffffff', 0.6],
  ],
  spark: [
    ['butterfly', 'shaft', 5, 16, 0.6, 1.7, 1.7, ['#ff5fa8', '#49c8ff', '#8f6bff', '#5ff0a0', '#ffffff'], '#ffffff', 0.45],
    ['eel', 'shaft', 2, 1, 3.6, 0.5, 3.2, ['#e04bd0', '#2fb7ff'], '#ffffff', 0.4],
    ['eel', 'hall', 2, 2, 4.6, 1.3, 2.8, ['#e04bd0', '#2fb7ff', '#5ff0a0'], '#ffffff', 0.4],
    ['butterfly', 'low', 3, 15, 0.56, 1.8, 1.4, ['#ff5fa8', '#49c8ff', '#8f6bff', '#5ff0a0', '#ffffff'], '#ffffff', 0.45],
  ],
};

// A stage of its own (by level.id) overrides the list of its air, so a remix need not share its source stage's creatures.
// Its colours are taken as they are (no remix tint). Drakes: size is the length they would like, in blocks; they get
// shorter when their loop is narrower. Fireflies: size is the half width of the glow, colours the halo, belly the hot core.
const BATS_EMBER = ['#2a2426', '#33292a', '#241f22'], EMBER = '#8a3b22';
const FROST_BIRDS = ['#f4f8ff', '#d9e8f8', '#b9d3ee'], FROST_MOTE = ['#9fdcff', '#bfe9ff', '#8fc4ff'];
export const STAGE = {
  'blast-shift': [                                                              // drakes first: they need the most room
    ['drake', 'shaft', 2, 1, 6.0, 0, 3.6, ['#2b2325', '#30282a'], '#c4612f', 0.55],
    ['drake', 'hall', 1, 2, 6.4, 0, 3.2, ['#2b2325', '#332626'], '#c4612f', 0.55],
    ['bat', 'shaft', 5, 9, 0.85, 1.6, 4.6, BATS_EMBER, EMBER, 0.3],
    ['bat', 'hall', 2, 8, 0.85, 1.6, 4.2, BATS_EMBER, EMBER, 0.3],
  ],
  'deep-mine': [
    ['bat', 'shaft', 5, 9, 0.85, 1.6, 4.6, ['#8d6a56', '#75596a'], '#d9a884', 0.12],
    ['firefly', 'shaft', 3, 14, 0.3, 1.8, 0.5, ['#e4f58c', '#f2ee9a'], '#fffbe6', 1],
    ['bat', 'hall', 2, 8, 0.85, 1.6, 4.2, ['#8d6a56', '#75596a'], '#d9a884', 0.12],
    ['firefly', 'low', 3, 16, 0.28, 2.0, 0.35, ['#e4f58c', '#f2ee9a'], '#fffbe6', 1],
  ],
  // frost watchers: nothing lives this deep in the glacier but the watchers (levels/feel). One small group of pale cliff
  // birds wheels at the opening at the top; below it only motes of frost light drift like breath.
  'frost-watchers': [
    ['bird', 'top', 1, 4, 0.7, 1.4, 4.6, FROST_BIRDS, '#ffffff', 0.1],
    ['firefly', 'shaft', 4, 12, 0.3, 1.8, 0.5, FROST_MOTE, '#f4fcff', 1],
    ['firefly', 'low', 2, 16, 0.28, 2.0, 0.35, FROST_MOTE, '#f4fcff', 1],
  ],
  // geode heart: cave bats gone pale and rose from living inside the stone, and lure lights: motes that hang where the
  // glitter is, more of them and warmer the deeper you go, so they seem to lead you on (levels/feel)
  'geode-heart': [
    ['bat', 'top', 2, 8, 0.85, 1.6, 4.4, ['#e6d4ec', '#d8c2e4'], '#ffb8dc', 0.3],
    ['firefly', 'shaft', 5, 12, 0.3, 1.7, 0.6, ['#c9a2ff', '#ff9ede'], '#fff4fb', 1],
    ['bat', 'hall', 1, 7, 0.85, 1.6, 4.0, ['#e6d4ec', '#d8c2e4'], '#ffb8dc', 0.3],
    ['firefly', 'low', 3, 18, 0.3, 2.2, 0.4, ['#ffb0e0', '#ffd9cc'], '#fffaf2', 1],
  ],
  'rimeglass-rift': [
    ['drake', 'shaft', 1, 1, 6.2, 0, 3.6, ['#5d7591'], '#1f5d9c', 0.3, 'frost'],
    ['drake', 'hall', 1, 1, 6.6, 0, 3.2, ['#5d7591'], '#1f5d9c', 0.3, 'frost'],
    ['bird', 'shaft', 4, 9, 0.8, 1.6, 5.0, FROST_BIRDS, '#ffffff', 0.1],
    ['firefly', 'shaft', 4, 12, 0.3, 1.8, 0.5, FROST_MOTE, '#f4fcff', 1],
    ['bird', 'hall', 2, 8, 0.8, 1.7, 4.6, FROST_BIRDS, '#ffffff', 0.1],
    ['firefly', 'low', 2, 16, 0.28, 2.0, 0.35, FROST_MOTE, '#f4fcff', 1],
  ],
  // sunlit shallows: small reef fish in daylight and one sandy ray over the lagoon floor; no jellies or eels (those are the deep)
  'sunlit-shallows': [
    ['fish', 'shaft', 4, 24, 0.66, 1.4, 3.0, ['#1f7fe0', '#ff7fa6', '#ffffff', '#2fbfa8'], '#ffffff', 0.15],
    ['manta', 'hall', 1, 1, 2.2, 0.3, 2.0, ['#7a9fae'], '#ffffff', 0.05],
    ['fish', 'hall', 2, 26, 0.56, 1.4, 2.4, ['#1f7fe0', '#ff7fa6', '#ffffff'], '#ffffff', 0.15],
  ],
  'storm-front': [
    ['bird', 'shaft', 5, 9, 0.82, 1.7, 5.8, ['#c9cbe6', '#aab0d8'], '#ffffff', 0.12],
    ['bird', 'hall', 2, 9, 0.82, 1.8, 5.0, ['#c9cbe6', '#aab0d8'], '#ffffff', 0.12],
    ['firefly', 'low', 3, 18, 0.28, 2.2, 0.35, ['#d2f77a', '#e8f88a'], '#fbffe4', 1],
  ],
  // lantern dusk: the last birds going home to roost at the top, then only fireflies, thickest low over the fields. The
  // small blue-white ones near the top read as the first stars.
  'lantern-dusk': [
    ['firefly', 'top', 4, 14, 0.16, 2.6, 0.12, ['#dfe6ff', '#c9d4ff'], '#ffffff', 1],
    ['bird', 'top', 1, 5, 0.8, 1.6, 4.2, ['#4b4a7c', '#5a5488'], '#e6b6c6', 0.05],
    ['firefly', 'shaft', 9, 16, 0.3, 2.4, 0.45, ['#c8f25a', '#e0f07a'], '#f2ff9c', 1],
    ['firefly', 'hall', 3, 18, 0.28, 2.4, 0.35, ['#c8f25a', '#e0f07a'], '#f2ff9c', 1],
    ['firefly', 'low', 5, 20, 0.28, 2.2, 0.3, ['#bcf04e', '#d6f268'], '#eeff90', 1],
  ],
  // the night before: midwinter midnight. No insects and no birds: what drifts here are slow warm sparks off the chimneys
  'the-night-before': [
    ['firefly', 'shaft', 7, 12, 0.26, 2.2, 0.35, ['#ffb98a', '#ffd2b4'], '#fff1e4', 1],
    ['firefly', 'low', 3, 14, 0.24, 2.2, 0.3, ['#ffb98a', '#ffd2b4'], '#fff1e4', 1],
  ],
  'midnight-cathedral': [
    ['fish', 'shaft', 3, 22, 0.74, 1.5, 2.6, ['#2c405a', '#26404a'], '#9fb2c2', 0.08],
    ['jelly', 'shaft', 4, 4, 1.0, 1.6, 0.42, ['#5fe0ff', '#8c9cff', '#6effd6'], '#ffffff', 1],
    ['eel', 'shaft', 2, 1, 3.8, 0.5, 2.6, ['#1d2a3a', '#232c40'], '#7fe8ff', 0.4],
    ['manta', 'hall', 1, 1, 2.8, 0.3, 1.8, ['#121822'], '#4a6278', 0.06],
    ['eel', 'hall', 2, 2, 4.4, 1.2, 2.2, ['#1d2a3a', '#232c40'], '#7fe8ff', 0.35],
    ['jelly', 'hall', 2, 5, 1.05, 2.0, 0.4, ['#5fe0ff', '#8c9cff'], '#ffffff', 1],
  ],
  // the loom: ribbon eels like loose threads, butterflies, and low motes of every colour of the yarn
  'unravelling-loom': [
    ['butterfly', 'shaft', 5, 16, 0.6, 1.7, 1.7, ['#ff5fa8', '#49c8ff', '#8f6bff', '#5ff0a0', '#ffffff'], '#ffffff', 0.45],
    ['eel', 'shaft', 2, 1, 3.6, 0.5, 3.2, ['#e04bd0', '#2fb7ff'], '#ffffff', 0.4],
    ['eel', 'hall', 2, 2, 4.6, 1.3, 2.8, ['#e04bd0', '#2fb7ff', '#5ff0a0'], '#ffffff', 0.4],
    ['butterfly', 'low', 2, 15, 0.56, 1.8, 1.4, ['#ff5fa8', '#49c8ff', '#8f6bff', '#5ff0a0', '#ffffff'], '#ffffff', 0.45],
    ['firefly', 'hall', 2, 18, 0.3, 2.4, 0.4, ['#ff7ad9', '#7ad8ff', '#b49bff', '#8affc0'], '#ffffff', 1],
  ],
};

// The species the shaders know (KIND define in fx-life.js), and how each one reacts to someone passing (src/fx-react.js):
// 'scatter' bursts out and regroups behind, 'turn' looks round and follows, 'drift' is pushed along by the wake.
export const KIND = { fish: 0, manta: 1, jelly: 2, bird: 3, bat: 4, butterfly: 5, eel: 6, drake: 7, firefly: 8 };
export const REACT = { fish: 'scatter', manta: 'drift', jelly: 'drift', bird: 'scatter', bat: 'scatter', butterfly: 'drift', eel: 'drift', drake: 'turn', firefly: 'drift' };

/** The rows a stage uses: its own, else those of its air. */
export function lifeRows(levelId, air) { return STAGE[levelId] || LIFE[air || 'dust'] || null; }
