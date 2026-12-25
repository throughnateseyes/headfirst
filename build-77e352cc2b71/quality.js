// Detail level (docs/DEPTH.md section 36). One object every visual module reads; the engine may lower it while
// playing when frames run slow. Never changes gameplay, collisions or what a player can see of an obstacle.
//   high  desktops and fast tablets      mid  phones, integrated graphics      low  anything that still struggles
// A module that can switch without rebuilding listens on Q.onChange; everything else picks the tier up when the next
// level is built. The engine calls onChange only while nobody is falling.
const ORDER = ['low', 'mid', 'high'];
export const PRESETS = {
  //       wall relief grid (quads per block, near / far), parallax steps, rounded blocks, particles share, floor grid (quads per block), max device pixels
  low: { wallNear: 1, wallFar: 0.5, parallax: 0, round: false, particles: 0.35, floorGrid: 2, maxDpr: 1 },
  mid: { wallNear: 2, wallFar: 1, parallax: 4, round: true, particles: 0.6, floorGrid: 3, maxDpr: 1.5 },
  high: { wallNear: 4, wallFar: 2, parallax: 8, round: true, particles: 1, floorGrid: 5, maxDpr: 2 },
};
export const Q = { tier: 'high', ...PRESETS.high, onChange: new Set() };
export function setQuality(tier) {
  if (!PRESETS[tier] || tier === Q.tier) return;
  Object.assign(Q, PRESETS[tier], { tier });
  for (const f of Q.onChange) { try { f(Q); } catch (e) { console.error(e); } }
}
export const lowerQuality = () => setQuality(ORDER[Math.max(0, ORDER.indexOf(Q.tier) - 1)]);
const asked = () => { const q = new URLSearchParams(location.search).get('quality'); return PRESETS[q] ? q : null; };

/** What the graphics card calls itself, or '' when the browser hides it. */
export function gpuName(gl) {
  try {
    const e = gl.getExtension('WEBGL_debug_renderer_info');
    return String(gl.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
  } catch { return ''; }
}
/**
 * First guess from the hardware, before any frame has been timed: { start, top }, the tier to begin on and the best one
 * to ever try. Phones begin on low unless the chip is known to be strong. Wrong guesses are the Governor's job.
 */
export function guessTier({ gpu = '', touch = false, cores = 4, memory = 8, shortSide = 1080 } = {}) {
  const g = gpu.toLowerCase(), has = (re) => re.test(g);
  const at = (start, top = start) => ({ start, top });
  if (has(/swiftshader|llvmpipe|softpipe|software|basic render/)) return at('low');
  if (touch) {
    if (has(/mali-(4\d\d|t\d)|mali-g(31|51|52)\b|adreno[^\d]*([2-5]\d\d|61\d)\b|powervr|videocore|tegra/)) return at('low');
    // Apple hides which chip it is, but every iPhone that still gets updates belongs here
    const strong = has(/apple|adreno[^\d]*(6[5-9]|7[2-9]|8\d)\d|immortalis|mali-g(7[789]|7\d\d|9\d\d)|xclipse|nvidia|geforce|radeon/);
    if (strong && shortSide >= 700 && cores >= 8) return at('mid', 'high');      // a good tablet
    return strong ? at('mid') : at('low', 'mid');
  }
  if (has(/\brtx|radeon (rx|pro)|quadro|gtx (9[678]|1\d)|\barc\b|apple m\d/)) return at('high');
  if (has(/intel|geforce (gt |mx|\d{3}m?\b)|radeon(\(tm\))? (graphics|vega|r\d|hd|\d{3}m)|mali|adreno/)) return at('mid');
  return cores <= 4 || memory <= 4 ? at('mid') : at('high');
}

const STORE = 'headfirst.quality', SLOW = 0.022, WINDOW = 1, SKIP = 0.5;
const ROOM = 17, CRAWL = 0.036;       // ms a trial frame may cost; a frame this long (s) is one a player feels
const load = () => { try { return JSON.parse(localStorage.getItem(STORE)) || null; } catch { return null; } };
/** The tier this device settled on last time ('' when unknown), readable before there is a WebGL context. */
export const rememberedTier = () => asked() || (load() || {}).tier || '';

/**
 * Keeps frames on time. One ladder of steps, best first, each a tier and a pixel ratio. Frames averaging over 22 ms for
 * a second go one step down: the pixel ratio at once (invisible next to a tier change), the tier only while nobody is falling.
 * A device that crawls (most frames over 36 ms) goes two steps after 0.7 s. One long frame among good ones is ignored.
 * On a first visit the warm-up times a real frame behind the loading screen (probe), so a weak phone has found its step
 * before anything is shown, and the stage it plays is built for that tier from the start.
 * Back up one step only when a level loads, after a whole stage without trouble; every failed attempt doubles the number
 * of good stages asked for, so it never swings to and fro. A climb is tried out on one frame behind the loading screen. `?quality=` fixes the tier and switches all of this off.
 */
export class Governor {
  /** apply(pixelRatio) sets the drawing size. */
  constructor({ gl, touch = false, apply }) {
    this.apply = apply; this.touch = touch; this.coarse = touch;
    this.gpu = gpuName(gl);
    this.fixed = asked();
    const hunch = this.fixed ? { start: this.fixed, top: this.fixed } : guessTier({ gpu: this.gpu, touch, cores: navigator.hardwareConcurrency || 4, memory: navigator.deviceMemory || 8, shortSide: Math.min(screen.width, screen.height) });
    const guess = this.top = hunch.top;
    this.at = 0; this.need = 1; this.good = 0; this.tried = false; this.stuck = false;
    this.sum = this.n = this.busy = this.slow = this.late = this.skip = 0; this.known = false; this.before = 0; this.origin = 0; this.trouble = false;
    const s = load();
    if (!this.fixed && s && s.gpu === this.gpu && s.top === guess && s.at >= 0) { this.known = true; this.at = s.at | 0; this.need = Math.min(16, s.need | 0 || 1); }
    else this.at = Math.max(0, this.steps().findIndex((x) => x[0] === hunch.start));
    this.at = Math.min(this.at, this.steps().length - 1);
    setQuality(this.steps()[this.at][0]);
  }
  // [tier, pixel ratio] best first. Phones keep section 25: 1.5 at most, then 1.
  steps() {
    const dpr = window.devicePixelRatio || 1;
    if (this._steps && this._stepsFor === dpr + '|' + this.touch) return this._steps;
    const out = [], cap = (t) => Math.min(dpr, PRESETS[t].maxDpr, this.touch ? 1.5 : 2);
    const add = (t, pr) => { const l = out[out.length - 1]; if (!l || l[0] !== t || pr < l[1] - 0.05) out.push([t, l ? Math.min(pr, l[1]) : pr]); };
    if (this.fixed) { out.push([this.fixed, cap(this.fixed)]); }
    else for (const t of [...ORDER].reverse().slice(2 - ORDER.indexOf(this.top))) {
      add(t, cap(t));
      add(t, this.touch && t !== 'low' ? Math.min(1, cap(t)) : cap(t) * (t === 'low' ? 0.75 : 0.8));
    }
    if (!this.fixed) out.push(['low', Math.min(0.5, out[out.length - 1][1])]);      // coarse, but it moves
    this._stepsFor = dpr + '|' + this.touch; this._steps = out;
    this.at = Math.min(this.at, out.length - 1);
    return out;
  }
  ratio() { return this.steps()[this.at][1]; }
  setTouch(on) { this.touch = on; this.apply(this.ratio()); }
  save() { if (this.fixed) return; try { localStorage.setItem(STORE, JSON.stringify({ gpu: this.gpu, top: this.top, at: this.at, need: this.need, tier: this.steps()[this.at][0] })); } catch { /* private window */ } }

  /** Wants one frame timed: a device never seen before, or a step up that is being tried. */
  get unknown() { return !this.fixed && (!this.known || this.tried); }
  /** What one real frame costs here (ms, finished by the graphics card), measured out of sight. Only ever steps down. */
  probe(ms) {
    if (!this.unknown || !(ms > 0)) return;
    const s = this.steps(), was = this.at; this.known = true;
    while (ms > ROOM && this.at < s.length - 1) {
      const a = s[this.at], b = s[++this.at];
      ms *= (b[1] / a[1]) ** 2 * (b[0] !== a[0] ? 0.6 : 1);
    }
    if (this.tried && this.at > was) { this.need = Math.min(16, this.need * 2); this.tried = false; }
    setQuality(s[this.at][0]); this.apply(this.ratio()); this.save(); this.pause();
  }

  /** A level is about to be built: the one moment to climb, and to change tier freely. */
  level() {
    if (!this.fixed) {
      if (this.played && !this.trouble && this.at > 0 && ++this.good >= this.need) { this.at--; this.good = 0; this.tried = true; this.save(); }
      else if (this.played && !this.trouble) this.tried = false;
    }
    this.played = false; this.trouble = false; this.stuck = false; this.before = 0; this.gains = 0;
    this.pause();
    setQuality(this.steps()[this.at][0]);
    this.apply(this.ratio());
  }
  /** Not a moment to judge by (paused, hidden, just started). */
  pause() { this.sum = this.n = this.busy = this.slow = this.late = 0; this.skip = SKIP; }
  /** Every frame: dt in seconds since the last one, `work` ms spent in it on the main thread, `falling` true in danger. */
  frame(dt, work, falling) {
    if (this.fixed) return;
    if (!falling && Q.tier !== this.steps()[this.at][0]) setQuality(this.steps()[this.at][0]);
    if (this.skip > 0) { this.skip -= dt; return; }
    this.sum += dt; this.n++; this.busy += work; if (dt > CRAWL) this.slow++; if (dt > 0.02) this.late++;
    const crawl = this.sum > 0.7 && this.n >= 8 && this.slow > this.n * 0.75;      // most of them, so one hitch does not count
    if (this.sum < WINDOW && !crawl) return;
    const mean = this.late > this.n * 0.4 ? this.sum / this.n : 0, busy = this.busy / this.n;
    this.sum = this.n = this.busy = this.slow = this.late = 0; this.played = true;
    if (mean <= SLOW) { this.before = 0; this.gains = 0; return; }
    this.trouble = true;
    if (this.stuck) return;
    // two steps that changed nothing while the main thread is idle: the display itself runs slowly (a phone saving
    // power draws at 30), so the picture may as well be good
    // (30 frames a second, that is: anything slower than 36 ms a frame is never the display)
    if (this.before && mean > this.before * 0.9 && mean < CRAWL) {
      if (++this.gains >= 2 && busy < 12) { this.at = this.origin; this.stuck = true; this.trouble = false; this.apply(this.ratio()); this.save(); return; }
    } else if (!this.before) this.origin = this.at;
    this.before = mean;
    if (this.at >= this.steps().length - 1) return;
    this.at = Math.min(this.at + (crawl ? 2 : 1), this.steps().length - 1); this.good = 0;
    if (this.tried) { this.need = Math.min(16, this.need * 2); this.tried = false; }
    this.skip = 0.5;
    this.apply(this.ratio()); this.save();
  }
}
