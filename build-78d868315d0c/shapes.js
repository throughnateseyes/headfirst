// HEADFIRST block shapes: shared by the level generator, the checker and the engine.
// LevelData.shapes is a Uint8Array parallel to LevelData.voxels. 0 = full cube (the default everywhere).
// A shape only matters where voxels[i] is a solid material (1..254). Water is always a full cell.
// Every shape is a union of axis-aligned boxes inside the unit cell: [x0, y0, z0, x1, y1, z1].
// Pure data + pure functions, no imports: safe in the browser and in Node.

export const SHAPE = {
  CUBE: 0,
  SLAB_LO: 1,        // bottom half
  SLAB_HI: 2,        // top half
  STAIR_PX: 3,       // bottom half + top half on the +x side (you climb walking toward +x)
  STAIR_NX: 4,
  STAIR_PZ: 5,
  STAIR_NZ: 6,
  STAIR_INV_PX: 7,   // upside-down stair: top half + bottom half on the +x side (arches, corbels, overhang undersides)
  STAIR_INV_NX: 8,
  STAIR_INV_PZ: 9,
  STAIR_INV_NZ: 10,
  POST: 11,          // thin vertical post (fences, bars, railings, chains)
  BAR_X: 12,         // thin horizontal bar along x
  BAR_Z: 13,         // thin horizontal bar along z
  PANE_X: 14,        // thin wall whose long sides face +-x (a sheet in the y-z plane)
  PANE_Z: 15,        // thin wall whose long sides face +-z (a sheet in the x-y plane)
  SPIKE_UP: 16,      // two-tier taper, wide at the bottom (stalagmite tip, pyramid cap, flame-holder)
  SPIKE_DN: 17,      // two-tier taper, wide at the top (icicle, stalactite tip)
};
export const SHAPE_COUNT = 18;
export const SHAPE_NAMES = Object.keys(SHAPE);

const A = 0.3125, B = 0.6875;   // thin parts are 6/16 thick, centred
const BOXES = [
  [[0, 0, 0, 1, 1, 1]],
  [[0, 0, 0, 1, 0.5, 1]],
  [[0, 0.5, 0, 1, 1, 1]],
  [[0, 0, 0, 1, 0.5, 1], [0.5, 0.5, 0, 1, 1, 1]],
  [[0, 0, 0, 1, 0.5, 1], [0, 0.5, 0, 0.5, 1, 1]],
  [[0, 0, 0, 1, 0.5, 1], [0, 0.5, 0.5, 1, 1, 1]],
  [[0, 0, 0, 1, 0.5, 1], [0, 0.5, 0, 1, 1, 0.5]],
  [[0, 0.5, 0, 1, 1, 1], [0.5, 0, 0, 1, 0.5, 1]],
  [[0, 0.5, 0, 1, 1, 1], [0, 0, 0, 0.5, 0.5, 1]],
  [[0, 0.5, 0, 1, 1, 1], [0, 0, 0.5, 1, 0.5, 1]],
  [[0, 0.5, 0, 1, 1, 1], [0, 0, 0, 1, 0.5, 0.5]],
  [[A, 0, A, B, 1, B]],
  [[0, A, A, 1, B, B]],
  [[A, A, 0, B, B, 1]],
  [[A, 0, 0, B, 1, 1]],
  [[0, 0, A, 1, 1, B]],
  [[0.125, 0, 0.125, 0.875, 0.5, 0.875], [A, 0.5, A, B, 1, B]],
  [[0.125, 0.5, 0.125, 0.875, 1, 0.875], [A, 0, A, B, 0.5, B]],
];

/** Boxes of a shape in unit-cell coordinates. Unknown codes fall back to the full cube. */
export function shapeBoxes(code) { return BOXES[code] || BOXES[0]; }

// Faces: 0 +x, 1 -x, 2 +y, 3 -y, 4 +z, 5 -z (same order the engine mesher uses).
// COVERS[code][face] = 1 when the shape completely covers that face of its cell, so a neighbour's
// touching face can be culled. Only the full cube and the wide halves of slabs / stairs qualify.
const COVERS = BOXES.map((boxes) => {
  const out = new Uint8Array(6);
  for (let f = 0; f < 6; f++) {
    const ax = f >> 1, hi = (f & 1) === 0, u = (ax + 1) % 3, v = (ax + 2) % 3;
    let full = 1;
    for (let i = 0; i < 4 && full; i++) for (let j = 0; j < 4; j++) {
      const cu = (i + 0.5) / 4, cv = (j + 0.5) / 4;
      let hit = 0;
      for (const b of boxes) {
        const touches = hi ? b[ax + 3] >= 1 : b[ax] <= 0;
        if (touches && cu > b[u] && cu < b[u + 3] && cv > b[v] && cv < b[v + 3]) { hit = 1; break; }
      }
      if (!hit) { full = 0; break; }
    }
    out[f] = full;
  }
  return out;
});
export function shapeCoversFace(code, face) { return (COVERS[code] || COVERS[0])[face]; }

/** Highest y (0..1) of the shape: 0.5 for a bottom slab, 1 for everything that reaches the cell top. */
export function shapeTop(code) { let t = 0; for (const b of shapeBoxes(code)) if (b[4] > t) t = b[4]; return t; }

/**
 * Does the world-space AABB [x0,y0,z0,x1,y1,z1] overlap the shape sitting in cell (cx,cy,cz)?
 * Touching faces do not count as overlap.
 */
export function aabbHitsShape(code, cx, cy, cz, x0, y0, z0, x1, y1, z1) {
  if (!code) return x1 > cx && x0 < cx + 1 && y1 > cy && y0 < cy + 1 && z1 > cz && z0 < cz + 1;
  for (const b of shapeBoxes(code)) {
    if (x1 > cx + b[0] && x0 < cx + b[3] && y1 > cy + b[1] && y0 < cy + b[4] && z1 > cz + b[2] && z0 < cz + b[5]) return true;
  }
  return false;
}

/** Rotate a directional shape code by k quarter turns about +y, matching (x, z) -> (-z, x) per turn. */
export function rotateShape(code, k) {
  k = ((k % 4) + 4) % 4;
  // direction index: 0 +x, 1 +z, 2 -x, 3 -z   (one quarter turn maps +x -> +z -> -x -> -z)
  const stairs = [SHAPE.STAIR_PX, SHAPE.STAIR_PZ, SHAPE.STAIR_NX, SHAPE.STAIR_NZ];
  const inv = [SHAPE.STAIR_INV_PX, SHAPE.STAIR_INV_PZ, SHAPE.STAIR_INV_NX, SHAPE.STAIR_INV_NZ];
  let i = stairs.indexOf(code);
  if (i >= 0) return stairs[(i + k) % 4];
  i = inv.indexOf(code);
  if (i >= 0) return inv[(i + k) % 4];
  if (k & 1) {
    if (code === SHAPE.BAR_X) return SHAPE.BAR_Z;
    if (code === SHAPE.BAR_Z) return SHAPE.BAR_X;
    if (code === SHAPE.PANE_X) return SHAPE.PANE_Z;
    if (code === SHAPE.PANE_Z) return SHAPE.PANE_X;
  }
  return code;
}
