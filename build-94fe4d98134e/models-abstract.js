// Abstract theme (Chroma Vortex), any-theme shaft dressing, and mover bodies.
// Chroma Vortex defaults come from its rainbow mosaic: saturated red / yellow / blue, violet stone.
import { def } from './models-core.js';

const T = ['abstract'];

def('prism', {
  tags: [...T, 'crystal'], size: [1, 2, 1], res: 16,
  slots: { a: '#e8342a', b: '#f0c81e', c: '#2a8ae8', edge: '#ffffff' },
  boxes: [[0.125, 0, 0.125, 0.875, 1.875, 0.875]],
}, (ctx) => {
  // Triangular prism standing on end, each face a different colour, glowing edges, pointed cap.
  const { b, P } = ctx;
  const faces = ['a', 'b', 'c'];
  for (let y = 0; y < 31; y++) {
    const f = y / 31, R = f < 0.72 ? 7.4 : 7.4 * (1 - f) / 0.28 + 0.4;
    const rot = f * 0.6;
    for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
      const dx = x + 0.5 - 8, dz = z + 0.5 - 8.6;
      // inside an equilateral triangle: max over the 3 face normals of (p . n) <= R/2
      let best = -1e9, fi = 0;
      for (let i = 0; i < 3; i++) {
        const a = rot + i * 2.0944 + Math.PI / 2;
        const d = dx * Math.cos(a) + dz * Math.sin(a);
        if (d > best) { best = d; fi = i; }
      }
      if (best > R / 2) continue;
      let second = -1e9;
      for (let i = 0; i < 3; i++) if (i !== fi) { const a = rot + i * 2.0944 + Math.PI / 2; second = Math.max(second, dx * Math.cos(a) + dz * Math.sin(a)); }
      const edge = best - second < 0.55 || (f >= 0.72 && best - second < 0.9);
      const band = y % 6 === 5;
      b.set(x, y, z, edge ? P.c('edge', 0, 0.6) : P.c(faces[fi], band ? -1 : (y % 6 < 2 ? 1 : 0), 0.15));
    }
  }
});

def('orb_stand', {
  tags: [...T, 'light'], size: [1, 2, 1], res: 16,
  slots: { stand: '#3a2a6a', trim: '#f0c81e', orb: '#3ae8f0' },
  light: { color: '#5af0ff', intensity: 1.2, at: [0.5, 1.55, 0.5] },
  boxes: [[0.1875, 0, 0.1875, 0.8125, 2, 0.8125]],
}, (ctx) => {
  const { b, P } = ctx;
  b.cyl('y', 8, 8, 0, 3, 6.4, 5.6, (x, y) => P.c('stand', y === 2 ? 1 : 0));
  b.cyl('y', 8, 8, 3, 4, 4.8, 4.8, P.c('trim'));
  // twisted column: a square cross-section rotating with height
  for (let y = 4; y < 18; y++) {
    const t = y * 0.22;
    for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
      const dx = x + 0.5 - 8, dz = z + 0.5 - 8;
      const u = dx * Math.cos(t) + dz * Math.sin(t), w = -dx * Math.sin(t) + dz * Math.cos(t);
      if (Math.abs(u) <= 2.3 && Math.abs(w) <= 2.3) b.set(x, y, z, P.c('stand', u > 1.3 ? 1 : w > 1.3 ? -1 : 0));
    }
  }
  b.cyl('y', 8, 8, 17, 19, 3.6, 5.2, P.c('trim', 0));
  for (let i = 0; i < 4; i++) { const a = i * 1.5708 + 0.785; b.line(8 + Math.cos(a) * 4.6, 18, 8 + Math.sin(a) * 4.6, 8 + Math.cos(a) * 4.4, 23, 8 + Math.sin(a) * 4.4, 0, P.c('trim', 1)); }
  // glowing orb with a swirl
  b.sphere(8, 24.5, 8, 5.2, (x, y, z) => {
    const a = Math.atan2(z + 0.5 - 8, x + 0.5 - 8) + (y - 24.5) * 0.45;
    const s = Math.sin(a * 2);
    return P.c('orb', s > 0.55 ? 2 : s < -0.5 ? -1 : 0, 0.85);
  });
});

def('cube_stack', {
  tags: [...T], size: [1.5, 2, 1.5], res: 16, variants: 2,
  slots: { a: '#e8342a', b: '#2ab84a', c: '#2a6ae8', d: '#f0c81e' },
  boxes: [[0.125, 0, 0.125, 1.375, 1, 1.375], [0.25, 1, 0.25, 1.25, 2, 1.25]],
}, (ctx) => {
  const { b, P, v } = ctx;
  // alternating square and diamond (45-degree) blocks, bevelled edges lighter
  const block = (cx, cz, y0, h, r, diamond, slot) => {
    for (let y = y0; y < y0 + h; y++) for (let z = 0; z < 24; z++) for (let x = 0; x < 24; x++) {
      const dx = Math.abs(x + 0.5 - cx), dz = Math.abs(z + 0.5 - cz);
      const m = diamond ? (dx + dz) / 1.25 : Math.max(dx, dz);
      if (m > r) continue;
      const rim = m > r - 1 || y === y0 + h - 1 || y === y0;
      const tile = !rim && ((Math.floor((x + z) / 3) + y) % 2 === 0);
      b.set(x, y, z, P.c(slot, rim ? 1 : tile ? 0 : -1, rim ? 0.25 : 0));
    }
  };
  if (v === 0) {
    block(12, 12, 0, 10, 10.5, false, 'a');
    block(12, 12, 10, 8, 8.2, true, 'b');
    block(12, 12, 18, 7, 5.6, false, 'c');
    block(12, 12, 25, 6, 4.2, true, 'd');
  } else {
    block(10, 11, 0, 9, 8.5, true, 'c');
    block(14, 13, 9, 8, 7, false, 'd');
    block(11, 12, 17, 8, 5.6, true, 'a');
    block(13, 12, 25, 6, 3.6, false, 'b');
  }
});

def('ring_arch', {
  tags: [...T, 'structure'], size: [3, 3, 1], res: 8,
  slots: { a: '#7a2ae8', b: '#2ad8e8', c: '#f0c81e' },
  boxes: [[0, 0, 0.25, 0.625, 2.25, 0.75], [2.375, 0, 0.25, 3, 2.25, 0.75], [0.375, 2.25, 0.25, 2.625, 3, 0.75]],
}, (ctx) => {
  // A mosaic ring standing in the x-y plane; the bottom of the ring is cut so you can walk through along z.
  const { b, P } = ctx;
  const slots = ['a', 'b', 'c'];
  for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) {
    const dx = x + 0.5 - 12, dy = y + 0.5 - 12, d = Math.hypot(dx, dy);
    if (d > 12 || d < 8.4) continue;
    if (y < 4 && Math.abs(dx) < 8.4) continue;
    const a = Math.atan2(dy, dx), seg = Math.floor((a + Math.PI) / (Math.PI * 2) * 18);
    const grout = Math.abs(((a + Math.PI) / (Math.PI * 2) * 18) - Math.round((a + Math.PI) / (Math.PI * 2) * 18)) < 0.08;
    for (let z = 2; z < 6; z++) {
      const face = z === 2 || z === 5;
      const band = d > 10.6 ? 0 : d > 9.4 ? 1 : 2;
      let c = P.c(slots[(seg + band) % 3], face ? 0 : -1, face ? 0.3 : 0);
      if (grout && face) c = P.hex('#1a1430');
      if ((d > 11.4 || d < 9) && face) c = P.c(slots[(seg + band) % 3], 1, 0.4);
      b.set(x, y, z, c);
    }
  }
  b.box(0, 0, 1, 5, 2, 7, P.c('a', -2)); b.box(19, 0, 1, 24, 2, 7, P.c('a', -2));    // feet
  b.box(10, 22, 1, 14, 24, 7, P.c('c', 1, 0.8));                                      // keystone
});

def('spire', {
  tags: [...T, 'crystal'], size: [1, 3, 1], res: 16,
  slots: { a: '#5a2ae8', b: '#e82ab8', glow: '#f0f0ff' },
  boxes: [[0.125, 0, 0.125, 0.875, 1.5, 0.875], [0.3125, 1.5, 0.3125, 0.6875, 2.75, 0.6875]],
}, (ctx) => {
  const { b, P } = ctx;
  for (let y = 0; y < 48; y++) {
    const f = y / 48, s = 6.4 * (1 - f) + 0.6, t = f * 2.6;
    for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
      const dx = x + 0.5 - 8, dz = z + 0.5 - 8;
      const u = dx * Math.cos(t) + dz * Math.sin(t), w = -dx * Math.sin(t) + dz * Math.cos(t);
      if (Math.abs(u) > s || Math.abs(w) > s) continue;
      const seam = Math.abs(Math.abs(u) - Math.abs(w)) < 0.7 && Math.max(Math.abs(u), Math.abs(w)) > s - 1.2;
      const band = Math.floor(y / 4) % 2 ? 'a' : 'b';
      b.set(x, y, z, seam ? P.c('glow', 0, 0.8) : P.c(band, u > s - 1 ? 1 : w > s - 1 ? -1 : 0, 0.15));
    }
  }
  b.set(8, 47, 8, P.c('glow', 1, 1));
  b.box(1, 0, 1, 15, 2, 15, (x, y) => P.c('a', -2));
});

// ------------------------------------------------------------------ any theme

def('vines', {
  tags: ['any', 'plant', 'shaft'], size: [1, 2, 0.5], res: 16, variants: 2, anchor: 'wall', solid: false,
  slots: { leaf: '#3f8f2e', flower: '#f0d040' },
}, (ctx) => {
  // Back on the -z face (z = 0 touches the wall); strands hang from the top edge.
  const { b, P, v, r } = ctx;
  const lv = [P.c('leaf', -1), P.c('leaf', 0), P.c('leaf', 1)];
  for (let x = 0; x < 16; x++) b.set(x, 31 - (x % 3 === 0 ? 1 : 0), 0, lv[x % 3]);
  const n = v === 0 ? 6 : 8;
  for (let i = 0; i < n; i++) {
    let x = 1 + (i + 0.5) * 14 / n + (r() - 0.5) * 1.5;
    const len = 12 + r() * 19, ph = r() * 6;
    for (let k = 0; k < len; k++) {
      const y = 31 - k, xx = x + Math.sin(k * 0.35 + ph) * 1.2;
      b.set(xx, y, 0, P.c('leaf', -2));
      if (k % 3 === 1) {
        const side = (k / 3) & 1 ? 1 : -1;
        b.set(xx + side, y, 0, lv[1]); b.set(xx + side, y, 1, lv[2]); b.set(xx + side * 2, y + 1, 0, lv[0]); b.set(xx, y, 1, lv[1]);
        if (v === 1 && ctx.h(i, k, 0, 3) < 0.25) b.set(xx + side, y - 1, 2, P.c('flower', 0, 0.2));
      }
    }
  }
});

def('nest', {
  tags: ['any', 'shaft'], size: [1, 0.5, 1], res: 16, anchor: 'wall', solid: false,
  slots: { twig: '#8a6438', egg: '#d8e8f0' },
}, (ctx) => {
  // Back on the -z face: two twig brackets come out of the wall and hold the nest.
  const { b, P } = ctx;
  const tw = (x, y, z) => P.c('twig', ctx.h(x, y, z, 3) < 0.3 ? -1 : ctx.h(x, y, z, 4) > 0.8 ? 1 : 0);
  for (let y = 0; y < 6; y++) for (let z = 1; z < 16; z++) for (let x = 0; x < 16; x++) {
    const dx = x + 0.5 - 8, dz = z + 0.5 - 9, d = Math.hypot(dx, dz * 1.08);
    const rimR = 7 - Math.max(0, 2.2 - y) * 0.9;
    const inner = y >= 2 ? 4.4 + (y - 2) * 0.35 : -1;
    if (d <= rimR && d >= inner) b.set(x, y, z, tw(x, y, z));
  }
  // stray twigs
  for (let i = 0; i < 9; i++) {
    const a = i * 0.7 + 0.3, x0 = 8 + Math.cos(a) * 6, z0 = 9 + Math.sin(a) * 6;
    b.line(x0, 3 + (i % 3), z0, x0 + Math.cos(a + 1) * 3, 4 + (i % 2), z0 + Math.sin(a + 1) * 3, 0, P.c('twig', 1));
  }
  b.line(3, 0, 0, 5, 1, 5, 0, P.c('twig', -1)); b.line(12, 0, 0, 11, 1, 5, 0, P.c('twig', -1));
  for (const [x, z] of [[6.5, 8], [9.5, 8.5], [8, 10.5]]) b.ellipsoid(x, 3.2, z, 1.6, 1.4, 1.3, (xx, yy, zz) => P.c('egg', ctx.h(xx, yy, zz, 5) < 0.2 ? -2 : yy > 3 ? 1 : 0));
});

def('sign_arrow', {
  tags: ['any', 'sign', 'shaft'], size: [1, 0.5, 0.5], res: 16, anchor: 'wall', solid: false,
  slots: { board: '#a8743a', paint: '#f0e0b0' },
}, (ctx) => {
  // Back on the -z face; the arrow points +x at rot 0.
  const { b, P } = ctx;
  // board: shaft x 0..9 (y 2..5), head x 10..15 tapering from the full height to a point
  for (let x = 0; x < 16; x++) {
    const head = x >= 10, hw = head ? 4 - (x - 10) * 0.75 : 2;
    for (let y = 0; y < 8; y++) {
      const dy = Math.abs(y + 0.5 - 4);
      if (dy > hw) continue;
      const rim = dy > hw - 1 || x === 0;
      b.box(x, y, 0, x + 1, y + 1, 2, P.c('board', rim ? -1 : (x + y) % 3 === 0 ? -0.5 : 0));
      const pw = head ? hw - 1.4 : 0.9;
      if (x >= 2 && x < 15 && dy < pw) b.set(x, y, 2, P.c('paint', head ? 0 : 1));
    }
  }
  b.set(1, 4, 2, P.hex('#3a3a3a'));
});

// ------------------------------------------------------------------ mover bodies (visual only)

def('biplane', {
  tags: ['mover', 'farm', 'vehicle'], size: [3, 1.5, 3], res: 8, solid: false,
  slots: { body: '#c83a2a', wing: '#e8dcc0', trim: '#3a3a40', prop: '#6b4426' },
}, (ctx) => {
  // Flies toward +x. Wings span z.
  const { b, P } = ctx;
  for (let x = 2; x < 21; x++) {
    const f = (x - 2) / 19, r = 1.4 + 1.6 * Math.sin(Math.min(1, f * 1.4) * Math.PI / 2) - (x > 18 ? 0.4 : 0);
    b.cyl('x', 6, 12, x, x + 1, r, r, (xx, y, z) => P.c('body', y > 6 ? 1 : (xx === 9 || xx === 15) ? -2 : 0));
  }
  b.cyl('x', 6, 12, 19, 22, 2.8, 2.2, P.c('trim', 1));                 // cowling
  b.box(22, 5, 11, 23, 7, 13, P.c('trim', -1));                          // spinner
  b.box(23, 1, 11, 24, 11, 13, P.c('prop'));                             // propeller blades
  b.box(23, 5, 8, 24, 7, 16, P.c('prop', -1));
  b.box(9, 8, 11, 12, 9, 13, 0);                                         // cockpit
  b.box(9, 7, 11, 11, 9, 13, P.hex('#2a2018'));
  b.box(8, 8, 11, 9, 10, 13, P.hex('#8ad0f0'));                          // windscreen (pilot sits behind it)
  const wing = (x, y, z) => P.c('wing', z < 3 || z > 20 ? (x % 2 ? -1 : 1) : x === 11 || x === 16 ? -1 : 0);
  b.box(11, 3, 0, 17, 4, 24, wing);                                      // lower wing
  b.box(12, 9, 0, 18, 10, 24, wing);                                     // upper wing
  for (const z of [3, 20]) for (const x of [12, 16]) b.box(x, 4, z, x + 1, 9, z + 1, P.c('trim'));
  for (const z of [10, 13]) b.line(14, 4, z, 15, 9, z, 0, P.c('trim'));
  b.box(1, 6, 7, 5, 7, 17, P.c('wing', -1));                             // tail plane
  b.box(1, 7, 11, 5, 11, 13, (x, y) => P.c('body', y > 9 ? 1 : 0));      // fin
  b.box(1, 7, 12, 2, 11, 13, P.c('trim', 1));
  for (const z of [8, 15]) { b.line(16, 4, z, 17, 1, z, 0, P.c('trim')); b.box(16, 0, z, 18, 2, z + 1, P.c('trim', -1)); }
});

def('kite', {
  tags: ['mover', 'farm'], size: [1.5, 2, 0.5], res: 16, solid: false,
  slots: { a: '#e8342a', b: '#f0c81e', tail: '#2a8ae8' },
}, (ctx) => {
  // A diamond kite in the x-y plane facing +z, with a bowed tail hanging down.
  const { b, P } = ctx;
  const cx = 12, cy = 24;
  for (let y = 10; y < 32; y++) for (let x = 0; x < 24; x++) {
    const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
    const lim = dy >= 0 ? (1 - dy / 8) * 11 : (1 + dy / 14) * 11;
    if (Math.abs(dx) > lim || lim <= 0) continue;
    const q = (dx < 0) !== (dy < 0) ? 'a' : 'b';
    const spar = Math.abs(dx) < 0.6 || Math.abs(dy) < 0.6;
    b.set(x, y, 3, spar ? P.c('tail', -2) : P.c(q, Math.abs(dx) > lim - 1 ? -1 : 0));
    if (spar) b.set(x, y, 2, P.c('tail', -2));
  }
  let x = 12;
  for (let y = 10; y >= 0; y--) {
    x = 12 + Math.sin((10 - y) * 0.55) * 2;
    b.set(x, y, 3, P.c('tail', -1));
    if (y % 4 === 1) { b.set(x - 1, y, 3, P.c('tail', 0)); b.set(x + 1, y, 3, P.c('tail', 0)); b.set(x - 2, y + 1, 3, P.c('tail', 1)); b.set(x + 2, y - 1, 3, P.c('tail', 1)); }
  }
});

def('balloon_small', {
  tags: ['mover', 'farm', 'vehicle'], size: [1.5, 2.5, 1.5], res: 16, solid: false,
  slots: { a: '#e8342a', b: '#f0e0b0', basket: '#8a5a30', rope: '#5e4a36' },
}, (ctx) => {
  const { b, P } = ctx;
  // envelope: an egg shape with 12 alternating gores and a band, tapering into the throat
  for (let y = 12; y < 40; y++) {
    const t = (y - 27) / 12.5;
    const rad = t > -0.35 ? 11.6 * Math.sqrt(Math.max(0, 1 - t * t)) : 11.6 * Math.sqrt(1 - 0.1225) * (1 - (-0.35 - t) / 0.9) + 1.6;
    if (rad <= 0.3) continue;
    b.cyl('y', 12, 12, y, y + 1, rad, rad, (x, yy, z) => {
      const a = Math.atan2(z + 0.5 - 12, x + 0.5 - 12), gore = Math.floor((a + Math.PI) / (Math.PI * 2) * 12);
      const seam = Math.abs(((a + Math.PI) / (Math.PI * 2) * 12) % 1 - 0.5) > 0.44;
      if (yy === 25 || yy === 26) return P.c('rope', 1);
      return P.c(gore % 2 ? 'a' : 'b', seam ? -1 : x < 12 ? 1 : 0);
    });
  }
  b.box(10, 12, 10, 14, 13, 14, P.c('rope', -1));                         // throat ring
  b.box(11, 9, 11, 13, 11, 13, P.c('a', 2, 1));                           // burner flame
  for (const [x, z] of [[8, 8], [15, 8], [8, 15], [15, 15]]) b.line(x + 0.5, 6, z + 0.5, 12 + (x - 12) * 0.4, 13, 12 + (z - 12) * 0.4, 0, P.c('rope'));
  b.box(8, 0, 8, 16, 6, 16, (x, y, z) => P.c('basket', y === 5 ? 1 : (x + y + z) % 2 ? 0 : -1));
  b.box(9, 2, 9, 15, 6, 15, 0);
  b.box(9, 1, 9, 15, 2, 15, P.c('basket', -2));
});
