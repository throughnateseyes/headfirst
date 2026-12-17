// Mine theme (Deep Mine). Default colours from the Deep Mine painting: dark slate, timber browns,
// iron greys, lantern orange and gold ore.
import { def } from './models-core.js';
import { dither, boards, vboards, bark, foliage } from './models-kit.js';

const T = ['mine'];

/** Iron-framed lantern with an emissive glass core. (cx, cz) centre, y0 base. 5 x 8 x 5 voxels. */
export function lantern(ctx, cx, y0, cz, metal = 'metal', glass = 'glass') {
  const { b, P } = ctx;
  const m = P.c(metal), mD = P.c(metal, -1), mL = P.c(metal, 1);
  b.box(cx - 2, y0, cz - 2, cx + 3, y0 + 1, cz + 3, mD);
  b.box(cx - 1, y0 + 1, cz - 1, cx + 2, y0 + 5, cz + 2, (x, y) => P.c(glass, y === y0 + 2 ? 2 : 1, 1));
  b.set(cx, y0 + 2, cz, P.c(glass, 3, 1));
  for (const [dx, dz] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) b.box(cx + dx, y0 + 1, cz + dz, cx + dx + 1, y0 + 5, cz + dz + 1, m);
  // glass panes on the outer ring too, so it glows from every side
  for (let y = y0 + 1; y < y0 + 5; y++) for (let a = -1; a <= 1; a++) {
    const g = P.c(glass, 0, 0.85);
    b.set(cx + a, y, cz - 2, g); b.set(cx + a, y, cz + 2, g); b.set(cx - 2, y, cz + a, g); b.set(cx + 2, y, cz + a, g);
  }
  b.box(cx - 2, y0 + 5, cz - 2, cx + 3, y0 + 6, cz + 3, m);
  b.box(cx - 1, y0 + 6, cz - 1, cx + 2, y0 + 7, cz + 2, mL);
  b.set(cx, y0 + 7, cz, mD);
}

def('minecart', {
  tags: [...T, 'vehicle'], size: [1.5, 1, 1], res: 16, variants: 2,
  slots: { body: '#5c5c62', rim: '#8a8a90', wheel: '#2e2e32', load: '#3c3a38', ore: '#e8b830' },
  boxes: [[0.0625, 0, 0.0625, 1.4375, 0.875, 0.9375]],
}, (ctx) => {
  const { b, P, v } = ctx;
  // wheels (axis along z) with hubs
  for (const wx of [6, 18]) for (const [z0, z1] of [[1, 3], [13, 15]]) {
    b.cyl('z', wx, 3, z0, z1, 3.1, 3.1, (x, y) => P.c('wheel', Math.hypot(x + 0.5 - wx, y + 0.5 - 3) < 1.2 ? 2 : (x + y) % 3 ? 0 : -1));
  }
  b.box(4, 2, 3, 20, 4, 13, P.c('wheel', -1));                          // chassis
  // tub: tapered, hollow, open top
  for (let y = 3; y < 13; y++) {
    const t = (y - 3) / 9, ex = Math.round(1 + (1 - t) * 2), ez = Math.round(1 + (1 - t) * 1.2);
    for (let z = ez; z < 16 - ez; z++) for (let x = ex; x < 24 - ex; x++) {
      const wall = x === ex || x === 23 - ex || z === ez || z === 15 - ez || y === 3;
      if (!wall) continue;
      const rivet = (y === 5 || y === 10) && (x + z) % 4 === 0;
      const band = x === 8 || x === 15;
      b.set(x, y, z, rivet ? P.c('rim', 1) : band ? P.c('body', -1) : P.c('body', ctx.h(x, y, z, 2) < 0.15 ? -1 : ctx.h(x, y, z, 3) > 0.9 ? 1 : 0));
    }
  }
  // rolled rim
  for (let z = 1; z < 15; z++) for (let x = 1; x < 23; x++) if (x === 1 || x === 22 || z === 1 || z === 14) b.set(x, 12, z, P.c('rim', (x + z) % 2 ? 0 : 1));
  b.box(2, 4, 4, 22, 5, 12, P.hex('#1a1818'));                          // dark floor inside
  if (v === 1) {
    const ld = [P.c('load', -1), P.c('load', 0), P.c('load', 1)];
    b.ellipsoid(12, 10, 8, 9.5, 5, 5.5, (x, y, z) => (y < 8 ? null : ctx.h(x, y, z, 4) < 0.14 ? P.c('ore', ctx.h(x, y, z, 5) < 0.5 ? 0 : 1, 0.35) : ld[Math.floor(ctx.h(x, y, z, 6) * 3)]));
  }
  // coupling hooks
  b.box(0, 5, 7, 1, 6, 9, P.c('wheel')); b.box(23, 5, 7, 24, 6, 9, P.c('wheel'));
});

def('rail', {
  tags: [...T, 'track'], size: [1, 0.5, 1], res: 16, solid: false,
  slots: { tie: '#6b4426', rail: '#8a8a90' },
}, (ctx) => {
  // Track runs along x; segments tile end to end.
  const { b, P } = ctx;
  for (const x0 of [1, 5, 9, 13]) b.box(x0, 0, 1, x0 + 3, 1, 15, (x, y, z) => P.c('tie', ctx.h(x, 0, z >> 2, 1) < 0.3 ? -1 : x === x0 ? 1 : 0));
  for (const z0 of [3, 11]) {
    b.box(0, 1, z0, 16, 2, z0 + 2, P.c('rail', -1));
    b.box(0, 2, z0, 16, 3, z0 + 2, (x, y, z) => P.c('rail', z === z0 ? 1 : 0));
  }
  for (const x0 of [2, 6, 10, 14]) for (const z of [2, 5, 10, 13]) b.set(x0, 1, z, P.c('rail', -2));   // spikes
});

def('crate', {
  tags: [...T, 'container'], size: [1, 1, 1], res: 16, variants: 3,
  slots: { wood: '#9a6a3a', band: '#5c5c62' },
}, (ctx) => {
  const { b, P, v } = ctx;
  const n = 16, e = (q) => q === 0 || q === n - 1;
  const plank = (x, y, z) => P.c('wood', y % 4 === 3 ? -2 : ctx.h(x >> 3, y >> 2, z >> 3, 1) < 0.3 ? -1 : ctx.h(x, y, z, 2) > 0.92 ? 1 : 0);
  b.box(0, 0, 0, n, n, n, plank);
  if (v === 2) {
    // slatted crate: gaps between planks show the dark inside
    const gap = P.hex('#1e1612'), straw = [P.hex('#d8b850'), P.hex('#b89838')];
    b.paint((x, y, z) => {
      const edges = e(x) + e(y) + e(z);
      if (edges >= 2) return P.c('wood', 1);
      if (y % 4 === 3 && !e(y) && (e(x) || e(z))) return gap;
      if (e(y) && y > 0 && x % 4 === 3) return gap;
      return null;
    });
    // straw poking out of the top gaps
    b.paint((x, y, z, c) => (y === n - 1 && c === gap && ctx.h(x, y, z, 9) < 0.5 ? straw[(x + z) & 1] : null));
    for (let i = 0; i < 6; i++) { const x = 3 + 4 * (i % 3), z = 2 + Math.floor(ctx.h(i, 0, 0, 10) * 12); b.set(x, n, z, straw[0]); }
    return;
  }
  const frame = P.c('wood', v === 1 ? -1 : 1);
  b.paint((x, y, z) => {
    const edges = e(x) + e(y) + e(z);
    if (edges >= 2) return frame;
    const near = (a, c) => (a <= 1 || a >= n - 2) && (c <= 1 || c >= n - 2);
    if ((e(x) && near(y, z)) || (e(z) && near(x, y)) || (e(y) && near(x, z))) return frame;
    if (v === 0) {
      // X braces on every face
      const [p, q] = e(x) ? [z, y] : e(z) ? [x, y] : [x, z];
      if (Math.abs(p - q) <= 1 || Math.abs(p - (n - 1 - q)) <= 1) return P.c('wood', 1);
      return P.c('wood', (q % 4 === 3) ? -2 : -1);
    } else {
      // iron bands round the middle and corner plates
      if ((y === 4 || y === 11) && !e(y)) return P.c('band', (x + z) % 4 === 0 ? 1 : 0);
      if (edges === 1 && (x === 0 || x === n - 1 || z === 0 || z === n - 1) && ((y < 3 || y > n - 4) && (x < 3 || x > n - 4 || z < 3 || z > n - 4))) return P.c('band', -1);
    }
    return null;
  });
  // proud frame so the braces read as separate boards
  if (v === 0) b.paint((x, y, z, c) => (c === frame ? null : (e(x) + e(y) + e(z) === 1 && ctx.h(x, y, z, 3) < 0.0 ? 0 : null)));
});

def('barrel', {
  tags: [...T, 'container'], size: [1, 1, 1], res: 16, variants: 2,
  slots: { wood: '#8a5a30', hoop: '#4a4a50' },
  boxes: [[0.0625, 0, 0.0625, 0.9375, 1, 0.9375]],
}, (ctx) => {
  const { b, P, v } = ctx;
  const stave = (a, t) => {
    const s = Math.floor((a / 6.2832 + 0.5) * 16);
    const hoop = t === 2 || t === 3 || t === 12 || t === 13;
    if (hoop) return P.c('hoop', t === 3 || t === 13 ? -1 : 0);
    return P.c('wood', s % 2 ? 0 : -1 + (ctx.h(s, t >> 2, 0, 3) < 0.3 ? 1 : 0));
  };
  const L = v === 0 ? 16 : 15;
  for (let t = 0; t < L; t++) {
    const rad = 6.2 + 1.5 * Math.sin(Math.PI * (t + 0.5) / L);
    for (let p = 0; p < 16; p++) for (let q = 0; q < 16; q++) {
      const dp = p + 0.5 - 8, dq = q + 0.5 - 8, d = Math.hypot(dp, dq);
      if (d > rad) continue;
      const end = t === 0 || t === L - 1;
      const c = end ? (d > rad - 1.2 ? P.c('wood', -2) : P.c('wood', (p % 3 === 0 ? -1 : 1))) : stave(Math.atan2(dq, dp), t);
      if (v === 0) b.set(p, t, q, c); else b.set(t, q - (16 - 15) + 0, p, c);
    }
  }
  if (v === 0) b.set(10, 15, 8, P.c('hoop', 1));                       // bung
  else b.set(8, 14, 3, P.c('hoop', 1));
});

def('lantern_post', {
  tags: [...T, 'light'], size: [1, 2.5, 1], res: 16,
  slots: { wood: '#6b4426', metal: '#34343a', glass: '#ffb347' },
  light: { color: '#ffb347', intensity: 1.4, at: [0.5, 1.6, 0.78] },
  boxes: [[0.3125, 0, 0.25, 0.6875, 2.375, 0.5]],
}, (ctx) => {
  const { b, P } = ctx;
  const g = bark(ctx, 'wood');
  b.box(6, 0, 4, 10, 38, 8, g);
  b.box(5, 0, 3, 11, 2, 9, P.c('wood', -2));
  for (const [x, z] of [[4, 2], [11, 3], [5, 9], [10, 9]]) b.box(x, 0, z, x + 2, 1, z + 2, P.hex('#4a4540'));
  b.box(6, 34, 8, 10, 37, 14, P.c('wood', -1));                         // arm toward +z
  b.line(8, 28, 8, 8, 34, 12, 0, P.c('wood', -1));                      // brace
  b.box(7, 33, 12, 9, 34, 13, P.c('metal'));                            // hook
  b.box(8, 30, 12, 9, 33, 13, P.c('metal', 1));                         // chain
  lantern(ctx, 8, 22, 12);
});

def('lantern_hang', {
  tags: [...T, 'light', 'shaft'], size: [0.5, 1, 1], res: 16, anchor: 'wall', solid: false,
  slots: { metal: '#34343a', glass: '#ffb347' },
  light: { color: '#ffb347', intensity: 1.1, at: [0.25, 0.35, 0.66] },
}, (ctx) => {
  // Back plate on the -z face (z = 0 touches the wall), bracket out along +z, lantern hangs from it.
  const { b, P } = ctx;
  b.box(2, 9, 0, 6, 15, 1, P.c('metal', -1));
  b.set(3, 10, 0, P.c('metal', 1)); b.set(4, 13, 0, P.c('metal', 1));
  b.box(3, 13, 1, 5, 14, 12, P.c('metal'));
  b.line(4, 10, 1, 4, 13, 6, 0, P.c('metal'));                          // brace
  b.box(4, 13, 10, 5, 14, 11, P.c('metal', 1));
  b.set(4, 12, 10, P.c('metal', 1)); b.set(4, 11, 10, P.c('metal', 1));
  lantern(ctx, 4, 3, 10);
});

def('ore_cluster', {
  tags: [...T, 'rock'], size: [1, 1, 1], res: 16, variants: 3,
  slots: { rock: '#4a4540', ore: '#e8b830' },
  boxes: [[0.0625, 0, 0.0625, 0.9375, 0.75, 0.9375]],
}, (ctx) => {
  const { b, P, v, r } = ctx;
  const cl = [[8, 3, 8, 7, 5, 6.5], [5, 6, 6, 4], [11, 5, 10, 4], [8, 9, 8, 3.5]];
  foliage(ctx, cl, 'rock', { nibble: 0.2, salt: 41 });
  b.box(0, 0, 0, 16, 1, 16, (x, y, z) => (b.get(x, 1, z) ? P.c('rock', -2) : null));
  const ore = [P.c('ore', 0, 0.3), P.c('ore', 1, 0.45), P.c('ore', -1, 0.15)];
  if (v === 2) {
    // crystal shards sticking out
    for (let i = 0; i < 5; i++) {
      const a = r() * 6.28, x0 = 8 + Math.cos(a) * 3, z0 = 8 + Math.sin(a) * 3, y0 = 5 + r() * 4;
      const x1 = x0 + Math.cos(a) * 5, z1 = z0 + Math.sin(a) * 5, y1 = y0 + 4 + r() * 4;
      b.line(x0, y0, z0, x1, y1, z1, 1.1, (x, y) => (y > y1 - 2 ? ore[1] : ore[i % 2 ? 0 : 2]));
      b.line(x1, y1, z1, x1 + Math.cos(a), y1 + 2, z1 + Math.sin(a), 0, P.c('ore', 2, 0.6));
    }
    return;
  }
  // nuggets: small proud lumps on the surface
  const n = v === 0 ? 9 : 16;
  for (let i = 0; i < n; i++) {
    const x = 2 + Math.floor(r() * 12), z = 2 + Math.floor(r() * 12);
    let y = 15; while (y > 0 && !b.get(x, y, z)) y--;
    if (y < 2 && i % 2) continue;
    const k = ore[i % 3];
    b.set(x, y + 1, z, k); b.set(x + 1, y, z, k); b.set(x, y, z, ore[1]);
    if (v === 1) { b.set(x + 1, y + 1, z, k); b.set(x, y, z + 1, ore[2]); }
  }
});

def('boulder', {
  tags: [...T, 'rock'], size: [2, 1.5, 2], res: 8, variants: 3,
  slots: { rock: '#5a544c' },
  boxes: [[0.125, 0, 0.125, 1.875, 1.25, 1.875]],
}, (ctx) => {
  const { b, P, v, r } = ctx;
  const cl = v === 0 ? [[8, 4, 8, 7, 5.5, 6.5], [5, 6, 7, 4], [11, 7, 9, 3.6]]
    : v === 1 ? [[6, 4, 7, 5.5, 5, 5], [11.5, 3, 10, 4.5, 3.5, 4.5], [7, 8, 7, 3.4]]
      : [[8, 3.5, 8, 7.5, 4, 7], [8, 7, 8, 4.5, 3.5, 4]];
  foliage(ctx, cl, 'rock', { nibble: 0.12, salt: 51 + v });
  b.box(0, 0, 0, 16, 1, 16, (x, y, z) => (b.get(x, 1, z) ? P.c('rock', -2) : null));
  // a crack or two
  const crack = P.c('rock', -3);
  for (let i = 0; i < 2; i++) {
    let x = 3 + Math.floor(r() * 10), z = 15, y = 2 + Math.floor(r() * 6);
    for (let k = 0; k < 6; k++) {
      let zz = z; while (zz > 0 && !b.get(x, y, zz)) zz--;
      if (b.get(x, y, zz)) b.set(x, y, zz, crack);
      y += 1; x += r() < 0.5 ? 1 : 0;
    }
  }
});

def('stalagmite', {
  tags: [...T, 'rock'], size: [1, 2, 1], res: 16, variants: 2,
  slots: { rock: '#5e564c' },
  boxes: [[0.125, 0, 0.125, 0.875, 1, 0.875], [0.3125, 1, 0.3125, 0.6875, 1.75, 0.6875]],
}, (ctx) => {
  const { b, P, v } = ctx;
  const band = (x, y, z) => P.c('rock', (y % 5 === 0) ? -1 : (y % 5 === 2) ? 1 : ctx.h(x, y, z, 2) < 0.15 ? -1 : 0);
  const spike = (cx, cz, h, r0) => {
    for (let y = 0; y < h; y++) {
      const f = y / h, rad = r0 * Math.pow(1 - f, 1.25) + 0.5 + 0.5 * Math.sin(y * 0.9) * (1 - f);
      b.cyl('y', cx + Math.sin(y * 0.2) * 0.6, cz, y, y + 1, rad, rad, band);
    }
  };
  if (v === 0) { spike(8, 8, 31, 6.8); spike(3.5, 11, 12, 2.6); spike(12.5, 4, 9, 2.2); }
  else { spike(6, 7, 26, 5.5); spike(11, 10, 19, 4.2); }
  b.box(0, 0, 0, 16, 1, 16, (x, y, z) => (b.get(x, 0, z) ? P.c('rock', -2) : null));
});

def('timber_frame', {
  tags: [...T, 'structure'], size: [3, 3, 1], res: 8,
  slots: { wood: '#7a4a2a' },
  boxes: [[0, 0, 0.25, 0.5, 3, 0.75], [2.5, 0, 0.25, 3, 3, 0.75], [0, 2.5, 0.125, 3, 3, 0.875]],
}, (ctx) => {
  // Mine support across x: you walk through it along z.
  const { b, P } = ctx;
  const post = (x, y, z) => P.c('wood', (x + z) % 2 ? 0 : -1) ;
  b.box(0, 0, 2, 4, 20, 6, post); b.box(20, 0, 2, 24, 20, 6, post);
  b.box(0, 20, 1, 24, 24, 7, boards(ctx, 'wood', 4, 20, -1));
  b.box(0, 23, 1, 24, 24, 7, P.c('wood', 1));
  for (const [x0, x1] of [[4, 9], [20, 15]]) b.line(x0, 14, 4, x1, 20, 4, 0.9, P.c('wood', -1));
  const bolt = P.hex('#2c2c30');
  for (const x of [1, 22]) { b.set(x, 21, 7, bolt); b.set(x + 1, 22, 7, bolt); b.set(x, 21, 0, bolt); }
  for (const x of [1, 21]) for (const y of [4, 12]) b.set(x + 1, y, 6, bolt);
  b.box(0, 0, 2, 4, 1, 6, P.c('wood', -2)); b.box(20, 0, 2, 24, 1, 6, P.c('wood', -2));
});

def('pickaxe_rock', {
  tags: [...T, 'rock', 'tool'], size: [1, 1.5, 1], res: 16,
  slots: { rock: '#4e4842', handle: '#8a5a30', head: '#8a8a92' },
  boxes: [[0.0625, 0, 0.0625, 0.9375, 0.625, 0.9375]],
}, (ctx) => {
  const { b, P } = ctx;
  foliage(ctx, [[8, 3, 8, 7, 4.5, 6.5], [5, 6, 9, 3.5], [11, 5, 6, 3.4]], 'rock', { nibble: 0.15, salt: 61 });
  b.box(0, 0, 0, 16, 1, 16, (x, y, z) => (b.get(x, 1, z) ? P.c('rock', -2) : null));
  // handle stuck in at an angle, head across the top
  b.line(7, 6, 8, 10, 21, 9, 0, (x, y) => P.c('handle', y % 4 === 0 ? -1 : 0));
  b.line(7.5, 6, 8, 10.5, 21, 9, 0, P.c('handle', 1));
  const hd = (x, y, z) => P.c('head', y >= 21 ? 1 : 0);
  b.line(10, 22, 9, 4, 20, 9, 0.7, hd); b.line(4, 20, 9, 2, 17, 9, 0, P.c('head', 1));
  b.line(10, 22, 9, 15, 20, 9, 0.7, hd); b.line(15, 20, 9, 15.5, 18, 9, 0, P.c('head', -1));
  b.box(9, 20, 8, 12, 23, 11, P.c('head', -1));
});

// ---- extras
def('mushroom_cluster', {
  tags: [...T, 'plant', 'light'], size: [1, 1, 1], res: 16, variants: 2, solid: false,
  slots: { cap: '#e8742a', spot: '#ffe8b0', stem: '#e8dcc0' },
  light: { color: '#ffb060', intensity: 0.5, at: [0.5, 0.6, 0.5] },
}, (ctx) => {
  const { b, P, v, r } = ctx;
  const em = v === 1 ? 0.6 : 0;
  const n = 4 + v;
  for (let i = 0; i < n; i++) {
    const cx = 3 + r() * 10, cz = 3 + r() * 10, h = 3 + Math.floor(r() * (i === 0 ? 8 : 5)), rad = 1.8 + r() * (i === 0 ? 2.5 : 1.4);
    b.cyl('y', cx, cz, 0, h, 0.9 + rad * 0.2, 0.8, (x, y) => P.c('stem', y === h - 1 ? -1 : 0));
    b.ellipsoid(cx, h, cz, rad + 0.6, rad * 0.75, rad + 0.6, (x, y, z) => (y < h ? null : ctx.h(x, y, z, 7) < 0.16 ? P.c('spot', 0, em * 0.5) : P.c('cap', y > h + rad * 0.4 ? 1 : 0, em)));
    b.cyl('y', cx, cz, h, h + 1, rad + 0.5, rad + 0.5, (x, y, z, c) => (c ? P.c('cap', -2, em * 0.6) : null));
  }
});
