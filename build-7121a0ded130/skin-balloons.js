// Finds the hot-air balloons of a level and what they were meant to be: a round envelope with upright stripes (gores).
// The generator records which prop every voxel belongs to (level.stats), so centre and size are known; stripe count and
// turn are read back from the voxels. The skin mesher then rounds them and the block shader paints the stripes per
// pixel, instead of one colour per cube. Pure code, used in the browser and by tools/check-skin.mjs.
const TAU = Math.PI * 2;

/** { id: Uint8Array per voxel (1-based, 0 = none), list: [{ cx, cy, cz, R, up, down, a, b, n, turn }] } or null. */
export function findBalloons(level) {
  const st = level.stats, ids = st && st.propIds, props = st && st.props, { W, H, D, voxels: V, shapes } = level;
  if (!ids || !props || ids.length !== V.length) return null;
  const list = [], of = new Map();
  props.forEach((p, k) => {
    if (p.kind !== 'balloon' || !p.placed || !Array.isArray(p.at) || list.length >= 255) return;
    const s = p.scale || 1, R = 4.5 * s;                              // the shape of defProp('balloon') in levelgen.js
    const e = { cx: p.at[0] + 0.5, cy: p.at[1] + 0.5, cz: p.at[2] + 0.5, R, s, up: 5 * s + 0.6, down: 4.5 * s, cells: [], n: 8, turn: 0 };
    list.push(e); of.set(k + 1, { e, k: list.length });
  });
  if (!list.length) return null;
  const id = new Uint8Array(V.length), WD = W * D;
  for (let i = 0; i < V.length; i++) {
    const q = ids[i] && of.get(ids[i]); if (!q || !V[i] || (shapes && shapes[i])) continue;
    const y = (i / WD) | 0, z = ((i % WD) / W) | 0, x = i % W, e = q.e;
    const dy = y + 0.5 - e.cy; if (dy < -e.down - 0.9) continue;      // burner, ropes, basket
    const r = profile(e, dy)[0] + 0.75, dx = x + 0.5 - e.cx, dz = z + 0.5 - e.cz;
    if (dx * dx + dz * dz > r * r) continue;
    id[i] = q.k; e.cells.push(dx, dz, V[i]);
  }
  for (const e of list) {
    const C = e.cells, cnt = new Map(); for (let i = 2; i < C.length; i += 3) cnt.set(C[i], (cnt.get(C[i]) || 0) + 1);
    const top = [...cnt].sort((p, q) => q[1] - p[1]); e.a = top[0] ? top[0][0] : 1; e.b = top[1] ? top[1][0] : e.a;
    let best = -1;                                                     // the stripes that explain the most cubes
    for (const n of [8, 10, 12]) for (let t = 0; t < 40; t++) {
      const turn = (t / 40) * 2; let ok = 0;
      for (let i = 0; i < C.length; i += 3) if (C[i] * C[i] + C[i + 1] * C[i + 1] > 2) ok += (Math.floor(((Math.atan2(C[i + 1], C[i]) / TAU + 1) * n) + turn) & 1 ? e.b : e.a) === C[i + 2] ? 1 : 0;
      if (ok > best) { best = ok; e.n = n; e.turn = turn; }
    }
    delete e.cells;
  }
  return { id, list };
}

/** Radius of the envelope dy above its centre, and how fast it changes: [r, dr/dy]. */
export function profile(e, dy) {
  if (dy >= 0) { const t = Math.min(0.97, dy / e.up), q = Math.sqrt(1 - t * t); return [e.R * q, -e.R * t / (q * e.up)]; }
  const t = Math.min(1, -dy / e.down), k = Math.PI / 2;
  return [1.2 + (e.R - 1.2) * Math.cos(t * k), (e.R - 1.2) * Math.sin(t * k) * k / e.down];
}
