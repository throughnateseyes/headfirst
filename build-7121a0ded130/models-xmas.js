// Christmas theme (The Night Before). Colours from its wall painting: log brown, snow, window amber, pine green, berry red.
// House rule of the stage: red and white STRIPES are only ever on what kills (levels/feel/the-night-before.json), so
// nothing here that is safe to touch wears them.
import { def } from './models-core.js';
import { boards, shingles, gableX, bricks } from './models-kit.js';

const T = ['christmas'];
const BULBS = ['bulbA', 'bulbB', 'bulbC', 'bulbD'];
const BULB_SLOTS = { bulbA: '#ff4a5a', bulbB: '#4fe08a', bulbC: '#5aa8ff', bulbD: '#ffc861' };

// ---------------------------------------------------------------- the sleigh and its team
// One reindeer, 5 wide and 14 long, hooves off the ground in a gallop. (x, z) its near left corner, `step` its stride.
function reindeer(ctx, x, y, z, step, nose) {
  const { b, P } = ctx;
  const coat = (i, j, k) => P.c('coat', j > y + 7 ? 1 : ctx.h(i, j, k, 5) < 0.22 ? -1 : 0, 0.5), pale = P.c('coat', 3, 0.5), dark = P.c('coat', -3), horn = P.c('horn', 0, 0.5);   // lit from within: they are seen against the night
  b.box(x + 1, y + 5, z + 1, x + 4, y + 9, z + 10, coat);                       // body
  b.box(x + 1, y + 5, z + 2, x + 4, y + 6, z + 9, pale);                        // belly
  b.box(x + 2, y + 8, z, x + 3, y + 10, z + 1, P.hex('#fff4e4'));               // tail
  for (const [lx, lz, s] of [[1, 2, step], [3, 2, -step], [1, 8, -step], [3, 8, step]]) {   // legs, front and back swung apart
    b.line(x + lx, y + 5, z + lz, x + lx, y + 1, z + lz + s * 2, 0, dark);
    b.set(x + lx, y, z + lz + s * 2, P.hex('#221814'));
  }
  b.box(x + 1, y + 7, z + 9, x + 4, y + 12, z + 11, coat);                      // neck
  b.box(x + 1, y + 7, z + 10, x + 4, y + 8, z + 11, P.c('strap'));              // collar
  for (const i of [1, 3]) b.set(x + i, y + 8, z + 11, P.c('bell', 1, 0.8));     // two bells on it
  b.box(x + 1, y + 11, z + 9, x + 4, y + 14, z + 13, coat);                     // head
  b.box(x + 1, y + 11, z + 13, x + 4, y + 13, z + 14, pale);                    // muzzle
  b.set(x + 2, y + 12, z + 14, nose ? P.c('nose', 1, 1) : P.hex('#1c1412'));
  if (nose) { b.set(x + 2, y + 13, z + 14, P.c('nose', 0, 1)); b.set(x + 1, y + 12, z + 14, P.c('nose', 0, 1)); b.set(x + 3, y + 12, z + 14, P.c('nose', 0, 1)); }
  for (const i of [0, 4]) b.set(x + i, y + 12, z + 12, P.hex('#120c0a'));       // eyes
  for (const [i, s] of [[1, -1], [3, 1]]) {                                     // antlers: a beam leaning out and back, three tines
    b.line(x + i, y + 14, z + 10, x + i + s, y + 19, z + 8, 0, horn);
    b.set(x + i, y + 16, z + 11, horn); b.set(x + i, y + 17, z + 12, horn); b.set(x + i + s, y + 18, z + 10, horn);
  }
}

def('sleigh_team', {
  tags: [...T, 'figure', 'flying'], size: [3.125, 3.75, 15], res: 6.4, anchor: 'ceiling',
  slots: { sled: '#e23a50', gold: '#f0c060', coat: '#c0844e', horn: '#f4dcb0', strap: '#b8304a', bell: '#ffd98a', nose: '#ff3030', suit: '#e8303f', fur: '#f6f2ea', skin: '#f0b890', sack: '#8a6a44', wood: '#5e3a22' },
  boxes: [[0.3, 0.3, 0, 2.8, 2.8, 15]],
}, (ctx) => {
  const { b, P } = ctx;
  const red = (x, y, z) => P.c('sled', y > 8 ? 1 : ctx.h(x, y, z, 2) < 0.15 ? -1 : 0), gold = P.c('gold', 0, 0.35), goldL = P.c('gold', 2);
  // runners, curling up at the front
  for (const x of [4, 15]) { b.box(x, 0, 2, x + 1, 1, 26, gold); b.line(x, 0, 26, x, 6, 31, 0, gold); b.set(x, 7, 30, goldL); for (const z of [6, 14, 22]) b.box(x, 1, z, x + 1, 4, z + 1, P.c('gold', -2)); }
  // the tub: high curved back, low front, gold rail
  b.box(4, 4, 3, 16, 6, 27, red);
  b.box(4, 6, 3, 16, 14, 5, red);
  for (const x of [4, 15]) for (let z = 3; z < 27; z++) { const top = z < 12 ? 13 - Math.floor((z - 3) / 3) : z > 21 ? 9 + Math.floor((z - 21) / 2) : 9; b.box(x, 6, z, x + 1, top, z + 1, red); b.set(x, top, z, gold); }
  b.box(4, 6, 26, 16, 12, 28, red); b.box(4, 12, 26, 16, 13, 28, gold); b.box(4, 14, 3, 16, 15, 5, gold);
  // the sack, and what sticks out of it
  b.ellipsoid(10, 11, 8.5, 5, 6.5, 4, (x, y, z) => P.c('sack', ctx.h(x, y, z, 9) < 0.25 ? -1 : y > 12 ? 1 : 0));
  b.box(7, 16, 7, 10, 19, 10, P.hex('#2f7a4c')); b.box(8, 16, 7, 9, 19, 10, P.hex('#ffe9a8')); b.box(11, 16, 7, 14, 18, 9, P.hex('#4a74c8')); b.box(12, 16, 7, 13, 18, 9, P.hex('#eef4ff'));
  // Santa, sitting, one arm up
  const suit = (x, y, z) => P.c('suit', ctx.h(x, y, z, 3) < 0.2 ? -1 : 0, 0.7), fur = P.c('fur', 0, 0.7), furD = P.c('fur', -1, 0.6);   // his face, beard and sleeves glow like the coat: unlit they were black holes against the night
  b.box(6, 6, 14, 14, 8, 21, suit);                                             // legs under the rug
  b.box(6, 6, 20, 14, 9, 22, P.c('wood', 0));
  b.ellipsoid(10, 11, 16, 4.6, 4.8, 3.8, suit);                                 // a big round coat
  b.box(6, 9, 13, 14, 10, 20, P.hex('#241a16')); b.box(9, 9, 19, 11, 10, 20, goldL);   // belt and buckle
  b.box(9, 7, 19, 11, 15, 20, fur);
  b.box(7, 15, 14, 13, 20, 19, P.c('skin', 0, 0.6));                                    // head
  b.box(7, 14, 17, 13, 18, 21, (x, y, z) => (ctx.h(x, y, z, 4) < 0.3 ? furD : fur)); b.box(8, 12, 18, 12, 14, 21, fur);   // beard
  b.box(9, 17, 20, 11, 18, 22, P.c('skin', -1, 0.6));                           // nose
  b.set(8, 18, 19, P.hex('#1a1210')); b.set(11, 18, 19, P.hex('#1a1210'));
  b.box(6, 19, 13, 14, 21, 20, fur); b.box(7, 21, 14, 13, 22, 18, suit); b.box(8, 22, 13, 12, 23, 16, suit); b.box(9, 21, 10, 11, 23, 13, suit); b.box(9, 19, 8, 11, 21, 10, fur);   // hat
  b.line(14, 12, 16, 17, 18, 17, 1, suit); b.box(16, 18, 16, 19, 20, 19, fur); b.box(16, 20, 16, 19, 22, 19, P.hex('#2a5a3c'));   // the wave
  b.line(6, 12, 17, 5, 10, 22, 1, suit); b.box(4, 9, 22, 7, 11, 24, P.hex('#2a5a3c'));   // the reins hand
  // the team: three pairs and the one with the nose out in front
  for (let k = 0; k < 3; k++) for (const [i, x] of [2, 13].entries()) reindeer(ctx, x, 1 + (k & 1), 33 + k * 15, (k + i) & 1 ? 1 : -1, false);
  reindeer(ctx, 8, 3, 79, 1, true);
  for (const x of [7, 12]) b.box(x, 8, 24, x + 1, 9, 84, P.c('strap', 0));      // reins
  b.box(7, 8, 46, 13, 9, 47, P.c('strap')); b.box(7, 8, 61, 13, 9, 62, P.c('strap')); b.box(7, 8, 76, 13, 9, 77, P.c('strap'));
});

// ---------------------------------------------------------------- the nutcracker (wall figure; its jaw is a timed mover)
// Mouth: x 2..6 blocks, y 7..9 blocks. src/levelgen-depth.js (TIMED_FNS.jaw) lines the jaw up with it.
def('nutcracker', {
  tags: [...T, 'figure'], size: [8, 15, 1.5], res: 8, anchor: 'wall', solid: false,
  slots: { coat: '#7c2336', trim: '#d8a84a', skin: '#e8b48c', hair: '#eef0f4', hat: '#23386e', boot: '#1c1a22', leg: '#e6e2d8', eye: '#7fd0ff' },
}, (ctx) => {
  const { b, P } = ctx;
  const f = (slot, s = 0) => (x, y, z) => P.c(slot, (ctx.h(x >> 1, y >> 1, z, 7) < 0.16 ? -1 : 0) + s);
  const gold = P.c('trim'), goldL = P.c('trim', 2), white = P.c('hair'), black = P.c('boot');
  for (const x of [16, 35]) { b.box(x, 0, 0, x + 13, 5, 11, f('boot')); b.box(x + 1, 5, 0, x + 12, 13, 8, f('boot', 1)); b.box(x + 1, 13, 0, x + 12, 24, 7, f('leg')); }   // boots, legs
  b.box(12, 22, 0, 52, 54, 9, f('coat'));                                       // coat
  b.box(12, 22, 0, 52, 25, 10, gold); b.box(12, 33, 0, 52, 37, 10, black); b.box(27, 32, 9, 37, 38, 11, goldL);
  for (let y = 40; y < 53; y += 5) { b.box(20, y, 9, 44, y + 2, 10, gold); for (const x of [18, 44]) b.box(x, y - 1, 9, x + 3, y + 2, 11, goldL); }
  for (const x of [3, 52]) { b.box(x, 28, 0, x + 9, 53, 8, f('coat', -1)); b.box(x, 28, 0, x + 9, 31, 9, gold); b.box(x, 22, 0, x + 9, 28, 8, f('skin')); b.box(x - 1, 51, 0, x + 10, 55, 9, gold); }   // arms, epaulettes
  b.box(12, 54, 0, 52, 93, 9, f('skin'));                                       // head
  b.box(8, 60, 0, 13, 95, 9, (x, y, z) => P.c('hair', (y >> 1) % 3 ? 0 : -1)); b.box(51, 60, 0, 56, 95, 9, (x, y, z) => P.c('hair', (y >> 1) % 3 ? 0 : -1));
  b.box(14, 55, 0, 50, 74, 11, P.c('hair', -1));                                // beard, the mouth is cut out of it
  b.box(16, 56, 0, 48, 72, 11, P.hex('#170b10'));
  b.box(16, 70, 8, 48, 73, 12, white); for (let x = 19; x < 48; x += 4) b.box(x, 70, 11, x + 1, 73, 12, P.c('hair', -3));   // upper teeth
  b.box(14, 73, 8, 31, 77, 12, white); b.box(33, 73, 8, 50, 77, 12, white); b.box(10, 75, 8, 16, 80, 11, white); b.box(48, 75, 8, 54, 80, 11, white);   // moustache
  b.box(29, 76, 8, 35, 83, 12, f('skin', -1));                                  // nose
  for (const x of [18, 38]) { b.box(x, 81, 8, x + 8, 88, 10, P.hex('#fbfdff')); b.box(x + 2, 82, 9, x + 6, 87, 11, P.c('eye', 0, 0.8)); b.box(x + 3, 83, 10, x + 5, 86, 11, P.hex('#0e1420')); b.box(x - 1, 89, 8, x + 9, 91, 11, P.hex('#4a3430')); }
  b.box(10, 92, 0, 54, 96, 11, black); b.box(12, 96, 0, 52, 114, 9, f('hat')); b.box(12, 110, 0, 52, 113, 10, gold);   // hat
  b.box(28, 98, 9, 36, 108, 11, goldL); b.box(30, 114, 2, 34, 120, 6, P.c('coat', 2));
});

// ---------------------------------------------------------------- the tree on the green
// Its bulbs are drawn dark here. src/fx-xmas.js lights them from the bottom up when somebody lands, at the points listed in
// TREE_BULBS (blocks from the model's min corner, bottom to top).
const TREE = { w: 60, h: 100, cx: 30, tiers: [[12, 28, 24], [28, 23, 22], [43, 18.5, 20], [57, 14, 18], [70, 9.5, 18]] };
export const TREE_BULBS = (() => {
  const out = [];
  for (const [y0, R, h] of TREE.tiers) for (let ring = 0; ring < 2; ring++) {
    const y = y0 + 3 + ring * h * 0.38, r = R * (1 - (y - y0) / (h * 1.12)) + 1, n = Math.max(6, Math.round(r * 0.72));
    for (let k = 0; k < n; k++) { const a = (k + ring * 0.5) / n * Math.PI * 2 + y; out.push([(TREE.cx + Math.cos(a) * r) / 8, (y - 1.2 + Math.sin(k * 2.1) * 1.2) / 8, (TREE.cx + Math.sin(a) * r) / 8, (k + ring) % 4]); }
  }
  out.push([TREE.cx / 8, 93 / 8, TREE.cx / 8, 4]);                              // the star
  return out;
})();
def('xmas_tree', {
  tags: [...T, 'plant', 'tree'], size: [7.5, 12.5, 7.5], res: 8,
  slots: { leaf: '#1f5a3c', snow: '#e6f0ff', trunk: '#4e3626', bulb: '#5a5468', star: '#c89a44', tub: '#7a5232' },
  boxes: [[3.25, 0, 3.25, 4.25, 1.5, 4.25], [1, 1.5, 1, 6.5, 4.5, 6.5], [1.75, 4.5, 1.75, 5.75, 7.5, 5.75], [2.75, 7.5, 2.75, 4.75, 11, 4.75]],
}, (ctx) => {
  const { b, P } = ctx, c = TREE.cx;
  b.cyl('y', c, c, 0, 14, 4, 3.4, (x, y, z) => P.c('trunk', (x + z) % 4 === 0 ? -1 : 0));
  b.cyl('y', c, c, 0, 5, 8, 9, (x, y, z) => P.c('tub', y === 4 ? 1 : (x + z) % 5 === 0 ? -1 : 0));
  for (const [y0, R, h] of TREE.tiers) for (let y = y0; y < y0 + h; y++) {
    const t = (y - y0) / (h * 1.12), r = R * (1 - t);
    for (let z = Math.floor(c - r - 1); z <= c + r + 1; z++) for (let x = Math.floor(c - r - 1); x <= c + r + 1; x++) {
      const dx = x + 0.5 - c, dz = z + 0.5 - c, d = Math.hypot(dx, dz), a = Math.atan2(dz, dx), rr = r * (0.9 + 0.1 * Math.sin(a * 9 + y0)) + (ctx.h(x, y, z, 6) - 0.5) * 1.6;
      if (d > rr || !b.in(x, y, z) || (y < y0 + 2 && d < rr * 0.55)) continue;
      const edge = d > rr - 2.2;
      b.set(x, y, z, edge && y > y0 + 1 && ctx.h(x >> 1, y >> 1, z >> 1, 8) < 0.42 ? P.c('snow', ctx.h(x, y, z, 1) < 0.3 ? -1 : 0) : P.c('leaf', y < y0 + 3 ? -2 : edge ? (ctx.h(x, y, z, 2) < 0.4 ? 1 : 0) : -1));
    }
  }
  for (const [x, y, z, k] of TREE_BULBS) if (k < 4) { const i = Math.floor(x * 8), j = Math.floor(y * 8), l = Math.floor(z * 8); b.box(i, j, l, i + 2, j + 2, l + 2, P.c('bulb', k - 1)); }
  for (let y = 86; y < 100; y++) for (let x = c - 7; x < c + 7; x++) for (let z = c - 7; z < c + 7; z++) {     // a five pointed star, cut thick
    const q = (u) => { const dy = y + 0.5 - 93, a = Math.atan2(u, dy), d = Math.hypot(u, dy), m = Math.abs((((a / (Math.PI * 2)) * 5 + 10.5) % 1) - 0.5) * 2; return d < 2.8 + 4.2 * (1 - m); };
    const dx = x + 0.5 - c, dz = z + 0.5 - c;
    if ((Math.abs(dz) < 1.5 && q(dx)) || (Math.abs(dx) < 1.5 && q(dz))) b.set(x, y, z, P.c('star', (x + y) % 3 === 0 ? 1 : 0));
  }
});

// ---------------------------------------------------------------- small things
def('bauble', {
  tags: [...T], size: [2, 2.25, 2], res: 16, anchor: 'ceiling', variants: 2,
  slots: { shell: '#c23048', band: '#f4f0ff', cap: '#d8b060' },
  boxes: [[0.125, 0, 0.125, 1.875, 1.875, 1.875]],
}, (ctx) => {
  const { b, P, v } = ctx;
  b.ellipsoid(16, 15.5, 16, 15.4, 15.4, 15.4, (x, y, z) => {
    const a = Math.atan2(z + 0.5 - 16, x + 0.5 - 16), zig = v === 0 ? Math.abs(((a / Math.PI * 6 + 12) % 1) - 0.5) * 6 : 0;
    // slanting candy stripes: this one swings, and it hurts
    const s = Math.floor((a / (Math.PI * 2)) * 10 + y * 0.16 + 40) & 1;
    return v === 0 ? P.c(s ? 'shell' : 'band', y > 24 ? 1 : y < 6 ? -1 : 0) : P.c(Math.abs(y - 15 - zig) < 2.5 ? 'band' : 'shell', y > 24 ? 1 : y < 6 ? -1 : 0);
  });
  b.cyl('y', 16, 16, 30, 34, 4, 3.4, P.c('cap')); b.cyl('y', 16, 16, 34, 36, 1.6, 1.6, P.c('cap', 1));
});

def('snowman', {
  tags: [...T, 'figure'], size: [1.5, 2.5, 1.5], res: 16, variants: 2,
  slots: { snow: '#eaf2ff', scarf: '#2f7a5a', hat: '#23263a', nose: '#e8863a', wood: '#4e3626' },
  boxes: [[0.125, 0, 0.125, 1.375, 1, 1.375], [0.3125, 1, 0.3125, 1.1875, 2, 1.1875]],
}, (ctx) => {
  const { b, P, v } = ctx, s = (x, y, z) => P.c('snow', ctx.h(x, y, z, 3) < 0.18 ? -1 : 0), coal = P.hex('#16161e');
  b.ellipsoid(12, 8, 12, 10.5, 8.6, 10.5, s); b.ellipsoid(12, 19, 12, 8, 7, 8, s); b.ellipsoid(12, 28, 12, 6.4, 5.8, 6.4, s);
  b.box(6, 23, 6, 18, 26, 18, (x, y, z) => (Math.hypot(x - 11.5, z - 11.5) < 7.4 ? P.c('scarf', y === 24 ? 1 : 0) : null)); b.box(14, 15, 18, 17, 24, 21, P.c('scarf'));
  for (const y of [15, 18, 21]) b.box(11, y, 19, 13, y + 2, 21, coal);
  for (const x of [8, 14]) b.box(x, 29, 17, x + 2, 31, 19, coal);
  b.box(11, 27, 17, 13, 29, 24, P.c('nose')); for (const [x, y] of [[8, 26], [10, 25], [12, 25], [14, 26]]) b.box(x, y, 17, x + 1, y + 1, 19, coal);
  if (v === 0) { b.cyl('y', 12, 12, 33, 34, 7.5, 7.5, P.c('hat')); b.cyl('y', 12, 12, 34, 40, 5, 5, (x, y) => (y === 34 ? P.c('scarf', 1) : P.c('hat', y > 38 ? 1 : 0))); }
  else { b.cyl('y', 12, 12, 32, 38, 6.4, 2, (x, y) => P.c('scarf', y & 1 ? 0 : -1)); b.ellipsoid(12, 38, 12, 2.2, 2.2, 2.2, P.c('snow', 0)); }
  b.line(4, 19, 12, 0, 25, 13, 0, P.c('wood')); b.line(20, 19, 12, 23, 25, 11, 0, P.c('wood'));
});

def('present', {
  tags: [...T], size: [1, 1.25, 1], res: 16, variants: 3,
  slots: { paper: '#3a68b8', ribbon: '#f0dca0' },
  boxes: [[0.0625, 0, 0.0625, 0.9375, 0.875, 0.9375]],
}, (ctx) => {
  const { b, P, v } = ctx, h = [13, 9, 14][v], a = [1, 1, 3][v], z = 16 - a;
  b.box(a, 0, a, z, h, z, (x, y, zz) => P.c('paper', v === 0 ? ((x >> 1) + (y >> 1) + (zz >> 1)) % 4 === 0 ? 2 : 0 : (x * 7 + y * 5 + zz * 3) % 13 === 0 ? 2 : 0));
  b.box(a, h - 3, a, z, h, z, P.c('paper', 1)); b.box(7, 0, a, 9, h + 1, z, P.c('ribbon')); b.box(a, 0, 7, z, h + 1, 9, P.c('ribbon'));
  for (const s of [-1, 1]) b.ellipsoid(8 + s * 3, h + 2.4, 8, 2.8, 2, 1.6, P.c('ribbon', 1)); b.box(7, h, 7, 9, h + 3, 9, P.c('ribbon', -1));
});

def('snow_cottage', {
  tags: [...T, 'building', 'light'], size: [3, 3.75, 3], res: 8,
  slots: { wall: '#7a4e30', snow: '#eaf2ff', trim: '#d8c4a0', door: '#8a2434', glass: '#ffc26a', stone: '#6e6a78' },
  light: { color: '#ffc26a', intensity: 1.1, at: [1.5, 1.1, 2.9] },
  boxes: [[0.25, 0, 0.375, 2.75, 1.75, 2.625], [0.375, 1.75, 0.5, 2.625, 2.75, 2.5]],
}, (ctx) => {
  const { b, P } = ctx, logs = boards(ctx, 'wall', 3, 2);
  b.box(2, 0, 3, 22, 2, 21, bricks(ctx, 'stone', 2, 3)); b.box(3, 2, 4, 21, 13, 20, logs);
  const ridge = gableX(b, 1, 23, 2, 22, 13, shingles(ctx, 'snow', (x, y) => y, (x) => x, 5), logs, 3, 21, 3);
  b.box(1, ridge + 1, 10, 23, ridge + 2, 14, P.c('snow', 1));
  b.box(16, 16, 7, 20, 28, 11, bricks(ctx, 'stone', 2, 3)); b.box(15, 28, 6, 21, 30, 12, P.c('snow'));
  const g = P.c('glass', 0, 0.95), g2 = P.c('glass', 2, 1), t = P.c('trim');
  const win = (x, y, z, along) => { for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) { const e = i === 0 || j === 0 || i === 4 || j === 4, c = e ? t : i === 2 ? P.c('trim', -2) : j === 3 ? g2 : g; if (along) b.set(x, y + j, z + i, c); else b.set(x + i, y + j, z, c); } };
  win(4, 5, 20, false); win(15, 5, 20, false); win(21, 5, 9, true); win(2, 5, 9, true); win(10, 14, 21, false);
  b.box(10, 2, 20, 14, 10, 21, P.c('door')); b.set(13, 6, 21, P.c('trim', 2));
  for (let k = 0; k < 16; k++) { const a = k / 16 * 6.283; b.set(Math.round(11.5 + Math.cos(a) * 1.6), Math.round(8 + Math.sin(a) * 1.6), 21, k === 12 ? P.c('door', 2) : P.hex('#2a6a42')); }
});

// dressing for the walls: at most a block deep
def('garland', {
  tags: [...T, 'light', 'shaft'], size: [2, 1, 0.5], res: 16, anchor: 'wall', solid: false, variants: 2,
  slots: { leaf: '#2a6a42', ...BULB_SLOTS },
  light: { color: '#ffd9a0', intensity: 0.8, at: [1, 0.35, 0.5] },
}, (ctx) => {
  const { b, P, v } = ctx, n = 32;
  for (let x = 0; x < n; x++) {
    const t = x / (n - 1), y = v === 0 ? 13 - Math.sin(t * Math.PI) * 8 : 13 - Math.abs(Math.sin(t * Math.PI * 2)) * 6;
    b.ellipsoid(x, y, 2.6, 1.8, 2.3, 2.4, (i, j, k) => P.c('leaf', ctx.h(i, j, k, 4) < 0.3 ? 1 : ctx.h(i, j, k, 5) < 0.3 ? -1 : 0));
    if (x % 5 === 2) b.ellipsoid(x + 0.5, y - 2.6, 5, 1.7, 2, 1.7, P.c(BULBS[((x / 5) | 0) % 4], 1, 1));
  }
});
def('wall_wreath', {
  tags: [...T, 'shaft'], size: [1.5, 1.75, 0.5], res: 16, anchor: 'wall', solid: false,
  slots: { leaf: '#2a6a42', berry: '#c23048', bow: '#a82038' },
}, (ctx) => {
  const { b, P } = ctx;
  for (let k = 0; k < 40; k++) { const a = k / 40 * 6.283; b.ellipsoid(12 + Math.cos(a) * 8, 16 + Math.sin(a) * 8, 2.6, 2.6, 2.6, 2.4, (i, j, l) => P.c('leaf', ctx.h(i, j, l, 4) < 0.3 ? 1 : ctx.h(i, j, l, 5) < 0.3 ? -1 : 0)); if (k % 5 === 0) b.box(Math.round(11 + Math.cos(a) * 8), Math.round(15 + Math.sin(a) * 8), 4, Math.round(13 + Math.cos(a) * 8), Math.round(17 + Math.sin(a) * 8), 6, P.c('berry', 1)); }
  b.ellipsoid(8.5, 7, 5, 3.4, 2.4, 1.6, P.c('bow')); b.ellipsoid(15.5, 7, 5, 3.4, 2.4, 1.6, P.c('bow')); b.box(11, 5, 4, 13, 9, 7, P.c('bow', 1)); b.line(11, 6, 5, 8, 0, 5, 0, P.c('bow')); b.line(13, 6, 5, 16, 0, 5, 0, P.c('bow'));
});
