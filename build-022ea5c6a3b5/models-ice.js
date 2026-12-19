// Ice theme (Frost Watchers). Default colours from the Frost Watchers painting: glowing cyan crystals,
// deep teal ice, blue-white snow.
import { def } from './models-core.js';
import { foliage } from './models-kit.js';
import { pine } from './models-farm.js';

const T = ['ice'];

/**
 * Hexagonal crystal shard from base point (x, y, z) along direction d (any length), radius R, length L,
 * pointed over the last `tip` fraction. Facets are shaded by angle so it reads as cut crystal; em = glow.
 */
export function crystal(ctx, x0, y0, z0, d, L, R, slot, em = 0.5, tip = 0.32) {
  const { b, P } = ctx;
  const n = Math.hypot(d[0], d[1], d[2]);
  const D = [d[0] / n, d[1] / n, d[2] / n];
  const a = Math.abs(D[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let U = [D[1] * a[2] - D[2] * a[1], D[2] * a[0] - D[0] * a[2], D[0] * a[1] - D[1] * a[0]];
  const un = Math.hypot(...U); U = U.map((q) => q / un);
  const W = [D[1] * U[2] - D[2] * U[1], D[2] * U[0] - D[0] * U[2], D[0] * U[1] - D[1] * U[0]];
  const sh = [P.c(slot, 2, em), P.c(slot, 0, em), P.c(slot, -1, em), P.c(slot, -2, em), P.c(slot, -1, em), P.c(slot, 1, em)];
  const edge = P.c(slot, 3, Math.min(1, em + 0.2)), core = P.c(slot, 2, Math.min(1, em + 0.3));
  const ext = L + R;
  for (let y = Math.floor(y0 - ext); y <= y0 + ext; y++) for (let z = Math.floor(z0 - ext); z <= z0 + ext; z++) for (let x = Math.floor(x0 - ext); x <= x0 + ext; x++) {
    if (!b.in(x, y, z)) continue;
    const px = x + 0.5 - x0, py = y + 0.5 - y0, pz = z + 0.5 - z0;
    const t = px * D[0] + py * D[1] + pz * D[2];
    if (t < -1 || t > L) continue;
    const u = px * U[0] + py * U[1] + pz * U[2], w = px * W[0] + py * W[1] + pz * W[2];
    const ang = Math.atan2(w, u) + Math.PI;
    const sec = ang / (Math.PI / 3), si = Math.floor(sec) % 6, frac = sec - Math.floor(sec);
    const f = t / L, taper = f > 1 - tip ? (1 - f) / tip : 1;
    const rr = R * taper * Math.cos(Math.PI / 6) / Math.cos((frac - 0.5) * Math.PI / 3);
    const dist = Math.hypot(u, w);
    if (dist > rr) continue;
    let c = sh[si];
    if (frac < 0.12 || frac > 0.88) c = edge;
    if (dist < rr * 0.35 && f > 0.2) c = core;
    b.set(x, y, z, c);
  }
}

def('ice_crystal', {
  tags: [...T, 'crystal', 'light'], size: [1, 2, 1], res: 16, variants: 2,
  slots: { crystal: '#5fe0f0' },
  light: { color: '#6ff0ff', intensity: 0.8, at: [0.5, 1, 0.5] },
  boxes: [[0.25, 0, 0.25, 0.75, 1.75, 0.75]],
}, (ctx) => {
  if (ctx.v === 0) {
    crystal(ctx, 8, 0, 8, [0.08, 1, 0.04], 31, 4.2, 'crystal', 0.45);
    crystal(ctx, 4, 0, 10, [-0.6, 1, 0.3], 12, 2.2, 'crystal', 0.4);
    crystal(ctx, 12, 0, 6, [0.5, 1, -0.4], 9, 2, 'crystal', 0.4);
  } else {
    crystal(ctx, 7, 0, 8, [-0.15, 1, 0], 27, 3.4, 'crystal', 0.45);
    crystal(ctx, 10, 0, 7, [0.35, 1, 0.1], 22, 3, 'crystal', 0.45);
    crystal(ctx, 8, 0, 11, [0, 1, 0.45], 14, 2.4, 'crystal', 0.4);
  }
});

def('ice_cluster', {
  tags: [...T, 'crystal', 'light'], size: [1.5, 2, 1.5], res: 16, variants: 2,
  slots: { crystal: '#5fe0f0', base: '#2f6f90' },
  light: { color: '#6ff0ff', intensity: 1.0, at: [0.75, 0.9, 0.75] },
  boxes: [[0.125, 0, 0.125, 1.375, 1.5, 1.375]],
}, (ctx) => {
  const { v, r } = ctx;
  foliage(ctx, [[12, 1.5, 12, 10, 4, 9], [8, 3, 14, 5], [16, 3, 9, 4.5]], 'base', { nibble: 0.2, salt: 71 });
  crystal(ctx, 12, 2, 12, [0.05, 1, 0.1], v === 0 ? 29 : 24, 4.4, 'crystal', 0.5);
  const n = v === 0 ? 6 : 8;
  for (let i = 0; i < n; i++) {
    const a = i / n * 6.28 + r() * 0.5, out = 0.45 + r() * 0.5;
    crystal(ctx, 12 + Math.cos(a) * 4, 2, 12 + Math.sin(a) * 4, [Math.cos(a) * out, 1, Math.sin(a) * out], 10 + r() * 10, 2 + r() * 1.4, 'crystal', 0.4);
  }
});

def('snow_pile', {
  tags: [...T], size: [2, 1, 2], res: 8, variants: 2,
  slots: { snow: '#e6f0fa' },
  boxes: [[0.125, 0, 0.125, 1.875, 0.75, 1.875]],
}, (ctx) => {
  const { b, P, v } = ctx;
  const cl = v === 0 ? [[8, 0, 8, 7.5, 6, 7], [5, 2, 6, 4], [11, 1, 10, 4]] : [[5.5, 0, 6, 5, 6.5, 5], [11.5, 0, 10.5, 4.5, 4.5, 4.5], [8, 0, 12, 3.5]];
  foliage(ctx, cl, 'snow', { nibble: 0.12, salt: 81 + v });
  const sparkle = P.c('snow', 3, 0.3);
  b.paint((x, y, z) => (ctx.h(x, y, z, 82) < 0.04 && !b.get(x, y + 1, z) ? sparkle : null));
});

def('frozen_pine', {
  tags: [...T, 'plant', 'tree'], size: [2, 4, 2], res: 8, variants: 2,
  slots: { leaf: '#2a5a5e', snow: '#eef6fc', trunk: '#4e3a2e' },
  boxes: [[0.25, 0.5, 0.25, 1.75, 2.5, 1.75], [0.5, 2.5, 0.5, 1.5, 3.75, 1.5], [0.875, 0, 0.875, 1.125, 0.5, 1.125]],
}, (ctx) => pine(ctx, true));

def('icicles', {
  tags: [...T, 'shaft'], size: [1, 1, 1], res: 16, variants: 2, anchor: 'ceiling', solid: false,
  slots: { ice: '#9ae4f4' },
}, (ctx) => {
  // Hangs from its top face (y = top touches the ceiling).
  const { b, P, v, r } = ctx;
  // a thin irregular ice sheet against the ceiling, icicles hanging from it
  b.box(0, 15, 0, 16, 16, 16, (x, y, z) => (Math.hypot((x - 7.5) / 8, (z - 7.5) / 7) + ctx.h(x, 0, z, 4) * 0.25 < 1.05 ? P.c('ice', ctx.h(x, y, z, 3) < 0.3 ? 1 : 0) : null));
  const n = v === 0 ? 11 : 6;
  for (let i = 0; i < n; i++) {
    const cx = 2.5 + r() * 11, cz = 2.5 + r() * 11, len = (v === 0 ? 5 : 9) + r() * (v === 0 ? 9 : 6), rad = 1.1 + r() * 1.3;
    for (let k = 0; k < len; k++) {
      const y = 14 - k, rr = rad * (1 - k / len) + 0.35;
      b.cyl('y', cx, cz, y, y + 1, rr, rr, (x, yy, z) => P.c('ice', (x + z + yy) % 4 === 0 ? 2 : k > len * 0.7 ? 1 : 0, 0.15));
    }
  }
});

def('cairn', {
  tags: [...T, 'rock'], size: [1, 2, 1], res: 16,
  slots: { stone: '#7a8a98', snow: '#eef6fc' },
  boxes: [[0.0625, 0, 0.0625, 0.9375, 0.75, 0.9375], [0.1875, 0.75, 0.1875, 0.8125, 1.75, 0.8125]],
}, (ctx) => {
  const { b, P, r } = ctx;
  let y = 0;
  const stones = [[7.6, 5], [6.6, 4.5], [5.8, 4.5], [4.8, 4], [3.8, 4], [2.8, 3.5], [1.8, 3]];
  stones.forEach(([rad, h], i) => {
    const cx = 8 + (r() - 0.5) * 2.4, cz = 8 + (r() - 0.5) * 2.4;
    b.ellipsoid(cx, y + h / 2, cz, rad, h / 2 + 0.2, rad * (0.8 + r() * 0.25), (x, yy, z) => P.c('stone', yy <= Math.floor(y) ? -2 : yy > y + h * 0.6 ? 1 : yy < y + h * 0.35 ? -1 : ctx.h(x, yy, z, i) < 0.2 ? -1 : 0));
    y += h - 0.4;
  });
  // snow on every upward ledge
  const sn = [P.c('snow', 0), P.c('snow', -1), P.c('snow', 1)];
  b.paint((x, yy, z, c) => (!b.get(x, yy + 1, z) && yy > 3 && !b.get(x, yy + 2, z) && ctx.h(x, yy, z, 9) < 0.3 ? sn[Math.floor(ctx.h(x, yy, z, 10) * 3)] : null));
});

def('watcher_totem', {
  tags: [...T, 'figure', 'light'], size: [1, 3, 1], res: 16,
  slots: { stone: '#5f7f9c', trim: '#a8d8f0', eye: '#6ff0ff' },
  light: { color: '#6ff0ff', intensity: 0.9, at: [0.5, 2.2, 1] },
  boxes: [[0.125, 0, 0.125, 0.875, 2.875, 0.875]],
}, (ctx) => {
  // A carved stone sentinel: three stacked faces looking +z, glowing eyes, frosted ledges.
  const { b, P } = ctx;
  const st = (x, y, z) => P.c('stone', y % 12 === 0 ? -2 : ctx.h(x, y >> 1, z, 3) < 0.18 ? -1 : ctx.h(x, y, z, 4) > 0.9 ? 1 : 0);
  b.box(1, 0, 1, 15, 4, 15, st);                                        // plinth
  b.box(2, 4, 2, 14, 16, 14, st);                                       // lower face
  b.box(3, 16, 3, 13, 28, 13, st);                                      // middle face
  b.box(2, 28, 2, 14, 40, 14, st);                                      // upper face
  b.box(4, 40, 4, 12, 43, 12, st);
  b.box(6, 43, 6, 10, 47, 10, P.c('trim', 0, 0.2));                     // crest
  b.set(7, 47, 7, P.c('eye', 2, 1)); b.set(8, 47, 8, P.c('eye', 2, 1));
  // wings on the middle tier
  for (let i = 0; i < 6; i++) { b.box(0, 18 + i, 6, 3 - (i >> 1), 19 + i, 10, st); b.box(13 + (i >> 1), 18 + i, 6, 16, 19 + i, 10, st); }
  const eye = P.c('eye', 1, 1), eyeD = P.c('eye', 0, 0.9), dark = P.hex('#1a2430');
  const face = (y0, zf, x0, x1, big) => {
    // brow ridge, sunken eye sockets with glowing eyes, nose, mouth slit
    b.box(x0, y0 + 8, zf, x1, y0 + 9, zf + 1, P.c('stone', 1));
    for (const ex of [x0 + 1, x1 - 4]) {
      b.box(ex, y0 + 4, zf - 1, ex + 3, y0 + 8, zf, dark);
      b.box(ex, y0 + 5, zf - 1, ex + 3, y0 + (big ? 8 : 7), zf, eye);
      b.set(ex + 1, y0 + 6, zf - 1, P.c('eye', 3, 1));
      b.set(ex, y0 + 5, zf - 1, eyeD);
    }
    b.box(7, y0 + 3, zf, 9, y0 + 8, zf + 1, P.c('stone', 0));             // nose
    b.box(7, y0 + 3, zf + 1, 9, y0 + 5, zf + 2, P.c('stone', 1));
    b.box(x0 + 2, y0 + 1, zf - 1, x1 - 2, y0 + 2, zf, dark);               // mouth
  };
  b.box(2, 4, 13, 14, 16, 14, 0); face(4, 13, 3, 13, false);
  b.box(3, 16, 12, 13, 28, 13, 0); face(16, 12, 4, 12, false);
  b.box(2, 28, 13, 14, 40, 14, 0); face(28, 13, 3, 13, true);
  // frost on top surfaces and drips under ledges
  const fr = [P.c('trim', 1), P.c('trim', 0)];
  b.paint((x, y, z) => (!b.get(x, y + 1, z) && y > 2 ? fr[(x + z) & 1] : null));
  for (const [x, y, z] of [[3, 27, 13], [12, 27, 13], [5, 39, 14], [10, 15, 14]]) b.set(x, y, z, fr[0]);
});
