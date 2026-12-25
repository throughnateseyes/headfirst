// HEADFIRST reaction sounds (docs/DEPTH.md section 38): soft synthesised notes, hums and whooshes for src/fx-react.js.
// No three.js and no game state: every voice is (ctx, out, t, g, p) -> seconds it lasts, so a test can render them in an
// OfflineAudioContext. ctx an AudioContext, out the node to play into, t when to start, g loudness 0..1, p a pitch or a
// choice. All of them are quiet (peaks well under the music) and round: sines and triangles, filtered noise, slow edges.

const NOISE = new WeakMap();
function noiseBuf(ctx) {
  let b = NOISE.get(ctx);
  if (!b) {
    b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = b.getChannelData(0); let s = 12345, last = 0;
    for (let i = 0; i < d.length; i++) { s = (s * 1103515245 + 12345) >>> 0; const w = (s / 4294967296) * 2 - 1; last = (last + 0.04 * w) / 1.04; d[i] = w * 0.5 + last * 2.5; }
    NOISE.set(ctx, b);
  }
  return b;
}
// one partial: attack a, exponential fall to silence over d
function tone(ctx, out, t, type, f, vol, a, d, to = 0) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t); if (to) o.frequency.exponentialRampToValueAtTime(to, t + a + d);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(vol, 0.0002), t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  o.connect(g).connect(out); o.start(t); o.stop(t + a + d + 0.05);
  return o;
}
function hiss(ctx, out, t, type, f, q, vol, a, d, to = 0) {
  const s = ctx.createBufferSource(), fl = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = noiseBuf(ctx); s.loop = true; fl.type = type; fl.frequency.setValueAtTime(f, t); fl.Q.value = q;
  if (to) fl.frequency.exponentialRampToValueAtTime(to, t + a + d);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(vol, 0.0002), t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  s.connect(fl).connect(g).connect(out); s.start(t, Math.random() * 0.5); s.stop(t + a + d + 0.05);
}
const PENTA = [0, 2, 4, 7, 9];
export const note = (step, base = 523.25) => base * Math.pow(2, (Math.floor(step / 5) * 12 + PENTA[((step % 5) + 5) % 5]) / 12);
export const semi = (n, base = 523.25) => base * Math.pow(2, n / 12);

export const VOICES = {
  // a soft rising bubble (a school bursting)
  bloop(ctx, out, t, g = 1, p = 1) { tone(ctx, out, t, 'sine', 300 * p, 0.05 * g, 0.012, 0.2, 560 * p); tone(ctx, out, t + 0.08, 'sine', 420 * p, 0.03 * g, 0.012, 0.16, 760 * p); return 0.4; },
  // wings: a few soft bursts of breathy noise (birds and bats)
  flutter(ctx, out, t, g = 1, p = 1) { for (let i = 0; i < 5; i++) hiss(ctx, out, t + i * 0.045 + (i & 1) * 0.01, 'bandpass', 1900 * p + i * 90, 1.4, 0.065 * g * (1 - i * 0.12), 0.006, 0.035); return 0.3; },
  // glass: a bell-like partial set, high
  chime(ctx, out, t, g = 1, p = 1568) { [[1, 1, 1.5], [2.76, 0.32, 0.7], [5.4, 0.12, 0.35]].forEach(([m, v, d]) => tone(ctx, out, t, 'sine', p * m, 0.03 * g * v, 0.004, d)); return 1.6; },
  // a drake calls once: low, rough and short, with a breath under it
  call(ctx, out, t, g = 1, p = 1) {
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(380, t); f.frequency.linearRampToValueAtTime(900, t + 0.35); f.frequency.linearRampToValueAtTime(320, t + 1.2); f.Q.value = 3; f.connect(out);
    const o = tone(ctx, f, t, 'sawtooth', 150 * p, 0.05 * g, 0.18, 1.0, 92 * p); tone(ctx, f, t + 0.02, 'triangle', 226 * p, 0.025 * g, 0.2, 0.9, 140 * p);
    const l = ctx.createOscillator(), lg = ctx.createGain(); l.frequency.value = 7; lg.gain.value = 5 * p; l.connect(lg).connect(o.frequency); l.start(t); l.stop(t + 1.3);
    hiss(ctx, out, t, 'bandpass', 520, 0.8, 0.03 * g, 0.12, 0.8, 300); return 1.4;
  },
  // a low bell hum: hum note, prime, tierce, quint and nominal, long and soft
  hum(ctx, out, t, g = 1, p = 110) { [[1, 0.55, 3.6], [2, 0.3, 2.6], [2.4, 0.16, 2.0], [3, 0.1, 1.6], [4.2, 0.06, 1.1]].forEach(([m, v, d]) => tone(ctx, out, t, 'sine', p * m, 0.045 * g * v, 0.02, d)); return 3.7; },
  // air rushing past something close
  whoosh(ctx, out, t, g = 1) { hiss(ctx, out, t, 'bandpass', 520, 1.1, 0.075 * g, 0.05, 0.28, 1500); return 0.4; },
  // far thunder: a low roll that swells and dies
  thunder(ctx, out, t, g = 1) { hiss(ctx, out, t, 'lowpass', 150, 0.7, 0.1 * g, 0.35, 2.2, 70); hiss(ctx, out, t + 0.1, 'lowpass', 420, 0.5, 0.025 * g, 0.05, 0.6, 200); return 2.7; },
  // one colour band: a plucked note with its octave
  note(ctx, out, t, g = 1, p = 523.25) { tone(ctx, out, t, 'triangle', p, 0.045 * g, 0.008, 0.55); tone(ctx, out, t, 'sine', p * 2, 0.012 * g, 0.008, 0.3); return 0.7; },
  // landings, one per world (p: 0..1.2, how hard)
  land_reef(ctx, out, t, g = 1) { [0, 2, 4, 7].forEach((s, i) => VOICES.bloop(ctx, out, t + 0.12 + i * 0.09, g * 0.8, note(s, 1) * 1.2)); tone(ctx, out, t, 'sine', 98, 0.05 * g, 0.08, 1.4); return 1.6; },
  land_ice(ctx, out, t, g = 1) { [9, 7, 4, 2, 0].forEach((s, i) => VOICES.chime(ctx, out, t + 0.1 + i * 0.075, g * (1 - i * 0.1), note(s, 1046.5))); return 2.1; },
  land_mine(ctx, out, t, g = 1) { tone(ctx, out, t, 'sine', 55, 0.08 * g, 0.03, 1.3); tone(ctx, out, t + 0.05, 'sine', 82.4, 0.04 * g, 0.05, 1.0); hiss(ctx, out, t, 'lowpass', 300, 0.7, 0.05 * g, 0.01, 0.5); return 1.4; },
  land_cathedral(ctx, out, t, g = 1) { VOICES.hum(ctx, out, t + 0.05, g * 1.2, 82.4); return 3.8; },
  land_sky(ctx, out, t, g = 1) { [0, 4, 7, 12].forEach((s, i) => tone(ctx, out, t + 0.06 + i * 0.03, 'sine', semi(s, 392), 0.022 * g, 0.12, 1.5)); VOICES.whoosh(ctx, out, t, g * 0.7); return 1.8; },
  land_storm(ctx, out, t, g = 1) { VOICES.thunder(ctx, out, t + 0.2, g * 0.7); [0, 3, 7].forEach((s, i) => tone(ctx, out, t + 0.05 + i * 0.03, 'sine', semi(s, 330), 0.018 * g, 0.12, 1.4)); return 2.9; },
  land_rainbow(ctx, out, t, g = 1) { [0, 1, 2, 3, 4, 5, 6, 7].forEach((s, i) => VOICES.note(ctx, out, t + 0.08 + i * 0.055, g * 0.8, note(s))); return 1.2; },
};

/** Plays voices into the game's audio (sfx.master) through one quiet bus, never more than a few at once. */
export class ReactSound {
  constructor(sfx) { this.sfx = sfx; this.live = 0; this.bus = null; }
  play(name, g = 1, p, delay = 0) {
    const s = this.sfx, c = s && s.ctx;
    if (!c || !s.master || c.state !== 'running' || this.live >= 6 || !VOICES[name]) return false;
    try {
      if (!this.bus || this.bus.context !== c) {
        this.bus = c.createGain(); this.bus.gain.value = 0.9;
        const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 7000; this.bus.connect(lp).connect(s.master);
      }
      const dur = VOICES[name](c, this.bus, c.currentTime + 0.01 + delay, Math.min(1.2, g), p);
      this.live++; setTimeout(() => { this.live = Math.max(0, this.live - 1); }, (dur + delay) * 1000 + 60);
      return true;
    } catch { return false; }
  }
}
