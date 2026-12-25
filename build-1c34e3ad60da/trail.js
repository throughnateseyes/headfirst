// HEADFIRST trails (docs/DEPTH.md section 39): one landed fall, recorded, made small, shared and checked. Ghost races and
// replays will read the same format later. No three.js and no DOM (the localStorage helpers are guarded), so the harness
// tests and the tools can use it in Node.
//
// ---- the format, version 1 ------------------------------------------------------------------------------------------
// Bytes. u = unsigned LEB128 varint (7 bits a byte, at most 5 bytes), s = zigzag varint (signed).
//   0x44 0x54   'DT'
//   1           version
//   0           flags (none yet)
//   u n         points, 2 .. MAX_POINTS
//   u drop      the level clock at the step off the deck, in ms (movers and timed doors run on that clock)
//   u x0 u y0 u z0          the first point: x * 64, (y + 16) * 32, z * 64
//   n - 1 times:  u (dt << 2 | f)  s dx  s dy  s dz
//               dt: ms since the previous point. f bit 0 BREAK: the player jumped here (a warp ring), so there is no line
//               from the previous point; bit 1 MIRROR: steering was reversed (a mirror band) on the way to this point.
//               dx dy dz: from the previous point, in the units above.
// A point is the player's collision centre (game.pos, the middle of the 0.6 x 1.8 x 0.6 box). Time 0 is the step off the
// deck, the last point is the splash. Only falls that land are kept.
// Accuracy: quantising moves a point at most 1/128 block sideways and 1/64 up or down; between kept points the line
// is within TOL_H sideways and TOL_V vertically of where the player really was at that moment, so a gap the player passed
// is drawn within 0.07 of where they passed it. Straight stretches become one segment: the 12 stages come to 0.2 to 0.7 KB
// (about 0.3 to 0.9 KB as the JSON packet below).
//
// ---- the packet (the 'trail' message, sent once on landing) ---------------------------------------------------------
//   { v: 1, lv: level id, seed, lay: layoutKey(level), ms: landing time (ms), d: base64 of the bytes above }
// readPacket() checks everything (types, sizes, counts, finite numbers, bounds of the shaft) and returns null for
// anything wrong or for another stage: it never throws.

export const VERSION = 1;
export const BREAK = 1, MIRROR = 2;
export const MAX_POINTS = 4096, MAX_BYTES = 24576, MAX_B64 = 32768, MAX_DUR = 300;
export const TOL_H = 0.06, TOL_V = 0.3;
const QX = 64, QY = 32, YOFF = 16;

// ------------------------------------------------------------------------------------------------ recording
/**
 * Records a fall without allocating: one set of typed arrays, made once. Every second physics step (120 a second) is
 * kept, and every jump. A fall longer than the buffer is thinned to every other point in place, as often as needed.
 */
export class TrailRecorder {
  constructor(cap = 120 * 75) {
    this.cap = cap;
    this.T = new Float32Array(cap); this.X = new Float32Array(cap); this.Y = new Float32Array(cap); this.Z = new Float32Array(cap);
    this.F = new Uint8Array(cap);
    this.n = 0; this.on = false; this.t = 0; this.drop = 0; this.every = 2; this.k = 0;
  }
  /** Stepping off the deck. dropClock: the level clock (s). */
  start(dropClock, x, y, z) {
    this.on = true; this.n = 0; this.t = 0; this.k = 0; this.every = 2;
    this.drop = Number.isFinite(dropClock) ? Math.max(0, dropClock) : 0;
    this._put(0, x, y, z, 0);
  }
  /** One physics step of dt seconds that ended at (x, y, z). mirror: steering reversed during it. */
  step(dt, x, y, z, mirror) {
    if (!this.on) return;
    this.t += dt;
    if (++this.k < this.every) return;
    this.k = 0;
    this._put(this.t, x, y, z, mirror ? MIRROR : 0);
  }
  /** A step of dt seconds that ended in a jump: where the player was before it, and where after (same moment). */
  jump(dt, x0, y0, z0, x1, y1, z1, mirror) {
    if (!this.on) return;
    this.t += dt;
    const m = mirror ? MIRROR : 0;
    this._put(this.t, x0, y0, z0, m);
    this._put(this.t, x1, y1, z1, BREAK | m);
    this.k = 0;
  }
  cancel() { this.on = false; this.n = 0; }
  /** The step of dt seconds that ended in the splash: the encoded fall (Uint8Array), or null when nothing was recorded. */
  finish(dt, x, y, z, mirror) {
    if (!this.on) return null;
    this.t += dt;
    this._put(this.t, x, y, z, mirror ? MIRROR : 0);
    this.on = false;
    if (this.n < 2) return null;
    const keep = simplify(this.T, this.X, this.Y, this.Z, this.F, this.n);
    return encode(this.T, this.X, this.Y, this.Z, this.F, this.n, this.drop, keep);
  }
  _put(t, x, y, z, f) {
    if (this.n >= this.cap) this._thin();
    const i = this.n++;
    this.T[i] = t; this.X[i] = x; this.Y[i] = y; this.Z[i] = z; this.F[i] = f;
  }
  // keep every other point, and every jump and the point before it
  _thin() {
    const { T, X, Y, Z, F } = this;
    let w = 1;
    for (let r = 1; r < this.n; r++) {
      const keep = (r & 1) === 0 || (F[r] & BREAK) || (r + 1 < this.n && (F[r + 1] & BREAK));
      if (!keep) { if (r + 1 < this.n) F[r + 1] |= F[r] & MIRROR; continue; }
      T[w] = T[r]; X[w] = X[r]; Y[w] = Y[r]; Z[w] = Z[r]; F[w] = F[r]; w++;
    }
    this.n = w; this.every *= 2;
  }
}

/**
 * Which points to keep (Uint8Array of 0/1): Douglas-Peucker in time. A point may go when the straight line between its
 * neighbours, read at the same moment, is within tolH sideways and tolV vertically of it. Jumps, and the points where
 * steering flips, are always kept.
 */
export function simplify(T, X, Y, Z, F, n, tolH = TOL_H, tolV = TOL_V) {
  const keep = new Uint8Array(n);
  keep[0] = 1; keep[n - 1] = 1;
  for (let i = 1; i < n; i++) {
    if (F[i] & BREAK) { keep[i] = 1; keep[i - 1] = 1; }
    if ((F[i] & MIRROR) !== (F[i - 1] & MIRROR)) { keep[i] = 1; keep[i - 1] = 1; }
  }
  const stack = new Int32Array(2 * n + 4);
  let a = 0;
  for (let b = 1; b < n; b++) {
    if (!keep[b]) continue;
    if (!(F[b] & BREAK) && b - a > 1) {
      let sp = 0; stack[sp++] = a; stack[sp++] = b;
      while (sp) {
        const j = stack[--sp], i0 = stack[--sp];
        if (j - i0 < 2) continue;
        const dt = T[j] - T[i0];
        let worst = 1, wi = -1;
        for (let i = i0 + 1; i < j; i++) {
          const u = dt > 1e-9 ? (T[i] - T[i0]) / dt : (i - i0) / (j - i0);
          const ex = X[i0] + (X[j] - X[i0]) * u - X[i], ez = Z[i0] + (Z[j] - Z[i0]) * u - Z[i], ey = Y[i0] + (Y[j] - Y[i0]) * u - Y[i];
          const e = Math.max(Math.sqrt(ex * ex + ez * ez) / tolH, Math.abs(ey) / tolV);
          if (e > worst) { worst = e; wi = i; }
        }
        if (wi > 0) { keep[wi] = 1; stack[sp++] = i0; stack[sp++] = wi; stack[sp++] = wi; stack[sp++] = j; }
      }
    }
    a = b;
  }
  return keep;
}

// ------------------------------------------------------------------------------------------------ bytes
function putU(buf, o, v) { v = Math.max(0, Math.floor(v)); while (v >= 128) { buf[o++] = (v % 128) | 128; v = Math.floor(v / 128); } buf[o++] = v; return o; }
const zz = (v) => (v >= 0 ? v * 2 : -v * 2 - 1);
const unzz = (u) => (u % 2 ? -(u + 1) / 2 : u / 2);

/** The kept points (keep: Uint8Array, or every point) as the bytes of format version 1. */
export function encode(T, X, Y, Z, F, n, dropClock, keep = null) {
  let m = 0; for (let i = 0; i < n; i++) if (!keep || keep[i]) m++;
  const buf = new Uint8Array(32 + m * 22);
  let o = 0;
  buf[o++] = 0x44; buf[o++] = 0x54; buf[o++] = VERSION; buf[o++] = 0;
  o = putU(buf, o, m);
  o = putU(buf, o, Math.round(Math.max(0, dropClock) * 1000));
  let pt = 0, px = 0, py = 0, pz = 0, first = true, mir = 0, brk = 0;
  for (let i = 0; i < n; i++) {
    // flags of dropped points carry over to the next kept one
    if (i > 0) { brk |= F[i] & BREAK; mir |= F[i] & MIRROR; }
    if (keep && !keep[i]) continue;
    const qx = Math.round(X[i] * QX), qy = Math.round((Y[i] + YOFF) * QY), qz = Math.round(Z[i] * QX), qt = Math.round(T[i] * 1000);
    if (first) { o = putU(buf, o, qx); o = putU(buf, o, qy); o = putU(buf, o, qz); first = false; }
    else {
      o = putU(buf, o, Math.max(0, qt - pt) * 4 + (brk ? BREAK : 0) + (mir || (F[i] & MIRROR) ? MIRROR : 0));
      o = putU(buf, o, zz(qx - px)); o = putU(buf, o, zz(qy - py)); o = putU(buf, o, zz(qz - pz));
    }
    pt = Math.max(pt, qt); px = qx; py = qy; pz = qz; mir = 0; brk = 0;
  }
  return buf.slice(0, o);
}

/**
 * Bytes back into a trail, or null. Never throws. bounds (optional) { W, H, D }: every point must lie in the shaft
 * (with a little room for the pool and the walls).
 * A trail: { n, drop (s), dur (s), t, x, y, z (Float32Array), f (Uint8Array) }.
 */
export function decode(bytes, bounds = null) {
  try {
    if (!(bytes instanceof Uint8Array) || bytes.length < 12 || bytes.length > MAX_BYTES) return null;
    if (bytes[0] !== 0x44 || bytes[1] !== 0x54 || bytes[2] !== VERSION) return null;
    let o = 4;
    const getU = () => {
      let v = 0, mul = 1;
      for (let k = 0; k < 5; k++) {
        if (o >= bytes.length) throw 0;
        const b = bytes[o++];
        v += (b & 127) * mul;
        if (b < 128) return v;
        mul *= 128;
      }
      throw 0;
    };
    const n = getU();
    if (n < 2 || n > MAX_POINTS) return null;
    const drop = getU() / 1000;
    const t = new Float32Array(n), x = new Float32Array(n), y = new Float32Array(n), z = new Float32Array(n), f = new Uint8Array(n);
    let qt = 0, qx = getU(), qy = getU(), qz = getU();
    x[0] = qx / QX; y[0] = qy / QY - YOFF; z[0] = qz / QX;
    for (let i = 1; i < n; i++) {
      const h = getU();
      f[i] = h % 4; qt += Math.floor(h / 4);
      qx += unzz(getU()); qy += unzz(getU()); qz += unzz(getU());
      t[i] = qt / 1000; x[i] = qx / QX; y[i] = qy / QY - YOFF; z[i] = qz / QX;
    }
    if (o !== bytes.length) return null;
    const dur = t[n - 1];
    if (!(dur > 0) || dur > MAX_DUR || !Number.isFinite(drop)) return null;
    if (bounds) {
      const W = +bounds.W, H = +bounds.H, D = +bounds.D;
      if (!(W > 0 && H > 0 && D > 0)) return null;
      for (let i = 0; i < n; i++) if (!(x[i] >= -1 && x[i] <= W + 1 && z[i] >= -1 && z[i] <= D + 1 && y[i] >= -8 && y[i] <= H + 4)) return null;
    }
    return { n, drop, dur, t, x, y, z, f };
  } catch { return null; }
}

// ------------------------------------------------------------------------------------------------ base64
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64I = new Int16Array(128).fill(-1); for (let i = 0; i < 64; i++) B64I[B64.charCodeAt(i)] = i;
export function toB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = i + 1 < bytes.length ? bytes[i + 1] : 0, c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    s += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)] + (i + 1 < bytes.length ? B64[((b & 15) << 2) | (c >> 6)] : '=') + (i + 2 < bytes.length ? B64[c & 63] : '=');
  }
  return s;
}
/** null for anything that is not plain base64 of a sensible length. */
export function fromB64(s) {
  if (typeof s !== 'string' || !s.length || s.length > MAX_B64 || s.length % 4) return null;
  const pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0, len = (s.length / 4) * 3 - pad, out = new Uint8Array(len);
  let o = 0;
  for (let i = 0; i < s.length; i += 4) {
    let v = 0;
    for (let k = 0; k < 4; k++) {
      const c = s.charCodeAt(i + k);
      const d = c === 61 && i + k >= s.length - pad ? 0 : c < 128 ? B64I[c] : -1;
      if (d < 0) return null;
      v = v * 64 + d;
    }
    if (o < len) out[o++] = (v >> 16) & 255;
    if (o < len) out[o++] = (v >> 8) & 255;
    if (o < len) out[o++] = v & 255;
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ which stage
/**
 * What identifies the generated shaft beyond its id and seed: a hash of its size, every voxel, the safe path, the warps
 * and the movers. A recipe or generator change gives another key, so an old trail is never drawn through new walls.
 */
export function layoutKey(level) {
  let h = 0x811c9dc5;
  const mix = (v) => { h ^= v & 0xffffffff; h = Math.imul(h, 0x01000193) >>> 0; };
  if (!level) return '';
  mix(level.W | 0); mix(level.H | 0); mix(level.D | 0);
  const vx = level.voxels;
  if (vx && vx.length) {
    for (let i = 0; i + 3 < vx.length; i += 4) mix(vx[i] | (vx[i + 1] << 8) | (vx[i + 2] << 16) | (vx[i + 3] << 24));
    for (let i = vx.length & ~3; i < vx.length; i++) mix(vx[i]);
  }
  const sp = level.safePath;
  if (sp) for (let i = 0; i < sp.length; i++) mix(Math.round(sp[i] * 16));
  for (const w of Array.isArray(level.warps) ? level.warps : []) for (const v of [w.y, ...(w.from || []), ...(w.to || [])]) mix(Math.round(+v * 16));
  for (const m of Array.isArray(level.movers) ? level.movers : []) for (const v of [m.period, m.phase, m.speed, ...(m.a || []), ...(m.b || []), ...(m.c || [])]) mix(Math.round((+v || 0) * 1000));
  return h.toString(16).padStart(8, '0');
}

// ------------------------------------------------------------------------------------------------ packets
export function makePacket({ level, seed, layout, timeMs, bytes }) {
  return { v: VERSION, lv: String(level), seed: seed | 0, lay: String(layout), ms: Math.round(+timeMs || 0), d: toB64(bytes) };
}
/**
 * A received packet, checked against the stage being played (want: { lv, seed, lay, W, H, D }). Returns { trail, ms } or
 * null: wrong type, size, count, a number that is not finite, a point outside the shaft, another stage. Never throws.
 */
export function readPacket(data, want) {
  try {
    if (!data || typeof data !== 'object' || Array.isArray(data) || !want) return null;
    if (data.v !== VERSION || typeof data.lv !== 'string' || data.lv.length > 80 || typeof data.lay !== 'string' || data.lay.length > 16) return null;
    if (typeof data.seed !== 'number' || !Number.isInteger(data.seed) || typeof data.ms !== 'number' || !Number.isFinite(data.ms) || data.ms < 0 || data.ms > MAX_DUR * 1000 * 4) return null;
    if (data.lv !== want.lv || data.seed !== (want.seed | 0) || data.lay !== want.lay) return null;
    const bytes = fromB64(data.d);
    if (!bytes) return null;
    const trail = decode(bytes, want);
    return trail ? { trail, ms: data.ms } : null;
  } catch { return null; }
}

// ------------------------------------------------------------------------------------------------ reading a trail
/** Position on the trail at time tau (s since its drop) into out [x, y, z]; hint: a segment index to start from. Returns the index. */
export function sampleAt(tr, tau, out, hint = 0) {
  const t = tr.t, n = tr.n;
  let i = Math.max(0, Math.min(n - 2, hint | 0));
  if (tau <= 0) { out[0] = tr.x[0]; out[1] = tr.y[0]; out[2] = tr.z[0]; return 0; }
  if (tau >= t[n - 1]) { out[0] = tr.x[n - 1]; out[1] = tr.y[n - 1]; out[2] = tr.z[n - 1]; return n - 2; }
  while (i > 0 && t[i] > tau) i--;
  while (i < n - 2 && t[i + 1] < tau) i++;
  // at a jump both points share a moment: the later one wins
  while (i < n - 2 && t[i + 1] <= tau && (tr.f[i + 2] & BREAK) && t[i + 2] <= tau) i++;
  const span = t[i + 1] - t[i], u = span > 1e-6 ? (tau - t[i]) / span : 1;
  out[0] = tr.x[i] + (tr.x[i + 1] - tr.x[i]) * u; out[1] = tr.y[i] + (tr.y[i + 1] - tr.y[i]) * u; out[2] = tr.z[i] + (tr.z[i + 1] - tr.z[i]) * u;
  return i;
}
/** The moment (s since its drop) the trail passed height y; hint as above. Falls only go down, so this is one search. */
export function timeAtY(tr, yy, hint = 0) {
  const y = tr.y, n = tr.n;
  if (yy >= y[0]) return 0;
  if (yy <= y[n - 1]) return tr.t[n - 1];
  let i = Math.max(0, Math.min(n - 2, hint | 0));
  while (i > 0 && y[i] < yy) i--;
  while (i < n - 2 && y[i + 1] > yy) i++;
  timeAtY.i = i;
  if (tr.f[i + 1] & BREAK) return tr.t[i + 1];       // inside a jump: the moment of it
  const dy = y[i] - y[i + 1], u = dy > 1e-6 ? (y[i] - yy) / dy : 1;
  return tr.t[i] + (tr.t[i + 1] - tr.t[i]) * Math.max(0, Math.min(1, u));
}
timeAtY.i = 0;

// ------------------------------------------------------------------------------------------------ moving hazards
/**
 * Movers and pulsing hazards run on the level clock, so a line that was clear at the friend's drop can be shut at yours.
 * Built once per trail: the stretches of the line that pass near something moving. blocked(dropClock) then says which
 * of them would be shut for a player who follows the line at the friend's own pace from a drop at dropClock.
 * MOV is src/movers.js (passed in so this file stays free of imports).
 */
export class TrailHazards {
  constructor(tr, level, MOV, margin = 0.15) {
    this.tr = tr; this.MOV = MOV; this.margin = margin; this.passes = []; this._p = [0, 0, 0]; this._b = [];
    const hx = 0.3 + margin, hy = 0.9 + margin, step = 1 / 30;
    const near = (yLo, yHi, dist) => {
      const out = []; let a = -1, hint = 0;
      for (let tau = 0; tau <= tr.dur + 1e-6; tau += step) {
        hint = sampleAt(tr, tau, this._p, hint);
        const [x, y, z] = this._p, hit = y + hy > yLo && y - hy < yHi && dist(x, z) < hx + 0.6;
        if (hit && a < 0) a = Math.max(0, tau - step);
        if (!hit && a >= 0) { out.push([a, tau]); a = -1; }
      }
      if (a >= 0) out.push([a, tr.dur]);
      return out;
    };
    for (const m of Array.isArray(level.movers) ? level.movers : []) {
      if (!m || (m.kind !== 'rotor' && m.kind !== 'slider')) continue;
      let r; try { r = MOV.moverReach(m); } catch { continue; }
      for (const [a, b] of near(r.y0, r.y1, (x, z) => r.minDist(x, z))) this.passes.push({ m, a, b });
    }
    for (const f of Array.isArray(level.fx) ? level.fx : []) {
      if (!f || !(f.period > 0)) continue;
      const bx = MOV.fxHazardBox(f); if (!bx) continue;
      const dist = (x, z) => Math.hypot(x < bx[0] ? bx[0] - x : x > bx[3] ? x - bx[3] : 0, z < bx[2] ? bx[2] - z : z > bx[5] ? z - bx[5] : 0);
      for (const [a, b] of near(bx[1], bx[4], dist)) this.passes.push({ fx: f, box: bx, a, b });
    }
    this.passes.sort((p, q) => p.a - q.a);
  }
  /** Is the player box at p hit at clock t by pass P? */
  _hit(P, p, t) {
    const e = 0.3 + this.margin, ey = 0.9 + this.margin, x0 = p[0] - e, x1 = p[0] + e, y0 = p[1] - ey, y1 = p[1] + ey, z0 = p[2] - e, z1 = p[2] + e;
    if (P.fx) { const b = P.box; return this.MOV.fxActive(P.fx, t) && x1 > b[0] && x0 < b[3] && y1 > b[1] && y0 < b[4] && z1 > b[2] && z0 < b[5]; }
    const B = this._b; B.length = 0; this.MOV.moverBoxes(P.m, t, B);
    return this.MOV.aabbHitsBoxes(B, x0, y0, z0, x1, y1, z1);
  }
  /**
   * Shut stretches of the line, as [tau0, tau1, tau0, tau1, ...] into out (cleared first), for a drop at dropClock,
   * from tau `from` on. Returns the number of stretches.
   */
  blocked(dropClock, out, from = 0) {
    out.length = 0;
    const step = 1 / 60;
    let hint = 0;
    for (const P of this.passes) {
      if (P.b < from) continue;
      let a = -1, last = 0;
      for (let tau = Math.max(P.a, from); tau <= P.b + 1e-6; tau += step) {
        hint = sampleAt(this.tr, tau, this._p, hint);
        if (this._hit(P, this._p, dropClock + tau)) { if (a < 0) a = tau; last = tau; }
        else if (a >= 0 && tau - last > step * 1.5) { out.push(a, last + step); a = -1; }
      }
      if (a >= 0) out.push(a, last + step);
    }
    return out.length / 2;
  }
  /** Would a drop at dropClock meet anything shut (from tau `from` on)? Stops at the first hit. */
  shut(dropClock, from = 0) {
    const step = 1 / 60;
    let hint = 0;
    for (const P of this.passes) {
      if (P.b < from) continue;
      for (let tau = Math.max(P.a, from); tau <= P.b + 1e-6; tau += step) {
        hint = sampleAt(this.tr, tau, this._p, hint);
        if (this._hit(P, this._p, dropClock + tau)) return true;
      }
    }
    return false;
  }
  /** Clear for every drop in [dropClock, dropClock + slack] (tested every 0.05 s). */
  clear(dropClock, slack = 0, from = 0) {
    for (let d = 0; d <= slack + 1e-6; d += 0.05) if (this.shut(dropClock + d, from)) return false;
    return true;
  }
  /**
   * Seconds from dropClock to the first moment from which every drop for `slack` seconds is clear (0: now), looking up to
   * `within` seconds ahead in steps of 0.05 (fast pistons can shut a gap for less than 0.1 s); null when there is none.
   */
  nextClear(dropClock, slack = 0.8, within = 8) {
    if (!this.passes.length) return 0;
    const need = Math.round(slack / 0.05) + 1;
    let run = 0;
    for (let k = 0; k * 0.05 <= within + slack + 1e-6; k++) {
      run = this.shut(dropClock + k * 0.05) ? 0 : run + 1;
      if (run >= need) return +((k - need + 1) * 0.05).toFixed(2);
    }
    return null;
  }
}

// ------------------------------------------------------------------------------------------------ your own best (solo)
// localStorage 'headfirst.trails': { v: 1, list: [{ lv, seed, lay, ms, d, at }] }, newest first, at most STORE_MAX
// (about 3 KB each). One entry per stage layout: only a faster landing replaces it.
export const STORE_KEY = 'headfirst.trails', STORE_MAX = 24;
function readStore(ls) {
  try { const o = JSON.parse(ls.getItem(STORE_KEY)); return o && o.v === 1 && Array.isArray(o.list) ? o.list.filter((e) => e && typeof e === 'object') : []; } catch { return []; }
}
/** Keeps pkt (a makePacket result) when it is the first or the fastest landing of that stage layout. Returns true if kept. */
export function storeBest(pkt, ls = globalThis.localStorage) {
  if (!ls || !pkt) return false;
  try {
    const list = readStore(ls), i = list.findIndex((e) => e.lv === pkt.lv && e.seed === pkt.seed && e.lay === pkt.lay);
    if (i >= 0 && list[i].ms <= pkt.ms) return false;
    if (i >= 0) list.splice(i, 1);
    list.unshift({ ...pkt, at: Date.now() });
    while (list.length > STORE_MAX) list.pop();
    ls.setItem(STORE_KEY, JSON.stringify({ v: 1, list }));
    return true;
  } catch { return false; }
}
/** The stored packet of this stage layout, or null. */
export function loadBest(want, ls = globalThis.localStorage) {
  if (!ls || !want) return null;
  const e = readStore(ls).find((q) => q.lv === want.lv && q.seed === (want.seed | 0) && q.lay === want.lay);
  return e || null;
}
