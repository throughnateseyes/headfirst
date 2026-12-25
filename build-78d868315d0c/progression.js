// HEADFIRST progression: what each stage asks of the player, and what is new about it.
// Contract: docs/DEPTH.md sections 20 and 27 to 33. Everything is derived from the recipe, so a new level needs
// no hand-written text; `recipe.teaches` (string or list of strings) overrides `introduces`.

const layersOf = (r) => (r && Array.isArray(r.layers) ? r.layers : []);
const gen = (l) => l.gen || l.type || l.kind || '';
const countOf = (l) => (Number.isFinite(+l.count) ? Math.max(1, +l.count) : 1);
// A field may be a count, a list, an object with a count, or a flag. Returns how many.
const amount = (v) => {
  if (v == null || v === false) return 0;
  if (Array.isArray(v)) return v.length;
  if (typeof v === 'number') return Number.isFinite(v) ? Math.max(0, v) : 0;
  if (typeof v === 'object') {
    if (Number.isFinite(+v.count)) return Math.max(0, +v.count);
    if (Number.isFinite(+v.n)) return Math.max(0, +v.n);
    return v.enabled === false || v.off === true ? 0 : 1;
  }
  return v ? 1 : 0;
};
const MAX_D = 11;   // the meter's top (levelgen MAX_TIER); campaign() takes the live value

// What a recipe contains, as numbers the mechanic tests read.
function features(r) {
  const f = { spiral: 0, veil: 0, movers: 0, fastMovers: 0, beams: 0, shelves: 0, wind: 0, plates: 0, timed: 0,
    pendulum: 0, gears: 0, grid: 0, dark: false,
    keys: 0, stream: 0, mirror: 0, warps: 0, ceiling: 0 };
  for (const l of layersOf(r)) {
    const g = gen(l), n = countOf(l);
    if (g === 'spiral' || g === 'steps') f.spiral += n;
    else if (g === 'veil') f.veil += n;
    else if (g === 'beams') f.beams += n;
    else if (g === 'shelves') f.shelves += n;
    else if (g === 'wind') f.wind += n;
    else if (g === 'plates') f.plates += n;
    else if (g === 'grid') f.grid += n;
    // Round 6 mechanics, if the generator ever writes them as layers (DEPTH.md 28 to 32)
    else if (g === 'keys' || g === 'key') f.keys += Number.isFinite(+l.count) ? +l.count : 1;
    else if (g === 'stream' || g === 'streams' || g === 'slipstream') f.stream += n;
    else if (g === 'mirror' || g === 'mirrors') f.mirror += n;
    else if (g === 'warps' || g === 'warp' || g === 'rings') f.warps += n;
    else if (g === 'ceiling') f.ceiling += 1;
    else if (g === 'movers') {
      if (l.timed) { f.timed += n; if (l.style === 'pendulum') f.pendulum += n; }
      else {
        f.movers += n;
        if (l.style === 'gear') f.gears += n;
        if (+l.speed > 1) f.fastMovers += n;
      }
    }
  }
  const zones = Array.isArray(r && r.zones) ? r.zones.filter(Boolean) : [];
  const zk = (k) => zones.filter((z) => z.kind === k || z.type === k).length;
  f.wind += zk('wind');
  // Round 6: top-level recipe fields, or the LevelData shapes themselves when handed a built level
  // (keys, lid, warps, ceiling as in DEPTH.md 28, 31, 32; stream and mirror as zones, 29 and 30).
  f.stream += zk('stream') + amount(r && (r.streams || r.slipstreams || r.stream));
  f.mirror += zk('mirror') + amount(r && (r.mirrors || r.mirror));
  f.keys += amount(r && r.keys) || (r && r.lid ? 1 : 0);
  f.warps += amount(r && (r.warps || r.rings));
  f.ceiling += amount(r && r.ceiling);
  const vis = r && r.theme && r.theme.visibility;
  f.dark = !!(vis && (vis.range || vis.dark || vis === true));
  return f;
}

// Ordered as a player meets them; `test` reads the features above.
const MECHANICS = [
  { id: 'spiral', tip: 'Follow the stair down', label: 'Spiral stair', blurb: 'Ledges wind down the shaft', test: (f) => f.spiral > 0 },
  { id: 'veil', tip: 'Clouds hide blocks', label: 'Mist', blurb: 'Clouds hide what is below', test: (f) => f.veil > 0 },
  { id: 'movers', tip: 'Dodge sliding blocks', label: 'Moving blocks', blurb: 'Blocks slide across the shaft', test: (f) => f.movers > 0 },
  { id: 'beams', tip: 'Slip past the beams', label: 'Beams', blurb: 'Timbers span the shaft', test: (f) => f.beams > 0 },
  { id: 'shelves', tip: 'Ledges stick out', label: 'Ledges', blurb: 'Shelves jut from the walls', test: (f) => f.shelves > 0 },
  { id: 'wind', tip: 'Steer against the wind', label: 'Wind', blurb: 'Gusts push you sideways: lean into them', test: (f) => f.wind > 0 },
  { id: 'plates', tip: 'Find the gap', label: 'Floors with a gap', blurb: 'Solid plates with one way through', test: (f) => f.plates > 0 },
  { id: 'timed', tip: 'Time the gates', label: 'Timed gates', blurb: 'They open and close: brake or dive to hit the gap', test: (f) => f.timed > 0 },
  { id: 'dark', tip: 'You only see close', label: 'Darkness', blurb: 'You only see what is close', test: (f) => f.dark },
  { id: 'grid', tip: 'Thread the lattice', label: 'Lattice', blurb: 'A grid of blocks to thread', test: (f) => f.grid > 0 },
  { id: 'gears', tip: 'Dodge the gears', label: 'Gears', blurb: 'Turning gears sweep the shaft', test: (f) => f.gears > 0 },
  { id: 'pendulum', tip: 'Dodge the swing', label: 'Pendulums', blurb: 'Swinging weights cross your line', test: (f) => f.pendulum > 0 },
  { id: 'strong-wind', tip: 'Gusts change sides', label: 'Strong wind', blurb: 'Gust after gust, from changing sides', test: (f) => f.wind >= 3 },
  { id: 'fast-movers', tip: 'Blocks move faster', label: 'Faster blocks', blurb: 'Moving blocks at a higher speed', test: (f) => f.fastMovers > 0 },
  { id: 'gauntlet', tip: 'Gates back to back', label: 'Gate run', blurb: 'Three or more timed gates in one drop', test: (f) => f.timed >= 3 },
  { id: 'dark-gates', tip: 'Gates in the dark', label: 'Gates in the dark', blurb: 'A gate run you only see up close', test: (f) => f.dark && f.timed >= 3 },
  // Round 6 (DEPTH.md 28 to 32), in the order stages 10 to 12 bring them
  { id: 'keys', label: 'Keys', blurb: 'Collect every key or the pool stays locked', chip: '#ffd23a',
    tip: (f) => `Grab all ${f.keys} gold orbs`, test: (f) => f.keys > 0 },
  { id: 'stream', label: 'Slipstream', blurb: 'Fast air: brake and dive do nothing, so steer early', chip: '#35e0ff',
    tip: 'No braking in blue wind', test: (f) => f.stream > 0 },
  { id: 'warps', label: 'Warp rings', blurb: 'Fall through the ring: the glass around it is solid', chip: '#b9a6ff',
    tip: 'Drop through the ring', test: (f) => f.warps > 0 },
  { id: 'mirror', label: 'Mirror bands', blurb: 'Steering flips inside the magenta band', chip: '#ff3bd4',
    tip: 'Controls flip in magenta', test: (f) => f.mirror > 0 },
  { id: 'ceiling', label: 'The ceiling', blurb: 'It chases you down the shaft: do not stall', chip: '#ff5a1f',
    tip: 'Outrun the orange grid', test: (f) => f.ceiling > 0 },
];

export function mechanicsOf(recipe) {
  const f = features(recipe || {});
  return MECHANICS.filter((m) => m.test(f)).map(({ id, label, blurb }) => ({ id, label, blurb }));
}

// The stage briefing (DEPTH.md 35): one picture and a few words per mechanic. Stages with round 6 mechanics (the ones
// with a chip colour) list all of those, new or not, then the goal; other stages list only what is new.
function briefOf(r, fresh, first) {
  const f = features(r || {});
  const isNew = new Set(fresh.map((m) => m.id));
  const trials = MECHANICS.filter((m) => m.chip && m.test(f));
  const list = trials.length ? trials : MECHANICS.filter((m) => isNew.has(m.id));
  const steps = list.map((m) => ({ id: m.id, tip: typeof m.tip === 'function' ? m.tip(f) : m.tip, chip: m.chip || '', isNew: trials.length > 0 && isNew.has(m.id) }));
  if (trials.length || first) steps.push({ id: 'goal', tip: f.keys > 0 ? 'Land in the blue light' : 'Land in the pool', chip: '#4fd8e0', isNew: false });
  return steps;
}

function teachesOf(r) {
  const t = r && r.teaches;
  if (t == null || t === '') return null;
  const list = (Array.isArray(t) ? t : [t]).map((s) => String(s || '').trim()).filter(Boolean);
  return list.map((label, i) => ({ id: `teaches-${i}`, label, blurb: '' }));
}

// levels: recipes in manifest order. Returns one entry per stage. maxTier: the top of the meter
// (levelgen MAX_TIER); difficulty is clamped to 1 .. maxTier.
export function campaign(levels, maxTier = MAX_D) {
  const top = Math.max(1, Math.round(+maxTier) || MAX_D);
  const seen = new Set();
  return (levels || []).filter(Boolean).map((r, index) => {
    const mechanics = mechanicsOf(r);
    const fresh = mechanics.filter((m) => !seen.has(m.id));
    for (const m of mechanics) seen.add(m.id);
    const d = Math.round(+r.difficulty);
    return {
      id: r.id,
      name: r.name || r.id,
      difficulty: Number.isFinite(d) ? Math.max(1, Math.min(top, d)) : 1,
      index,
      mechanics,
      introduces: teachesOf(r) || fresh,
      brief: briefOf(r, fresh, index === 0),
    };
  });
}
