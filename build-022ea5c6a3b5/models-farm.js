// Farm theme (Balloon Sky): buildings, trees, field and pond props.
// Default colours sampled from the Balloon Sky floor painting (red roofs, log browns, grass greens, wheat).
import { def } from './models-core.js';
import { dither, boards, vboards, shingles, bricks, bark, foliage, windowOn, glassFn, gableX, gableZ, faceBox } from './models-kit.js';

const T = ['farm'];

// ------------------------------------------------------------------ buildings

def('cabin', {
  tags: [...T, 'building'], size: [3, 3.5, 3], res: 8,
  slots: { wall: '#9a6438', roof: '#b8402e', trim: '#e9dcc0', door: '#5e3a20', glass: '#9fd4f0', stone: '#8c8880' },
  boxes: [[0.25, 0, 0.375, 2.75, 1.75, 2.625], [0.375, 1.75, 0.5, 2.625, 2.75, 2.5]],
}, (ctx) => {
  const { b, P } = ctx;
  const stone = bricks(ctx, 'stone', 2, 3);
  b.box(2, 0, 3, 22, 2, 21, stone);                                   // foundation
  const logs = boards(ctx, 'wall', 3, 2);
  b.box(3, 2, 4, 21, 13, 20, logs);                                   // log walls x 3..20, z 4..19
  // crossed log ends at the corners
  const end = P.c('wall', 1), endD = P.c('wall', -1);
  for (let r = 0; r < 4; r++) for (let dy = 0; dy < 2; dy++) {
    const y = 2 + r * 3 + dy;
    for (const [cx, cz, sx, sz] of [[3, 4, -1, -1], [20, 4, 1, -1], [3, 19, -1, 1], [20, 19, 1, 1]]) {
      if (r % 2 === 0) b.set(cx + sx, y, cz, dy ? end : endD); else b.set(cx, y, cz + sz, dy ? end : endD);
    }
  }
  // roof: ridge along x, 2-voxel eaves front and back, gable ends inset
  const sh = shingles(ctx, 'roof', (x, y) => y, (x) => x, 3);
  const gable = vboards(ctx, 'wall', 3);
  const ridgeY = gableX(b, 1, 23, 2, 22, 13, sh, gable, 3, 21, 2);
  b.box(1, ridgeY + 1, 11, 23, ridgeY + 2, 13, P.c('roof', -2));    // ridge cap
  // fascia (trim) along the gable edges
  for (let k = 0; k <= ridgeY - 13; k++) for (const x of [1, 22]) { b.set(x, 13 + k, 2 + k, P.c('roof', -2)); b.set(x, 13 + k, 21 - k, P.c('roof', -2)); }
  // chimney on the back slope
  b.box(16, 10, 6, 19, 27, 9, stone);
  b.box(15, 26, 5, 20, 27, 10, P.c('stone', -1));
  b.box(16, 26, 6, 19, 27, 9, P.hex('#1e1a18'));
  b.box(15, 25, 5, 20, 26, 10, P.c('stone', 1));
  // front (+z, wall face z = 19): door and two windows
  const trim = P.c('trim'), trimD = P.c('trim', -1);
  b.box(9, 2, 19, 15, 11, 20, trim);
  b.box(10, 2, 19, 14, 10, 20, 0);
  b.box(10, 2, 18, 14, 10, 19, vboards(ctx, 'door', 2, -1));
  b.set(13, 6, 19, P.c('stone', 2));
  b.box(9, 0, 20, 15, 1, 23, P.c('stone', -1));                       // step
  b.box(9, 1, 20, 15, 2, 22, P.c('stone', 0));
  const glass = glassFn(ctx);
  windowOn(ctx, '+z', 19, 4, 5, 5, 6, { frame: trim, glass });
  windowOn(ctx, '+z', 19, 15, 5, 5, 6, { frame: trim, glass });
  b.box(4, 10, 20, 9, 11, 21, P.c('roof', -1)); b.box(15, 10, 20, 20, 11, 21, P.c('roof', -1));   // little drip hoods
  b.box(4, 4, 20, 9, 5, 22, P.c('roof', 0)); b.box(15, 4, 20, 20, 5, 22, P.c('roof', 0));          // flower boxes
  for (let x = 4; x < 9; x++) { b.set(x, 5, 21, (x & 1) ? P.c('trim', 1) : P.hex('#4f9e34')); b.set(x + 11, 5, 21, (x & 1) ? P.hex('#4f9e34') : P.c('roof', 2)); }
  // sides and back
  windowOn(ctx, '-x', 3, 9, 5, 6, 6, { frame: trim, glass });
  windowOn(ctx, '+x', 20, 9, 5, 6, 6, { frame: trim, glass });
  windowOn(ctx, '-z', 4, 9, 5, 6, 6, { frame: trimD, glass });
  // small gable vent window
  windowOn(ctx, '-x', 3, 10, 15, 4, 4, { frame: trim, glass, cross: false, sill: false });
  windowOn(ctx, '+x', 20, 10, 15, 4, 4, { frame: trim, glass, cross: false, sill: false });
  // woodpile against the -x wall
  const logEnd = (x, y, z) => (z === 9 || z === 15 ? P.c('trim', (x + y) & 1 ? -1 : -2) : P.c('wall', -1));
  for (const [x, y] of [[1, 2], [2, 2], [1, 4], [2, 4], [1, 6]]) b.box(x, y, 9, x + 1, y + 2, 16, logEnd);
  b.box(1, 2, 9, 3, 3, 16, null);
});

def('barn', {
  tags: [...T, 'building'], size: [4, 3.5, 3], res: 8,
  slots: { wall: '#b33a2c', roof: '#5e4a40', trim: '#efe6d2', door: '#8a2a20' },
  boxes: [[0.25, 0, 0.375, 3.75, 1.875, 2.625], [0.375, 1.875, 0.25, 3.625, 3.375, 2.75]],
}, (ctx) => {
  const { b, P } = ctx;
  const nx = 32;
  const walls = vboards(ctx, 'wall', 3);
  b.box(3, 0, 3, 29, 15, 21, walls);                                   // x 3..28, z 3..20
  b.box(3, 0, 3, 29, 1, 21, P.c('wall', -2));
  // gambrel roof, ridge along z: half-width as a function of the layer
  const prof = [16, 15, 14, 13, 12, 11, 10, 8, 6, 4, 2];
  const sh = shingles(ctx, 'roof', (x, y) => y, (x, y, z) => z, 3);
  for (let i = 0; i < prof.length; i++) {
    const y = 15 + i, hw = prof[i], nextHw = i + 1 < prof.length ? prof[i + 1] : 0;
    for (let z = 1; z < 23; z++) for (let x = 16 - hw; x < 16 + hw; x++) {
      const edge = x < 16 - nextHw || x >= 16 + nextHw || x < 16 - hw + 2 || x >= 16 + hw - 2;
      if (z < 3 || z >= 21) { if (edge) b.set(x, y, z, sh); }      // eaves beyond the gable
      else b.set(x, y, z, edge ? sh : walls);
    }
  }
  for (let z = 1; z < 23; z++) b.set(15, 15 + prof.length, z, P.c('roof', -2)), b.set(16, 15 + prof.length, z, P.c('roof', -2));
  // gable front/back: walls fill the gambrel triangle (done above); white trim along roof edges
  const trim = P.c('trim'), trimD = P.c('trim', -1);
  for (let i = 0; i < prof.length; i++) {
    const y = 15 + i, hw = prof[i];
    for (const z of [3, 20]) { b.set(16 - hw + 2, y, z, trim); b.set(16 + hw - 3, y, z, trim); }
  }
  // back: a smaller door and a loft window
  b.box(12, 0, 3, 20, 10, 4, trim);
  b.box(13, 0, 3, 19, 9, 4, vboards(ctx, 'door', 2));
  b.box(16, 0, 3, 17, 9, 4, trimD);
  windowOn(ctx, '-z', 3, 14, 17, 4, 4, { frame: trim, glass: P.hex('#3a2a24'), cross: false });
  // corner trim posts
  for (const [x, z] of [[3, 3], [28, 3], [3, 20], [28, 20]]) b.box(x, 0, z, x + 1, 15, z + 1, trim);
  b.box(3, 14, 3, 29, 15, 21, trim);
  // big doors on the front (+z face z = 20)
  b.box(9, 0, 20, 23, 12, 21, trim);
  b.box(10, 0, 20, 22, 11, 21, 0);
  b.box(10, 0, 19, 22, 11, 20, vboards(ctx, 'door', 2));
  for (let i = 0; i < 11; i++) {                                      // X braces on each leaf
    const t = i / 10;
    for (const [a0, a1] of [[10, 15], [16, 21]]) {
      b.set(Math.round(a0 + (a1 - a0) * t), Math.round(t * 10), 19, trimD);
      b.set(Math.round(a1 - (a1 - a0) * t), Math.round(t * 10), 19, trimD);
    }
  }
  b.box(15, 0, 19, 17, 11, 20, trim);
  // hayloft door
  b.box(12, 16, 20, 20, 23, 21, trim);
  b.box(13, 17, 20, 19, 22, 21, 0);
  b.box(13, 17, 19, 19, 22, 20, P.c('door', -2));
  b.box(13, 17, 18, 19, 22, 19, P.hex('#d8b850'));                   // hay inside
  b.box(15, 24, 20, 17, 25, 22, P.c('roof', -2));                     // hoist beam
  // side windows
  for (const xf of [3, 28]) for (const u of [7, 14]) {
    const face = xf === 3 ? '-x' : '+x';
    windowOn(ctx, face, xf, u, 6, 4, 4, { frame: trim, glass: P.hex('#3a2a24'), cross: false });
  }
  void nx;
});

def('farmhouse', {
  tags: [...T, 'building'], size: [4, 3.5, 3], res: 8,
  slots: { wall: '#e8dcbc', roof: '#b8352a', trim: '#f8f4ea', door: '#6b3f22', glass: '#9fd4f0', stone: '#8c8880' },
  boxes: [[0.25, 0, 0.25, 3.75, 2.125, 2.25], [0.25, 2.125, 0.25, 3.75, 3.25, 2.375], [0.375, 0, 2.25, 3.625, 0.25, 2.875]],
}, (ctx) => {
  const { b, P } = ctx;
  const stone = bricks(ctx, 'stone', 2, 3);
  b.box(3, 0, 3, 29, 2, 18, stone);
  const siding = boards(ctx, 'wall', 2, 0, -1);
  b.box(4, 2, 4, 28, 17, 17, siding);                                  // x 4..27, z 4..16
  const trim = P.c('trim'), trimD = P.c('trim', -1);
  for (const [x, z] of [[4, 4], [27, 4], [4, 16], [27, 16]]) b.box(x, 2, z, x + 1, 17, z + 1, trim);
  b.box(4, 9, 4, 28, 10, 17, trimD);                                   // floor band
  const sh = shingles(ctx, 'roof', (x, y) => y, (x) => x, 3);
  const ridge = gableX(b, 2, 30, 2, 19, 17, sh, siding, 4, 28, 2);
  b.box(2, ridge + 1, 9, 30, ridge + 2, 12, P.c('roof', -2));
  // chimney
  b.box(22, 14, 6, 25, 28, 9, stone);
  b.box(21, 27, 5, 26, 28, 10, P.c('stone', 1));
  b.box(22, 27, 6, 25, 28, 9, P.hex('#1e1a18'));
  // front: door, windows (ground and upper floor), porch
  const glass = glassFn(ctx);
  b.box(14, 2, 16, 19, 9, 17, trim);
  b.box(15, 2, 16, 18, 8, 17, 0);
  b.box(15, 2, 15, 18, 8, 16, vboards(ctx, 'door', 2));
  for (const u of [6, 21]) windowOn(ctx, '+z', 16, u, 3, 5, 6, { frame: trim, glass, shutters: P.c('door', 1) });
  for (const u of [6, 14, 21]) windowOn(ctx, '+z', 16, u, 10, 5, 6, { frame: trim, glass, shutters: P.c('door', 1) });
  for (const u of [6, 12]) { windowOn(ctx, '-x', 4, u, 3, 5, 6, { frame: trim, glass }); windowOn(ctx, '+x', 27, u, 3, 5, 6, { frame: trim, glass }); }
  for (const u of [6, 20]) windowOn(ctx, '-z', 4, u, 10, 5, 6, { frame: trim, glass });
  windowOn(ctx, '-x', 4, 8, 18, 4, 4, { frame: trim, glass, cross: false, sill: false });
  windowOn(ctx, '+x', 27, 8, 18, 4, 4, { frame: trim, glass, cross: false, sill: false });
  // porch: deck, posts, rail, lean-to roof
  const deck = vboards(ctx, 'door', 2, -1);
  b.box(5, 0, 17, 27, 2, 22, deck);
  b.box(14, 0, 22, 19, 1, 24, P.c('stone', 0));
  for (const x of [5, 13, 19, 26]) b.box(x, 2, 21, x + 1, 9, 22, trim);
  for (const [x0, x1] of [[6, 13], [20, 26]]) { b.box(x0, 5, 21, x1, 6, 22, trim); for (let x = x0 + 1; x < x1; x += 2) b.box(x, 2, 21, x + 1, 5, 22, trimD); }
  for (let i = 0; i < 3; i++) b.box(4, 9 + i, 23 - i * 2 - 1, 28, 10 + i, 23 - i * 2 + 1, P.c('roof', i === 0 ? -1 : 0));
});

// ------------------------------------------------------------------ trees and plants

def('tree_round', {
  tags: [...T, 'plant', 'tree'], size: [3, 4, 3], res: 8, variants: 3,
  slots: { leaf: '#3f8f2e', trunk: '#6b4426' },
  boxes: [[1.25, 0, 1.25, 1.75, 1.5, 1.75], [0.375, 1.25, 0.375, 2.625, 3.75, 2.625]],
}, (ctx) => {
  const { b, P, v, r } = ctx;
  const brk = bark(ctx, 'trunk');
  b.cyl('y', 12, 12, 0, 16, 2.2, 1.6, brk);
  b.cyl('y', 12, 12, 0, 2, 3.4, 2.4, brk);                            // root flare
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) b.line(12, 1, 12, 12 + dx * 4, 0, 12 + dz * 4, 0.6, brk);
  b.line(12, 12, 12, 7, 18, 13, 0.9, brk);
  b.line(12, 13, 12, 17, 19, 10, 0.9, brk);
  const cl = [];
  if (v === 0) {
    cl.push([12, 20, 12, 9.6, 7.6, 9.6]);
    for (let i = 0; i < 7; i++) { const a = i / 7 * Math.PI * 2 + r(); cl.push([12 + Math.cos(a) * 7.2, 17.5 + r() * 7, 12 + Math.sin(a) * 7.2, 4.2 + r() * 1.4]); }
    cl.push([12, 27, 12, 5]);
  } else if (v === 1) {
    cl.push([12, 21.5, 12, 8, 9.5, 8]);
    for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2 + r(); cl.push([12 + Math.cos(a) * 5, 17 + r() * 11, 12 + Math.sin(a) * 5, 3.5 + r() * 1.5]); }
    cl.push([12, 29, 12, 3.5]);
  } else {
    cl.push([8, 18.5, 11, 6.8, 6, 6.8], [15.5, 21.5, 13, 7, 6.5, 7], [11, 26, 11, 5.5]);
    for (let i = 0; i < 5; i++) cl.push([5 + r() * 14, 16 + r() * 10, 6 + r() * 12, 3 + r() * 1.5]);
  }
  foliage(ctx, cl, 'leaf', { nibble: 0.35 });
  // a few fruit / blossom flecks on variant 2
  if (v === 2) b.paint((x, y, z, c) => (ctx.h(x, y, z, 9) < 0.02 && b.exposed(x, y, z) ? P.c('leaf', 3) : null));
});

def('tree_pine', {
  tags: [...T, 'plant', 'tree'], size: [2, 4, 2], res: 8, variants: 3,
  slots: { leaf: '#2c6b35', trunk: '#5e3c22' },
  boxes: [[0.25, 0.5, 0.25, 1.75, 2.5, 1.75], [0.5, 2.5, 0.5, 1.5, 3.75, 1.5], [0.875, 0, 0.875, 1.125, 0.5, 1.125]],
}, (ctx) => pine(ctx, false));

/** Layered conifer shared by tree_pine and frozen_pine. */
export function pine(ctx, snowy) {
  const { b, P, v, r } = ctx;
  const brk = bark(ctx, 'trunk');
  b.cyl('y', 8, 8, 0, 10, 1.6, 1.2, brk);
  const tiers = v === 1 ? 5 : 4;
  const top = 31, base = v === 2 ? 3 : 4;
  const span = (top - base) / tiers;
  const lv = [P.c('leaf', -2), P.c('leaf', -1), P.c('leaf', 0), P.c('leaf', 1)];
  const snow = snowy ? [P.c('snow', -1), P.c('snow', 0), P.c('snow', 1)] : null;
  for (let i = 0; i < tiers; i++) {
    const y0 = Math.round(base + i * span), y1 = Math.round(base + (i + 1) * span + span * 0.6);
    const r0 = (v === 2 ? 7.6 : 7.9) * (1 - i / (tiers + 0.6)), r1 = 1.0;
    for (let y = y0; y < Math.min(y1, 32); y++) {
      const f = (y - y0) / (y1 - y0);
      const rad = r0 + (r1 - r0) * Math.pow(f, 0.8);
      for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
        const dx = x + 0.5 - 8, dz = z + 0.5 - 8, d = Math.hypot(dx, dz);
        // ragged edge: branch tips poke out in 8 directions
        const ang = Math.atan2(dz, dx), spoke = 0.9 * Math.pow(Math.abs(Math.cos(ang * 4 + i * 0.7)), 3);
        if (d > rad + spoke) continue;
        let s = f > 0.55 ? 2 : f < 0.2 ? 1 : 2;
        if (d > rad - 1.2 && f < 0.3) s = 0;
        if (ctx.h(x, y, z, 21) < 0.15) s = Math.max(0, s - 1); else if (ctx.h(x, y, z, 22) > 0.9) s = 3;
        if (dz > 2 && dx < -1 && f > 0.35) s = Math.min(3, s + 1);
        let c = lv[s];
        if (snowy && d > rad - 2.2 && f > 0.12 && f < 0.42 && ctx.h(x, y, z, 23) < 0.8) c = snow[(x + z) % 3];
        b.set(x, y, z, c);
      }
    }
  }
  b.set(8, 31, 8, snowy ? snow[2] : lv[3]); b.set(7, 31, 8, snowy ? snow[1] : lv[2]);
  // snow caps the top of every tier: any leaf voxel with open sky above
  if (snowy) b.paint((x, y, z, c) => (lv.includes(c) && !b.get(x, y + 1, z) && !b.get(x, y + 2, z) && y > 24 && ctx.h(x, y, z, 24) < 0.6 ? snow[1] : null));
  void r;
}

def('tree_small', {
  tags: [...T, 'plant', 'tree'], size: [1.5, 2, 1.5], res: 8, variants: 2,
  slots: { leaf: '#4f9e34', trunk: '#6b4426' },
  boxes: [[0.625, 0, 0.625, 0.875, 0.75, 0.875], [0.125, 0.75, 0.125, 1.375, 2, 1.375]],
}, (ctx) => {
  const { b, v, r } = ctx;
  const brk = bark(ctx, 'trunk');
  b.box(5, 0, 5, 7, 8, 7, brk);
  b.set(4, 0, 6, brk); b.set(7, 0, 5, brk);
  const cl = v === 0
    ? [[6, 10.5, 6, 5, 4, 5], [4, 9, 7, 2.6], [8.5, 10, 5, 2.6], [6, 13.5, 6.5, 3]]
    : [[6, 11, 6, 4.5, 5, 4.5], [3.8, 9.5, 5, 2.4], [8, 12, 7.5, 2.6]];
  for (let i = 0; i < 2; i++) cl.push([3 + r() * 6, 9 + r() * 5, 3 + r() * 6, 2]);
  foliage(ctx, cl, 'leaf', { nibble: 0.3 });
});

def('bush', {
  tags: [...T, 'plant'], size: [1.5, 1, 1.5], res: 16, variants: 2,
  slots: { leaf: '#3f8f2e', berry: '#d83a4a' },
  boxes: [[0.125, 0, 0.125, 1.375, 0.875, 1.375]],
}, (ctx) => {
  const { b, P, v, r } = ctx;
  const cl = [[12, 6, 12, 9.5, 6.5, 9]];
  for (let i = 0; i < 7; i++) { const a = i / 7 * 6.28 + r(); cl.push([12 + Math.cos(a) * 6.5, 5 + r() * 5, 12 + Math.sin(a) * 6.5, 4 + r() * 1.5]); }
  foliage(ctx, cl, 'leaf', { nibble: 0.4, salt: 31 });
  // clear anything below ground level drift, then flatten the base
  if (v === 1) {
    const be = [P.c('berry', 0), P.c('berry', 1), P.c('berry', -1)];
    b.paint((x, y, z) => (b.exposed(x, y, z) && y > 3 && ctx.h(x, y, z, 5) < 0.07 ? be[(x + y) % 3] : null));
  } else {
    const fl = P.c('leaf', 3);
    b.paint((x, y, z) => (b.exposed(x, y, z) && y > 6 && ctx.h(x, y, z, 6) < 0.05 ? fl : null));
  }
});

def('haybale', {
  tags: [...T], size: [1.5, 1, 1], res: 16, variants: 2,
  slots: { hay: '#dcb44c', band: '#8b5a2b' },
  boxes: [[0.0625, 0, 0.0625, 1.4375, 0.9375, 0.9375]],
}, (ctx) => {
  const { b, P, v } = ctx;
  const sh = [P.c('hay', -1), P.c('hay', 0), P.c('hay', 1), P.c('hay', -2)];
  if (v === 0) {
    // round bale lying along x: spiral rings on the ends, straw streaks on the drum
    b.cyl('x', 8, 8, 2, 22, 7.6, 7.6, (x, y, z) => {
      const d = Math.hypot(y + 0.5 - 8, z + 0.5 - 8);
      if (x === 2 || x === 21) return sh[(Math.floor(d * 0.9 + Math.atan2(y - 8, z - 8) / 6.28 * 1.5) & 1) ? 0 : 1];
      const n = ctx.h(0, y, z, 3), m = ctx.h(Math.floor(x / 3), y, z, 4);
      return n < 0.2 ? sh[0] : m > 0.85 ? sh[2] : sh[1];
    });
    for (const x of [7, 16]) b.cyl('x', 8, 8, x, x + 1, 7.9, 7.9, P.c('band'));
    b.box(3, 0, 0, 21, 1, 16, (x, y, z) => (b.get(x, 1, z) ? sh[3] : null));
  } else {
    // square bale: flakes along x
    b.box(2, 0, 2, 22, 11, 14, (x, y, z) => {
      if (x % 4 === 0) return sh[0];
      const n = ctx.h(x, y, z, 5);
      return n < 0.15 ? sh[0] : n > 0.85 ? sh[2] : sh[1];
    });
    for (const x of [7, 16]) { b.box(x, 0, 1, x + 1, 12, 2, P.c('band')); b.box(x, 0, 14, x + 1, 12, 15, P.c('band')); b.box(x, 11, 1, x + 1, 12, 15, P.c('band')); }
    // stray tufts
    for (let i = 0; i < 8; i++) b.set(2 + Math.floor(ctx.h(i, 0, 0, 6) * 20), 11, 2 + Math.floor(ctx.h(i, 1, 0, 6) * 12), sh[2]);
  }
});

def('fence', {
  tags: [...T, 'edge'], size: [1, 1, 0.5], res: 16,
  slots: { wood: '#8b5a2b' },
  boxes: [[0, 0, 0.125, 1, 0.875, 0.375]],
}, (ctx) => {
  // One segment along x; place segments side by side (same rot) and the rails join into one fence.
  const { b, P } = ctx;
  const g = (x, y, z) => P.c('wood', ctx.h(x >> 2, y, z, 1) < 0.25 ? -1 : (y & 3) === 0 ? 1 : 0);
  b.box(6, 0, 2, 10, 13, 6, (x, y, z) => P.c('wood', x === 6 || z === 2 ? 0 : -1));
  b.box(7, 13, 3, 9, 14, 5, P.c('wood', 1));
  for (const y of [4, 9]) b.box(0, y, 3, 16, y + 2, 5, g);
  b.box(6, 0, 2, 10, 1, 6, P.c('wood', -2));
});

def('windmill_small', {
  tags: [...T, 'building'], size: [3.5, 5, 2], res: 8,
  slots: { wall: '#e6dcc4', roof: '#8a4b2a', sail: '#f0ead8', frame: '#6b4426', door: '#5e3a20' },
  boxes: [[0.875, 0, 0.25, 2.625, 3.875, 1.75]],
}, (ctx) => {
  const { b, P } = ctx;
  const wall = (x, y, z) => P.c('wall', y % 4 === 3 ? -1 : ctx.h(x, y, z, 2) < 0.12 ? -1 : ctx.h(x, y, z, 3) > 0.92 ? 1 : 0);
  b.cyl('y', 14, 8, 0, 23, 6.8, 4.9, wall);
  b.cyl('y', 14, 8, 0, 2, 7.4, 7.2, bricks(ctx, 'frame', 2, 3));
  b.cyl('y', 14, 8, 22, 24, 6.0, 6.0, P.c('frame', -1));               // cap ring
  const sh = shingles(ctx, 'roof', (x, y) => y, (x, y, z) => x + z, 3);
  b.cyl('y', 14, 8, 24, 31, 5.8, 1.0, sh);
  b.set(14, 31, 8, P.c('frame', -1)); b.set(14, 32, 8, P.c('frame', -1));
  // door and windows on the front (+z)
  b.box(12, 2, 13, 16, 8, 16, 0);
  b.box(12, 2, 13, 16, 8, 14, vboards(ctx, 'door', 2));
  b.box(11, 8, 13, 17, 9, 15, P.c('frame', 0));
  b.box(13, 13, 12, 15, 16, 15, 0); b.box(13, 13, 12, 15, 16, 13, P.hex('#2a2a3a'));
  b.box(7, 10, 7, 8, 13, 9, 0); b.box(20, 10, 7, 21, 13, 9, 0);
  // hub and four lattice sails in the plane z = 14
  const hy = 27, hx = 14, fr = P.c('frame'), frD = P.c('frame', -1);
  b.box(13, 26, 13, 16, 29, 16, frD);
  b.box(14, 27, 9, 15, 28, 14, fr);
  const sail = [P.c('sail', 0), P.c('sail', -1)];
  for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
    const px = -dy, py = dx;
    for (let t = 1; t <= 12; t++) {
      b.set(hx + dx * t, hy + dy * t, 14, fr);
      if (t >= 3) for (let w = 1; w <= 5; w++) {
        const x = hx + dx * t + px * w, y = hy + dy * t + py * w;
        b.set(x, y, 14, w === 5 || t === 12 || t % 3 === 0 ? fr : sail[(t + w) & 1 ? 0 : 1]);
      }
    }
  }
});

def('scarecrow', {
  tags: [...T, 'figure'], size: [1.5, 2, 0.5], res: 16, solid: false,
  slots: { shirt: '#c0503a', pants: '#4a6fa0', hat: '#d2aa4a', face: '#e8d090', pole: '#6b4426' },
}, (ctx) => {
  const { b, P } = ctx;
  const pole = P.c('pole');
  b.box(11, 0, 3, 13, 23, 5, pole);
  b.box(2, 19, 3, 22, 20, 5, P.c('pole', -1));
  const plaid = (x, y, z) => P.c('shirt', (x % 4 === 0) || (y % 4 === 0) ? -2 : ((x + y) & 1) ? 0 : -1);
  b.box(8, 12, 1, 16, 21, 7, plaid);                                  // torso
  b.box(3, 18, 2, 8, 21, 6, plaid); b.box(16, 18, 2, 21, 21, 6, plaid); // sleeves
  const straw = [P.c('hat', 0), P.c('hat', 1), P.c('hat', -1)];
  for (const [x, s] of [[2, -1], [21, 1]]) for (let i = 0; i < 5; i++) b.set(x + (i % 2 ? s : 0), 17 + i % 4, 2 + i, straw[i % 3]);
  b.box(9, 11, 2, 15, 12, 6, P.c('pole', -1));                        // belt (rope)
  const pants = (x, y, z) => P.c('pants', x === 10 && y > 8 ? -2 : ctx.h(x, y, z, 3) < 0.15 ? -1 : 0);
  b.box(8, 5, 2, 11, 11, 6, pants); b.box(13, 5, 2, 16, 11, 6, pants);
  b.box(13, 7, 6, 15, 9, 7, P.c('shirt', 1));                         // patch
  for (let i = 0; i < 4; i++) { b.set(8 + i % 3, 4, 3 + i % 2, straw[i % 3]); b.set(13 + i % 3, 4, 3 + (i + 1) % 2, straw[i % 3]); }
  // sack head with stitched face on +z
  b.ellipsoid(12, 24.5, 4, 3.6, 3.8, 3.2, (x, y, z) => P.c('face', ctx.h(x, y, z, 4) < 0.2 ? -1 : 0));
  const ink = P.hex('#2a1e18');
  b.set(10, 25, 7, ink); b.set(13, 25, 7, ink);
  for (let x = 10; x <= 13; x++) b.set(x, 22, 7, (x & 1) ? ink : null);
  b.set(9, 22, 6, ink); b.set(14, 22, 6, ink);
  // straw hat
  b.box(5, 27, 0, 19, 28, 8, (x, y, z) => (Math.hypot(x + 0.5 - 12, (z + 0.5 - 4) * 1.6) < 7.2 ? straw[(x + z) % 3 === 0 ? 2 : 0] : null));
  b.cyl('y', 12, 4, 28, 32, 3.4, 2.6, (x, y, z) => (y === 28 ? P.c('shirt', -1) : straw[(x + y) % 2 ? 0 : 1]));
});

def('well', {
  tags: [...T], size: [1.5, 2, 1.5], res: 16,
  slots: { stone: '#9a9488', roof: '#b8402e', wood: '#7a5030', water: '#2a7fd8' },
  boxes: [[0.0625, 0, 0.0625, 1.4375, 0.75, 1.4375]],
}, (ctx) => {
  const { b, P } = ctx;
  const st = (x, y, z) => {
    const a = Math.atan2(z + 0.5 - 12, x + 0.5 - 12), row = Math.floor(y / 3);
    const u = Math.floor((a / 6.283 + 0.5) * 14 + (row & 1) * 0.5);
    if (y % 3 === 2) return P.c('stone', -2);
    return P.c('stone', [-1, 0, 0, 1][Math.floor(ctx.h(u, row, 0, 3) * 4)]);
  };
  b.cyl('y', 12, 12, 0, 11, 10.6, 10.6, st, 0.66);
  b.cyl('y', 12, 12, 11, 12, 11.2, 11.2, P.c('stone', 1), 0.62);       // coping
  b.cyl('y', 12, 12, 7, 8, 7.2, 7.2, (x, y, z) => P.c('water', ctx.h(x, 0, z, 5) < 0.15 ? 2 : (x + z) % 5 === 0 ? 1 : 0));
  b.cyl('y', 12, 12, 0, 7, 7.2, 7.2, P.c('water', -3));
  const wd = vboards(ctx, 'wood', 2);
  b.box(2, 11, 11, 4, 25, 13, wd); b.box(20, 11, 11, 22, 25, 13, wd);   // posts
  b.box(1, 19, 11, 23, 20, 13, P.c('wood', -1));                       // winch axle
  b.cyl('x', 19.5, 12, 8, 16, 1.8, 1.8, P.c('wood', 1));               // rope drum
  b.box(23, 15, 12, 24, 20, 13, P.c('wood', -1));                      // crank
  b.box(11, 13, 12, 12, 19, 13, P.c('wood', -2));                      // rope
  b.cyl('y', 11.5, 12.5, 10, 13, 1.8, 2.2, (x, y) => P.c('wood', y === 12 ? -2 : 0)); // bucket
  // little gable roof along x
  const sh = shingles(ctx, 'roof', (x, y) => y, (x) => x, 3);
  gableX(b, 0, 24, 4, 21, 25, sh, P.c('wood', -1), 2, 22, 2);
});

def('signpost', {
  tags: [...T, 'sign'], size: [1, 1.5, 0.5], res: 16, solid: false,
  slots: { wood: '#7a5030', board: '#c8a060', ink: '#4a3020' },
}, (ctx) => {
  const { b, P } = ctx;
  b.box(7, 0, 3, 9, 22, 5, (x, y) => P.c('wood', x === 7 ? 0 : -1));
  b.box(7, 22, 3, 9, 23, 5, P.c('wood', 1));
  const board = (x, y) => P.c('board', y % 3 === 0 ? -1 : 0);
  // right-pointing arrow board
  for (let x = 2; x < 16; x++) {
    const tip = x - 11, h0 = 15 + Math.max(0, tip), h1 = 20 - Math.max(0, tip);
    for (let y = h0; y < h1; y++) b.set(x, y, 5, board(x, y));
  }
  // left-pointing board lower
  for (let x = 0; x < 14; x++) {
    const tip = 4 - x, h0 = 8 + Math.max(0, tip), h1 = 13 - Math.max(0, tip);
    for (let y = h0; y < h1; y++) b.set(x, y, 5, board(x, y));
  }
  const ink = P.c('ink');
  for (const x of [4, 5, 7, 8, 9]) b.set(x, 17, 6, ink);
  for (const x of [4, 6, 7, 9, 10]) b.set(x, 10, 6, ink);
  b.set(8, 18, 6, P.c('wood', -2)); b.set(8, 11, 6, P.c('wood', -2));
});

def('reeds', {
  tags: [...T, 'plant', 'water'], size: [1, 1.5, 1], res: 16, variants: 2, solid: false,
  slots: { stem: '#6a9a3a', tip: '#7a4a28' },
}, (ctx) => {
  const { b, P, v, r } = ctx;
  const n = v === 0 ? 11 : 15;
  for (let i = 0; i < n; i++) {
    const a = r() * 6.28, d = r() * 5;
    const x0 = 8 + Math.cos(a) * d, z0 = 8 + Math.sin(a) * d;
    const h = 12 + r() * 11, lean = (r() - 0.5) * 6, leanz = (r() - 0.5) * 6;
    const c = P.c('stem', i % 3 === 0 ? -1 : i % 3 === 1 ? 0 : 1);
    b.line(x0, 0, z0, x0 + lean, h, z0 + leanz, 0, c);
    if (v === 0 && i % 3 !== 1 && h > 14) {
      // cattail head: a fat brown sausage near the top
      const t = (h - 6) / h;
      const hx = x0 + lean * t, hz = z0 + leanz * t;
      b.box(Math.floor(hx), Math.floor(h - 7), Math.floor(hz), Math.floor(hx) + 2, Math.floor(h - 2), Math.floor(hz) + 2,
        (x, y) => P.c('tip', y === Math.floor(h - 3) ? 1 : 0));
    }
  }
  // grassy blades at the base
  for (let i = 0; i < 8; i++) {
    const a = r() * 6.28;
    b.line(8, 0, 8, 8 + Math.cos(a) * 7, 4 + r() * 4, 8 + Math.sin(a) * 7, 0, P.c('stem', 1));
  }
});

def('lilypad', {
  tags: [...T, 'plant', 'water'], size: [1, 0.5, 1], res: 16, variants: 2, solid: false,
  slots: { pad: '#3f9a3a', flower: '#f4a6c8' },
}, (ctx) => {
  const { b, P, v } = ctx;
  const pad = (cx, cz, rad, notch) => b.cyl('y', cx, cz, 0, 1, rad, rad, (x, y, z) => {
    const dx = x + 0.5 - cx, dz = z + 0.5 - cz, a = Math.atan2(dz, dx);
    if (Math.abs(a - notch) < 0.32) return null;
    const d = Math.hypot(dx, dz);
    if (d > rad - 1) return P.c('pad', 1);
    const vein = Math.abs(Math.sin((a - notch) * 4)) < 0.2;
    return P.c('pad', vein ? -1 : ctx.h(x, 0, z, 2) < 0.1 ? -1 : 0);
  });
  if (v === 0) {
    pad(8, 8, 7.4, 0.6);
    const pe = [P.c('flower', 0), P.c('flower', 1), P.c('flower', -1)];
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { b.set(8 + dx * 2, 1, 7 + dz * 2, pe[0]); b.set(8 + dx, 2, 7 + dz, pe[1]); }
    for (const [dx, dz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) b.set(8 + dx * 2, 2, 7 + dz * 2, pe[2]);
    b.box(7, 1, 6, 10, 2, 9, pe[1]);
    b.set(8, 2, 7, P.hex('#f0d040')); b.set(8, 3, 7, P.hex('#f0d040'));
  } else {
    pad(5.5, 6, 5, 2.2);
    pad(11.5, 11, 4.2, -1.8);
    pad(12.5, 3.5, 2.6, 3.4);
  }
});

def('flowers', {
  tags: [...T, 'plant'], size: [1, 0.5, 1], res: 16, variants: 3, solid: false,
  slots: { petal: '#e84a5f', petal2: '#f5d142', stem: '#4a8a2a' },
}, (ctx) => {
  const { b, P, v, r } = ctx;
  const n = 5 + v * 2;
  for (let i = 0; i < 10; i++) b.line(1 + r() * 14, 0, 1 + r() * 14, 1 + r() * 14, 2 + r() * 2, 1 + r() * 14, 0, P.c('stem', i & 1 ? 1 : 0));
  for (let i = 0; i < n; i++) {
    const x = 2 + Math.floor(r() * 12), z = 2 + Math.floor(r() * 12), h = 3 + Math.floor(r() * 4);
    b.box(x, 0, z, x + 1, h, z + 1, P.c('stem', -1));
    const slot = v === 2 ? 'petal2' : i % 3 === 2 ? 'petal2' : 'petal';
    const pc = P.c(slot, 0), pl = P.c(slot, 1), cen = slot === 'petal' ? P.c('petal2', 0) : P.c('petal', -1);
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) b.set(x + dx, h, z + dz, (dx + dz) > 0 ? pl : pc);
    b.set(x, h, z, cen);
    if (v === 1) b.set(x, h + 1, z, pl);
  }
});

def('wheat', {
  tags: [...T, 'plant', 'crop'], size: [1, 1, 1], res: 16, solid: false,
  slots: { stalk: '#c8a83a', head: '#e8c832' },
}, (ctx) => {
  const { b, P, r } = ctx;
  for (let gx = 0; gx < 5; gx++) for (let gz = 0; gz < 5; gz++) {
    const x0 = 1.5 + gx * 3.2 + (r() - 0.5) * 1.2, z0 = 1.5 + gz * 3.2 + (r() - 0.5) * 1.2;
    const h = 10 + Math.floor(r() * 5), lx = (r() - 0.5) * 2.5, lz = (r() - 0.5) * 2.5;
    b.line(x0, 0, z0, x0 + lx, h, z0 + lz, 0, P.c('stalk', (gx + gz) & 1 ? 0 : -1));
    const hx = Math.floor(x0 + lx), hz = Math.floor(z0 + lz);
    for (let y = h - 1; y < h + 4; y++) b.set(hx, y, hz, P.c('head', (y & 1) ? 1 : 0));
    b.set(hx, h + 4, hz, P.c('head', 2));
    if (r() < 0.5) b.set(hx + 1, h + 1, hz, P.c('head', -1));
  }
});

// ------------------------------------------------------------------ extras (pond)

def('rowboat', {
  tags: [...T, 'water', 'vehicle'], size: [2, 0.5, 1], res: 16, solid: false,
  slots: { hull: '#8a5a30', trim: '#e8dcc0', oar: '#c8a060' },
}, (ctx) => {
  // Bow toward +x. Floats: y = 0 is the waterline-ish keel.
  const { b, P } = ctx;
  for (let x = 1; x < 31; x++) {
    const f = (x + 0.5) / 32, w = 7.2 * Math.pow(Math.sin(Math.PI * Math.min(1, f * 1.15)), 0.55) * (f > 0.87 ? 1 - (f - 0.87) * 4 : 1);
    for (let y = 0; y < 7; y++) {
      const wy = w * (0.5 + 0.5 * y / 6);
      for (let z = 0; z < 16; z++) {
        const dz = Math.abs(z + 0.5 - 8);
        if (dz > wy) continue;
        const wall = dz > wy - 1.2 || y === 0;
        if (!wall) continue;
        b.set(x, y, z, y === 6 ? P.c('trim', 0) : P.c('hull', y % 2 ? 0 : -1));
      }
    }
  }
  b.box(2, 1, 7, 30, 2, 9, P.c('hull', -2));                            // floorboards
  for (const x of [10, 20]) b.box(x, 4, 2, x + 2, 5, 14, (xx, y, z) => (Math.abs(z + 0.5 - 8) < 7 ? P.c('oar', 1) : null));
  b.paint((x, y, z) => (y === 4 && (x === 10 || x === 11 || x === 20 || x === 21) && !b.get(x, 3, z) && Math.abs(z + 0.5 - 8) > 6.6 ? 0 : null));
  // oars resting along the sides
  for (const z of [1, 14]) { b.line(6, 6, z, 26, 7, z, 0, P.c('oar')); b.box(23, 6, z - (z === 1 ? 1 : 0), 27, 7, z + (z === 1 ? 1 : 2), P.c('oar', -1)); }
});

def('duck', {
  tags: [...T, 'water', 'creature'], size: [0.5, 0.5, 0.5], res: 16, variants: 2, solid: false,
  slots: { body: '#f0e8d0', head: '#2e7d4a', beak: '#f0a030' },
}, (ctx) => {
  // Faces +x.
  const { b, P, v } = ctx;
  b.ellipsoid(3.6, 2.2, 4, 3.4, 2.1, 2.6, (x, y) => P.c('body', y > 2 ? 1 : 0));
  b.box(0, 3, 3, 2, 5, 5, P.c('body', -1));                               // tail
  b.box(2, 3, 1, 5, 4, 2, P.c('body', -1)); b.box(2, 3, 6, 5, 4, 7, P.c('body', -1));   // folded wings
  const hs = v === 0 ? 'head' : 'body';
  b.sphere(6, 5.4, 4, 1.7, P.c(hs, 0));
  b.box(5, 3, 3, 7, 5, 5, P.c(hs, -1));
  b.box(7, 5, 3, 8, 6, 5, P.c('beak'));
  b.set(6, 5, 2, P.hex('#101010')); b.set(6, 5, 5, P.hex('#101010'));
});
