// Cathedral theme (Sunken Clockwork Cathedral). Default colours from that painting: warm grey stone
// bricks, brass, glowing cyan crystal, teal sea-moss.
import { def } from './models-core.js';
import { bricks, boards } from './models-kit.js';
import { crystal } from './models-ice.js';

const T = ['cathedral'];

/** Toothed gear in the x-y plane, centre (cx, cy), z0..z1 thick, n teeth. */
export function gear(ctx, cx, cy, z0, z1, R, n, slot, hubSlot, spokes = 6) {
  const { b, P } = ctx;
  const ext = Math.ceil(R + 3);
  for (let y = Math.floor(cy - ext); y < cy + ext; y++) for (let x = Math.floor(cx - ext); x < cx + ext; x++) {
    const dx = x + 0.5 - cx, dy = y + 0.5 - cy, d = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
    const tooth = Math.cos(a * n) > 0.15;
    const outer = R + (tooth ? 2 : 0);
    if (d > outer) continue;
    const rim = d > R - 2.6;
    const hub = d < R * 0.28;
    const spoke = (Math.abs(Math.sin((a + 0.26) * spokes / 2)) * d) < 1.3;
    if (!(rim || hub || spoke)) continue;
    for (let z = z0; z < z1; z++) {
      let c;
      if (hub) c = d < 1.3 ? P.c(hubSlot, 1) : P.c(hubSlot, z === z1 - 1 || z === z0 ? 0 : -1);
      else if (d > R) c = P.c(slot, z === z1 - 1 ? 1 : 0);
      else c = P.c(slot, (z === z1 - 1 || z === z0) ? (rim && d > R - 1 ? 1 : 0) : -1);
      if (!rim && !hub && (z === z0 || z === z1 - 1)) c = P.c(slot, -1);
      b.set(x, y, z, c);
    }
  }
}

def('brazier', {
  tags: [...T, 'light'], size: [1, 1.5, 1], res: 16,
  slots: { metal: '#b8913a', coal: '#ff7a2a' },
  light: { color: '#ff9a40', intensity: 1.6, at: [0.5, 1.15, 0.5] },
  boxes: [[0.0625, 0, 0.0625, 0.9375, 1.125, 0.9375]],
}, (ctx) => {
  const { b, P } = ctx;
  // three curved legs and a foot ring
  for (let i = 0; i < 3; i++) {
    const a = i / 3 * 6.283 + 0.5;
    const fx = 8 + Math.cos(a) * 6.6, fz = 8 + Math.sin(a) * 6.6, kx = 8 + Math.cos(a) * 4.2, kz = 8 + Math.sin(a) * 4.2;
    b.line(fx, 0, fz, kx, 6, kz, 1.0, P.c('metal', -1));
    b.line(kx, 6, kz, 8 + Math.cos(a) * 3.4, 11, 8 + Math.sin(a) * 3.4, 1.0, P.c('metal', 0));
    b.set(fx, 0, fz, P.c('metal', 1));
  }
  b.cyl('y', 8, 8, 5, 6, 3.4, 3.4, P.c('metal', -1), 0.6);
  // bowl: hollow half-ellipsoid with a decorated rim
  b.ellipsoid(8, 16, 8, 7.6, 6.5, 7.6, (x, y, z) => (y >= 16 ? null : P.c('metal', y === 12 ? 1 : y % 3 === 0 ? -1 : 0)));
  b.ellipsoid(8, 16.5, 8, 6.4, 5.6, 6.4, (x, y, z) => (y >= 16 ? null : 0));
  b.cyl('y', 8, 8, 15, 17, 7.9, 7.9, (x, y, z) => P.c('metal', y === 16 ? 1 : ((Math.round(Math.atan2(z - 8, x - 8) * 4)) & 1) ? 0 : 2), 0.82);
  // coals heaped in the bowl, embers rising
  b.ellipsoid(8, 13.5, 8, 6.2, 3.6, 6.2, (x, y, z) => {
    if (y < 12) return null;
    const n = ctx.h(x, y, z, 3);
    return n < 0.35 ? P.c('coal', -3, 0.15) : n < 0.7 ? P.c('coal', -1, 0.7) : P.c('coal', 1, 1);
  });
  for (const [x, y, z] of [[7, 18, 8], [9, 19, 7], [8, 20, 9], [6, 18, 9], [10, 18, 9]]) b.set(x, y, z, P.c('coal', 2, 1));
  // hanging rings on the rim
  for (const [x, z] of [[0, 8], [15, 8]]) { b.set(x, 15, z, P.c('metal', 1)); b.set(x, 14, z, P.c('metal', 1)); }
});

def('candelabra', {
  tags: [...T, 'light'], size: [1, 2, 1], res: 16,
  slots: { metal: '#c8a040', wax: '#efe6d0', flame: '#ffc04a' },
  light: { color: '#ffc060', intensity: 1.1, at: [0.5, 1.75, 0.5] },
  boxes: [[0.3125, 0, 0.3125, 0.6875, 1.5, 0.6875]],
}, (ctx) => {
  const { b, P } = ctx;
  const m = P.c('metal'), mD = P.c('metal', -1), mL = P.c('metal', 1);
  b.cyl('y', 8, 8, 0, 3, 5.4, 2.4, (x, y) => (y === 0 ? mD : m));
  b.cyl('y', 8, 8, 3, 21, 1.3, 1.3, mL);
  for (const y of [7, 13]) b.ellipsoid(8, y + 0.5, 8, 2.4, 1.4, 2.4, m);
  const candle = (x, y, z, h) => {
    b.cyl('y', x, z, y - 1, y, 2.2, 2.2, mD);                            // drip cup
    b.box(Math.floor(x) - 1, y, Math.floor(z) - 1, Math.floor(x) + 1, y + h, Math.floor(z) + 1, (xx, yy) => P.c('wax', yy === y + h - 1 ? 1 : (xx + yy) % 4 === 0 ? -1 : 0));
    b.set(x - 1, y + h - 2, z, P.c('wax', 1));                           // a drip
    b.set(x, y + h, z, P.c('flame', 0, 1)); b.set(x - 1, y + h, z - 1, P.c('flame', -1, 0.9));
    b.set(x - 1, y + h + 1, z - 1, P.c('flame', 2, 1));
  };
  // four arms in a cross, each curving up to a candle; the centre candle is tallest
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const ex = 8 + dx * 6, ez = 8 + dz * 6;
    b.line(8, 15, 8, 8 + dx * 4, 15, 8 + dz * 4, 0, mL);
    b.line(8 + dx * 4, 15, 8 + dz * 4, ex, 18, ez, 0, mL);
    candle(ex + (dx < 0 ? 1 : 0), 19, ez + (dz < 0 ? 1 : 0), 5);
  }
  candle(8, 22, 8, 6);
});

def('crystal_pedestal', {
  tags: [...T, 'light', 'crystal'], size: [1, 2, 1], res: 16,
  slots: { stone: '#8a8478', brass: '#c8a040', crystal: '#4ad8f0' },
  light: { color: '#5ae4ff', intensity: 1.2, at: [0.5, 1.6, 0.5] },
  boxes: [[0.0625, 0, 0.0625, 0.9375, 1.25, 0.9375]],
}, (ctx) => {
  const { b, P } = ctx;
  b.box(1, 0, 1, 15, 3, 15, bricks(ctx, 'stone', 3, 5));
  b.box(2, 3, 2, 14, 4, 14, P.c('stone', 1));
  // brass column with bands, square-cornered (as painted)
  b.box(4, 4, 4, 12, 16, 12, (x, y, z) => P.c('brass', y % 4 === 0 ? 1 : (x === 4 || z === 4) ? 0 : -1));
  for (const [x, z] of [[4, 4], [11, 4], [4, 11], [11, 11]]) b.box(x, 4, z, x + 1, 16, z + 1, P.c('brass', 1));
  // blue inset panels on each face (the painted pillars carry a blue gem window)
  for (const [face, fx] of [['z', 3], ['z', 12], ['x', 3], ['x', 12]]) {
    for (let y = 7; y < 13; y++) for (let u = 6; u < 10; u++) {
      const c = P.c('crystal', y === 12 || u === 6 ? 1 : 0, 0.6);
      if (face === 'z') b.set(u, y, fx === 3 ? 4 : 11, c); else b.set(fx === 3 ? 4 : 11, y, u, c);
    }
  }
  b.box(3, 16, 3, 13, 18, 13, P.c('brass', 0));
  b.box(2, 17, 2, 14, 18, 14, P.c('brass', 1));
  // prongs and the crystal
  for (const [x, z] of [[3, 3], [12, 3], [3, 12], [12, 12]]) b.line(x, 18, z, 8 + (x - 8) * 0.45, 23, 8 + (z - 8) * 0.45, 0, P.c('brass', 1));
  crystal(ctx, 8, 18, 8, [0, 1, 0.05], 13.5, 3.4, 'crystal', 0.65, 0.4);
});

def('gear_ornament', {
  tags: [...T, 'machine'], size: [2, 2, 0.5], res: 16, variants: 2,
  slots: { brass: '#c8a040', hub: '#7a6a50' },
  boxes: [[0, 0, 0.0625, 2, 2, 0.4375]],
}, (ctx) => {
  // Standing on edge in the x-y plane, face toward +z, on a small foot.
  const { b, P, v } = ctx;
  if (v === 0) gear(ctx, 16, 16, 2, 6, 13.2, 12, 'brass', 'hub', 6);
  else { gear(ctx, 12, 13, 1, 4, 10.5, 10, 'brass', 'hub', 5); gear(ctx, 25, 23, 4, 7, 5.4, 7, 'brass', 'hub', 4); }
  b.box(10, 0, 0, 22, 2, 8, (x, y) => P.c('hub', y === 1 ? 1 : -1));
});

def('valve', {
  tags: [...T, 'machine', 'shaft'], size: [1, 1, 0.5], res: 16, anchor: 'wall', solid: false,
  slots: { pipe: '#7a7468', brass: '#c8a040', wheel: '#b83a2a' },
}, (ctx) => {
  // Back on the -z face (z = 0 touches the wall). A pipe runs along the wall with a handwheel valve.
  const { b, P } = ctx;
  b.cyl('x', 5, 3, 0, 16, 2.6, 2.6, (x, y, z) => P.c('pipe', y > 5 ? 1 : y < 4 ? -1 : 0));
  for (const x of [1, 14]) b.cyl('x', 5, 3, x, x + 1, 3.4, 3.4, (xx, y, z) => P.c('brass', (y + z) % 3 === 0 ? 1 : -1));
  b.box(5, 2, 1, 11, 9, 6, (x, y) => P.c('brass', y === 8 ? 1 : 0));    // valve body
  b.box(7, 9, 2, 9, 11, 4, P.c('brass', -1));
  b.box(7, 4, 6, 9, 6, 7, P.c('brass', 1));                            // stem
  // handwheel in the x-y plane at z = 7
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const d = Math.hypot(x + 0.5 - 8, y + 0.5 - 5.5), a = Math.atan2(y + 0.5 - 5.5, x + 0.5 - 8);
    if ((d > 3.6 && d < 5.2) || (d < 4 && Math.abs(Math.sin(a * 2)) * d < 0.6)) b.set(x, y, 7, P.c('wheel', d > 4.4 ? 1 : 0));
  }
  b.set(8, 5, 7, P.c('brass', 1));
  // a pressure gauge
  b.box(11, 9, 2, 14, 12, 4, P.c('brass'));
  b.box(12, 10, 4, 13, 11, 5, P.hex('#f0ead8'));
});

def('pew', {
  tags: [...T, 'furniture'], size: [3, 1.5, 1], res: 8,
  slots: { wood: '#6e4a30', trim: '#c8a040' },
  boxes: [[0, 0, 0, 3, 0.75, 1], [0, 0.75, 0, 3, 1.5, 0.375]],
}, (ctx) => {
  // Sitters face +z; the backrest is on the -z side.
  const { b, P } = ctx;
  const wd = boards(ctx, 'wood', 2, 0, -1);
  b.box(2, 4, 1, 22, 6, 8, wd);                                        // seat
  b.box(2, 6, 0, 22, 12, 2, (x, y) => P.c('wood', x % 4 === 0 ? -1 : y === 11 ? 1 : 0)); // backrest
  b.box(2, 2, 6, 22, 4, 7, P.c('wood', -2));                           // apron
  for (const x0 of [0, 22]) {                                          // carved end panels
    for (let y = 0; y < 12; y++) for (let z = 0; z < 8; z++) {
      const top = y > 6 ? 2 - Math.floor((y - 6) / 2) : 8;
      if (z >= top + (y > 6 ? 0 : 0) && y > 6) continue;
      b.box(x0, y, z, x0 + 2, y + 1, z + 1, P.c('wood', z === 0 || y === 0 ? -1 : 0));
    }
    b.box(x0, 11, 0, x0 + 2, 12, 2, P.c('trim', 1));
    b.box(x0, 5, 7, x0 + 2, 7, 8, P.c('trim'));
  }
  b.box(2, 10, 2, 22, 11, 3, P.c('wood', -1));                         // hymnal shelf
  b.box(9, 11, 2, 11, 12, 3, P.hex('#5a2a2a')); b.box(13, 11, 2, 14, 12, 3, P.hex('#2a3a5a'));
});

def('broken_column', {
  tags: [...T, 'ruin'], size: [1.5, 3, 1.5], res: 8, variants: 2,
  slots: { stone: '#9a9484', moss: '#3a9a98' },
  boxes: [[0, 0, 0, 1.5, 0.5, 1.5], [0.25, 0.5, 0.25, 1.25, 2.5, 1.25]],
}, (ctx) => {
  const { b, P, v } = ctx;
  b.box(0, 0, 0, 12, 2, 12, bricks(ctx, 'stone', 2, 4));
  b.box(1, 2, 1, 11, 4, 11, P.c('stone', 1));
  const top0 = v === 0 ? 19 : 12;
  for (let y = 4; y < 24; y++) for (let z = 0; z < 12; z++) for (let x = 0; x < 12; x++) {
    const dx = x + 0.5 - 6, dz = z + 0.5 - 6, d = Math.hypot(dx, dz);
    if (d > 4.4) continue;
    const a = Math.atan2(dz, dx);
    const flute = (Math.round(a / (Math.PI / 6)) & 1) === 0;
    if (!flute && d > 3.8) continue;                                     // fluting grooves
    // jagged, slanted break
    const top = top0 + dx * 0.55 + ctx.h(x, 0, z, 5) * 3 - (d > 3 ? 1 : 0);
    if (y > top) continue;
    let c = P.c('stone', flute ? (dx < 0 ? 1 : 0) : -1);
    if (y >= top - 1) c = P.c('stone', 2);
    if (y > 15 && y % 8 === 0) c = P.c('stone', -2);                     // drum joints
    if (y % 8 === 0 && y <= 15) c = P.c('stone', -2);
    b.set(x, y, z, c);
  }
  // sea-moss creeping up from the base and on the broken top
  const ms = [P.c('moss', -1), P.c('moss', 0), P.c('moss', 1)];
  b.paint((x, y, z) => {
    const n = ctx.h(x, y, z, 7);
    if (y < 8 && b.exposed(x, y, z) && n < 0.45 - y * 0.05) return ms[Math.floor(n * 30) % 3];
    if (!b.get(x, y + 1, z) && y > 6 && n < 0.35) return ms[1];
    return null;
  });
  if (v === 1) {
    // a fallen drum lying beside the base
    b.cyl('z', 9.5, 3, 0, 12, 2.6, 2.6, (x, y, z) => P.c('stone', z === 0 || z === 11 ? 1 : y > 3 ? 0 : -1));
  }
});

def('bell', {
  tags: [...T, 'machine'], size: [1.5, 2, 1.5], res: 16,
  slots: { bronze: '#b8863a', frame: '#5e4a36' },
  boxes: [[0, 0, 0.5, 1.5, 2, 1]],
}, (ctx) => {
  const { b, P } = ctx;
  // frame: two posts and a beam along x
  const wd = (x, y, z) => P.c('frame', (x + y + z) % 5 === 0 ? -1 : 0);
  b.box(1, 0, 10, 4, 29, 14, wd); b.box(20, 0, 10, 23, 29, 14, wd);
  b.box(0, 27, 9, 24, 31, 15, (x, y) => P.c('frame', y === 30 ? 1 : 0));
  b.box(0, 0, 8, 5, 2, 16, P.c('frame', -1)); b.box(19, 0, 8, 24, 2, 16, P.c('frame', -1));
  for (const [x0, x1] of [[4, 8], [20, 16]]) b.line(x0, 22, 12, x1, 27, 12, 0.6, P.c('frame', -1));
  // bell: flared profile, hollow, with decorative bands
  const top = 25, mouth = 6;
  for (let y = mouth; y <= top; y++) {
    const f = (top - y) / (top - mouth);
    const rad = 2.8 + 5.6 * Math.pow(f, 1.7) + (y <= mouth + 1 ? 1.2 : 0);
    b.cyl('y', 12, 12, y, y + 1, rad, rad, (x, yy, z) => P.c('bronze', yy === mouth ? 2 : (yy === 10 || yy === 19) ? 1 : (yy === 11) ? -1 : (x < 12 ? 0 : -1)));
    if (y < top - 2) b.cyl('y', 12, 12, y, y + 1, rad - 1.6, rad - 1.6, 0);
  }
  b.box(10, 26, 10, 14, 27, 14, P.c('bronze', -1));                     // crown / yoke
  b.box(11, 26, 11, 13, 28, 13, P.c('bronze', 1));
  b.box(11, 9, 11, 13, 22, 13, P.c('frame', -2));                       // clapper rod
  b.sphere(12, 8.5, 12, 1.6, P.c('bronze', -2));
});

def('statue', {
  tags: [...T, 'figure'], size: [1.5, 3, 1.5], res: 16,
  slots: { stone: '#a8a294', plinth: '#7e786c', brass: '#c8a040' },
  boxes: [[0, 0, 0, 1.5, 0.5, 1.5], [0.25, 0.5, 0.25, 1.25, 2.875, 1.25]],
}, (ctx) => {
  // A hooded keeper holding a gear to its chest, a brass halo behind the head. Faces +z.
  const { b, P } = ctx;
  b.box(0, 0, 0, 24, 3, 24, bricks(ctx, 'plinth', 3, 6));
  b.box(2, 3, 2, 22, 8, 22, (x, y, z) => P.c('plinth', y === 7 ? 1 : 0));
  b.box(2, 5, 2, 22, 6, 22, (x, y, z) => (x === 2 || x === 21 || z === 2 || z === 21 ? P.c('brass', (x + z) % 2 ? 0 : 1) : null));
  const robe = (x, y, z) => {
    const a = Math.atan2(z + 0.5 - 12, x + 0.5 - 12);
    const fold = (Math.round(a * 4 + Math.sin(y * 0.3) * 0.3) & 1) === 0;
    return P.c('stone', fold ? 0 : -1);
  };
  for (let y = 8; y < 32; y++) {
    const f = (y - 8) / 24, rx = 7.2 - 2.8 * f + (y < 10 ? 0.6 : 0), rz = rx * 0.78;
    b.ellipsoid(12, y + 0.5, 12, rx, 0.5, rz, robe);
  }
  b.ellipsoid(12, 31, 12, 6.2, 2.4, 4.4, P.c('stone', 0));               // shoulders
  // hood with a dark face opening toward +z
  b.ellipsoid(12, 36, 11.5, 4.4, 5.2, 4.4, (x, y, z) => P.c('stone', y > 38 ? 1 : 0));
  b.ellipsoid(12, 35.5, 15.4, 2.6, 3.2, 1.6, P.c('plinth', -3));
  b.ellipsoid(12, 35, 14.2, 2.2, 2.6, 1.4, P.c('stone', -1));              // face in shadow
  b.set(11, 36, 15, P.c('brass', 1, 0.6)); b.set(13, 36, 15, P.c('brass', 1, 0.6));  // faint eyes
  // arms folded to the chest, holding a gear
  b.line(6.5, 30, 12, 9, 24, 16, 1.6, P.c('stone', 0));
  b.line(17.5, 30, 12, 15, 24, 16, 1.6, P.c('stone', -1));
  b.ellipsoid(12, 24, 16.5, 4, 1.8, 1.8, P.c('stone', 1));               // hands / sleeves
  for (let y = 20; y < 32; y++) for (let x = 6; x < 18; x++) {
    const d = Math.hypot(x + 0.5 - 12, y + 0.5 - 26), a = Math.atan2(y + 0.5 - 26, x + 0.5 - 12);
    const R = 3.6 + (Math.cos(a * 8) > 0.2 ? 1 : 0);
    if (d <= R && (d > 1.2)) { b.set(x, y, 18, P.c('brass', d > 3.6 ? 1 : 0)); b.set(x, y, 17, P.c('brass', -1)); }
  }
  b.set(12, 26, 18, P.c('brass', -2));
  // halo behind the head
  for (let y = 26; y < 48; y++) for (let x = 0; x < 24; x++) {
    const d = Math.hypot(x + 0.5 - 12, y + 0.5 - 37);
    if (d > 7.6 && d < 9.0) b.set(x, y, 6, P.c('brass', (x + y) % 4 === 0 ? 1 : 0));
    if (d < 9.0 && d > 7.6 && (x + y) % 6 === 0) b.set(x, y, 5, P.c('brass', 2));
  }
});
