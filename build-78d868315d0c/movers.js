// HEADFIRST moving obstacles and hazard effects: shared by the level generator, the checker and the engine.
// Everything is a pure function of the level clock t (seconds since the round's start epoch), so every
// player in a race sees the same thing at the same moment and the checker can replay it exactly.
// No imports: safe in the browser and in Node.
//
// LevelData.movers = [ slider | rotor ]
//
// slider  { kind: 'slider', id, mat, size: [sx, sy, sz], a: [x, y, z], b: [x, y, z],
//           period, phase, ease: 'sine' | 'linear' | 'snap' | 'pass', style? }
//         A box of `size` whose CENTRE travels a -> b -> a once per `period` seconds.
//         `phase` is 0..1 (fraction of a period). 'snap' is a piston: shoots out, holds, creeps back. 'pass' goes one way:
//         a -> b at an even speed in `duty` (0..1, default 0.8) of the period, then waits at b and starts again from a.
//         Both ends must lie outside the shaft, where the jump back is never seen (the sleigh).
//         `yaw` (radians about y) turns the drawn body to face its way; `fit: false` draws its model at its own size;
//         `rope` (a colour) hangs the body from `pivot`. All three are for the renderer only.
//
// rotor   { kind: 'rotor', id, mat, c: [x, y, z], arms, len, r0, thick, height, speed, phase, style? }
//         `arms` equally spaced arms turning about the vertical axis through c. Each arm covers radii
//         r0..len from the axis, is `thick` wide and `height` tall (both default 1, r0 defaults 0).
//         `speed` is rad/s (sign = direction), `phase` is the angle of arm 0 at t = 0, in radians.
//         Collision uses unit steps along each arm, so it is a close but conservative-enough fit.
//
// `mat` is a material index (1..254) into LevelData.materials. `style` is a free hint for the renderer
// ('piston', 'gear', 'blade', 'pendulum', 'cart', 'cloud', ...). Movers always kill on contact.

const TAU = Math.PI * 2;
const frac = (x) => x - Math.floor(x);

/** 0..1..0 travel fraction of a slider at time t. */
export function sliderWave(m, t) {
  const u = frac(t / (m.period > 0 ? m.period : 4) + (m.phase || 0));
  if (m.ease === 'linear') return u < 0.5 ? u * 2 : 2 - u * 2;
  if (m.ease === 'pass') return Math.min(1, u / (m.duty > 0 ? m.duty : 0.8));
  if (m.ease === 'snap') {
    // 0-12% shoot out, 12-45% hold out, 45-85% creep back, 85-100% rest
    if (u < 0.12) { const k = u / 0.12; return k * k * (3 - 2 * k); }
    if (u < 0.45) return 1;
    if (u < 0.85) { const k = (u - 0.45) / 0.4; return 1 - k * k * (3 - 2 * k); }
    return 0;
  }
  return 0.5 - 0.5 * Math.cos(u * TAU);
}

/** Render pose. slider: { x, y, z, angle: 0 }. rotor: { x, y, z (the axis point c), angle }. */
export function moverPose(m, t, out = {}) {
  if (m.kind === 'rotor') {
    out.x = m.c[0]; out.y = m.c[1]; out.z = m.c[2];
    out.angle = (m.phase || 0) + (m.speed || 0) * t;
    return out;
  }
  const w = sliderWave(m, t);
  out.x = m.a[0] + (m.b[0] - m.a[0]) * w;
  out.y = m.a[1] + (m.b[1] - m.a[1]) * w;
  out.z = m.a[2] + (m.b[2] - m.a[2]) * w;
  out.angle = 0;
  return out;
}

/**
 * Collision boxes at time t, appended to `out` as flat numbers (6 per box: x0, y0, z0, x1, y1, z1).
 * Returns `out`. Callers reuse one array and set out.length = 0 between movers.
 */
export function moverBoxes(m, t, out = []) {
  if (m.kind === 'rotor') {
    const th = (m.thick > 0 ? m.thick : 1) / 2, hh = (m.height > 0 ? m.height : 1) / 2;
    const n = Math.max(1, m.arms | 0), r0 = Math.max(0, m.r0 || 0), len = Math.max(r0, m.len || 0);
    const a0 = (m.phase || 0) + (m.speed || 0) * t;
    const cx = m.c[0], cy = m.c[1], cz = m.c[2];
    if (r0 === 0) out.push(cx - th, cy - hh, cz - th, cx + th, cy + hh, cz + th);   // hub
    for (let k = 0; k < n; k++) {
      const a = a0 + (k * TAU) / n, ca = Math.cos(a), sa = Math.sin(a);
      for (let r = Math.max(r0, 0.5); r <= len + 1e-6; r += 0.5) {
        const x = cx + ca * r, z = cz + sa * r;
        out.push(x - th, cy - hh, z - th, x + th, cy + hh, z + th);
      }
    }
    return out;
  }
  const p = moverPose(m, t, _pose);
  const sx = m.size[0] / 2, sy = m.size[1] / 2, sz = m.size[2] / 2;
  out.push(p.x - sx, p.y - sy, p.z - sz, p.x + sx, p.y + sy, p.z + sz);
  return out;
}
const _pose = {};

/**
 * Everything the mover can ever touch, as { y0, y1, minDist(px, pz) }: minDist is the smallest horizontal
 * distance from the vertical line (px, pz) to the mover's swept footprint (0 if the line passes through it).
 * The generator uses it to keep movers out of the safe core; the checker uses it to verify that.
 */
export function moverReach(m) {
  if (m.kind === 'rotor') {
    const th = (m.thick > 0 ? m.thick : 1) / 2, hh = (m.height > 0 ? m.height : 1) / 2;
    const r0 = Math.max(0, m.r0 || 0), len = Math.max(r0, m.len || 0);
    const rOut = Math.hypot(len + th, th), rIn = r0 === 0 ? 0 : Math.max(0, r0 - th);
    const cx = m.c[0], cz = m.c[2];
    return {
      y0: m.c[1] - hh, y1: m.c[1] + hh,
      minDist(px, pz) { const d = Math.hypot(px - cx, pz - cz); return d > rOut ? d - rOut : d < rIn ? rIn - d : 0; },
    };
  }
  const sx = m.size[0] / 2, sy = m.size[1] / 2, sz = m.size[2] / 2;
  const x0 = Math.min(m.a[0], m.b[0]) - sx, x1 = Math.max(m.a[0], m.b[0]) + sx;
  const z0 = Math.min(m.a[2], m.b[2]) - sz, z1 = Math.max(m.a[2], m.b[2]) + sz;
  // exact for axis-aligned travel (the generator only makes those); conservative for diagonal travel
  return {
    y0: Math.min(m.a[1], m.b[1]) - sy, y1: Math.max(m.a[1], m.b[1]) + sy,
    minDist(px, pz) {
      const dx = px < x0 ? x0 - px : px > x1 ? px - x1 : 0, dz = pz < z0 ? z0 - pz : pz > z1 ? pz - z1 : 0;
      return Math.hypot(dx, dz);
    },
  };
}

/** Does the AABB hit any box in a flat box list produced by moverBoxes? */
export function aabbHitsBoxes(boxes, x0, y0, z0, x1, y1, z1) {
  for (let i = 0; i < boxes.length; i += 6) {
    if (x1 > boxes[i] && x0 < boxes[i + 3] && y1 > boxes[i + 1] && y0 < boxes[i + 4] && z1 > boxes[i + 2] && z0 < boxes[i + 5]) return true;
  }
  return false;
}

// LevelData.fx = [ effect ]   (animated set dressing; some of it can kill)
//
// { kind: 'fire',   at: [x, y, z], size: [w, h], hazard, light, color? }   flames rising from the point `at`
// { kind: 'embers', at, size: [w, h], color? }                              sparks drifting up through a w x h column
// { kind: 'drip',   at, size: [w, h], color? }                              droplets / snow / bubbles falling (or rising if h < 0)
// { kind: 'glow',   at, size: [r], color }                                  a soft light, no geometry
// { kind: 'beam',   at, to: [x, y, z], size: [w], hazard, period?, duty?, phase?, color? }
//                                                                             a straight energy / steam jet from at to `to`;
//                                                                             with period it switches on for duty (0..1) of each period
// `at` is the base centre in world blocks. `hazard: true` means touching it kills (see fxHazardBox).

/** Is a (possibly pulsing) effect switched on at time t? Effects without a period are always on. */
export function fxActive(f, t) {
  if (!(f.period > 0)) return true;
  return frac(t / f.period + (f.phase || 0)) < (f.duty > 0 ? f.duty : 0.5);
}

/**
 * Kill box of a hazardous effect as [x0, y0, z0, x1, y1, z1], or null when it has none (not hazardous,
 * or a kind without a body). It does not depend on time: combine with fxActive for pulsing beams.
 */
export function fxHazardBox(f) {
  if (!f || !f.hazard) return null;
  if (f.kind === 'fire') {
    const w = ((f.size && f.size[0]) || 1) / 2, h = ((f.size && f.size[1]) || 1.5) * 0.7;
    return [f.at[0] - w, f.at[1], f.at[2] - w, f.at[0] + w, f.at[1] + h, f.at[2] + w];
  }
  if (f.kind === 'beam' && f.to) {
    const w = ((f.size && f.size[0]) || 0.6) / 2;
    return [
      Math.min(f.at[0], f.to[0]) - w, Math.min(f.at[1], f.to[1]) - w, Math.min(f.at[2], f.to[2]) - w,
      Math.max(f.at[0], f.to[0]) + w, Math.max(f.at[1], f.to[1]) + w, Math.max(f.at[2], f.to[2]) + w,
    ];
  }
  return null;
}

// ---------------------------------------------------------------- speed control (docs/DEPTH.md section 13)
// Terminal fall speeds in blocks/s and how fast the player moves between them (blocks/s^2). One source for the
// engine (hold Space to brake, Shift to dive) and for the checker's bots.
export const FALL_SPEEDS = Object.freeze({ brake: 26, base: 42, dive: 60, rate: 60 });
