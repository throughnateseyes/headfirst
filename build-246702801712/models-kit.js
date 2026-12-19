// Shared sculpting kit for the model library: colour patterns and compound parts (windows, doors,
// gable roofs, foliage). Every pattern returns a colour function (x, y, z) => palette index that Grid
// helpers accept wherever they take a colour. Patterns derive all shades from slots, so recolouring works.
import { hash3 } from './models-core.js';

/** Random shade dither: picks a step from `steps` by hash, weights optional. */
export function dither(ctx, slot, steps = [-1, 0, 0, 1], salt = 0, em = 0) {
  const idx = steps.map((k) => ctx.P.c(slot, k, em));
  return (x, y, z) => idx[Math.floor(ctx.h(x, y, z, salt) * idx.length)];
}

/** Horizontal boards / logs: a dark seam every `period` voxels in y, highlight on the top row. */
export function boards(ctx, slot, period = 3, y0 = 0, seam = -2, salt = 1) {
  const P = ctx.P, d = P.c(slot, seam), hi = P.c(slot, 1), lo = P.c(slot, -1), base = P.c(slot, 0);
  return (x, y, z) => {
    const r = (((y - y0) % period) + period) % period;
    if (r === period - 1) return d;
    const n = ctx.h(Math.floor((x + z) / 5), Math.floor((y - y0) / period), 0, salt);
    if (r === 0) return n < 0.5 ? hi : base;
    return n < 0.2 ? lo : base;
  };
}

/** Vertical boards along the horizontal coordinate u = x + z (works on +-x and +-z faces). */
export function vboards(ctx, slot, period = 3, seam = -1, salt = 2) {
  const P = ctx.P, d = P.c(slot, seam), hi = P.c(slot, 1), base = P.c(slot, 0), lo = P.c(slot, -1);
  return (x, y, z) => {
    const u = x + z, r = ((u % period) + period) % period;
    if (r === 0) return d;
    const n = ctx.h(Math.floor(u / period), Math.floor(y / 7), 0, salt);
    return n < 0.25 ? lo : n > 0.8 ? hi : base;
  };
}

/** Shingle rows: alternating row shades with staggered seams. rowOf(x, y, z) gives the row number. */
export function shingles(ctx, slot, rowOf = (x, y) => y, along = (x, y, z) => x, w = 3) {
  const P = ctx.P, a = P.c(slot, 0), b = P.c(slot, -1), s = P.c(slot, -2), hi = P.c(slot, 1);
  return (x, y, z) => {
    const r = rowOf(x, y, z), u = along(x, y, z) + (r & 1) * 2;
    if (((u % w) + w) % w === 0) return s;
    const n = ctx.h(Math.floor(u / w), r, 0, 7);
    return r & 1 ? (n < 0.2 ? hi : a) : (n < 0.15 ? s : b);
  };
}

/** Stone / brick courses: rows `ch` tall, bricks `cw` long, staggered, mortar darker. */
export function bricks(ctx, slot, ch = 2, cw = 4, mortar = -2, salt = 3) {
  const P = ctx.P, m = P.c(slot, mortar), sh = [P.c(slot, -1), P.c(slot, 0), P.c(slot, 0), P.c(slot, 1)];
  return (x, y, z) => {
    const row = Math.floor(y / ch), u = x + z + (row & 1) * (cw >> 1);
    if (y % ch === ch - 1 || ((u % cw) + cw) % cw === 0) return m;
    return sh[Math.floor(ctx.h(Math.floor(u / cw), row, 0, salt) * sh.length)];
  };
}

/** Bark: vertical streaks by column with occasional knots. */
export function bark(ctx, slot, salt = 4) {
  const P = ctx.P, sh = [P.c(slot, -1), P.c(slot, 0), P.c(slot, 0), P.c(slot, 1), P.c(slot, -2)];
  return (x, y, z) => {
    const col = ctx.h(x, 0, z, salt);
    const k = ctx.h(x, Math.floor(y / 4), z, salt + 1) < 0.12 ? 4 : col < 0.3 ? 0 : col > 0.8 ? 3 : 1;
    return sh[k];
  };
}

/**
 * Foliage made of clumps (spheres or ellipsoids): each voxel is shaded by its position in the nearest
 * clump (lit top, shaded underside, dithered rim), giving the bubbly pixel-art tree look.
 * clumps: [[cx, cy, cz, r] or [cx, cy, cz, rx, ry, rz], ...]. Surface voxels are randomly nibbled.
 */
export function foliage(ctx, clumps, slot, opts = {}) {
  const { b, P } = ctx;
  const sh = [P.c(slot, -2), P.c(slot, -1), P.c(slot, 0), P.c(slot, 1), P.c(slot, 2)];
  const nib = opts.nibble ?? 0.35, salt = opts.salt ?? 11;
  const norm = clumps.map((c) => (c.length === 4 ? [c[0], c[1], c[2], c[3], c[3], c[3]] : c));
  const mark = 255;
  for (const [cx, cy, cz, rx, ry, rz] of norm) b.ellipsoid(cx, cy, cz, rx, ry, rz, mark);
  // shade
  b.paint((x, y, z, v) => {
    if (v !== mark) return null;
    let best = 1e9, bi = 0;
    for (let i = 0; i < norm.length; i++) {
      const [cx, cy, cz, rx, ry, rz] = norm[i];
      const dx = (x + 0.5 - cx) / rx, dy = (y + 0.5 - cy) / ry, dz = (z + 0.5 - cz) / rz;
      const d = dx * dx + dy * dy + dz * dz - (cy / 1000);
      if (d < best) { best = d; bi = i; }
    }
    const [cx, cy, cz, rx, ry, rz] = norm[bi];
    const ny = (y + 0.5 - cy) / ry, nx = (x + 0.5 - cx) / rx, nz = (z + 0.5 - cz) / rz;
    let s = 2 + (ny > 0.45 ? 1 : ny < -0.35 ? -1 : 0) + (ny > 0.75 ? 1 : 0) + (ny < -0.7 ? -1 : 0);
    if (nz > 0.5 && ny > 0 && nx < 0.2) s += 0;      // keep the light side readable
    const n = ctx.h(x, y, z, salt);
    if (n < 0.12) s -= 1; else if (n > 0.93) s += 1;
    return sh[Math.max(0, Math.min(4, s))];
  });
  // nibble the outline so the crown is not a smooth ball
  if (nib > 0) {
    const kill = [];
    for (let y = 0; y < b.ny; y++) for (let z = 0; z < b.nz; z++) for (let x = 0; x < b.nx; x++) {
      if (!b.get(x, y, z) || !sh.includes(b.get(x, y, z))) continue;
      let open = 0;
      if (!b.get(x + 1, y, z)) open++; if (!b.get(x - 1, y, z)) open++;
      if (!b.get(x, y + 1, z)) open++; if (!b.get(x, y, z + 1)) open++; if (!b.get(x, y, z - 1)) open++;
      if (open >= 2 && ctx.h(x, y, z, salt + 5) < nib) kill.push(x, y, z);
    }
    for (let i = 0; i < kill.length; i += 3) b.set(kill[i], kill[i + 1], kill[i + 2], 0);
  }
}

/**
 * Feature on a wall face. face: '+z' | '-z' | '+x' | '-x'; f = coordinate of the outermost wall layer
 * on that axis; (u, v) = horizontal coordinate along the face and y. d = 0 is the wall layer, d > 0 outward.
 */
export function faceSet(b, face, f, u, v, d, c) {
  if (face === '+z') b.set(u, v, f + d, c);
  else if (face === '-z') b.set(u, v, f - d, c);
  else if (face === '+x') b.set(f + d, v, u, c);
  else b.set(f - d, v, u, c);
}
export function faceBox(b, face, f, u0, v0, u1, v1, d, c) {
  for (let v = v0; v < v1; v++) for (let u = u0; u < u1; u++) faceSet(b, face, f, u, v, d, c);
}

/**
 * Framed window: frame ring in the wall layer (and protruding by 1 when `proud`), glass one voxel
 * recessed, an optional cross mullion and a sill. (u0, v0) is the outer frame's lower corner, w by h.
 */
export function windowOn(ctx, face, f, u0, v0, w, h, { frame, glass, cross = true, sill = true, proud = false, shutters = null } = {}) {
  const { b } = ctx;
  faceBox(b, face, f, u0, v0, u0 + w, v0 + h, 0, frame);
  if (proud) {
    faceBox(b, face, f, u0, v0 + h - 1, u0 + w, v0 + h, 1, frame);
  }
  faceBox(b, face, f, u0 + 1, v0 + 1, u0 + w - 1, v0 + h - 1, 0, 0);
  faceBox(b, face, f, u0 + 1, v0 + 1, u0 + w - 1, v0 + h - 1, -1, glass);
  if (cross) {
    const mu = u0 + (w >> 1), mv = v0 + (h >> 1);
    if (w >= 5) faceBox(b, face, f, mu, v0 + 1, mu + 1, v0 + h - 1, -1, frame);
    if (h >= 5) faceBox(b, face, f, u0 + 1, mv, u0 + w - 1, mv + 1, -1, frame);
  }
  if (sill) faceBox(b, face, f, u0, v0, u0 + w, v0 + 1, 1, frame);
  if (shutters) {
    faceBox(b, face, f, u0 - 2, v0 + 1, u0, v0 + h - 1, 1, shutters);
    faceBox(b, face, f, u0 + w, v0 + 1, u0 + w + 2, v0 + h - 1, 1, shutters);
  }
}

/** Glass colour function: base with a light diagonal glint. */
export function glassFn(ctx, slot = 'glass', em = 0) {
  const P = ctx.P, a = P.c(slot, 0, em), hi = P.c(slot, 2, em), lo = P.c(slot, -1, em);
  return (x, y, z) => { const t = (x + y + z) % 5; return t === 0 ? hi : t === 3 ? lo : a; };
}

/**
 * Gable roof with the ridge along x: slope layers of thickness `t` from z0..z1 (exclusive) rising one
 * voxel per voxel inward, over x0..x1. The gable triangle under it (x gx0..gx1) is filled with `fill`.
 * Returns the y of the ridge layer.
 */
export function gableX(b, x0, x1, z0, z1, y0, roofC, fill, gx0, gx1, t = 2) {
  let k = 0;
  for (; z0 + k < z1 - 1 - k; k++) {
    const y = y0 + k;
    for (let x = x0; x < x1; x++) for (let d = 0; d < t; d++) {
      if (z0 + k + d <= z1 - 1 - k - d) { b.set(x, y, z0 + k + d, roofC); b.set(x, y, z1 - 1 - k - d, roofC); }
    }
    if (fill) b.box(gx0, y, z0 + k + t, gx1, y + 1, z1 - k - t, fill);
  }
  // close the ridge if the width was odd
  if (z0 + k === z1 - 1 - k) for (let x = x0; x < x1; x++) b.set(x, y0 + k, z0 + k, roofC);
  return y0 + k - 1;
}
/** Same with the ridge along z. */
export function gableZ(b, z0, z1, x0, x1, y0, roofC, fill, gz0, gz1, t = 2) {
  let k = 0;
  for (; x0 + k < x1 - 1 - k; k++) {
    const y = y0 + k;
    for (let z = z0; z < z1; z++) for (let d = 0; d < t; d++) {
      if (x0 + k + d <= x1 - 1 - k - d) { b.set(x0 + k + d, y, z, roofC); b.set(x1 - 1 - k - d, y, z, roofC); }
    }
    if (fill) b.box(x0 + k + t, y, gz0, x1 - k - t, y + 1, gz1, fill);
  }
  if (x0 + k === x1 - 1 - k) for (let z = z0; z < z1; z++) b.set(x0 + k, y0 + k, z, roofC);
  return y0 + k - 1;
}

export { hash3 };
