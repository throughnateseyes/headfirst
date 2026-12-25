// HEADFIRST reactions (docs/DEPTH.md section 38): how each world answers a player falling past, and how it greets a landing.
// Data only, no three.js: src/fx-react.js reads it, tools and other agents may too.
//
// Every world has
//   reactions  [{ name, trigger, strength 0..1, colours, note }]: what a player sees and hears, for people
//   landing    { name, strength, colours, note, sig, speed }: the payoff in the pool and on the floor
//   gl         the numbers the shaders use (see fx-react.js): ring [speed, width, life s, gain], weights [mark, crack,
//              plain wall, bow], wake [radius, swirl, pull, glow, aside], c1 / c2 (rings), land colour, burst { colour, fall,
//              size, glint }, frost (ice), flash (storm), bands (rainbow)
// Colours never wear hazard red or yellow nor key gold: blues, violets, greens, pinks, whites and pale warm whites only.
// A stage may override any of it in STAGE, by level id; anything else falls back on its world, and a world by its air.

export const SIG = { reef: 1, ice: 2, mine: 3, cathedral: 4, sky: 5, storm: 6, rainbow: 7 };
export const BAND_H = 20;                 // the rainbow stages: one colour band every this many blocks (3 a second at most)
// the notes of the bands, as steps of a major pentatonic scale over C5: a tune that rises and falls as you go down
export const TUNE = [0, 2, 4, 7, 9, 7, 4, 2, 4, 7, 9, 12, 9, 7, 4, 7, 4, 2, 0, 2];
export const BAND_COLOURS = ['#ff5fc8', '#b06bff', '#5f8bff', '#39d6ff', '#3fe8b0', '#7cf07a'];

export const WORLD = {
  reef: {
    reactions: [
      { name: 'school burst', trigger: 'falling within a few blocks of a school', strength: 0.7, colours: ['school'], note: 'the fish ahead scatter every which way and close up again behind you' },
      { name: 'plankton wake', trigger: 'falling through the water', strength: 0.6, colours: ['#58f4ff', '#b78cff'], note: 'glowing specks part round you, swirl in two eddies and glow brighter where you went' },
      { name: 'coral ring', trigger: 'falling past the reef', strength: 0.8, colours: ['#1ee4ff', '#ff3ccf'], note: 'the veins and corals light in cyan and magenta in a ring that keeps just ahead of you, and glow on a moment after you' },
      { name: 'bloop', trigger: 'a school bursting', strength: 0.3, colours: [], note: 'a soft rising bubble note under the music' },
    ],
    landing: { name: 'reef ripple', strength: 1, colours: ['#1ee4ff', '#ff3ccf'], note: 'a thin front of cyan to magenta light runs out over the sand and stays in the coral lines, ripples follow it, the hall fish jump away and come back', sig: SIG.reef, speed: 7 },
    gl: { ring: [8, 1.3, 1.8, 2.0], weights: [1.0, 0.3, 0.2, 1.0], wake: [2.6, 2.4, 1.6, 1.6, 0.9], block: 2.4, c1: '#1ee4ff', c2: '#ff3ccf', land: '#1ee4ff', burst: { colour: '#8affe0', fall: 1.2, size: 0.07, glint: 0.6 } },
  },
  ice: {
    reactions: [
      { name: 'ice ring', trigger: 'passing a wall', strength: 0.8, colours: ['#bfe8ff', '#7fc8ff'], note: 'a ring of cold light runs out through the cracks in the ice from where you went by' },
      { name: 'crystal glint', trigger: 'falling past a crystal or lamp', strength: 0.6, colours: ['#e8f8ff'], note: 'the crystal flares and chimes once, a high glassy note' },
      { name: 'frost edge', trigger: 'falling very fast', strength: 0.5, colours: ['#dff4ff'], note: 'feathery frost creeps in at the very edge of the view and melts away when you slow down' },
      { name: 'watchers turn', trigger: 'falling past a giant frozen eye (stages with watchers)', strength: 0.9, colours: ['own', '#8cd8ff'], note: 'the eyes in the walls slide round to follow you, slowly from far off, then lock on as you pass: the pupil narrows, a lid lowers a touch, a cold rim lights round the iris' },
      { name: 'snow swirl', trigger: 'falling through snow', strength: 0.6, colours: ['#ffffff'], note: 'loose snow is pushed aside and curls into your wake' },
    ],
    landing: { name: 'cracks of light', strength: 1, colours: ['#d8f4ff'], note: 'light races out through the cracks and frozen rings of the ice floor, a cascade of glassy notes', sig: SIG.ice, speed: 11 },
    gl: { ring: [14, 0.9, 1.4, 2.2], weights: [0.6, 1.0, 0.25, 1.0], wake: [2.4, 2.8, 2.2, 0.4, 0.8], c1: '#bfe8ff', c2: '#7fc8ff', land: '#d8f4ff', burst: { colour: '#e8f8ff', fall: -0.4, size: 0.05, glint: 1 }, frost: 1, block: 0.5 },
  },
  mine: {
    reactions: [
      { name: 'lanterns answer', trigger: 'falling past a fire, lantern or work light', strength: 0.7, colours: ['#ffa640'], note: 'flames lean away from the wind you drag and wobble back, lanterns and work lights brighten as you go by' },
      { name: 'bats scatter', trigger: 'falling near a colony', strength: 0.7, colours: ['own'], note: 'bats burst away in all directions with a soft flutter' },
      { name: 'dust from beams', trigger: 'skimming a beam or ledge', strength: 0.5, colours: ['#c9b59f'], note: 'a puff of dust shakes loose and trickles down' },
      { name: 'embers pulled', trigger: 'falling through embers', strength: 0.7, colours: ['own'], note: 'embers from further round are sucked into your wake and stream down after you' },
    ],
    landing: { name: 'lantern wave', strength: 1, colours: ['#ff8c1a'], note: 'a thin ring of lantern amber runs over the floor, glowing on in its cracks, and the lanterns flare one after another, a low warm thrum', sig: SIG.mine, speed: 6 },
    gl: { ring: [6, 1.5, 1.4, 1.6], weights: [0.8, 0.2, 0.08, 0.8], wake: [2.6, 1.8, 3.4, 2.0, 0.6], block: 0.8, c1: '#ffa040', c2: '#e0702a', land: '#ff8c1a', burst: { colour: '#c9b59f', fall: 4.5, size: 0.06, glint: 0 } },
  },
  cathedral: {
    reactions: [
      { name: 'candles lean', trigger: 'falling past a flame or lamp', strength: 0.5, colours: ['own'], note: 'candle flames and their glow lean away and settle back' },
      { name: 'bell hum', trigger: 'passing a lit window or lamp', strength: 0.4, colours: [], note: 'a low bell hum answers, never more than one every few seconds' },
      { name: 'light ripples', trigger: 'passing a wall', strength: 0.7, colours: ['#8fd8ff', '#c6b8ff'], note: 'ripples of light like light through water follow you down the stone' },
    ],
    landing: { name: 'candles wake', strength: 1, colours: ['#ffc98a'], note: 'a warm glow runs through the joints of the stone and the candles and lamps round the pool light one by one, a deep bell', sig: SIG.cathedral, speed: 6 },
    gl: { ring: [7, 1.6, 2.2, 1.8], weights: [1.0, 0.4, 0.15, 0.8], wake: [2.4, 1.6, 1.2, 0.8, 0.7], block: 0.4, c1: '#8fd8ff', c2: '#c6b8ff', land: '#ffc98a', burst: { colour: '#d8f6ff', fall: -1.6, size: 0.06, glint: 0.3 } },
  },
  sky: {
    reactions: [
      { name: 'clouds open', trigger: 'falling through cloud', strength: 0.6, colours: ['own'], note: 'puffs of cloud curl open round you and close again' },
      { name: 'birds peel off', trigger: 'falling near a flock', strength: 0.7, colours: ['own'], note: 'the flock breaks, birds peel off left and right, with a soft flutter' },
      { name: 'wind sheen', trigger: 'passing a wall', strength: 0.3, colours: ['#ffffff'], note: 'a faint bright sheen follows you down the painted sky' },
    ],
    landing: { name: 'wind ring', strength: 1, colours: ['own', '#ffd0ea'], note: 'a ring of wind runs out from the pool flattening grass and crops field by field, they spring back with a sheen, petals and seeds fly up, butterflies and birds lift off, an airy chord', sig: SIG.sky, speed: 7 },
    gl: { ring: [10, 2.0, 1.2, 0.9], weights: [0.3, 0.1, 0.12, 0.5], wake: [3.5, 1.2, 0.8, 0.0, 1.4], block: 0.2, c1: '#ffffff', c2: '#cfe6ff', land: '#eaffe0', burst: { colour: '#ffffff', fall: 0.8, size: 0.06, glint: 0 }, landBurst: { colour: '#ffd0ea', fall: -0.5, size: 0.09, spread: 3.5 } },
  },
  storm: {
    reactions: [
      { name: 'rain aside', trigger: 'falling through rain', strength: 0.6, colours: ['own'], note: 'the rain is pushed aside round you' },
      { name: 'birds peel off', trigger: 'falling near a flock', strength: 0.7, colours: ['own'], note: 'birds peel away from your path' },
      { name: 'distant lightning', trigger: 'a close pass by a ledge, at speed (one every 7 s at most)', strength: 0.6, colours: ['#d8deff'], note: 'far below a soft flash lights the walls twice, and thunder rolls in a moment later' },
    ],
    landing: { name: 'wind and rain ring', strength: 1, colours: ['own', '#cfe0ff'], note: 'a ring of wind flattens the wet grass, rain bounces outward off it, and one soft far flash answers with a roll of thunder', sig: SIG.storm, speed: 8 },
    gl: { ring: [12, 1.8, 1.2, 1.0], weights: [0.3, 0.2, 0.1, 0.5], wake: [3.0, 0.4, 0.6, 0.0, 1.6], block: 0.2, c1: '#d8deff', c2: '#b8c4ff', land: '#d8e4ff', burst: { colour: '#dfe6ff', fall: 2.0, size: 0.05, glint: 0 }, landBurst: { colour: '#cfe0ff', fall: 5.0, size: 0.06, spread: 3.0 }, flash: 1 },
  },
  rainbow: {
    reactions: [
      { name: 'band notes', trigger: 'crossing a colour band (every 20 blocks)', strength: 0.8, colours: BAND_COLOURS, note: 'each band lights up as a ring of its colour and plays its note, so a fall plays a tune' },
      { name: 'thread wake', trigger: 'falling through sparks and threads', strength: 0.5, colours: ['own'], note: 'sparks swirl into your wake' },
      { name: 'creatures drift', trigger: 'falling near butterflies or eels', strength: 0.5, colours: ['own'], note: 'butterflies tumble aside, eels swing away' },
    ],
    landing: { name: 'ring lights', strength: 1, colours: ['own'], note: 'a thin front runs outward and each painted ring lights in its own pure colour one after another, a quick run up the scale', sig: SIG.rainbow, speed: 7 },
    gl: { block: 0.5, ring: [9, 1.4, 1.6, 1.5], weights: [0.5, 0.4, 0.2, 0.6], wake: [2.6, 2.4, 1.2, 1.0, 0.8], c1: '#ff7ad9', c2: '#5fd8ff', land: '#ffffff', burst: { colour: 'band', fall: 0.6, size: 0.06, glint: 1 }, bands: 1 },
  },
};

// stage -> world
export const STAGE_WORLD = {
  'neon-reef': 'reef', 'riptide-bloom': 'reef', 'sunlit-shallows': 'reef',
  'frost-watchers': 'ice', 'rimeglass-rift': 'ice',
  'the-night-before': 'ice',
  'geode-heart': 'ice',                 // crystal answers like ice does: light in the cracks and glassy notes
  'deep-mine': 'mine', 'blast-shift': 'mine',
  'midnight-cathedral': 'cathedral', 'sunken-clockwork-cathedral': 'cathedral',
  'balloon-sky': 'sky', 'storm-front': 'storm', 'lantern-dusk': 'sky',
  'chroma-vortex': 'rainbow', 'unravelling-loom': 'rainbow',
};
// a stage nobody named here: by the kind of air it has (game.air.air)
export const AIR_WORLD = { plankton: 'reef', bubbles: 'cathedral', snow: 'ice', dust: 'mine', wisp: 'sky', rain: 'storm', spark: 'rainbow' };

const DRAKE = { name: 'dragon notices', trigger: 'falling near a drake', strength: 0.9, colours: [], note: 'the drake turns its head to follow you and calls once, low and rough' };
// per stage overrides of WORLD (merged one level deep into gl)
export const STAGE = {
  'riptide-bloom': { gl: { c1: '#62e6c8', c2: '#6fc4ff', land: '#9ff4ee' } },
  // daylight: a ring of pale aqua and peach instead of cyan and magenta, and a cannonball splash of droplets that fall back
  'sunlit-shallows': { landing: { ...WORLD.reef.landing, name: 'cannonball', colours: ['#dffcff', '#ffd9c4'], note: 'a crown of white and aqua drops jumps up and falls back, a pale ring of light runs out over the sand and the hall fish jump away' }, gl: { c1: '#c8fbff', c2: '#ffd0b8', land: '#dffcff', landBurst: { colour: '#e8fdff', fall: 6, size: 0.09, spread: 4 } } },
  // only stages with drakes get the drake reaction (Deep Mine has none)
  'blast-shift': { reactions: [...WORLD.mine.reactions, DRAKE], landing: { ...WORLD.mine.landing, name: 'molten ring', colours: ['#ff3c08'], note: 'molten orange races out through the cracks of the floor and the crater rims flare, a low boom' }, gl: { land: '#ff3c08', c1: '#ff8a3a', burst: { colour: '#9a8c84', fall: 4.5, size: 0.06, glint: 0 } } },
  // the sky at lamplight: the same soft wind, but what answers is light. The lamps flare one after another as the ring passes
  'lantern-dusk': {
    reactions: [...WORLD.sky.reactions, { name: 'lamps brighten', trigger: 'falling past a lit balloon, lantern or lamp', strength: 0.6, colours: ['own'], note: 'the glow round each light swells as you come down to it and settles again once you are past' }],
    landing: { ...WORLD.sky.landing, name: 'lamplight ring', colours: ['own', '#ffd9b4'], note: 'a ring of wind runs out over the dark fields, the lamps round the pond swell one after another, seeds drift up, an airy chord' },
    gl: { ring: [8, 2.2, 1.6, 1.3], c1: '#ffd2b0', c2: '#c9b4ff', land: '#ffd9b4', burst: { colour: '#e6d4ff', fall: 0.5, size: 0.05, glint: 0.3 }, landBurst: { colour: '#ffd9b4', fall: -0.6, size: 0.07, spread: 3.5 } },
  },
  'sunken-clockwork-cathedral': { gl: { c1: '#7fe0ff', c2: '#9fb8ff' } },
  'geode-heart': {
    reactions: [
      { name: 'facet ring', trigger: 'passing a wall', strength: 0.8, colours: ['#ffb4e6', '#c9a2ff'], note: 'a ring of rose and violet light runs from facet to facet just ahead of you, as if the stone were showing the way down' },
      { ...WORLD.ice.reactions.find((r) => r.name === 'crystal glint'), colours: ['#ffe6f6'] },
      WORLD.mine.reactions.find((r) => r.name === 'bats scatter'),
    ],
    landing: { ...WORLD.ice.landing, name: 'geode wakes', colours: ['#ffd9ee'], note: 'pale rose light races out through the bands of the agate floor and the crystals round it flare one after another, a cascade of glassy notes' },
    gl: { c1: '#ffb4e6', c2: '#c9a2ff', land: '#ffd9ee', burst: { colour: '#ffe6f6', fall: -0.4, size: 0.05, glint: 1 }, frost: 0 },
  },
  'the-night-before': {
    reactions: [
      { name: 'lights chase', trigger: 'passing a wall', strength: 0.7, colours: ['own'], note: 'the painted bulbs and windows brighten in a ring that keeps just ahead of you' },
      WORLD.ice.reactions.find((r) => r.name === 'snow swirl'),
      { name: 'sleigh bells', trigger: 'coming down on the sleigh', strength: 0.9, colours: [], note: 'bells jingle about a second before you reach the height the sleigh crosses at' },
    ],
    landing: { ...WORLD.ice.landing, name: 'the tree lights up', colours: ['#ffe2c4', 'own'], note: 'warm pale light runs out over the ice and the snow, the big tree lights bulb by bulb from the bottom to the star, then the eaves of every cottage follow', speed: 8 },
    gl: { ring: [9, 1.6, 1.6, 1.6], c1: '#ffe2c4', c2: '#c4d8ff', land: '#ffe2c4', burst: { colour: '#f4f8ff', fall: 1.6, size: 0.06, glint: 0.4 }, landBurst: { colour: '#f4f8ff', fall: 2.2, size: 0.08, spread: 3.6 }, frost: 0 },
  },
  'rimeglass-rift': { reactions: [...WORLD.ice.reactions, { ...DRAKE, note: 'the frost drake turns its head to follow you and calls once, low and rough' }], gl: { c1: '#a8dcff' } },
};

/** The reactions of a stage: its own overrides over its world, the world found by id or by air. */
export function reactFor(levelId, air) {
  const name = STAGE_WORLD[levelId] || AIR_WORLD[air] || 'mine', w = WORLD[name], s = STAGE[levelId] || {};
  return { world: name, ...w, ...s, gl: { ...w.gl, ...(s.gl || {}) } };
}
