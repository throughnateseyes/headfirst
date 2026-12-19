// Reef theme (Neon Reef). Default colours from the Neon Reef painting: violet and rust starfish, magenta
// and cyan anemones, lavender shells, on dark teal sand.
import { def } from './models-core.js';
import { foliage } from './models-kit.js';

const T = ['reef'];

def('starfish', {
  tags: [...T, 'creature'], size: [1, 0.5, 1], res: 16, variants: 2, solid: false,
  slots: { body: '#8a4ac8', bump: '#c89af0' },
}, (ctx) => {
  const { b, P, v } = ctx;
  const a0 = v === 0 ? 0.3 : 1.1, twist = v === 0 ? 0 : 0.09;
  const R = 7.95;
  for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
    const dx = x + 0.5 - 8, dz = z + 0.5 - 8, d = Math.hypot(dx, dz);
    if (d > R) continue;
    let a = Math.atan2(dz, dx) - a0 - twist * d;
    const step = (2 * Math.PI) / 5;
    a = ((a % step) + step) % step; if (a > step / 2) a -= step;
    const off = Math.abs(a) * d;                          // distance from the arm's centre line
    const w = 2.5 * (1 - d / (R + 0.4)) + 0.5;
    if (d > 2.6 && off > w) continue;
    const onAxis = off < 0.8;
    const h = d < 2.6 ? 3 : d < 5 ? 2 : 1;
    for (let y = 0; y < h; y++) b.set(x, y, z, P.c('body', y === 0 ? -1 : off > w - 0.8 ? -1 : 0));
    // bumpy top: a row of bumps along each arm, a ring round the centre
    const top = h;
    if ((onAxis && Math.floor(d) % 2 === 0 && d > 2) || (Math.abs(d - 2.2) < 0.5 && (x + z) % 2 === 0)) b.set(x, top, z, P.c('bump', 0));
    else if (!onAxis && off < w - 1 && ctx.h(x, 0, z, 3) < 0.18) b.set(x, top - 1, z, P.c('bump', -1));
    if (d > R - 1.3 && onAxis) b.set(x, 1, z, P.c('body', 1));             // tips curl up a little
  }
  b.set(8, 3, 8, P.c('bump', 1));
});

def('coral_fan', {
  tags: [...T, 'plant', 'coral'], size: [1.5, 2, 0.5], res: 16, variants: 2, solid: false,
  slots: { coral: '#ff4ad0', tip: '#ffb0f0' },
}, (ctx) => {
  const { b, P, v } = ctx;
  const fan = (cx, zc, R, H, tilt) => {
    const by = 3;
    for (let y = by; y < 32; y++) for (let x = 0; x < 24; x++) {
      const dx = x + 0.5 - cx, dy = y + 0.5 - by;
      const e = Math.hypot(dx / R, dy / H);
      if (e > 1 || dy < 0) continue;
      const ang = Math.atan2(dx, dy), rad = Math.hypot(dx, dy);
      const wig = Math.sin(rad * 0.9 + ang * 3) * 0.08;
      const rib = Math.abs(Math.sin((ang + wig) * 10)) * rad < 0.8;
      const arc = Math.abs(((rad + Math.sin(ang * 5) * 1.2 + 0.5) % 4) - 2) < 0.35;
      const rim = e > 0.88;
      if (!(rib || arc || rim)) continue;
      const z = Math.round(zc + tilt * dx * 0.15);
      const c = rim ? P.c('tip', 0, 0.55) : P.c('coral', rib ? 0 : -1, 0.15);
      b.set(x, y, z, c);
      if (rib && rad < H * 0.55) b.set(x, y, z + 1, P.c('coral', -1));
    }
    b.box(Math.floor(cx) - 1, 0, zc - 1, Math.floor(cx) + 1, by + 1, zc + 2, P.c('coral', -2));
  };
  if (v === 0) fan(12, 3, 11.2, 28, 0);
  else { fan(9, 2, 8.5, 26, 1); fan(16, 5, 7, 19, -1); }
});

def('coral_branch', {
  tags: [...T, 'plant', 'coral'], size: [1.5, 2, 1.5], res: 16, variants: 3, solid: false,
  slots: { coral: '#2ad8e8', tip: '#b0fcff' },
}, (ctx) => {
  const { b, P, v, r } = ctx;
  const body = (x, y, z) => P.c('coral', ctx.h(x, y, z, 2) < 0.2 ? -1 : y > 20 ? 1 : 0, 0.2);
  const tip = P.c('tip', 0, 0.8);
  const grow = (x, y, z, dx, dy, dz, len, rad, depth) => {
    const x1 = x + dx * len, y1 = y + dy * len, z1 = z + dz * len;
    b.line(x, y, z, x1, y1, z1, rad, body);
    if (depth === 0 || y1 > 29) { b.sphere(x1, y1, z1, Math.max(1.1, rad + 0.3), tip); return; }
    const kids = v === 2 ? 3 : 2;
    for (let i = 0; i < kids; i++) {
      const a = r() * 6.28, s = 0.45 + r() * 0.35;
      let nx = dx + Math.cos(a) * s, ny = dy + 0.35, nz = dz + Math.sin(a) * s;
      const n = Math.hypot(nx, ny, nz); nx /= n; ny /= n; nz /= n;
      grow(x1, y1, z1, nx, ny, nz, len * (0.68 + r() * 0.15), Math.max(0.6, rad * 0.75), depth - 1);
    }
  };
  b.ellipsoid(12, 1, 12, 5, 2.5, 5, P.c('coral', -2));
  const trunks = v === 1 ? 3 : 2;
  for (let i = 0; i < trunks; i++) {
    const a = i / trunks * 6.28 + r();
    grow(12 + Math.cos(a) * 1.5, 1, 12 + Math.sin(a) * 1.5, Math.cos(a) * 0.35, 1, Math.sin(a) * 0.35, v === 1 ? 8 : 10, 1.7, v === 2 ? 2 : 3);
  }
});

def('anemone', {
  tags: [...T, 'plant', 'light'], size: [1, 1, 1], res: 16, variants: 2, solid: false,
  slots: { body: '#5a3a9a', tentacle: '#ff4ad8', tip: '#ffc0f4' },
  light: { color: '#ff6ae0', intensity: 0.7, at: [0.5, 0.8, 0.5] },
}, (ctx) => {
  const { b, P, v, r } = ctx;
  const bh = v === 0 ? 6 : 4;
  b.cyl('y', 8, 8, 0, bh, 5.2, 4.4, (x, y, z) => P.c('body', (Math.round(Math.atan2(z - 8, x - 8) * 3) & 1) ? 0 : -1));
  b.cyl('y', 8, 8, bh, bh + 1, 4.4, 4.4, (x, y, z) => P.c('body', Math.hypot(x + 0.5 - 8, z + 0.5 - 8) < 1.6 ? -3 : 1));
  const n = v === 0 ? 34 : 46;
  const tc = [P.c('tentacle', 0, 0.45), P.c('tentacle', -1, 0.3), P.c('tentacle', 1, 0.55)];
  for (let i = 0; i < n; i++) {
    const a = i * 2.39996 + r() * 0.3;                    // golden-angle spread
    const ring = 1.8 + (i % 3) * 1.1;
    const x0 = 8 + Math.cos(a) * ring, z0 = 8 + Math.sin(a) * ring;
    const out = 0.5 + r() * 0.6, len = (v === 0 ? 7 : 6) + r() * 3;
    let x = x0, y = bh + 0.5, z = z0, dx = Math.cos(a) * out, dy = 1, dz = Math.sin(a) * out;
    for (let k = 0; k < len; k++) {
      const n2 = Math.hypot(dx, dy, dz);
      x += dx / n2; y += dy / n2; z += dz / n2;
      dy -= 0.1; dx *= 1.05; dz *= 1.05;                     // tentacles arch outward
      b.set(x, y, z, k >= len - 1.5 ? P.c('tip', 0, 1) : tc[i % 3]);
    }
  }
});

def('tube_sponge', {
  tags: [...T, 'plant'], size: [1, 1.5, 1], res: 16, variants: 2,
  slots: { sponge: '#d0682a', inner: '#5a1e14' },
  boxes: [[0.125, 0, 0.125, 0.875, 1.25, 0.875]],
}, (ctx) => {
  const { b, P, v } = ctx;
  const tubes = v === 0 ? [[6, 7, 3.3, 21], [11, 9, 2.8, 15], [7, 12, 2.4, 10]] : [[8, 8, 3.6, 23], [12.5, 5, 2.4, 12], [4, 11, 2.6, 16], [11.5, 12, 2.0, 8]];
  for (const [cx, cz, rad, h] of tubes) {
    b.cyl('y', cx, cz, 0, h, rad * 0.85, rad, (x, y, z) => P.c('sponge', ctx.h(x, y, z, 4) < 0.14 ? -2 : (y % 4 === 0) ? -1 : ctx.h(x, y, z, 5) > 0.85 ? 1 : 0), 0);
    b.cyl('y', cx, cz, h - 1, h, rad + 0.4, rad + 0.4, P.c('sponge', 1), 0.6);   // flared lip
    b.cyl('y', cx, cz, 3, h, rad * 0.55, rad * 0.55, 0);                            // hollow
    b.cyl('y', cx, cz, 2, 3, rad * 0.6, rad * 0.6, P.c('inner'));
    b.cyl('y', cx, cz, h - 3, h, rad * 0.62, rad * 0.62, (x, y, z, c) => (c ? P.c('inner', 1) : null));
  }
});

def('clam', {
  tags: [...T, 'creature', 'light'], size: [1, 0.5, 1], res: 16,
  slots: { shell: '#7a5ac0', inner: '#f0c0e0', pearl: '#f4f0ff' },
  light: { color: '#e8e0ff', intensity: 0.5, at: [0.5, 0.25, 0.55] },
  boxes: [[0.0625, 0, 0.125, 0.9375, 0.375, 0.875]],
}, (ctx) => {
  // Hinge at the back (-z), mouth opens toward +z.
  const { b, P } = ctx;
  const rib = (x, z) => (Math.round(Math.atan2(x + 0.5 - 8, z + 0.5 - 2) * 6) & 1 ? 0 : -1);
  for (let z = 1; z < 15; z++) for (let x = 0; x < 16; x++) {
    const e = Math.hypot((x + 0.5 - 8) / 7.6, (z + 0.5 - 8) / 6.8);
    if (e > 1) continue;
    const rim = e > 0.82;
    b.set(x, 0, z, P.c('shell', -1));
    b.set(x, 1, z, rim ? P.c('shell', rib(x, z)) : P.c('inner', e > 0.6 ? -1 : 0));
    if (rim) b.set(x, 2, z, P.c('shell', rib(x, z) + 1));
    // lid tilted open: higher toward the front
    const yl = Math.min(7, Math.round(3 + (z - 1) * 0.32));
    b.set(x, yl, z, P.c('shell', rib(x, z) + (e > 0.85 ? 1 : 0)));
    if (e < 0.85) b.set(x, yl - 1, z, P.c('inner', -1));
  }
  b.box(5, 1, 1, 11, 4, 3, P.c('shell', -2));                          // hinge
  b.sphere(8, 3.2, 9, 2.1, P.c('pearl', 0, 0.9));
  b.set(7, 4, 8, P.c('pearl', 2, 1));
});

def('kelp', {
  tags: [...T, 'plant'], size: [1, 3, 1], res: 16, variants: 2, solid: false,
  slots: { leaf: '#2a8a5a', bulb: '#9ad84a' },
}, (ctx) => {
  const { b, P, v, r } = ctx;
  const stalks = v === 0 ? [[6, 7, 46, 0], [10, 10, 38, 1.7], [5, 11, 28, 3.1]] : [[8, 8, 47, 0.5], [11, 6, 33, 2.2]];
  for (const [x0, z0, h, ph] of stalks) {
    let prev = null;
    for (let y = 0; y < h; y++) {
      const x = x0 + Math.sin(y * 0.18 + ph) * 2.2, z = z0 + Math.cos(y * 0.13 + ph) * 1.6;
      b.set(x, y, z, P.c('leaf', -1)); b.set(x + 1, y, z, P.c('leaf', -1)); b.set(x, y, z + 1, P.c('leaf', -2));
      if (y > 3 && y % 3 === Math.floor(ph * 2) % 3) {
        // leaf blade: a flat, long ribbon to one side, drooping slightly
        const side = (y / 5) & 1 ? 1 : -1, ang = ph + y * 0.7, ln = 4 + r() * 3;
        for (let k = 1; k < ln; k++) {
          const lx = x + Math.cos(ang) * k * side, lz = z + Math.sin(ang) * k * side, ly = y + k * 0.6 - (k * k) * 0.05;
          const lc = P.c('leaf', k > ln - 2 ? 1 : 0);
          b.set(lx, ly, lz, lc); b.set(lx, ly + 1, lz, P.c('leaf', 0)); b.set(lx, ly + 2, lz, lc);
          if (k < ln - 2) { b.set(lx + 0.7, ly + 1, lz + 0.7, P.c('leaf', 1)); }
        }
        b.set(x, y + 1, z, P.c('bulb', 0, 0.3));
      }
      prev = [x, z];
    }
    if (prev) { b.set(prev[0], h, prev[1], P.c('leaf', 1)); }
  }
});

def('urchin', {
  tags: [...T, 'creature'], size: [1, 1, 1], res: 16,
  slots: { body: '#3a1a5a', spine: '#ae5aff', tip: '#ffd0ff' },
  boxes: [[0.1875, 0, 0.1875, 0.8125, 0.625, 0.8125]],
}, (ctx) => {
  const { b, P } = ctx;
  b.ellipsoid(8, 4.5, 8, 4.6, 4.2, 4.6, (x, y, z) => P.c('body', (x + y + z) % 3 === 0 ? 1 : 0));
  const n = 46;
  for (let i = 0; i < n; i++) {
    const yy = 1 - (i + 0.5) / n * 1.5;                       // spread over the upper ~3/4 of the sphere
    if (yy < -0.6) continue;
    const rad = Math.sqrt(Math.max(0, 1 - yy * yy)), a = i * 2.39996;
    const dx = Math.cos(a) * rad, dz = Math.sin(a) * rad;
    const len = 7.2 + (i % 3);
    b.line(8 + dx * 4, 4.5 + yy * 4, 8 + dz * 4, 8 + dx * len, 4.5 + yy * len, 8 + dz * len, 0, P.c('spine', i % 2 ? 0 : -1, 0.2));
    b.set(8 + dx * len, 4.5 + yy * len, 8 + dz * len, P.c('tip', 0, 0.9));
  }
});

def('shell', {
  tags: [...T, 'creature'], size: [1, 0.5, 1], res: 16, variants: 2, solid: false,
  slots: { shell: '#8a7ab8', lip: '#e8c8d8' },
}, (ctx) => {
  const { b, P, v } = ctx;
  if (v === 0) {
    // coiled shell lying flat: a domed disc with a dark spiral suture, banded whorls and an open lip
    const g = Math.log(2.1) / (2 * Math.PI), a0 = 0.55;
    for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
      const dx = x + 0.5 - 7.5, dz = z + 0.5 - 8, r = Math.hypot(dx, dz), th = Math.atan2(dz, dx);
      if (r > 6.9) continue;
      let u = (Math.log(Math.max(r, 0.3) / a0) / g - th) / (2 * Math.PI);
      const turn = Math.floor(u), f = u - turn;
      const h = Math.max(1, Math.round(4.6 - r * 0.45 + Math.sin(f * Math.PI) * 1.3));
      for (let y = 0; y < h; y++) b.set(x, y, z, P.c('shell', y === 0 ? -2 : -1));
      const top = f < 0.16 ? P.c('shell', -3) : (turn & 1) ? P.c('shell', 1) : P.c('shell', 0);
      b.set(x, h, z, f > 0.55 && f < 0.7 ? P.c('lip', -1) : top);
    }
    // aperture: a flared pale lip on the +x side
    b.ellipsoid(13.2, 1.6, 9.5, 2.4, 1.8, 3, (x, y, z) => P.c('lip', y > 1 ? 1 : 0));
    b.ellipsoid(13.6, 1.6, 9.6, 1.2, 1, 1.8, P.c('shell', -3));
  } else {
    // scallop: a ribbed fan, domed, hinge toward -z
    for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
      const dx = x + 0.5 - 8, dz = z + 0.5 - 2.5, d = Math.hypot(dx, dz), a = Math.atan2(dx, dz);
      if (dz < 0 || d > 13 || Math.abs(a) > 0.8 + d * 0.0) continue;
      if (d > 11 && Math.abs(a) > 0.8 - (d - 11) * 0.12) continue;          // rounded outer edge
      const rib = (Math.round(a * 4.2) & 1) === 0;
      const h = Math.max(1, Math.round(1 + 2.2 * Math.sin(Math.min(1, d / 13) * Math.PI)));
      for (let y = 0; y < h; y++) b.set(x, y, z, P.c('shell', y === 0 ? -2 : rib ? 0 : -1));
      b.set(x, h, z, rib ? P.c(d > 11 ? 'lip' : 'shell', d > 11 ? 0 : 1) : null);
      if (!rib && d > 11.5) b.set(x, h - 1, z, P.c('lip', -1));
    }
    b.box(4, 0, 0, 12, 2, 3, (x) => P.c('shell', x === 4 || x === 11 ? -1 : 0));   // ears at the hinge
    b.box(6, 2, 1, 10, 3, 3, P.c('shell', 1));
  }
});

def('barnacles', {
  tags: [...T, 'shaft'], size: [1, 1, 0.5], res: 16, variants: 2, anchor: 'wall', solid: false,
  slots: { shell: '#8a8494', mouth: '#2a2438' },
}, (ctx) => {
  // Back on the -z face (z = 0 touches the wall); cones point out along +z.
  const { b, P, v, r } = ctx;
  const g = v === 0 ? 3 : 4, cell = 16 / g;
  for (let i = 0; i < g; i++) for (let j = 0; j < g; j++) {
    if (r() < 0.2) continue;
    const rad = (v === 0 ? 2.2 : 1.6) + r() * (v === 0 ? 1.0 : 0.6);
    const cx = cell * (i + 0.5) + (r() - 0.5) * (cell - 2 * rad), cy = cell * (j + 0.5) + (r() - 0.5) * (cell - 2 * rad);
    const d = Math.min(8, 2 + Math.round(rad * 1.6 + r() * 2));
    b.cyl('z', cx, cy, 0, d, rad, rad * 0.5, (x, y, z) => P.c('shell', z >= d - 1 ? 2 : z === 0 ? -2 : ((Math.round(Math.atan2(y - cy, x - cx) * 2) & 1) ? 0 : -1)));
    b.cyl('z', cx, cy, d - 2, d, rad * 0.4, rad * 0.4, P.c('mouth'));
  }
});

// ---- extras
def('treasure_chest', {
  tags: [...T, 'container', 'light'], size: [1, 1, 1], res: 16,
  slots: { wood: '#6e4a30', metal: '#c8a040', gold: '#ffd84a' },
  light: { color: '#ffd84a', intensity: 0.6, at: [0.5, 0.7, 0.6] },
  boxes: [[0.0625, 0, 0.125, 0.9375, 0.75, 0.875]],
}, (ctx) => {
  // Lid open toward -z, gold heaped inside, front (+z) has the lock.
  const { b, P } = ctx;
  const wd = (x, y) => P.c('wood', y % 3 === 2 ? -2 : 0);
  b.box(1, 0, 3, 15, 8, 14, wd);
  b.box(2, 2, 4, 14, 8, 13, 0);
  b.ellipsoid(8, 7, 8.5, 6, 2.6, 4.5, (x, y, z) => P.c('gold', (x + z + y) % 3 === 0 ? 1 : 0, 0.4));
  for (const x of [1, 14]) b.box(x, 0, 3, x + 1, 8, 14, P.c('metal', -1));
  for (const x of [5, 10]) { b.box(x, 0, 13, x + 1, 8, 14, P.c('metal')); b.box(x, 0, 3, x + 1, 8, 4, P.c('metal')); }
  b.box(7, 4, 14, 9, 7, 15, P.c('metal', 1));
  // open lid leaning back
  for (let y = 8; y < 16; y++) b.box(1, y, 1, 15, y + 1, 3, (x) => (x === 1 || x === 14 || x === 5 || x === 10 ? P.c('metal', -1) : P.c('wood', y % 3 === 2 ? -2 : 1)));
  b.paint((x, y, z) => (y >= 8 && z === 1 && (y === 15) ? P.c('metal') : null));
});
