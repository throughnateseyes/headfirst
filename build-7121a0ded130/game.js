// HEADFIRST engine: rendering, physics, effects, remote avatars, audio.
//
// Round flow (game.mode):
//   'idle'    menus / level preview (orbiting camera, no physics)
//   'deck'    standing on the start deck at the top of the shaft (FPS walk: mouse yaw+pitch, WASD, Space jump).
//             Walk/jump into the hatch to drop. In a gated (multiplayer) start the hatch is closed until startAt.
//   'playing' falling. Same first-person look as walking: the mouse turns the view freely and W/A/S/D move
//             relative to it (W = where you look = up on screen when looking down). The heading carries over
//             from the deck unchanged; only the pitch tips down once at the drop.
//   'landed'  after the splashdown: FPS walk/swim at the bottom, exit tunnel in the wall farthest from the pool.
// Events: load, countdown(n), go (gate opened), drop (timer started), death({deaths,manual}),
//         finish({timeMs,deaths,fallMs}), exit, zone(string|null), lock(bool), frame(dt), restartRequest({handled,mode}),
//         trail({ bytes, drop, fallMs, timeMs }) after every landing: the fall as recorded (src/trail.js, DEPTH.md 39).
import * as THREE from 'three';
import { shapeBoxes } from './shapes.js';
import { LevelFx, glowFog } from './fx.js';
import { WATER, HATCH, POOL_DEPTH, WATER_SURF, TUN_D, clamp, hexToVec3, safeColor, glowTexture, TUN_H, TUN_HALF } from './build-util.js';
import { buildVoxels } from './build-voxels.js';
import { buildWalls } from './build-walls.js';
import { buildFloorAndPool } from './build-floor.js';
import { prepareBake } from './fx-floor.js';
import { accentColor, themedMat, buildDeck, buildExit } from './build-deck.js';
import { Veils } from './fx-veil.js';
import * as MOV from './movers.js';
import { ModelLayer } from './engine-models.js';
import { rotatedSize } from './models.js';
import { TimedFx } from './fx-timed.js';
import { WindFx } from './fx-wind.js';
import { Air } from './fx-air.js';
import { Life } from './fx-life.js';
import { React } from './fx-react.js';
import { Xmas, hasXmas } from './fx-xmas.js';
import { Eyes } from './fx-eyes.js';
import { buildCharacter, skinById, DEFAULT_SKIN } from './characters.js';
import { Ragdolls } from './fx-ragdoll.js';
import { TouchControls } from './touch.js';
import { MechFx } from './fx-mech.js';
import { Governor, rememberedTier } from './quality.js';
import { updateDepthLight } from './depth-glsl.js';
import { Warmup } from './warmup.js';
import { picture, startPreload } from './preload.js';
import { FogCull } from './fog-cull.js';
import { drawLabel } from './brand.js';   // brand hook
import { TrailRecorder, timeAtY, sampleAt } from './trail.js';
import { TrailFx } from './fx-trail.js';
const FALL = MOV.FALL_SPEEDS || { brake: 26, base: 42, dive: 60, rate: 60 };


const FLOOR_BAND = 9, MIRROR_WARN = 3, WIND_WARN = 0.8;       // section 34: a landing this low is the floor scene; seconds of warning
const BEAM_LOCKED = { x: 1.0, y: 0.12, z: 0.06 }, BEAM_OPEN = { x: 0.16, y: 0.95, z: 1.0 };   // section 34
export const PHYS = {
  gravity: 30, terminal: 42,
  spreadTerminal: 26, diveTerminal: 60, diveGravity: 48,
  // falling steering: identical on every level
  hMax: 10, diveHMax: 10,
  hAccel: 68,                 // 0 -> 10 b/s in ~0.15 s
  hDecel: 84,                 // 10 -> 0 b/s in ~0.12 s
  // walking (deck + landed)
  walk: 5.6, walkAccel: 60, airAccel: 30, jump: 8.6, swim: 2.6, swimAccel: 18,
  hx: 0.3, hy: 0.9, eye: 0.7,
  step: 1 / 240,
};

const FLOAT_Y = 0.75;         // player centre height when floating (eye ~1.45, water surface 0.88)
// A phone held upright would see a 37 degree slit of the shaft: there the view is opened until it spans at least SIDE_FOV
// across (docs/DEPTH.md section 40). Wide screens keep 72 degrees.
const SIDE_FOV = 54, WIDE_FOV = 72, TALL_MAX = 106;
const fovFor = (aspect) => clamp(2 * Math.atan(Math.tan(SIDE_FOV * Math.PI / 360) / Math.max(0.3, aspect)) * 180 / Math.PI, WIDE_FOV, TALL_MAX - 8);
const NEAR_GAP = 0.9, NEAR_WAIT = 0.35;   // a close call (section 40): a block passes within this many blocks of you; seconds between two
const FALL_PITCH = -1.42;     // the view tips down to this when you drop; the mouse stays free

// face order: +x -x +y -y +z -z

const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));


class Emitter {
  constructor() { this._h = {}; }
  on(e, cb) { (this._h[e] ||= []).push(cb); return () => this.off(e, cb); }
  off(e, cb) { const a = this._h[e]; if (a) { const i = a.indexOf(cb); if (i >= 0) a.splice(i, 1); } }
  emit(e, d) { const a = this._h[e]; if (a) for (const cb of a.slice()) { try { cb(d); } catch (err) { console.error(err); } } }
}

// ---------------------------------------------------------------- audio
const MASTER = 0.55, MUSIC = 0.32;   // effects and music with the slider at the top
// iPhones ignore the volume set on an audio element and always play it at full: there the music goes through the mixer
const FIXED_VOLUME = (() => { try { const a = new Audio(); a.volume = 0.5; return a.volume !== 0.5; } catch { return false; } })();
class Sfx {
  constructor() { this.ctx = null; this.level = 1; this._musicVol = 1; }
  // the player's volume, 0..1 as the slider stands; squared, because ears hear it that way
  setVolume(v) {
    v = clamp(+v || 0, 0, 1);
    this.level = v * v;
    if (this.ctx) this.master.gain.setTargetAtTime(MASTER * this.level, this.ctx.currentTime, 0.02);
    this._tuneMusic();
  }
  _tuneMusic() {
    const a = this._music;
    if (!a) return;
    const v = MUSIC * this._musicVol * this.level;
    if (FIXED_VOLUME && this.ctx && !a._gain) {
      try { a._gain = this.ctx.createGain(); this.ctx.createMediaElementSource(a).connect(a._gain).connect(this.ctx.destination); } catch (e) { console.warn('[headfirst] music keeps its own volume', e); }
    }
    if (a._gain) a._gain.gain.value = v; else a.volume = v;
    a.muted = v === 0;
  }
  init() {
    if (this.ctx) { if (this.ctx.state !== 'running' && this.ctx.state !== 'closed') this.ctx.resume().catch(() => {}); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      this.ctx = ctx;
      this.master = ctx.createGain(); this.master.gain.value = MASTER * this.level; this.master.connect(ctx.destination);
      const len = ctx.sampleRate * 2;
      const brown = ctx.createBuffer(1, len, ctx.sampleRate);
      const white = ctx.createBuffer(1, len, ctx.sampleRate);
      const bd = brown.getChannelData(0), wd = white.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1; wd[i] = w;
        last = (last + 0.02 * w) / 1.02; bd[i] = last * 3.5;
      }
      this.white = white;
      const src = ctx.createBufferSource(); src.buffer = brown; src.loop = true;
      this.windFilter = ctx.createBiquadFilter(); this.windFilter.type = 'bandpass';
      this.windFilter.frequency.value = 400; this.windFilter.Q.value = 0.6;
      this.windGain = ctx.createGain(); this.windGain.gain.value = 0;
      src.connect(this.windFilter).connect(this.windGain).connect(this.master);
      src.start();
      // ceiling rumble (DEPTH.md section 32): a deep looped growl, silent until the ceiling closes in
      const rs = ctx.createBufferSource(); rs.buffer = brown; rs.loop = true; rs.playbackRate.value = 0.6;
      this.rumbleF = ctx.createBiquadFilter(); this.rumbleF.type = 'lowpass'; this.rumbleF.frequency.value = 90;
      this.rumbleG = ctx.createGain(); this.rumbleG.gain.value = 0;
      rs.connect(this.rumbleF).connect(this.rumbleG).connect(this.master);
      rs.start();
      this._probeSplat();
      this._tuneMusic();
    } catch (e) { console.warn('[headfirst] audio disabled', e); this.ctx = null; }
  }
  // speed 0..60: louder and higher with speed; gust 0..1 (wind zone): a lower, swelling howl
  wind(speed, gust = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, k = clamp(speed / 60, 0, 1), mu = this.muffle || 0;
    const sw = gust ? 1 + gust * (0.45 + 0.35 * Math.sin(t * 4.7) * Math.sin(t * 1.3)) : 1;
    this.windGain.gain.setTargetAtTime(k * k * 1.1 * (1 - 0.35 * mu) * sw, t, 0.08);
    this.windFilter.frequency.setTargetAtTime((220 + k * k * 1900) * (1 - 0.7 * mu) * (1 - 0.3 * gust), t, 0.08);
    this.windFilter.Q.setTargetAtTime(0.6 + gust * 1.6, t, 0.1);
  }
  tone(freq, dur = 0.15, type = 'square', vol = 0.15, to = null, delay = 0) {
    if (!this.ctx) return;
    try {
      const c = this.ctx, t = c.currentTime + delay;
      const o = c.createOscillator(), g = c.createGain();
      o.type = type; o.frequency.setValueAtTime(freq, t);
      if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(this.master); o.start(t); o.stop(t + dur + 0.05);
    } catch { /* ignore */ }
  }
  noise(dur = 0.3, vol = 0.3, freq = 1200, type = 'lowpass', delay = 0) {
    if (!this.ctx || !this.white) return;
    try {
      const c = this.ctx, t = c.currentTime + delay;
      const s = c.createBufferSource(); s.buffer = this.white;
      const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq;
      const g = c.createGain();
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      s.connect(f).connect(g).connect(this.master); s.start(t); s.stop(t + dur + 0.05);
    } catch { /* ignore */ }
  }
  count(n) { this.tone(n > 0 ? 520 : 1040, n > 0 ? 0.12 : 0.35, 'square', 0.12); }
  // death: assets/library/sfx/splat.mp3, or until it has loaded a synthesised wet splat: a low thud, a muffled slap, a
  // squelch, droplets
  death() {
    const c = this.ctx;
    if (!c) return;
    if (this.splatBuf) {
      try { const s = c.createBufferSource(), g = c.createGain(); s.buffer = this.splatBuf; g.gain.value = 0.9; s.connect(g).connect(this.master); s.start(); return; } catch { /* fall through */ }
    }
    this.tone(150, 0.2, 'sine', 0.38, 38);
    this.noise(0.2, 0.5, 850, 'lowpass');
    this.noise(0.13, 0.32, 1500, 'bandpass', 0.015);
    [0.07, 0.12, 0.19, 0.27].forEach((d, i) => this.noise(0.035, 0.13 - i * 0.02, 2400 + i * 450, 'bandpass', d));
  }
  _probeSplat() {
    if (this._splatProbe || !this.ctx) return;
    this._splatProbe = true;
    // asked for by name: the library index that used to be searched for it weighs 370 KB
    fetch('assets/library/sfx/splat.mp3', { priority: 'low' }).then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((b) => (b ? this.ctx.decodeAudioData(b) : null))
      .then((buf) => { if (buf) this.splatBuf = buf; })
      .catch(() => {});
  }
  splash() {
    this.noise(0.8, 0.45, 1800); this.noise(0.4, 0.25, 500, 'lowpass', 0.05);
    [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.18, 'triangle', 0.12, null, 0.1 + i * 0.08));
  }
  near(n = 1) { this.noise(0.16, 0.2, 1500 + Math.min(n, 8) * 130, 'bandpass'); this.tone(520 * Math.pow(1.0595, Math.min(n, 12)), 0.09, 'triangle', 0.05); }   // a close call: air rushing past, a little higher each time
  blip() { this.tone(880, 0.08, 'triangle', 0.1); }
  jump() { this.tone(300, 0.09, 'triangle', 0.06, 420); }
  hatch() { this.noise(0.5, 0.2, 400); this.tone(180, 0.4, 'sawtooth', 0.08, 90); }
  whoosh() { this.noise(0.5, 0.18, 900, 'bandpass'); }
  // round 6: key pickup (a rising chime, higher for each key), the lid opening, a warp, the ceiling rumble (k 0..1)
  pickup(n = 1, need = 1) {
    const b = 660 * Math.pow(1.122, n - 1);
    this.tone(b, 0.12, 'triangle', 0.16); this.tone(b * 1.5, 0.16, 'triangle', 0.13, null, 0.07); this.tone(b * 2, 0.3, 'sine', 0.1, null, 0.14);
    if (n >= need) this.lidOpen(0.32);
  }
  lidOpen(d = 0) { [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.5, 'triangle', 0.09, null, d + i * 0.06)); this.noise(0.4, 0.12, 2500, 'highpass', d); }
  warp() { this.tone(180, 0.35, 'sine', 0.2, 1400); this.noise(0.35, 0.22, 1800, 'bandpass'); this.tone(1200, 0.25, 'triangle', 0.07, 300, 0.12); }
  rumble(k) {
    if (!this.ctx || !this.rumbleG) return;
    const t = this.ctx.currentTime, kk = clamp(k, 0, 1);
    this.rumbleG.gain.setTargetAtTime(kk * kk * 1.6, t, 0.1);
    this.rumbleF.frequency.setTargetAtTime(70 + kk * 110, t, 0.1);
  }
  // darkness levels: the shaft lights up for a moment (lightning / flare)
  flare() {
    this.noise(0.12, 0.22, 3200, 'highpass');
    this.noise(1.1, 0.32, 260, 'lowpass', 0.04);
    this.tone(70, 0.7, 'sawtooth', 0.05, 38, 0.03);
  }
  exit() { [392, 523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.22, 'sine', 0.1, f * 1.5, i * 0.06)); }
  // Generated per-level music loop (assets/levels/<id>/music.mp3). Missing file = silence.
  // rate, vol (theme.musicRate, theme.musicVolume): a remix can slow a borrowed track down, pitch and all, or let it sit further away
  music(url, rate = 1, vol = 1) {
    const tune = (a) => { a.preservesPitch = a.webkitPreservesPitch = false; a.playbackRate = a.defaultPlaybackRate = clamp(+rate || 1, 0.5, 1.5); this._musicVol = clamp(Number.isFinite(+vol) ? +vol : 1, 0, 1.5); this._tuneMusic(); };
    if (this._musicUrl === url && this._music) { tune(this._music); this._music.play().catch(() => {}); return; }
    this.stopMusic();
    if (!url) return;
    try {
      const a = new Audio(url);
      a.loop = true;
      a.addEventListener('error', () => { if (this._music === a) this._music = null; });
      this._music = a; this._musicUrl = url; tune(a);
      a.play().catch(() => {});
    } catch { /* ignore */ }
  }
  stopMusic() {
    if (this._music) { try { this._music.pause(); if (this._music._gain) this._music._gain.disconnect(); } catch { /* ignore */ } }
    this._music = null; this._musicUrl = null;
  }
}



// ------------------------------------------------------------- avatars
function makeNameTag(name, color) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  drawLabel(c, name, color);   // brand hook
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true, fog: false }));
  s.scale.set(2.4, 0.6, 1); s.renderOrder = 999;
  return s;
}
let _glowTex = null;
function makeAvatar(colorHex, name, skinId = DEFAULT_SKIN) {
  const g = new THREE.Group();
  const body = new THREE.Group();          // pose group: rotation.x 0 = belly-down skydiver, PI/2 = standing
  g.add(body);
  const col = safeColor(colorHex, '#ff3b6b');
  // the chosen skin (DEPTH.md section 17); built standing, laid belly-down inside the pose group (fog: false)
  const ch = buildCharacter(skinId);
  ch.rotation.x = -Math.PI / 2;
  body.add(ch);
  const P = ch.userData.parts;
  const armL = P.armL, armR = P.armR, legL = P.legL, legR = P.legR;
  const tag = makeNameTag(name || 'player', colorHex || '#ff3b6b');
  tag.position.set(0, 1.0, 0); g.add(tag);
  // colour beacon: glow halo + streak trail above a falling diver (trail hidden when standing)
  _glowTex ||= glowTexture();
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: _glowTex, color: col, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  glow.scale.set(3, 3, 1); g.add(glow);
  const trail = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.32, 1, 10, 1, true).translate(0, 0.5, 0),
    new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide }));
  trail.position.set(0, 0.2, 0); g.add(trail);
  g.userData.limbs = [armL, armR, legL, legR];
  g.userData.skin = ch.userData.skin;
  g.userData.body = body; g.userData.tag = tag; g.userData.glow = glow; g.userData.trail = trail;
  return g;
}

// ================================================================ Game
export class Game extends Emitter {
  constructor(container, opts = {}) {
    super();
    this.opts = opts;
    this.parts = [];              // visual modules of the level (section 36): { update({ game, t, dt, camera }), dispose() }
    this.container = container || document.body;
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: rememberedTier() !== 'low', powerPreference: 'high-performance' });
    // reading a shader's error log makes the page wait for the driver: only where someone would read it
    r.debug.checkShaderErrors = /^(localhost|127\.|\[::1\])/.test(location.hostname) || /[?&]debug\b/.test(location.search);
    this.quality = new Governor({ gl: r.getContext(), touch: !!(window.matchMedia && matchMedia('(pointer: coarse)').matches), apply: (pr) => this._setPixelRatio(pr) });
    r.setPixelRatio(this.quality.ratio());
    r.outputColorSpace = THREE.SRGBColorSpace;
    this.canvas = r.domElement;
    this.canvas.tabIndex = 0;
    this.container.appendChild(this.canvas);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#0b1020');
    this.camera = new THREE.PerspectiveCamera(72, 1, 0.05, 900);
    this.camera.rotation.order = 'YXZ';
    this.baseFov = 72;
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x1a1a2a, 1.3);
    this.sun = new THREE.DirectionalLight(0xffffff, 1.0);
    this.sun.position.set(0.35, 1, 0.22);
    this.scene.add(this.hemi, this.sun, this.sun.target);

    this.levelGroup = new THREE.Group();
    this.remoteGroup = new THREE.Group();
    this.scene.add(this.levelGroup, this.remoteGroup);
    // these never move: left automatic, three.js would recompute every matrix in the level on every frame
    for (const o of [this.scene, this.levelGroup, this.remoteGroup]) o.matrixAutoUpdate = false;
    this.maxAniso = r.capabilities.getMaxAnisotropy ? r.capabilities.getMaxAnisotropy() : 1;

    this.level = null;
    this.mode = 'idle';           // idle | deck | playing | landed
    this.zone = null;             // deck | gate | fall | pool | floor | tunnel | null
    this.paused = false;
    this.autopilot = false;
    this.sens = 0.0022;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.yaw = 0; this.pitch = -0.3;      // walking view (deck / landed)
    this.camYaw = 0; this.camPitch = -0.3; this._camBlend = 0;
    this.deaths = 0; this.timeMs = 0;
    this.startAt = 0;
    this.gated = false; this.hatchOpen = false; this.timing = false;
    this._timerStarted = false; this._finished = false; this._exited = false;
    this.grounded = false; this.inWater = false;
    this.keys = new Set();
    this.remotes = new Map();
    this.shake = 0; this.acc = 0; this.t = 0; this.idleT = 0;
    this.deadUntil = 0;
    this._tiltT = 0; this._edgeTurn = 0; this.lookFallback = false; this._userLooked = false; this._landT = 0; this._walkPh = 0;
    this._gateOpenT = Infinity;
    this._clock = 0; this._stepCam = 0; this.lfx = null; this.lastDeath = null;
    // touch (DEPTH.md sections 23 to 25)
    // round 6 mechanics (DEPTH.md sections 28 to 32)
    this.ceilingY = null; this.keysHave = 0; this.keysNeed = 0; this._mirror = false; this._warpN = 0; this._ceilT = 0; this.mech = null;
    this.touch = false; // assist 0.5 with a squared fade (w = assist * (1 - stick^2)): measured, see the round 5 report; 0.35 linear barely helped
    this.touchAssist = 0.5; this.touchAssistCurve = 2; this.touchLookSens = 1; this._touchOverlay = true;
    this.touchIn = { f: 0, s: 0, mag: 0, brake: false, dive: false };
    this.skin = DEFAULT_SKIN; this.deathCamMs = 900; this._deathCam = null; this._rag = null;
    this._exitLabel = 'next stage >'; this._exitSign = null;
    this.fallSpeeds = { brake: FALL.brake, base: FALL.base, dive: FALL.dive, rate: FALL.rate };
    this.speedMode = 'base';
    this._wind = { x: 0, z: 0, k: 0, zone: null }; this._pushX = 0; this._pushZ = 0; this._zones = null; this._timed = null;
    this._shapes = null; this._hazMat = null;
    this._glowU = { near: { value: 30 }, far: { value: 160 } };
    this._vis = null; this._flare = 0;
    this.texReady = Promise.resolve();
    this.stats = { faces: 0, chunks: 0, buildMs: 0 };
    this.sfx = new Sfx();
    // DEPTH.md section 39: every fall is recorded (one set of buffers, no allocation per frame); only a landing keeps it
    this.trailRec = new TrailRecorder(); this.trailFx = null; this.autoTrail = null; this._dropClock = 0;

    // things that only appear later (a death, another player) exist from the start, unseen, so their shaders are ready
    this._later = new THREE.Group(); this._later.visible = false; this._later.matrixWorldAutoUpdate = false; this.scene.add(this._later);
    this.warmup = new Warmup(this, this._later);
    prepareBake(r); this._paint = [...r.info.programs];                              // the driver compiles the ground's paint passes while the first stage downloads
    this._hold = false; this._lost = false; this._loads = 0;
    this._bindInput();
    this.touchUi = new TouchControls(this);
    this._resize();
    window.addEventListener('resize', () => this._resize());
    this._bindContext();
    if (opts.preload !== false) startPreload(this);
    this.last = performance.now();
    r.setAnimationLoop(() => this._frame());
  }

  // ------------------------------------------------------------ input
  _bindInput() {
    const isField = (e) => e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
    window.addEventListener('keydown', (e) => {
      if (isField(e)) return;
      this._setTouch(false);
      this.sfx.init();
      this.keys.add(e.code);
      if (this.mode !== 'idle' && (e.code === 'Space' || e.code.startsWith('Arrow'))) e.preventDefault();
      if (e.code === 'KeyR' && !e.repeat) this.restart();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') this._setTouch(true); this.sfx.init(); }, true);
    // audio unlock on the first tap: mobile browsers only count the end of a touch as a user gesture
    const unlock = () => this.sfx.init();
    window.addEventListener('pointerup', unlock, true);
    window.addEventListener('touchend', unlock, true);
    // a real mouse (not the compatibility events a tap produces) switches touch mode off again
    window.addEventListener('pointermove', (e) => { if (this.touch && e.pointerType === 'mouse' && (e.movementX || e.movementY)) this._setTouch(false); }, true);
    document.addEventListener('mousemove', (e) => {
      if (this.touch) return;
      if (!this.locked) {
        // Mouse capture refused by the host (embedded previews): follow the uncaptured mouse over the game instead,
        // and keep turning while the cursor rests against the left/right edge so a full turn is still possible.
        if (!this.lookFallback || this.mode === 'idle' || this.paused || e.target !== this.canvas) { this._edgeTurn = 0; return; }
        const w = window.innerWidth, m = Math.max(24, w * 0.1), x = e.clientX;
        this._edgeTurn = x < m ? -(1 - x / m) : x > w - m ? 1 - (w - x) / m : 0;
      } else this._edgeTurn = 0;
      this._mouse((e.movementX || 0) * this.sens, (e.movementY || 0) * this.sens);
    });
    document.addEventListener('mouseleave', () => { this._edgeTurn = 0; });
    document.addEventListener('pointerlockchange', () => this.emit('lock', this.locked));
  }
  // One first-person look in every mode (deck, falling, landed): the mouse turns the view,
  // and W/A/S/D always move relative to that view.
  _mouse(dx, dy) {
    this.yaw -= dx;
    this.pitch = clamp(this.pitch - dy, -1.55, 1.5);
    if (dx || dy) this._userLooked = true;
  }
  get locked() { return document.pointerLockElement === this.canvas; }
  // ---- touch mode (section 23)
  _setTouch(on) {
    on = !!on;
    if (on === this.touch) return;
    this.touch = on;
    if (on) { this.unlockPointer(); this._edgeTurn = 0; this.keys.clear(); }
    else if (this.touchUi) this.touchUi.reset();
    this.quality.setTouch(on);
    this.emit('touchMode', on);
  }
  setTouchOverlay(visible) { this._touchOverlay = !!visible; }
  // sections 25 and 36: src/quality.js decides, from frame times
  _setPixelRatio(want) {
    if (Math.abs(this.renderer.getPixelRatio() - want) < 1e-3) return;
    this.renderer.setPixelRatio(want);          // keeps the size in page pixels, so nothing else moves
    this.emit('pixelRatio', want);
  }
  // ---- a lost graphics context (a driver reset, a phone short of memory): freeze, then build everything up again
  _bindContext() {
    const c = this.canvas;
    c.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this._lost = true; this.warmup.forget();
      this.emit('contextLost');
      clearTimeout(this._lostT);
      this._lostT = setTimeout(() => this._lostNote(true), 5000);
    });
    c.addEventListener('webglcontextrestored', async () => {
      clearTimeout(this._lostT);
      prepareBake(this.renderer, true); this._paint = [...this.renderer.info.programs];
      // what was drawn on the graphics card itself is gone; parts that did so offer restore()
      if (this.level) await this.warmup.warm(Promise.allSettled(this.parts.map((p) => p.restore && p.restore())));
      this._lost = false; this._lostNote(false);
      this.emit('contextRestored');
    });
  }
  _lostNote(on) {
    if (this._note) { this._note.remove(); this._note = null; }
    if (!on) return;
    const n = this._note = document.createElement('div'), b = document.createElement('button');
    n.setAttribute('role', 'alert');
    n.style.cssText = 'position:fixed;inset:0;z-index:9999;display:grid;place-content:center;justify-items:center;gap:16px;padding:24px;text-align:center;background:#0b0c0e;color:#fff;font:16px/1.5 system-ui,sans-serif';
    n.textContent = 'This device stopped drawing the game. Reload to carry on.';
    b.textContent = 'Reload'; b.style.cssText = 'font:inherit;padding:10px 22px;border:0;border-radius:8px;background:#fff;color:#0b0c0e;cursor:pointer'; b.onclick = () => location.reload();
    n.append(b); document.body.append(n);
  }
  _brakeHeld() { return this.keys.has('Space') || (this.touch && this.touchIn.brake); }
  _diveHeld() { return this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || (this.touch && this.touchIn.dive); }
  lockPointer() {
    if (this.touch) return;            // never in touch mode
    // only a refusal by the document itself switches to the fallback; a missed user gesture just retries on the next click
    const denied = (e) => { if (!e || e.name === 'WrongDocumentError' || e.name === 'NotSupportedError') this._useLookFallback(); };
    try {
      if (!this.canvas.requestPointerLock) return denied();
      const p = this.canvas.requestPointerLock();
      if (p && p.catch) p.catch(denied);
    } catch (e) { denied(e); }
  }
  _useLookFallback() {
    if (this.lookFallback || this.touch) return;
    this.lookFallback = true;
    this.canvas.style.cursor = 'crosshair';
    this.emit('lookFallback');
  }
  unlockPointer() { if (this.locked) document.exitPointerLock(); }

  _resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.baseFov = fovFor(w / h);
    this.camera.updateProjectionMatrix();
  }

  // Fade the view in (used after loading).
  fadeIn(ms = 700) {
    const s = this.canvas && this.canvas.style;
    if (!s) return;
    s.transition = 'none'; s.opacity = '0';
    void this.canvas.offsetWidth;
    s.transition = `opacity ${ms}ms ease-out`; s.opacity = '1';
  }

  // ------------------------------------------------------------ level
  // Loads a texture; the promise is collected into this.texReady (resolves true/false, never rejects).
  _loadTex(url, onOk) {
    if (!url || typeof url !== 'string') return Promise.resolve(false);
    // a texture of its own (repeat, filters), but one shared picture: one download, one decode, one upload
    // handed over once the paint passes are compiled: whoever paints with the picture right away (the ground's bake)
    // would otherwise freeze the page until the driver is done
    const p = picture(url).then(async (source) => {
      await this.warmup.ready(this._paint);
      const tex = new THREE.Texture(); tex.source = source; tex.needsUpdate = true;
      try { onOk(tex); } catch (e) { console.warn(e); }
      return true;
    }, () => { console.info('[headfirst] texture missing, using fallback:', url); return false; });
    if (this._texWait) this._texWait.push(p);
    return p;
  }
  _setupTex(tex, nearest = true) {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.MirroredRepeatWrapping;
    if (nearest) tex.magFilter = THREE.NearestFilter;
    tex.anisotropy = this.maxAniso;
    tex.needsUpdate = true;
    return tex;
  }

  _clearLevel() {
    const disposeMat = (m) => { if (!m) return; for (const k of ['map', 'normalMap']) if (m[k] && !m[k].userData.shared) m[k].dispose(); if (m.userData && m.userData.relief) m.userData.relief.value.dispose(); m.dispose(); };
    for (const p of this.parts) { try { p.dispose && p.dispose(); } catch (e) { console.error(e); } }
    this.parts.length = 0;
    this.levelGroup.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) Array.isArray(o.material) ? o.material.forEach(disposeMat) : disposeMat(o.material);
    });
    this.levelGroup.clear(); this.fogCull = null;
    this.fx = null;
    this.air = null; this.react = null; this._landDip = 0; this.trailFx = null;
    this.gate = null;
    this.exitFx = null;
    this.lfx = null;
    this.veils = null;
    if (this._rag) this._rag.clear();
    this._deathCam = null;
    this.models = null; this.timedFx = null; this.windFx = null; this.mech = null;
    if (this._floorU) { this._floorU.mask.value.dispose(); this._floorU = null; }
  }

  load(level) {
    const t0 = performance.now();
    this.quality.level();
    this._clearLevel();
    this.level = level;
    const th = level.theme || {};
    const sky = safeColor(th.sky, '#0b1020');
    this.scene.background = sky;
    const fogNear = Number.isFinite(th.fogNear) ? th.fogNear : 30;
    const fogFar = Number.isFinite(th.fogFar) ? th.fogFar : 160;
    const fogCol = safeColor(th.fog || th.sky, '#0b1020');
    this.scene.fog = new THREE.Fog(fogCol, fogNear, Math.max(fogNear + 10, fogFar));
    this._fogBase = { color: fogCol.clone(), near: fogNear, far: Math.max(fogNear + 10, fogFar) };
    const wc = hexToVec3(th.waterColor, '#3fa9ff');
    this._fogWater = new THREE.Color(wc.x * 0.22, wc.y * 0.3, wc.z * 0.38);
    this._underwater = false;
    this.camera.far = Math.max(200, fogFar + 100); this.camera.updateProjectionMatrix();
    this.hemi.color.copy(safeColor(th.ambient, '#8899bb'));
    this.hemi.groundColor.copy(sky).multiplyScalar(0.5);
    this.sun.color.copy(safeColor(th.sun, '#ffffff'));
    this.hemi.intensity = 1.3; this.sun.intensity = 1.0;
    this._glowU.near.value = fogNear; this._glowU.far.value = Math.max(fogNear + 10, fogFar);
    this._setupVisibility(level);
    this._shapes = level.shapes && level.voxels && level.shapes.length === level.voxels.length ? level.shapes : null;
    this._hazMat = null;
    (level.materials || []).forEach((m, i) => { if (m && m.hazard && i > 0 && i < 255) (this._hazMat ||= new Uint8Array(256))[i] = 1; });

    this._texWait = [];
    this._wallMats = [];
    this._planHatch(level);
    this._planExit(level);
    this._buildVoxels(level);
    this._buildWalls(level);
    this._buildFloorAndPool(level);
    this._buildDeck(level);
    this._buildExit(level);
    this._clock = 0;
    this.veils = Array.isArray(level.veils) && level.veils.length ? new Veils(level, this.levelGroup) : null;
    if (this.veils && !this.veils.list.length) this.veils = null;
    this._bgBase = this.scene.background.clone();
    this._inVeil = 0;
    this._zones = Array.isArray(level.zones) ? level.zones.filter((z) => z && z.kind === 'wind' && Array.isArray(z.push) && +z.y1 > +z.y0).map((z) => ({ ...z, y0: +z.y0, y1: +z.y1, push: [+z.push[0] || 0, +z.push[1] || 0] })) : null;
    if (this._zones && !this._zones.length) this._zones = null;
    this._timed = (Array.isArray(level.movers) ? level.movers : []).filter((m) => m && m.timed).map((m) => { const r = MOV.moverReach(m); return { m, y0: r.y0, y1: r.y1 }; });
    if (!this._timed.length) this._timed = null;
    this._apPlan = null; this._apNext = 0; this._pushX = this._pushZ = 0;
    this.timedFx = this._timed ? new TimedFx(level, this.levelGroup, this._timed, { core: level.core || (level.stats && level.stats.core) || 0.5 }) : null;
    this.windFx = this._zones ? new WindFx(level, this.levelGroup, this._zones, Math.max(90, this._fogBase.far)) : null;
    // voxel models (DEPTH.md section 11): static scenery merged per chunk + mover bodies
    this.models = null;
    const wantModels = (Array.isArray(level.models) && level.models.length) || (Array.isArray(level.movers) && level.movers.some((m) => m && m.model));
    if (wantModels) {
      try {
        const mlit = new THREE.MeshLambertMaterial({ vertexColors: true });
        const mglow = new THREE.MeshBasicMaterial({ vertexColors: true });
        if (this._vis && th.visibility && th.visibility.glow !== false) glowFog(mglow, this._glowU);
        this.models = new ModelLayer(this, level, { lit: mlit, glow: mglow });
      } catch (e) { console.warn('[headfirst] models disabled', e); this.models = null; }
    }
    this._loadMech(level);
    const mLights = this.models ? this.models.lights : [];
    const hasFx = (Array.isArray(level.movers) && level.movers.length) || (Array.isArray(level.fx) && level.fx.length) || mLights.length;
    this.lfx = hasFx ? new LevelFx(this, level, this._vis ? { near: this._glowU.near.value, far: this._glowU.far.value } : { near: fogNear, far: Math.max(fogNear + 10, fogFar) }, this._vis ? 4 : 5, { lights: mLights, skipBody: this.models ? this.models.modelMovers : null }) : null;
    this.parts.push(this.air = new Air(this, level));   // air hook: speed lines, splash, particles, light (after hatch, pool, veils, lights)
    this.parts.push(this.life = new Life(this, level));   // creatures (after the air, whose light and distances they share, and the models they fly around)
    if (level.eyes && level.eyes.length) this.parts.push(new Eyes(this, level));   // watcher eyes follow you (drawing only)
    if (hasXmas(level)) this.parts.push(new Xmas(this, level));   // chimney smoke, sleigh bells, the tree on the green
    this.parts.push(this.react = new React(this, level));   // the world answering a fall and a landing (after the air, the creatures and the lights it reads)
    this.parts.push(this.trailFx = new TrailFx(this, level));   // a friend's line through the shaft, hidden until one is chosen (DEPTH.md 39)
    this.trailRec.cancel(); this.autoTrail = null;
    const pictures = Promise.allSettled(this._texWait);
    this._texWait = null;

    this.deaths = 0; this.timeMs = 0;
    this.paused = false;
    this.gated = false; this.hatchOpen = false; this.timing = false;
    this._timerStarted = false; this._finished = false; this._exited = false;
    this._gateOpenT = Infinity;
    this._toDeck(true);
    for (const rm of this.remotes.values()) rm.snap = true;
    this._warmLater();
    this.levelGroup.updateMatrixWorld(true);
    this.fogCull = new FogCull(level, this.levelGroup, this._glowU.far);
    // see-through surfaces that write no depth: one pass. In two, three.js looks the shader up again twice a frame
    this.levelGroup.traverse((o) => { const m = o.material; if (m && m.transparent && m.side === THREE.DoubleSide && !m.depthWrite) m.forceSinglePass = true; });
    this.stats.buildMs = Math.round(performance.now() - t0);
    // nothing is drawn until every shader, texture and mesh is ready (src/warmup.js). texReady resolves then; a round
    // started earlier (a very slow line) draws at once and the rest is finished on the way.
    const load = ++this._loads;
    this._hold = true;
    this.texReady = this.warmup.warm(pictures).then(() => { if (load === this._loads) this._hold = false; return true; });
    this.emit('load', level);
  }

  // The death cam's ragdoll and another player's avatar, built once and kept (three.js drops a shader with its last user).
  _warmLater() {
    if (this._later.children.length) return;
    new Ragdolls(this._later, () => false).spawn(this.skin, new THREE.Vector3(), {});
    this._later.add(makeAvatar('#ff3b6b', 'player', this.skin));
  }

  // Darkness (theme.visibility): you only see `range` blocks; glowing things stay visible further; optional
  // flare pulses light the whole shaft for a moment on a rhythm (level clock, so every racer sees the same).
  _setupVisibility(level) {
    const v = (level.theme || {}).visibility;
    this._vis = null;
    if (!v || !(+v.range > 0)) return;
    const f = this.scene.fog, range = clamp(+v.range, 6, 200);
    // a very dark tint of the theme fog, whatever its brightness (sky levels have pale fog)
    const mx = Math.max(f.color.r, f.color.g, f.color.b, 1e-3);
    const dark = f.color.clone().multiplyScalar(Math.min(0.3, 0.012 / mx));   // linear space
    const V = this._vis = {
      range, every: +v.pulseEvery > 0 ? +v.pulseEvery : 0, len: +v.pulseLen > 0 ? +v.pulseLen : 0.35, glow: v.glow !== false,
      dark, open: f.color.clone().lerp(new THREE.Color('#c8d4ff'), 0.25).multiplyScalar(1.3),
      near: Math.max(1, range * 0.45), far: range * 1.15, openNear: Math.max(f.near, 40), openFar: Math.max(f.far, 160), idx: -1, e: -1,
    };
    f.color.copy(dark); f.near = V.near; f.far = V.far;
    this.scene.background = dark.clone();
    this._fogBase = { color: dark.clone(), near: V.near, far: V.far };
    this.hemi.intensity = 0.45; this.sun.intensity = 0.3;
    if (V.glow) { this._glowU.near.value = range * 0.9; this._glowU.far.value = range * 3.5; }
    else { this._glowU.near.value = V.near; this._glowU.far.value = V.far; }
    // a lamp carried just below the eye: obstacles light up as they come into range
    const lamp = V.lamp = new THREE.PointLight(0xfff0dc, 22, range * 1.1, 1.2);
    this.levelGroup.add(lamp);
  }
  _updateVisibility() {
    const V = this._vis;
    if (!V) return;
    const cp = this.camera.position;
    V.lamp.position.set(cp.x, cp.y - (this.mode === 'playing' ? 2.5 : 0.6), cp.z);
    if (this._underwater) return;
    const t = this.levelTime();
    let e = 0;
    if (V.every > 0) {
      const idx = Math.floor(t / V.every), u = t - idx * V.every;
      if (u < V.len + 0.6) {
        // double strike: sharp rise, a dip, then a slow fade past the nominal length
        const a = Math.min(1, u / 0.035);
        const dip = u > 0.08 && u < 0.13 ? 0.45 : 1;
        const fade = u < V.len ? 1 : Math.max(0, 1 - (u - V.len) / 0.6);
        e = a * dip * fade * fade;
      }
      if (idx !== V.idx) {
        if (V.idx >= 0 && u < 0.2 && this.mode !== 'idle' && !this.paused) this.sfx.flare();
        V.idx = idx;
      }
    }
    if (Math.abs(e - V.e) < 1e-4 && e === 0) return;
    V.e = e;
    const f = this.scene.fog;
    f.near = V.near + (V.openNear - V.near) * e;
    f.far = V.far + (V.openFar - V.far) * e;
    f.color.copy(V.dark).lerp(V.open, e);
    this.scene.background.copy(f.color);
    this.hemi.intensity = 0.45 + 1.4 * e; this.sun.intensity = 0.3 + 0.95 * e;
    for (const m of this._wallMats) m.color.copy(m.userData.baseColor).multiplyScalar(0.3 + 0.7 * e);
    this._fogBase.near = f.near; this._fogBase.far = f.far; this._fogBase.color.copy(f.color);
  }

  // Veils (DEPTH.md section 9): inside a band the sight shrinks toward 40 - 34 * density blocks, eased over the
  // band's first and last 3 blocks. Applied on top of the base fog (theme or darkness); underwater fog wins.
  _updateVeils(t) {
    const VL = this.veils;
    if (!VL) return;
    const f = this.scene.fog, b = this._fogBase;
    VL.uni.t.value = t;
    const { k, v } = VL.at(this.camera.position.y);
    if (!this._underwater && f && b) {
      f.near = b.near; f.far = b.far; f.color.copy(b.color);
      const bg = this.scene.background;
      if (bg && bg.isColor) bg.copy(this._vis ? b.color : this._bgBase);
      if (k > 0) {
        const sight = v.sight;
        // in the dark a veil is as dark as everything else (lit up by flares)
        const vc = this._tmpC || (this._tmpC = new THREE.Color());
        vc.copy(v.color);
        if (this._vis) vc.multiplyScalar(0.08 + 0.92 * Math.max(0, this._vis.e));
        f.far = b.far + (Math.min(b.far, sight) - b.far) * k;
        f.near = b.near + (Math.min(b.near, sight * 0.08) - b.near) * k;
        f.color.lerp(vc, k);
        if (bg && bg.isColor) bg.lerp(vc, k);
      }
    }
    VL.uni.fogCol.value.copy(f.color); VL.uni.fogNear.value = f.near; VL.uni.fogFar.value = f.far;
    // sound: wind muffled inside, a soft whoosh on the way in
    this.sfx.muffle = k;
    if (k > 0 && this._inVeil === 0 && this.mode === 'playing' && !this.paused) this.sfx.noise(0.45, 0.2, 520, 'lowpass');
    this._inVeil = k;
  }

  // hatch: integer-aligned HATCH x HATCH opening in the deck, centred over level.spawn
  _planHatch(L) {
    const sp = L.spawn || { x: L.W / 2, z: L.D / 2 };
    const x0 = clamp(Math.round(sp.x) - HATCH / 2, 1, Math.max(1, L.W - HATCH - 1));
    const z0 = clamp(Math.round(sp.z) - HATCH / 2, 1, Math.max(1, L.D - HATCH - 1));
    this.hatch = { x0, z0, x1: x0 + HATCH, z1: z0 + HATCH, cx: x0 + HATCH / 2, cz: z0 + HATCH / 2 };
    // deck stand spot: the side of the hatch with the most room
    let best = null, bs = -1e9;
    for (const [dx, dz] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) {
      const x = this.hatch.cx + dx * (HATCH / 2 + 3), z = this.hatch.cz + dz * (HATCH / 2 + 3);
      const room = Math.min(x, L.W - x, z, L.D - z);
      if (room > bs + 0.01) { bs = room; best = [dx, dz]; }
    }
    this.hatch.dir = best;
  }
  _deckSpot(dist) {
    const L = this.level, h = this.hatch, [dx, dz] = h.dir;
    return {
      x: clamp(h.cx + dx * (HATCH / 2 + dist), 1, L.W - 1),
      z: clamp(h.cz + dz * (HATCH / 2 + dist), 1, L.D - 1),
      yaw: Math.atan2(dx, dz),   // forward (-sin yaw, -cos yaw) points at the hatch
    };
  }

  // exit tunnel: arched door at floor level in the shaft wall farthest from the pool
  _planExit(L) {
    const { W, D } = L;
    const w = L.water || { x0: (W >> 1) - 1, z0: (D >> 1) - 1, x1: W >> 1, z1: D >> 1 };
    const pcx = w.x0 + 1, pcz = w.z0 + 1;
    const cand = [
      { axis: 'x', sign: -1, dist: pcx, c: Math.round(D / 2) },
      { axis: 'x', sign: 1, dist: W - pcx, c: Math.round(D / 2) },
      { axis: 'z', sign: -1, dist: pcz, c: Math.round(W / 2) },
      { axis: 'z', sign: 1, dist: D - pcz, c: Math.round(W / 2) },
    ];
    cand.sort((a, b) => b.dist - a.dist);
    const LE = L.exit;
    const E = LE && (LE.axis === 'x' || LE.axis === 'z') && (LE.sign === 1 || LE.sign === -1) && Number.isFinite(+LE.c)
      ? { axis: LE.axis, sign: LE.sign, c: +LE.c } : { ...cand[0] };
    const span = E.axis === 'x' ? D : W;
    E.c = clamp(E.c, TUN_HALF + 1, span - TUN_HALF - 1);
    E.key = (E.sign > 0 ? '+' : '-') + E.axis;
    E.toWorld = (u, v) => (E.axis === 'x' ? [E.sign > 0 ? W + u : -u, v] : [v, E.sign > 0 ? D + u : -u]);
    E.depth = (x, z) => (E.axis === 'x' ? (E.sign > 0 ? x - W : -x) : (E.sign > 0 ? z - D : -z));
    E.across = (x, z) => (E.axis === 'x' ? z : x);
    E.ry = E.key === '+x' ? -Math.PI / 2 : E.key === '-x' ? Math.PI / 2 : E.key === '+z' ? Math.PI : 0;
    const [dxw, dzw] = E.toWorld(0, E.c);
    E.door = { x: dxw, z: dzw };
    this.exit = E;
  }

  _buildVoxels(level) { return buildVoxels.call(this, level); }

  _buildWalls(level) { return buildWalls.call(this, level); }

  _buildFloorAndPool(level) { return buildFloorAndPool.call(this, level); }

  _accentColor(level) { return accentColor.call(this, level); }
  _themedMat(level, kind, color) { return themedMat.call(this, level, kind, color); }

  // start deck at the top of the shaft: slab (layer H-1, top surface y = H) with the hatch cut out
  _buildDeck(level) { return buildDeck.call(this, level); }

  _buildExit(level) { return buildExit.call(this, level); }

  // ------------------------------------------------------------ flow
  _toDeck(initial) {
    const L = this.level; if (!L) return;
    this._deathCam = null;
    const s = this._deckSpot(initial ? 3 : 1.5);
    this.pos.set(s.x, L.H + PHYS.hy + 1e-4, s.z);
    this.vel.set(0, 0, 0);
    this.acc = 0;
    this.mode = 'deck';
    this.grounded = true; this.inWater = false;
    this._settle = null; this._apTunnel = false;
    this.yaw = s.yaw; this.pitch = initial ? -0.3 : -0.45;
    this.camYaw = this.yaw; this.camPitch = this.pitch; this._camBlend = 0;
    this._tiltT = 0;
    this._userLooked = false;
    this._stepCam = 0;
    this._hop = false;
    this.trailRec.cancel();
    this._resetMech();
  }
  // ---- section 40: less waiting between falls
  /** On the deck: walk to the hole and hop in (a tap on a phone). Any steering of your own takes over. */
  hopIn() {
    if (!this.level || this.mode !== 'deck' || !this.hatchOpen || this.paused || this._hop) return false;
    this._hop = true;
    return true;
  }
  /** From the deck straight into the fall, over the middle of the hole: after a splat, and when one stage runs into the next. */
  dropIn() {
    if (!this.level || this.mode !== 'deck' || !this.hatchOpen) return false;
    this.pos.set(this.hatch.cx, this.level.H + PHYS.hy - 0.31, this.hatch.cz);
    this.vel.set(0, 0, 0);
    this.pitch = this.camPitch = FALL_PITCH;
    this._beginFall();
    this._updateZone();
    return true;
  }
  /** Skip what is left of the death cam (a tap, or R). */
  skipDeath() { if (this._deathCam && this._deathCam.t > 0.2) this._endDeathCam(); }

  startRound(startAt = Date.now() + 3000, opts = {}) {
    if (!this.level) return;
    this.gated = !!(opts && opts.gated);
    this.startAt = Number.isFinite(+startAt) ? +startAt : Date.now();
    this.deaths = 0; this.timeMs = 0;
    this.timing = false; this._timerStarted = false; this._finished = false; this._exited = false;
    this._lastCount = null;
    this.paused = false; this._hold = false;
    this.quality.pause();
    this.hatchOpen = !this.gated;
    this._gateOpenT = this.gated ? Infinity : -1e9;
    this._clock = 0;
    this._toDeck(true);
    const th = this.level.theme || {};
    this.sfx.music(th.music || (th.textures && th.textures.music) || `assets/levels/${this.level.id}/music.mp3`, th.musicRate, th.musicVolume);
    if (this.gated) this._checkGate();
    this._updateZone();
  }
  setIdle() { this.mode = 'idle'; this.paused = false; this.idleT = 0; this.sfx.stopMusic(); this._updateZone(); }
  setPaused(p) { this.paused = !!p; }
  restart() {
    if (!this.level) return;
    if (this._deathCam) { this._endDeathCam(); return; }
    if (this.mode === 'playing') this._die(true);
    else if (this.mode === 'landed') {
      if (!this.gated) {
        // solo, already landed: a fresh attempt at the stage (the clock restarts when you drop again). Splats never reset it.
        this.deaths = 0; this.timeMs = 0; this.timing = false;
        this._timerStarted = false; this._finished = false;
      }
      this._exited = false;
      this._toDeck(false);
      this._updateZone();
      this.emit('restartRequest', { handled: true, mode: 'landed' });
    }
  }
  progress(y = this.pos.y) {
    const L = this.level; if (!L) return 0;
    return clamp(1 - (y - 1) / Math.max(1, L.H - 1), 0, 1);
  }
  getState() {
    return {
      x: +this.pos.x.toFixed(2), y: +this.pos.y.toFixed(2), z: +this.pos.z.toFixed(2),
      yaw: +this.camYaw.toFixed(2),
      alive: performance.now() > this.deadUntil,
      done: this._finished,
      mode: this.mode,
      skin: this.skin,
      dead: !!this._deathCam,
      wp: this._warpN,
    };
  }
  // ---- skins (DEPTH.md section 17)
  setSkin(id) { this.skin = skinById(id).id; return this.skin; }
  // ---- exit sign (section 19); survives load()
  setExitLabel(text) {
    this._exitLabel = typeof text === 'string' && text ? text : 'next stage >';
    if (this._exitSign) this._drawExitSign(this._exitSign);
  }
  _drawExitSign(sprite) {
    const c = sprite.userData.canvas;
    drawLabel(c, this._exitLabel);   // brand hook
    sprite.material.map.needsUpdate = true;
    sprite.scale.set(4.4, 4.4 * c.height / c.width, 1);
  }

  _startTimer(ms = 0) {
    if (this._timerStarted) return;
    this._timerStarted = true; this.timing = true;
    this.timeMs = Math.max(0, ms);
    this.emit('drop');
  }
  _checkGate() {
    if (!this.gated || this.hatchOpen || this.mode === 'idle' || !this.level) return;
    const rem = this.startAt - Date.now();
    const n = Math.ceil(rem / 1000);
    if (n !== this._lastCount && n > 0 && n <= 5) { this._lastCount = n; this.emit('countdown', n); this.sfx.count(n); }
    if (rem <= 0) {
      this.hatchOpen = true;
      this._gateOpenT = this.t;
      this.sfx.count(0); this.sfx.hatch();
      this.emit('go');
      this._startTimer(Math.min(5000, -rem));
    }
  }
  _beginFall() {
    this.mode = 'playing';
    this._hop = false; this.falls = (this.falls || 0) + 1;
    this.fallMs = 0;              // this fall alone (medals); timeMs is the whole stage, splats and all
    this.nearN = 0; this._nearWas = true; this._nearT = 0; this._nearY = this.pos.y;
    this._tiltT = 0.6;            // tip the view down once; the heading is kept, never snapped
    this._camBlend = 0;
    this.grounded = false;
    this.sfx.whoosh();
    if (!this._timerStarted) this._startTimer(0);
    this._dropClock = this.levelTime();
    this.trailRec.start(this._dropClock, this.pos.x, this.pos.y, this.pos.z);
  }

  _die(manual = false, cause = null) {
    if (this.mode !== 'playing' || this._deathCam) return;
    this.lastDeath = manual ? 'manual' : cause || 'block';
    const died = this.keysNeed ? { have: this.keysHave, need: this.keysNeed } : null;   // before the reset below
    this.trailRec.cancel();                     // only a fall that lands is kept
    this.deaths++;
    this.deadUntil = performance.now() + 350;
    this.shake = manual ? 0.15 : 0.5;
    this.sfx.death();
    // DEPTH.md section 18: a real death plays a short third-person ragdoll shot first; manual restarts stay instant
    const cam = !manual && this.deathCamMs > 0;
    if (cam) this._startDeathCam(); else this._toDeck(false);
    this.emit('death', { deaths: this.deaths, manual, cause: this.lastDeath, keys: died });
    this._updateZone();
    if (!cam) this.emit('respawn');
  }
  _ragdolls() { return this._rag || (this._rag = new Ragdolls(this.scene, (x, y, z) => this._solidPt(x, y, z))); }
  // point test against blocks (shapes exact), model boxes and the shaft walls
  _solidPt(x, y, z) {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    if (this._cell(xi, yi, zi) === 1) {
      const code = this._cs;
      if (!code) return true;
      const fx = x - xi, fy = y - yi, fz = z - zi;
      for (const b of shapeBoxes(code)) if (fx > b[0] && fx < b[3] && fy > b[1] && fy < b[4] && fz > b[2] && fz < b[5]) return true;
    }
    const lst = this.models && this.models.grid ? this.models.cellBoxes(xi, yi, zi) : null;
    if (lst) for (const k of lst) { const b = this.models.boxes[k]; if (x > b[0] && x < b[3] && y > b[1] && y < b[4] && z > b[2] && z < b[5]) return true; }
    return false;
  }
  // first solid surface under a body centred at p (null when there is none within reach: no splat mark)
  _surfaceBelow(p) {
    for (let d = 0; d <= 1.8; d += 0.05) {
      if (this._solidPt(p.x, p.y - PHYS.hy - 0.3 + 0.3 - d + 0.25, p.z)) return new THREE.Vector3(p.x, p.y - PHYS.hy + 0.25 - d + 0.05, p.z);
    }
    return null;
  }
  _startDeathCam() {
    const p = this.pos.clone(), dur = this.deathCamMs / 1000;
    this._deathCam = { t: 0, dur, at: p, from: this.camera.position.clone(), spot: this._deathCamSpot(p) };
    this.vel.set(0, 0, 0);
    this._ragdolls().spawn(this.skin, p, { yaw: this.yaw, pose: 'fall', life: dur + 0.25, surface: this._surfaceBelow(p) });
  }
  _endDeathCam() {
    this._deathCam = null;
    this._toDeck(false);
    this._updateZone();
    this.emit('respawn');
    // straight back in from the top; on the deck only when a followed trail has to be timed (retryOnDeck, set by main.js)
    if (!this.retryOnDeck && !this.autopilot) this.dropIn();
  }
  // a few blocks up and back from the impact with a clear line of sight (pulled in, or another side, if blocked)
  _deathCamSpot(p) {
    const back = Math.atan2(Math.sin(this.yaw), Math.cos(this.yaw));    // view yaw: forward is (-sin, -cos)
    const order = [0, 1, -1, 2, -2, 3, -3, 4];
    const dir = new THREE.Vector3(), q = new THREE.Vector3();
    let best = null, bestD = -1;
    for (const k of order) {
      const a = back + k * Math.PI / 4;
      dir.set(Math.sin(a) * 3.2, 2.6, Math.cos(a) * 3.2);
      const full = dir.length(); dir.normalize();
      let free = 0;
      for (let d = 0.05; d <= full + 0.4; d += 0.05) { q.copy(p).addScaledVector(dir, d); if (this._solidPt(q.x, q.y, q.z) || this._solidPt(q.x, q.y + 0.2, q.z) || this._solidPt(q.x, q.y - 0.2, q.z)) break; free = d; }
      const use = Math.min(full, free - 0.35);
      if (use >= full - 1e-3) return p.clone().addScaledVector(dir, full);
      if (use > bestD) { bestD = use; best = dir.clone(); }
    }
    if (best && bestD > 1.2) return p.clone().addScaledVector(best, bestD);
    // last resort: straight up as far as it is free
    let up = 0; for (let d = 0.05; d <= 4; d += 0.05) { if (this._solidPt(p.x, p.y + d, p.z)) break; up = d; }
    return p.clone().add(new THREE.Vector3(0, Math.max(0, up - 0.3), 0));
  }
  _splashdown() {
    const p = this.pos, P = this.pool;
    this.mode = 'landed';
    this._landT = this.t;
    // keep looking exactly where the camera looks now: no snap
    this.yaw = this.camYaw; this.pitch = this.camPitch; this._camBlend = 0; this._userLooked = false;
    this._tiltT = 0;
    // if the body straddles the pool edge, glide it fully over the water
    const hx = PHYS.hx + 0.02;
    const tx = clamp(p.x, P.x0 + hx, P.x1 - hx), tz = clamp(p.z, P.z0 + hx, P.z1 - hx);
    this._settle = (Math.abs(tx - p.x) > 1e-4 || Math.abs(tz - p.z) > 1e-4) ? { x: tx, z: tz } : null;
    this.inWater = true;
    const fallMs = Math.round(this.trailRec.t * 1000 + PHYS.step * 1000);
    const trail = this.trailRec.finish(PHYS.step, p.x, p.y, p.z, this._mirror);
    this.sfx.splash();
    if (this.react) this.react.land(p.x, WATER_SURF + 0.05, p.z);   // before the splash: it sets how hard the water is thrown
    if (this.air) this.air.splash(p.x, WATER_SURF + 0.05, p.z);
    if (!this._finished) {
      this._finished = true;
      this.timing = false;
      this.emit('finish', { timeMs: Math.round(this.timeMs), deaths: this.deaths, fallMs: Math.round(this.fallMs) });
    }
    if (trail) this.emit('trail', { bytes: trail, drop: this._dropClock, fallMs, timeMs: Math.round(this.timeMs) });
  }

  // ------------------------------------------------------------ physics
  _poolCell(x, z) { const P = this.pool; return !!P && x >= P.x0 && x < P.x1 && z >= P.z0 && z < P.z1; }
  _tunnelCell(x, y, z) {
    const E = this.exit;
    if (!E || y < 1 || y > TUN_H) return false;
    const u = E.depth(x + 0.5, z + 0.5), v = E.across(x + 0.5, z + 0.5);
    return u > 0 && u < TUN_D && v > E.c - TUN_HALF && v < E.c + TUN_HALF;
  }
  // 0 air, 1 solid, 2 water. Outside the shaft is solid except the exit tunnel; the deck is layer H-1.
  // 0 air, 1 solid, 2 water. Also leaves the cell's voxel value in this._cv and its shape code in this._cs
  // (both 0 outside the shaft / for the deck), so _scan can test shaped cells box by box.
  _cell(x, y, z) {
    const L = this.level, W = L.W, H = L.H, D = L.D;
    this._cv = 0; this._cs = 0;
    if (x < 0 || x >= W || z < 0 || z >= D) return this._tunnelCell(x, y, z) ? 0 : 1;
    if (y < 0) return y >= -POOL_DEPTH && this._poolCell(x, z) ? 2 : 1;
    if (y >= H) return 0;
    const i = x + z * W + y * W * D;
    const v = L.voxels[i];
    if (v === WATER) return 2;
    if (v) { this._cv = v; this._cs = this._shapes ? this._shapes[i] : 0; return 1; }
    if (y === H - 1) {
      const h = this.hatch;
      const inHatch = x >= h.x0 && x < h.x1 && z >= h.z0 && z < h.z1;
      if (!inHatch || !this.hatchOpen) return 1;
    }
    return 0;
  }
  // Bits: 1 solid, 2 water, 8 hazard material. A shaped cell is solid only inside its boxes. For the solid boxes
  // hit, the extent along axis `ax` (0 x, 1 y, 2 z) is left in this._hLo / this._hHi and the highest top in this._hTop.
  _scan(px, py, pz, ax = -1, sgn = 0, lead = 0) {
    const hx = PHYS.hx, hy = PHYS.hy;
    const X0 = px - hx, X1 = px + hx, Y0 = py - hy, Y1 = py + hy, Z0 = pz - hx, Z1 = pz + hx;
    const x0 = Math.floor(X0), x1 = Math.floor(X1 - 1e-6);
    const y0 = Math.floor(Y0), y1 = Math.floor(Y1 - 1e-6);
    const z0 = Math.floor(Z0), z1 = Math.floor(Z1 - 1e-6);
    let r = 0, lo = Infinity, hi = -Infinity, top = -Infinity;
    const haz = this._hazMat;
    const mg = this.models && this.models.grid ? this.models : null;
    for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      if (mg) {
        // solid model boxes (DEPTH.md section 11) behave exactly like solid blocks
        const lst = mg.cellBoxes(x, y, z);
        if (lst) for (let k = 0; k < lst.length; k++) {
          const b = mg.boxes[lst[k]];
          if (!(X1 > b[0] && X0 < b[3] && Y1 > b[1] && Y0 < b[4] && Z1 > b[2] && Z0 < b[5])) continue;
          r |= 1;
          if (ax >= 0) {
            const bl = b[ax], bh = b[ax + 3];
            if (sgn > 0) { if (bl >= lead - 1e-3 && bl < lo) lo = bl; } else if (bh <= lead + 1e-3 && bh > hi) hi = bh;
          }
          if (b[4] > top) top = b[4];
        }
      }
      const c = this._cell(x, y, z);
      if (c !== 1) { r |= c; continue; }
      const code = this._cs;
      if (!code) {
        r |= 1;
        if (ax >= 0) {
          const bl = ax === 0 ? x : ax === 1 ? y : z, bh = bl + 1;
          if (sgn > 0) { if (bl >= lead - 1e-3 && bl < lo) lo = bl; } else if (bh <= lead + 1e-3 && bh > hi) hi = bh;
        }
        if (y + 1 > top) top = y + 1;
        if (haz && haz[this._cv]) r |= 8;
        continue;
      }
      const boxes = shapeBoxes(code);
      for (let k = 0; k < boxes.length; k++) {
        const b = boxes[k];
        if (X1 > x + b[0] && X0 < x + b[3] && Y1 > y + b[1] && Y0 < y + b[4] && Z1 > z + b[2] && Z0 < z + b[5]) {
          r |= 1;
          if (ax >= 0) {
            const o = ax === 0 ? x : ax === 1 ? y : z, bl = o + b[ax], bh = o + b[ax + 3];
            if (sgn > 0) { if (bl >= lead - 1e-3 && bl < lo) lo = bl; } else if (bh <= lead + 1e-3 && bh > hi) hi = bh;
          }
          if (y + b[4] > top) top = y + b[4];
          if (haz && haz[this._cv]) r |= 8;
        }
      }
    }
    this._hLo = lo; this._hHi = hi; this._hTop = top;
    return r;
  }
  // move along one axis; on solid contact snap flush against the box face actually hit and zero ONLY that
  // axis' velocity. Returns scan bits (|4 if blocked).
  _axis(k, d, waterWins = false) {
    const p = this.pos, h = k === 'y' ? PHYS.hy : PHYS.hx;
    const lead = d > 0 ? p[k] + h : p[k] - h;      // leading face before the move
    p[k] += d;
    const r = this._scan(p.x, p.y, p.z, k === 'x' ? 0 : k === 'y' ? 1 : 2, d > 0 ? 1 : -1, lead);
    if ((r & 1) && !(waterWins && (r & 2))) {
      // snap against the nearest box face ahead; if already embedded (nothing ahead) fall back to the cell rule
      if (d > 0) p[k] = (this._hLo < Infinity ? this._hLo : Math.floor(p[k] + h)) - h - 1e-4;
      else p[k] = (this._hHi > -Infinity ? this._hHi : Math.floor(p[k] - h) + 1) + h + 1e-4;
      this.vel[k] = 0;
      return r | 4;
    }
    return r;
  }
  // walking move along x or z with automatic step-up onto rises of 0.5 or less (slabs, stairs)
  _walkAxis(k, d, canStep) {
    const p = this.pos, ox = p[k], oy = p.y, ov = this.vel[k];
    const r = this._axis(k, d);
    if (!(r & 4) || !canStep) return r;
    const rise = this._hTop - (oy - PHYS.hy);
    if (rise > 1e-3 && rise <= 0.5 + 2e-3) {
      const sx = p[k];
      p[k] = ox + d; p.y = oy + rise + 2e-4;
      const r2 = this._scan(p.x, p.y, p.z);
      if (!(r2 & 1)) { this.vel[k] = ov; this._stepCam += rise; return r2; }
      p[k] = sx; p.y = oy;
    }
    return r;
  }
  _keyAxes() {
    const k = this.keys;
    let f = 0, s = 0;
    if (k.has('KeyW') || k.has('ArrowUp')) f += 1;
    if (k.has('KeyS') || k.has('ArrowDown')) f -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) s += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) s -= 1;
    if (this.touch) { f += this.touchIn.f; s += this.touchIn.s; }
    if (this._mirror) { f = -f; s = -s; }       // section 30: inverted on both axes (keyboard, stick alike)
    return { f, s };
  }
  // horizontal velocity toward target (tx,tz), vector-limited so every direction behaves the same
  _approach(tx, tz, rate, dt) {
    const v = this.vel;
    const dx = tx - v.x, dz = tz - v.z, d = Math.hypot(dx, dz);
    const m = rate * dt;
    if (d <= m) { v.x = tx; v.z = tz; } else { v.x += dx / d * m; v.z += dz / d * m; }
  }

  // Level clock (DEPTH.md section 1): in a race every peer uses the shared start epoch; in solo the engine runs
  // its own clock from the round start so that pausing freezes movers.
  levelTime() {
    if (this.gated && this.mode !== 'idle') return Math.max(0, (Date.now() - this.startAt) / 1000);
    return this._clock;
  }
  _step(dt) {
    if (!this.level) return;
    if (this._deathCam) {
      // death cam: input ignored, run timer and level clock keep running
      this._clock += dt;
      if (this.timing) this.timeMs += dt * 1000;
      this._deathCam.t += dt;
      if (this._deathCam.t >= this._deathCam.dur) this._endDeathCam();
      return;
    }
    if (this.mode !== 'idle') this._clock += dt;
    this._checkGate();
    if (this.mode === 'deck' || this.mode === 'landed') this._stepWalk(dt);
    else if (this.mode === 'playing') this._stepFall(dt);
    else return;
    if (this.timing) this.timeMs += dt * 1000;
    if (this.mode === 'playing' && !this._deathCam) this.fallMs += dt * 1000;
    if (this.mode !== 'playing' && this.speedMode !== 'base') { this.speedMode = 'base'; this.emit('speedMode', 'base'); }
    if (this.mode !== 'playing' && this._mirror) this._setMirror(false);
    this._updateZone();
  }

  // ---- wind zones (DEPTH.md section 15): push [vx, vz] b/s inside the band, eased over its first / last 3 blocks
  _windAt(y, out) {
    out.x = 0; out.z = 0; out.k = 0; out.zone = null;
    const Z = this._zones;
    if (!Z) return out;
    for (const z of Z) {
      if (y <= z.y0 || y >= z.y1) continue;
      const k = Math.min(1, (y - z.y0) / 3, (z.y1 - y) / 3);
      out.x += z.push[0] * k; out.z += z.push[1] * k;
      if (k > out.k) { out.k = k; out.zone = z; }
    }
    return out;
  }
  _windPush() {
    const w = this._windAt(this.pos.y, this._wind);
    this._pushX = w.x; this._pushZ = w.z;
  }

  // section 35: the wind pushing now, or about to (within WIND_WARN seconds): { now, angle }, angle in degrees
  // clockwise from screen-up, the way the player will be carried as seen from where they look
  windCue() {
    if (!this._zones || this.mode !== 'playing' || this._deathCam) return null;
    const y = this.pos.y, reach = Math.max(-this.vel.y, 20) * WIND_WARN;
    let z = this._bandAt(this._zones, y); const now = !!z;
    if (!z) for (const w of this._zones) if (y > w.y1 && y - w.y1 <= reach && (!z || w.y1 > z.y1)) z = w;
    if (!z) return null;
    const [px, pz] = z.push, sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    return { now, angle: Math.atan2(cy * px - sy * pz, -sy * px - cy * pz) * 180 / Math.PI };
  }

  // ---- autopilot speed plan (DEPTH.md section 14): for the next timed mover below, pick the simplest plan
  // (base; dive or brake for tau seconds, then base) whose predicted pass through the mover's band is clear.
  _apSpeedPlan() {
    // the ceiling close behind: dive away from it whatever else is planned
    if (this._ceil && this.ceilingY != null && this.ceilingY - this.pos.y < 7 && this._ceilT > this._ceil.delay) return 'dive';
    const TM = this._timed;
    if (!TM || !TM.length) return 'base';
    const p = this.pos, now = this.levelTime();
    let m = null;
    for (const e of TM) if (p.y + PHYS.hy > e.y0 && p.y - e.y1 < 160) { if (!m || e.y1 > m.y1) m = e; }   // next one not yet passed
    if (!m) { this._apPlan = null; return 'base'; }
    const P = this._apPlan;
    if (P && P.m === m && P.until > now) return P.mode;
    if (P && P.m === m && this._apNext > now) return P.after;
    this._apNext = now + 0.05;
    const plans = this._apPlans || (this._apPlans = (() => {
      const out = [['base', 0]];
      for (let tau = 0.15; tau <= 3.01; tau += 0.15) out.push(['dive', tau], ['brake', tau]);
      return out;
    })());
    let best = null;
    for (const [mode, tau] of plans) {
      const w = this._apArrive(m, mode, tau);
      if (!w) continue;
      if (this._apClear(m, now + w[0] - 0.14, now + w[1] + 0.14)) { best = [mode, tau]; break; }
    }
    if (!best) best = ['base', 0];
    this._apPlan = { m, mode: best[0], until: now + best[1], after: 'base' };
    return best[1] > 0 ? best[0] : 'base';
  }
  // following a line at the friend's own pace: dive when late, brake when early, otherwise their speed there
  _trailSpeed() {
    const T = this.autoTrail, here = timeAtY(T, this.pos.y), i = timeAtY.i, e = this.trailRec.t - here;
    if (e > 0.025) return 'dive';
    if (e < -0.025) return 'brake';
    const dt = T.t[i + 1] - T.t[i], vy = dt > 1e-4 ? (T.y[i] - T.y[i + 1]) / dt : 42;
    return vy < 34 ? 'brake' : vy > 51 ? 'dive' : 'base';
  }
  // 1D fall prediction with the engine's own speed rule: [t enter band top, t leave band bottom] (s from now)
  _apArrive(m, mode, tau) {
    const FS_ = this.fallSpeeds, dt = 1 / 120;
    let y = this.pos.y, sp = -this.vel.y, t = 0, tA = -1;
    const top = m.y1 + PHYS.hy, bot = m.y0 - PHYS.hy;
    const C = this._ceil;
    let ct = this._ceilT;
    while (t < 12) {
      const st = this._streams ? this._bandAt(this._streams, y) : null;
      const md = t < tau ? mode : 'base', T = st ? st.speed : FS_[md];
      if (sp < T) sp += Math.min(T - sp, (md === 'dive' || st ? Math.max(FS_.rate, PHYS.gravity) : PHYS.gravity) * dt);
      else sp -= Math.min(sp - T, FS_.rate * dt);
      y -= sp * dt; t += dt;
      if (C) { ct += dt; if (this._ceilTop() - Math.max(0, ct - C.delay) * C.speed - y < 4) return null; }   // stay ahead of the ceiling
      if (tA < 0 && y <= top) tA = t;
      if (y <= bot) return [Math.max(0, tA), t];
    }
    return null;
  }
  _apClear(m, t0, t1) {
    const L = this.level, sp = L.safePath, B = this._apBoxes || (this._apBoxes = []);
    const r = PHYS.hx + 0.2;
    for (let t = Math.max(0, t0); t <= t1 + 1e-6; t += 0.03) {
      B.length = 0; MOV.moverBoxes(m.m, t, B);
      for (let i = 0; i < B.length; i += 6) {
        const yy = clamp(Math.floor((B[i + 1] + B[i + 4]) / 2), 0, L.H - 1);
        const gx = sp ? sp[yy * 2] : L.W / 2, gz = sp ? sp[yy * 2 + 1] : L.D / 2;
        if (gx + r > B[i] && gx - r < B[i + 3] && gz + r > B[i + 2] && gz - r < B[i + 5]) return false;
      }
    }
    return true;
  }

  // ================================================================ round 6 (DEPTH.md sections 28 to 32)
  _loadMech(level) {
    const num = (v) => v !== null && v !== '' && Number.isFinite(+v);
    const zs = Array.isArray(level.zones) ? level.zones : [];
    const band = (z) => ({ ...z, y0: +z.y0, y1: +z.y1 });
    this._streams = zs.filter((z) => z && z.kind === 'stream' && +z.y1 > +z.y0 && +z.speed > 0).map((z) => ({ ...band(z), speed: +z.speed }));
    this._mirrors = zs.filter((z) => z && z.kind === 'mirror' && +z.y1 > +z.y0).map(band);
    this._keyList = (Array.isArray(level.keys) ? level.keys : []).filter((k) => k && num(k.x) && num(k.y) && num(k.z))
      .map((k) => ({ x: +k.x, y: +k.y, z: +k.z, r: +k.r > 0 ? +k.r : 1.4 }));
    // the lid only exists with keys; x0..x1 and z0..z1 are world edges (x1, z1 exclusive), as the generator writes
    // them (water.x0 - 1 .. water.x1 + 2: the pool and a one-block rim)
    const ld = level.lid;
    this._lidBox = this._keyList.length && ld && [ld.y, ld.x0, ld.x1, ld.z0, ld.z1].every(num)
      ? { y: +ld.y, x0: Math.min(+ld.x0, +ld.x1), x1: Math.max(+ld.x0, +ld.x1), z0: Math.min(+ld.z0, +ld.z1), z1: Math.max(+ld.z0, +ld.z1) } : null;
    this._warpList = (Array.isArray(level.warps) ? level.warps : []).filter((w) => w && num(w.y) && Array.isArray(w.from) && Array.isArray(w.to) && num(w.from[0]) && num(w.from[1]) && num(w.to[0]) && num(w.to[1]))
      .map((w) => ({ y: +w.y, from: [+w.from[0], +w.from[1]], to: [+w.to[0], +w.to[1]], r: +w.r > 0 ? +w.r : 2.2, drop: +w.drop > 0 ? +w.drop : 6 }));
    const ce = level.ceiling;
    this._ceil = ce && +ce.speed > 0 && num(ce.delay) ? { delay: Math.max(0, +ce.delay), speed: +ce.speed } : null;
    for (const k of ['_streams', '_mirrors', '_keyList', '_warpList']) if (!this[k].length) this[k] = null;
    this.keysNeed = this._keyList ? this._keyList.length : 0;
    this._keyTaken = this._keyList ? this._keyList.map(() => false) : null;
    const any = this._streams || this._mirrors || this._keyList || this._warpList || this._ceil;
    this.mech = any ? new MechFx(level, this.levelGroup, {
      keys: this._keyList, lid: this._lidBox, warps: this._warpList, streams: this._streams, mirrors: this._mirrors, ceiling: !!this._ceil,
      solidAt: (x, y, z) => this._solidPt(x, y, z),
    }) : null;
    this._mirror = false;
  }
  _bandAt(list, y) { for (const z of list) if (y >= z.y0 && y <= z.y1) return z; return null; }
  _ceilTop() { return this.level.H + 2; }      // just above a player standing on the deck
  // per life: keys back, lid shut, ceiling back at the deck, mirror off
  _resetMech() {
    this._ceilT = 0;
    this.ceilingY = this._ceil ? this._ceilTop() : null;
    this._cue = null;
    if (this._mirror) this._setMirror(false);
    if (this._keyList) {
      for (let i = 0; i < this._keyTaken.length; i++) { this._keyTaken[i] = false; if (this.mech) this.mech.setKeyTaken(i, false); }
      this.keysHave = 0;
      this._setLid(false);
      this.emit('keys', { have: 0, need: this.keysNeed });
    } else { this.keysHave = 0; this._setLid(true); }
  }
  _setLid(open) {
    this._lidOpen = open;
    if (this.mech) this.mech.setLidOpen(open);
    if (this.fx && this.fx.beam) {
      // section 34: with keys the beam is red while locked and cyan once open, whatever the water's own colour is
      const c = !this._lidBox ? this.fx.beamCol : open ? BEAM_OPEN : BEAM_LOCKED;
      this.fx.beam.material.uniforms.col.value.set(c.x, c.y, c.z);
      this.fx.light.color.setRGB(c.x, c.y, c.z);
    }
  }
  _setMirror(on) {
    if (on === this._mirror) return;
    this._mirror = on;
    this.emit('mirror', on);
    if (on && this.mode === 'playing') this.sfx.tone(220, 0.25, 'sawtooth', 0.05, 330);
  }
  // segment test: the stretch moved this step passes within r of a key centre
  _keysAlong(x0, y0, z0) {
    const K = this._keyList; if (!K) return;
    const p = this.pos, dx = p.x - x0, dy = p.y - y0, dz = p.z - z0, L2 = dx * dx + dy * dy + dz * dz;
    for (let i = 0; i < K.length; i++) {
      if (this._keyTaken[i]) continue;
      const k = K[i];
      const u = L2 > 1e-9 ? clamp(((k.x - x0) * dx + (k.y - y0) * dy + (k.z - z0) * dz) / L2, 0, 1) : 0;
      const ex = x0 + dx * u - k.x, ey = y0 + dy * u - k.y, ez = z0 + dz * u - k.z;
      if (ex * ex + ey * ey + ez * ez > k.r * k.r) continue;
      this._keyTaken[i] = true;
      this.keysHave++;
      if (this.mech) this.mech.setKeyTaken(i, true);
      this.sfx.pickup(this.keysHave, this.keysNeed);
      if (this.keysHave >= this.keysNeed) this._setLid(true);
      this.emit('keys', { have: this.keysHave, need: this.keysNeed });
    }
  }
  _lidHit() {
    const B = this._lidBox;
    if (!B || this._lidOpen) return false;
    const p = this.pos, bot = p.y - PHYS.hy;
    return bot < B.y + 0.05 && bot > B.y - 1.5 && p.x + PHYS.hx > B.x0 && p.x - PHYS.hx < B.x1 && p.z + PHYS.hx > B.z0 && p.z - PHYS.hx < B.z1;
  }
  // section 34: what a fatal landing was on, when that is worth telling the player
  _landCause() {
    const feet = this.pos.y - PHYS.hy;
    if (this._warpList) for (const w of this._warpList) if (Math.abs(feet - (w.y - 3)) < 0.5) return 'slab';
    return feet < FLOOR_BAND ? 'floor' : null;
  }
  // section 34: what the HUD says about steering. Whether it is reversed is read from the switch the keys themselves go
  // through (_mirror), so the sign can never disagree with the steering. Nothing carries over from an earlier life.
  //   soon     still normal, reverses within MIRROR_WARN seconds      on       reversed
  //   ending   still reversed, normal again within MIRROR_WARN seconds
  mirrorCue() {
    if (!this._mirrors || this.mode !== 'playing' || this._deathCam) { this._cue = null; return null; }
    const y = this.pos.y, sp = Math.max(-this.vel.y, 20), on = this._mirror;
    let z = this._bandAt(this._mirrors, y), s;
    if (on) s = z ? (y - z.y0) / sp : 0;
    else {
      if (!z) for (const m of this._mirrors) if (y > m.y1 && (!z || m.y1 > z.y1)) z = m;
      s = z ? Math.max(0, (y - z.y1) / sp) : Infinity;
      if (s > MIRROR_WARN) { this._cue = null; return null; }
    }
    const phase = !on ? 'soon' : s <= MIRROR_WARN ? 'ending' : 'on', was = this._cue;
    // k: how much is left of the count-in (1 .. 0), or of the band itself
    const k = clamp(on ? (z ? (y - z.y0) / (z.y1 - z.y0) : 0) : s / MIRROR_WARN, 0, 1);
    let n = Math.max(1, Math.ceil(s));
    // braking makes it last longer, so the number may go back up, but not for a hair's breadth
    if (was && was.z === z && was.phase === phase && n === was.seconds + 1 && s < was.seconds + 0.2) n = was.seconds;
    this._cue = { z, phase, seconds: n };
    return { phase, seconds: n, k };
  }
  _doWarp(i) {
    const w = this._warpList[i], p = this.pos, ox = p.x, oy = p.y, oz = p.z;
    this.pos.set(w.to[0], w.y - w.drop, w.to[1]);
    this.trailRec.jump(PHYS.step, ox, oy, oz, p.x, p.y, p.z, this._mirror);      // a jump, never a line across the shaft
    this._warpN++;
    if (this.mech) this.mech.flashWarp(i);
    this.sfx.warp();
    this.shake = Math.max(this.shake, 0.25);
    this.emit('warp', { index: i });
  }
  // where the autopilot and the touch assist steer: the safe path a little ahead, but never past an upcoming ring
  // (aim at its centre) and straight at an untaken key once it is within the look-ahead
  _pathTarget(p, v) {
    const L = this.level, sp = L.safePath, out = this._aim || (this._aim = [0, 0]);     // one array, reused 240 times a second
    const to = (x, z) => { out[0] = x; out[1] = z; return out; };
    const ahead = Math.round(-v.y * 0.18);
    const iy = clamp(Math.floor(p.y - PHYS.hy) - ahead, 0, L.H - 1);
    if (this._warpList) for (const w of this._warpList) if (p.y >= w.y && iy < w.y + 1) return to(w.from[0], w.from[1]);
    if (this._keyList) for (let i = 0; i < this._keyList.length; i++) {
      const k = this._keyList[i];
      if (!this._keyTaken[i] && p.y >= k.y - 0.5 && iy <= k.y + 0.5) return to(k.x, k.z);
    }
    return to(sp[iy * 2], sp[iy * 2 + 1]);
  }

  _stepFall(dt) {
    const L = this.level, p = this.pos, v = this.vel;
    const k = this.keys;
    const px0 = p.x, py0 = p.y, pz0 = p.z;
    // section 32: the ceiling counts from leaving the deck
    if (this._ceil) { this._ceilT += dt; this.ceilingY = this._ceilTop() - Math.max(0, this._ceilT - this._ceil.delay) * this._ceil.speed; }
    if (this._mirrors) this._setMirror(!!this._bandAt(this._mirrors, p.y));
    const st = this._streams ? this._bandAt(this._streams, p.y) : null;
    // speed control (DEPTH.md section 13): hold Space to brake, Shift to dive; the autopilot plans its own
    this._windPush();
    let sm = st ? 'stream' : this.speedOverride ? this.speedOverride : this.autopilot ? (this.autoTrail ? this._trailSpeed() : this._apSpeedPlan()) : this._brakeHeld() ? 'brake' : this._diveHeld() ? 'dive' : 'base';
    if (sm !== this.speedMode) { this.speedMode = sm; this.emit('speedMode', sm); }
    // view-relative, exactly like walking: W = where you look (screen-up when looking down), D = screen-right
    const { f, s } = this._keyAxes();
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    let wx = -sy * f + cy * s, wz = -cy * f - sy * s;
    const len = Math.hypot(wx, wz);
    if (len > 1) { wx /= len; wz /= len; }
    let tx = wx * PHYS.hMax, tz = wz * PHYS.hMax;
    let rate = len > 0 ? PHYS.hAccel : PHYS.hDecel;
    if (this.autopilot && this.autoTrail) {
      // a bot that follows a friend's line exactly (DEPTH.md 39): the line's own sideways speed there, plus a pull onto it
      const T = this.autoTrail, P = this._atP || (this._atP = [0, 0, 0]), here = timeAtY(T, p.y), i = timeAtY.i, dt = T.t[i + 1] - T.t[i];
      sampleAt(T, here, P, i);
      const fx = dt > 1e-4 ? (T.x[i + 1] - T.x[i]) / dt : 0, fz = dt > 1e-4 ? (T.z[i + 1] - T.z[i]) / dt : 0;
      tx = fx + (P[0] - p.x) * 10 - this._pushX; tz = fz + (P[2] - p.z) * 10 - this._pushZ;
      const m = Math.hypot(tx, tz); if (m > PHYS.hMax) { tx *= PHYS.hMax / m; tz *= PHYS.hMax / m; }
      rate = PHYS.hAccel;
    } else if (this.autopilot && L.safePath) {
      const [gx, gz] = this._pathTarget(p, v);
      if (Number.isFinite(gx) && Number.isFinite(gz)) {
        tx = (gx - p.x) * 6 - this._pushX; tz = (gz - p.z) * 6 - this._pushZ;
        const m = Math.hypot(tx, tz); if (m > PHYS.hMax) { tx *= PHYS.hMax / m; tz *= PHYS.hMax / m; }
        rate = PHYS.hAccel;
      }
    }
    else if (this.touch && this.touchAssist > 0 && L.safePath) {
      // section 24: a gentle pull toward the published safe line, strongest with the stick at rest, gone at full stick
      const w = clamp(this.touchAssist, 0, 1) * (1 - Math.pow(clamp(this.touchIn.mag, 0, 1), this.touchAssistCurve));
      const [gx, gz] = this._pathTarget(p, v);
      if (w > 0 && Number.isFinite(gx) && Number.isFinite(gz)) {
        let ax = (gx - p.x) * 6 - this._pushX, az = (gz - p.z) * 6 - this._pushZ;
        const m = Math.hypot(ax, az); if (m > PHYS.hMax) { ax *= PHYS.hMax / m; az *= PHYS.hMax / m; }
        tx += (ax - tx) * w; tz += (az - tz) * w;
        if (len === 0) rate = PHYS.hAccel * w + PHYS.hDecel * (1 - w);
      }
    }
    this._approach(tx, tz, rate, dt);
    // Toward the mode's terminal speed: below it gravity pulls (30 b/s^2; a dive pulls at FALL.rate); above it the
    // excess bleeds off at FALL.rate. Base from rest is exactly the pre-round-3 fall (9.10 s clean runs).
    // section 29: a slipstream forces its own speed, reached at FALL.rate either way
    const FS_ = this.fallSpeeds, T = st ? st.speed : FS_[sm] || FS_.base, sp = -v.y;
    if (sp < T) v.y -= Math.min(T - sp, (sm === 'dive' || st ? Math.max(FS_.rate, PHYS.gravity) : PHYS.gravity) * dt);
    else if (sp > T) v.y += Math.min(sp - T, FS_.rate * dt);

    let hz = 0;
    const wx_ = v.x + this._pushX, wz_ = v.z + this._pushZ;
    if (wx_) { const r = this._axis('x', wx_ * dt); if (r & 2) return this._splashdown(); hz |= r; }
    if (wz_) { const r = this._axis('z', wz_ * dt); if (r & 2) return this._splashdown(); hz |= r; }
    const r = this._axis('y', v.y * dt, true);
    if (this._lidHit()) return this._die(false, 'lid');            // section 28: the locked lid sits above the water
    if (r & 2) return this._splashdown();
    // section 31: crossing a ring's plane inside it moves you to its exit, velocity and view unchanged
    if (this._warpList && p.y < py0) {
      for (let i = 0; i < this._warpList.length; i++) {
        const w = this._warpList[i];
        if (py0 >= w.y && p.y < w.y && Math.hypot(p.x - w.from[0], p.z - w.from[1]) <= w.r) { this._keysAlong(px0, py0, pz0); return this._doWarp(i); }
      }
    }
    if (this._keyList) this._keysAlong(px0, py0, pz0);
    if (this._ceil && p.y > this.ceilingY - 0.5) return this._die(false, 'ceiling');
    if ((r & 4) && v.y <= 0 && p.y < L.H - 1) return this._die(false, this._landCause());   // landed on top of a block
    if ((hz | r) & 8) return this._die(false, 'hazard');                            // touched a hazard block (lava, spikes)
    if (this.lfx) {
      const what = this.lfx.hit(this.levelTime(), p.x - PHYS.hx, p.y - PHYS.hy, p.z - PHYS.hx, p.x + PHYS.hx, p.y + PHYS.hy, p.z + PHYS.hx);
      if (what) return this._die(false, what);
    }
    if (p.y < -POOL_DEPTH - 6) return this._die();
    this._nearT -= dt;
    if (this._nearY - p.y >= 0.5) { this._nearY = p.y; this._nearCheck(); }
    this.trailRec.step(dt, p.x, p.y, p.z, this._mirror);
  }

  // section 40: a close call. Something solid turns up right beside you that was not there a moment ago: you have just
  // slipped past its edge. The shaft's own walls do not count, nor the deck or the last blocks over the floor.
  _nearCheck() {
    const L = this.level, p = this.pos;
    if (p.y > L.H - 20 || p.y < 10 || this.vel.y > -20) { this._nearWas = true; return; }
    const R = PHYS.hx + NEAR_GAP, y = p.y - PHYS.hy;
    let n = false;
    for (let k = 0; k < 8 && !n; k++) {
      const x = p.x + Math.cos(k * Math.PI / 4) * R, z = p.z + Math.sin(k * Math.PI / 4) * R;
      n = x > 0 && x < L.W && z > 0 && z < L.D && this._solidPt(x, y, z);
    }
    if (!n && this.lfx) n = !!this.lfx.hit(this.levelTime(), p.x - R, y, p.z - R, p.x + R, p.y + PHYS.hy, p.z + R);
    if (n && !this._nearWas && this._nearT <= 0) { this._nearT = NEAR_WAIT; this.nearN++; this.sfx.near(this.nearN); this.emit('near', { n: this.nearN }); }
    this._nearWas = n;
  }

  // walk input in world space: {wx, wz} (|w| <= 1), jump
  _walkInput() {
    const p = this.pos;
    if (this.autopilot) {
      let gx, gz;
      if (this.mode === 'deck') { gx = this.hatch.cx; gz = this.hatch.cz; }
      else {
        const E = this.exit;
        const [ax, az] = E.toWorld(-2.5, E.c), [bx, bz] = E.toWorld(4.5, E.c);
        if (E.depth(p.x, p.z) > -1 || Math.hypot(ax - p.x, az - p.z) < 0.5) this._apTunnel = true;
        if (this._apTunnel) { gx = bx; gz = bz; } else { gx = ax; gz = az; }
      }
      const dx = gx - p.x, dz = gz - p.z, d = Math.hypot(dx, dz);
      if (d < 0.15) return { wx: 0, wz: 0, jump: false };
      const sc = Math.min(1, d / 0.8) / d;
      return { wx: dx * sc, wz: dz * sc, jump: false };
    }
    const { f, s } = this._keyAxes();
    if (this._hop && this.mode === 'deck') {
      if (f || s) this._hop = false;
      else {
        const dx = this.hatch.cx - p.x, dz = this.hatch.cz - p.z, d = Math.hypot(dx, dz), e = Math.max(Math.abs(dx), Math.abs(dz)) - HATCH / 2;
        this.yaw += angDiff(Math.atan2(-dx, -dz), this.yaw) * (d > 0.5 ? 1 - Math.exp(-PHYS.step * 10) : 0);
        this.pitch += (-0.75 - this.pitch) * (1 - Math.exp(-PHYS.step * 6));
        const sc = d < 0.1 ? 0 : Math.min(1, d / 0.8) / d;
        return { wx: dx * sc, wz: dz * sc, jump: e < 0.9 };
      }
    }
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    let wx = -sy * f + cy * s, wz = -cy * f - sy * s;
    const len = Math.hypot(wx, wz);
    if (len > 1) { wx /= len; wz /= len; }
    return { wx, wz, jump: this._brakeHeld() };
  }

  _stepWalk(dt) {
    const L = this.level, p = this.pos, v = this.vel;
    const inp = this._walkInput();
    const landed = this.mode === 'landed';
    const set = this._settle;
    // water check (in the column of the settle target while gliding off a pool edge)
    const wet = landed && (this._scan(set ? set.x : p.x, p.y, set ? set.z : p.z) & 2) !== 0;
    this.inWater = wet;
    const spd = wet ? PHYS.swim : PHYS.walk;
    const rate = wet ? PHYS.swimAccel : this.grounded ? PHYS.walkAccel : PHYS.airAccel;
    this._approach(inp.wx * spd, inp.wz * spd, rate, dt);

    let blocked = false;
    if (set) {
      const k = 1 - Math.exp(-dt * 22);
      p.x += (set.x - p.x) * k; p.z += (set.z - p.z) * k;
      if (Math.abs(set.x - p.x) < 2e-3 && Math.abs(set.z - p.z) < 2e-3) { p.x = set.x; p.z = set.z; this._settle = null; }
    } else {
      const canStep = this.grounded && !wet;
      if (v.x) { const want = v.x; if ((this._walkAxis('x', v.x * dt, canStep) & 4) && inp.wx && Math.sign(want) === Math.sign(inp.wx)) blocked = true; }
      if (v.z) { const want = v.z; if ((this._walkAxis('z', v.z * dt, canStep) & 4) && inp.wz && Math.sign(want) === Math.sign(inp.wz)) blocked = true; }
    }

    // vertical
    // climbing out only once the plunge has settled near the surface (never mid-splash)
    if (wet && blocked && !set && p.y > FLOAT_Y - 0.4 && v.y > -1.5) {
      v.y += clamp(4.5 - v.y, 0, 40 * dt);                    // pull yourself out over the pool edge (eased)
    } else if (wet) {
      // buoyancy: critically damped spring to the float height. Smooth deceleration from any impact speed.
      const target = FLOAT_Y + (inp.jump ? 0.5 : 0);
      v.y += ((target - p.y) * 36 - v.y * 12) * dt;
    } else {
      if (this.grounded && (inp.jump || (this.autopilot && blocked))) { v.y = PHYS.jump; this.grounded = false; this.sfx.jump(); }
      v.y -= PHYS.gravity * dt;
      if (v.y < -PHYS.terminal) v.y = -PHYS.terminal;
    }
    const vyBefore = v.y;
    let r;
    if (set) {
      const ox = p.x, oz = p.z; p.x = set.x; p.z = set.z;
      r = this._axis('y', v.y * dt);
      p.x = ox; p.z = oz;
    } else r = this._axis('y', v.y * dt);
    this.grounded = (r & 4) !== 0 && vyBefore <= 0;

    if (this.mode === 'deck') {
      if (p.y - PHYS.hy < L.H - 0.3) this._beginFall();
    } else if (landed && this.exit && !this._exited) {
      if (this.exit.depth(p.x, p.z) >= 2) { this._exited = true; this.sfx.exit(); this.emit('exit'); }
    }
  }

  _updateZone() {
    let z = null;
    const p = this.pos;
    if (this.level) {
      if (this.mode === 'deck') z = this.hatchOpen ? 'deck' : 'gate';
      else if (this.mode === 'playing') z = 'fall';
      else if (this.mode === 'landed') {
        const E = this.exit;
        const near = E && (E.depth(p.x, p.z) > 0 || Math.hypot(p.x - E.door.x, p.z - E.door.z) <= 5);
        z = near ? 'tunnel' : this.inWater ? 'pool' : 'floor';
      }
    }
    if (z !== this.zone) { this.zone = z; this.emit('zone', z); }
  }

  // ------------------------------------------------------------ remotes
  updateRemote(id, s, info = {}) {
    if (!s) return;
    let r = this.remotes.get(id);
    const name = info.name || (r && r.name) || 'player';
    const color = info.color || (r && r.color) || '#ff3b6b';
    const skin = skinById(s.skin || (r && r.skin) || DEFAULT_SKIN).id;
    if (!r || r.name !== name || r.color !== color || r.skin !== skin) {
      if (r) this.removeRemote(id);
      const obj = makeAvatar(color, name, skin);
      this.remoteGroup.add(obj);
      r = { id, name, color, skin, dead: false, obj, target: new THREE.Vector3(), vel: new THREE.Vector3(), last: 0, yaw: 0, alive: true, done: false, snap: true, standing: false };
      this.remotes.set(id, r);
    }
    const now = performance.now();
    const nx = +s.x || 0, ny = +s.y || 0, nz = +s.z || 0;
    const mode = typeof s.mode === 'string' ? s.mode : null;
    const H = this.level ? this.level.H : Infinity;
    r.mode = mode;
    r.done = !!s.done;
    // on the deck (mode 'deck' or above the deck) or landed at the bottom -> standing pose
    r.standing = mode === 'deck' || mode === 'landed' || mode === 'idle' || ny > H - 0.5 || (!mode && r.done);
    if (s.wp !== undefined && r.wp !== undefined && s.wp !== r.wp) r.snap = true;   // a warp: jump, never streak
    r.wp = s.wp;
    if (r.last && !r.snap) {
      const dtm = Math.max(0.03, (now - r.last) / 1000);
      const jump = Math.abs(ny - r.target.y) > Math.max(12, 75 * dtm) || Math.hypot(nx - r.target.x, nz - r.target.z) > 6;
      if (jump) { r.snap = true; r.vel.set(0, 0, 0); }
      else r.vel.set((nx - r.target.x) / dtm, (ny - r.target.y) / dtm, (nz - r.target.z) / dtm);
    }
    r.target.set(nx, ny, nz);
    r.last = now;
    r.yaw = +s.yaw || 0;
    r.alive = s.alive !== false;
    // a remote's death cam: it ragdolls where it is (DEPTH.md section 18)
    const dead = !!s.dead;
    if (dead && !r.dead && this.level && this.mode !== 'idle') {
      this._ragdolls().spawn(r.skin, r.obj.position.clone(), { yaw: r.obj.rotation.y, pose: r.standing ? 'stand' : 'fall', life: Math.max(0.6, (this.deathCamMs || 900) / 1000 + 0.2), surface: this._surfaceBelow(r.obj.position) });
    }
    r.dead = dead;
  }
  removeRemote(id) {
    const r = this.remotes.get(id);
    if (!r) return;
    this.remoteGroup.remove(r.obj);
    r.obj.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) { if (o.material.map && o.material.map !== _glowTex) o.material.map.dispose(); o.material.dispose(); }
    });
    this.remotes.delete(id);
  }
  clearRemotes() { for (const id of [...this.remotes.keys()]) this.removeRemote(id); }
  remotePositions() {
    const out = [];
    for (const r of this.remotes.values()) out.push({ id: r.id, y: r.obj.position.y, done: r.done, mode: r.mode, progress: this.progress(r.obj.position.y) });
    return out;
  }
  _updateRemotes(dt) {
    const now = performance.now();
    const show = this.level && this.mode !== 'idle';
    this.remoteGroup.visible = !!show;
    for (const r of this.remotes.values()) {
      // extrapolate only falling players (walkers stop/turn too often)
      const ahead = r.standing ? 0 : Math.min(0.15, (now - r.last) / 1000);
      const tx = r.target.x + r.vel.x * ahead; let ty = r.target.y + r.vel.y * ahead; const tz = r.target.z + r.vel.z * ahead;
      if (r.standing && this.ground && this.ground.sculpted && ty < 8) { const d = this.ground.heightAt(tx, tz) - (ty - PHYS.hy); if (Math.abs(d) < 0.6) ty += d; }   // feet on the surface you see
      const o = r.obj;
      if (r.snap) { o.position.set(tx, ty, tz); r.snap = false; }
      else {
        const k = 1 - Math.exp(-dt * 14);
        o.position.x += (tx - o.position.x) * k; o.position.y += (ty - o.position.y) * k; o.position.z += (tz - o.position.z) * k;
      }
      let dy = r.yaw - o.rotation.y; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      o.rotation.y += dy * Math.min(1, dt * 10);
      o.visible = r.alive && !r.dead && now - r.last < 5000 && (!this.postcard || r.id === 'postcard');
      const u = o.userData, kp = 1 - Math.exp(-dt * 8);
      if (u.body) {
        u.body.rotation.x += ((r.standing ? Math.PI / 2 : -0.5 * clamp(((r.fs || 42) - 48) / 9, 0, 1)) - u.body.rotation.x) * kp;
        u.body.position.y += (0 - u.body.position.y) * kp;
      }
      if (u.tag) u.tag.position.y += ((r.standing ? 1.55 : 1.0) - u.tag.position.y) * kp;
      if (u.trail) {
        const vy = Math.max(0, -r.vel.y);
        u.trail.visible = !r.standing && vy > 4;
        u.trail.scale.set(1, clamp(vy * 0.18, 0.01, 8), 1);
      }
      if (u.glow) u.glow.scale.setScalar(r.standing ? 1.6 : 3);
      const limbs = u.limbs, w = r.standing ? 0 : Math.sin(this.t * 14 + r.id.length) * 0.12;
      r.fs = (r.fs || 0) + ((r.standing ? 42 : Math.max(0, -r.vel.y)) - (r.fs || 0)) * kp;
      const spr = r.standing ? 0 : clamp((36 - r.fs) / 8, 0, 1), tuck = r.standing ? 0 : clamp((r.fs - 48) / 9, 0, 1);
      if (limbs) {
        // skydiver: arms out and up (spread wider when braking, swept back when diving), legs apart; standing: rest
        const ay = r.standing ? 0 : 1.85 + 0.5 * spr - 1.45 * tuck, ly = r.standing ? 0 : 0.32 + 0.3 * spr - 0.3 * tuck;
        limbs[0].rotation.z = -ay; limbs[1].rotation.z = ay; limbs[2].rotation.z = -ly; limbs[3].rotation.z = ly;
        limbs[0].rotation.x = w; limbs[1].rotation.x = -w; limbs[2].rotation.x = -w * 0.6; limbs[3].rotation.x = w * 0.6;
      }
    }
  }

  // ------------------------------------------------------------ frame
  _frame() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.t += dt;

    if (this._lost && !this.gated) { this.emit('frame', 0); return; }      // solo: the fall waits with the picture
    if (this.level && this.mode !== 'idle') {
      if (!this.paused) {
        this.acc += dt;
        while (this.acc >= PHYS.step) {
          this.acc -= PHYS.step;
          this._step(PHYS.step);
          if (this.mode === 'idle') { this.acc = 0; break; }
        }
      } else this._checkGate();
    }
    if (this.level && this.mode === 'idle') this._clock += dt;
    this._updateCamera(dt);
    if (this.level) {
      const lt = this.levelTime();
      updateDepthLight(lt, this.camera);
      for (const p of this.parts) if (p.update) p.update({ game: this, t: lt, dt, camera: this.camera });
      if (this._animT) this._animT.value = lt;
      if (this.lfx) this.lfx.update(lt, this.camera.position, this.renderer.domElement.height);
      if (this.timedFx) this.timedFx.update(lt, this.camera.position.y);
      if (this.windFx) this.windFx.update(lt);
      if (this.models && this.models.movers.length) this.models.update(lt, MOV.moverPose, this._mpose || (this._mpose = {}));
      this._updateVisibility();
      if (this._wallU) {
        this._wallU.t.value = lt;
        // moving walls: full strength where you stand and look around, calmer during the fall
        const tgt = this.mode === 'playing' ? 0.55 : 1;
        this._wallU.amt.value += (tgt - this._wallU.amt.value) * Math.min(1, dt * 2);
      }
      this._updateVeils(lt);
      if (this._floorU) this._floorU.t.value = lt;
    }
    if (this.mech && this.level) this.mech.update(this.levelTime(), dt, this.camera.position.y, this.ceilingY, this.pos.y);
    this.sfx.rumble(this._ceil && this.mode === 'playing' && !this.paused && !this._deathCam && this.ceilingY != null ? 1 - clamp((this.ceilingY - this.pos.y) / 60, 0, 1) : 0);
    this._updateRemotes(dt);
    if (this._rag && !this.paused) this._rag.update(dt);
    if (this.fx) {
      this.fx.water.material.uniforms.t.value = this.t;
      this.fx.beam.material.uniforms.t.value = this.t;
      this.fx.target.material.opacity = 0.55 + 0.35 * Math.sin(this.t * 4);
      this.fx.target.rotation.y = this.t * 0.5;
      for (const r of this.fx.ripples) {
        const ph = (this.t * 0.6 + r.userData.phase) % 1;
        r.scale.setScalar(1 + ph * 2.4);
        r.material.opacity = (1 - ph) * 0.7;
      }
    }
    if (this.exitFx) { this.exitFx.portalMat.uniforms.t.value = this.t; this.exitFx.beamMat.uniforms.t.value = this.t; }
    if (this.gate) {
      const g = this.gate;
      const k = clamp((this.t - this._gateOpenT) / 0.7, 0, 1), e = k * k * (3 - 2 * k);
      g.a.position.x = g.ax - e * HATCH / 2; g.b.position.x = g.bx + e * HATCH / 2;
      g.a.visible = g.b.visible = k < 1;
    }
    this.sfx.wind(this.mode === 'playing' && !this.paused ? this.vel.length() : 0, this.mode === 'playing' ? this._wind.k : 0);
    this.emit('frame', dt);
    if (this.touchUi) this.touchUi.update(this.touch && this._touchOverlay && !!this.level && this.mode !== 'idle' && !this.paused, this.mode);
    if (!this.level || this.mode === 'idle' || this.paused || document.hidden) this.quality.pause();
    else this.quality.frame(dt, performance.now() - now, this.mode === 'playing' && !this._deathCam);
    if (this._hold || this._lost) return;
    if (this.fogCull) { this.camera.updateMatrixWorld(); this.fogCull.update(this.camera, this.scene.fog); }
    this.renderer.render(this.scene, this.camera);
  }

  // The picture a holiday stage ends on (levels/manifest.json `ending`): the camera stands off on the landing floor, with the
  // player's own figure beside one of its models. p: { beside, toward, fov }: `beside` is the model to stand next to (it is in
  // another place every run), `toward` one that is good to have behind it. null gives the player's eyes back.
  setPostcard(p) {
    if (!p && !this.postcard) return;
    this.postcard = p || null; this._cardT = 0; this._cardAt = null;
    this.removeRemote('postcard');
    if (this.fx && this.fx.beam) this.fx.beam.visible = !p;      // the light over the pool would wash the picture out
    if (!p) { this.camera.fov = this.baseFov; this.camera.updateProjectionMatrix(); }
  }
  // Tries every side of every such model: nothing in the way, its face to us, the pretty thing behind it.
  _postcardSpot(p, tall) {
    const L = this.level, r = tall ? 8.6 : 6.6, side = tall ? 1.9 : 2.7, floor = (x, z) => (this.ground ? this.ground.heightAt(x, z) : 1);
    const mid = (m) => { const s = rotatedSize(m.model, m.rot | 0) || [3, 4, 3]; return { x: m.at[0] + s[0] / 2, z: m.at[2] + s[2] / 2, h: s[1], w: Math.max(s[0], s[2]) / 2 }; };
    const all = (n) => (L.models || []).filter((m) => m.model === n && m.at[1] < 6), back = all(p.toward).map(mid)[0];
    const clear = (a, b, skip) => { for (let k = 0.03; k < 1 - skip; k += 0.03) if (this._solidPt(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k)) return false; return true; };
    let best = null;
    for (const m of all(p.beside)) {
      const c = mid(m), g = floor(c.x, c.z), f = [[0, 1], [-1, 0], [0, -1], [1, 0]][(m.rot | 0) & 3];
      for (let k = 0; k < 36; k++) for (const s of [1, -1]) {
        const a = k * Math.PI / 18, dx = Math.cos(a), dz = Math.sin(a), rx = dz * s, rz = -dx * s;      // from the model to the camera; the figure's side
        const me = [c.x + rx * side + dx * 0.4, 0, c.z + rz * side + dz * 0.4], cam = [c.x + rx * side * 0.45 + dx * r, 0, c.z + rz * side * 0.45 + dz * r];
        if (cam[0] < 1 || cam[2] < 1 || cam[0] > L.W - 1 || cam[2] > L.D - 1 || me[0] < 1 || me[2] < 1 || me[0] > L.W - 1 || me[2] > L.D - 1) continue;
        me[1] = floor(me[0], me[2]) + PHYS.hy; cam[1] = Math.max(floor(cam[0], cam[2]), g) + 1.9;
        const P = this.pool, wet = P && me[0] > P.x0 - 0.5 && me[0] < P.x1 + 0.5 && me[2] > P.z0 - 0.5 && me[2] < P.z1 + 0.5;
        if (wet || Math.abs(me[1] - PHYS.hy - g) > 0.8) continue;
        if ([[0, 0], [0.45, 0], [-0.45, 0], [0, 0.45], [0, -0.45]].some(([x, z]) => this._solidPt(cam[0] + x, cam[1], cam[2] + z) || this._solidPt(me[0] + x, me[1], me[2] + z) || this._solidPt(me[0] + x, me[1] + 0.7, me[2] + z))) continue;
        const head = [c.x, g + c.h * 0.75, c.z], reach = c.w / r + 0.06;
        if (!clear(cam, head, reach) || !clear(cam, [c.x, g + 1.2, c.z], reach) || !clear(cam, [me[0], me[1] + 0.6, me[2]], 0.06) || !clear(cam, [me[0], me[1] - 0.4, me[2]], 0.06)) continue;
        let v = dx * f[0] + dz * f[1];
        if (back) { const bx = back.x - cam[0], bz = back.z - cam[2], l = Math.hypot(bx, bz) || 1; v += 1.6 * Math.max(0, -(bx * dx + bz * dz) / l) + (l > r + 2 ? 0.3 : -1); }
        // a lamp post or somebody else's back in front of the two of them, or right before the lens
        const at = (q, o, y) => [q[0] + rx * o, q[1] + y, q[2] + rz * o], eye = [c.x + rx * side * 0.45, g + 1.6, c.z + rz * side * 0.45];
        for (const o of [-1.1, -0.6, 0.6, 1.1]) if (!clear(cam, at([c.x, g, c.z], o, 1), reach)) v -= 0.5;
        for (const o of [-0.5, 0.5]) for (const y of [-0.4, 0.5]) if (!clear(cam, at(me, o, y), 0.06)) v -= 0.5;
        for (let o = -5; o <= 5; o += 0.5) if (Math.abs(o) > 2.4 && !clear(cam, at(eye, o, 0.6), 0.35)) v -= 0.25;
        if (!best || v > best.v) best = { v, cam, me, yaw: Math.atan2(-dx, -dz), look: [c.x + rx * side * 0.45, g + (tall ? 1.7 : 1.9), c.z + rz * side * 0.45], right: [rx, rz] };
      }
    }
    return best;
  }
  _postcardView(dt) {
    const p = this.postcard, cam = this.camera, tall = cam.aspect < 1;
    if (!this._cardAt || this._cardAt.tall !== tall) { this._cardAt = { tall, spot: this._postcardSpot(p, tall) }; this.removeRemote('postcard'); }
    const S = this._cardAt.spot;
    if (!S) return false;                 // nowhere to stand: the player's own eyes will do
    this._cardT += dt;
    this.updateRemote('postcard', { x: S.me[0], y: S.me[1], z: S.me[2], yaw: S.yaw, skin: this.skin, mode: 'landed' }, { name: ' ' });
    const u = this.remotes.get('postcard').obj.userData;
    for (const k of ['tag', 'glow', 'trail']) if (u[k]) u[k].visible = false;
    const a = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : Math.sin(this._cardT * 0.25) * 0.3, fov = tall ? 62 : p.fov || 50;
    cam.position.set(S.cam[0] + S.right[0] * a, S.cam[1], S.cam[2] + S.right[1] * a); cam.up.set(0, 1, 0); cam.lookAt(S.look[0], S.look[1], S.look[2]);
    if (cam.fov !== fov) { cam.fov = fov; cam.updateProjectionMatrix(); }
    this._setUnderwater(false);
    return true;
  }

  _updateCamera(dt) {
    if (this.lettering && this.lettering.view(dt)) return;   // brand hook: the title looks straight down through the name
    if (this.postcard && this.mode === 'landed' && this._postcardView(dt)) return;
    const cam = this.camera, L = this.level;
    if (!L || this.mode === 'idle') {
      this.idleT += dt;
      const W = L ? L.W : 28, D = L ? L.D : 28, H = L ? L.H : 360;
      const t = this.idleT;
      const span = Math.max(20, H - 30);
      const y = H - 4 - ((t * 7) % span);
      cam.position.set(W / 2 + Math.sin(t * 0.21) * W * 0.18, y, D / 2 + Math.cos(t * 0.17) * D * 0.18);
      cam.rotation.set(-1.15, t * 0.12, 0);
      if (cam.fov !== this.baseFov) { cam.fov = this.baseFov; cam.updateProjectionMatrix(); }
      this._setUnderwater(false);
      return;
    }
    if (this._deathCam) {
      const D = this._deathCam, k = clamp(D.t / 0.22, 0, 1), e = k * k * (3 - 2 * k);
      cam.position.lerpVectors(D.from, D.spot, e);
      cam.lookAt(D.at);
      if (Math.abs(cam.fov - this.baseFov) > 0.05) { cam.fov += (this.baseFov - cam.fov) * (1 - Math.exp(-dt * 8)); cam.updateProjectionMatrix(); }
      return;
    }
    // view angles
    if (this._edgeTurn && !this.locked && !this.paused) this.yaw -= this._edgeTurn * 2.6 * dt;
    let ty, tp;
    if (this.mode === 'playing') {
      if (this._tiltT > 0) {
        // one-off tip toward the shaft right after leaving the deck; mouse input still adds on top
        this._tiltT -= dt;
        this.pitch += (FALL_PITCH - this.pitch) * (1 - Math.exp(-dt * 9));
      } else if (this.touch) this.pitch += (FALL_PITCH - this.pitch) * (1 - Math.exp(-dt * 9));   // a thumb steers, it never turns the view (section 40)
      ty = this.yaw; tp = this.pitch;
    } else {
      if (this.mode === 'landed' && !this._userLooked) {
        const { f, s } = this._keyAxes();
        if (f || s) this._userLooked = true;   // moving counts as taking control: never turn the view under the player
      }
      if (this.mode === 'landed' && !this._userLooked && this.t - this._landT > 0.6 && this.exit) {
        // gentle look-around after the splash (cancelled by any mouse or key input): face the exit, level the view
        const k = 1 - Math.exp(-dt * 1.3);
        const E = this.exit, dx = E.door.x - this.pos.x, dz = E.door.z - this.pos.z;
        this.yaw += angDiff(Math.atan2(-dx, -dz), this.yaw) * k;
        this.pitch += (-0.12 - this.pitch) * k;
      }
      ty = this.yaw; tp = this.pitch;
    }
    if (this._camBlend > 0) {
      this._camBlend -= dt;
      const k = 1 - Math.exp(-dt * 10);
      this.camYaw += angDiff(ty, this.camYaw) * k;
      this.camPitch += (tp - this.camPitch) * k;
      if (this._camBlend <= 0) { this.camYaw = ty; this.camPitch = tp; }
    } else { this.camYaw = ty; this.camPitch = tp; }

    const speed = this.mode === 'playing' ? -this.vel.y : 0;
    const kick = clamp((speed - 20) / 40, 0, 1);
    const targetFov = this.baseFov + kick * (this.baseFov > WIDE_FOV + 1 ? Math.min(24, TALL_MAX - this.baseFov) : 24);
    if (Math.abs(cam.fov - targetFov) > 0.05) {
      cam.fov += (targetFov - cam.fov) * (1 - Math.exp(-dt * 4));
      cam.updateProjectionMatrix();
    }
    // smooth (not per-frame random) shake
    this.shake = Math.max(0, this.shake - dt * 1.6);
    const sh = this.shake * this.shake * 0.6 + kick * kick * 0.02;
    const t = this.t;
    const n1 = Math.sin(t * 37.1) * 0.6 + Math.sin(t * 23.7) * 0.4, n2 = Math.sin(t * 31.3 + 1.7) * 0.6 + Math.sin(t * 19.1) * 0.4;
    // walking bob
    const hs = Math.hypot(this.vel.x, this.vel.z);
    let bob = 0;
    if (this.mode !== 'playing' && this.grounded && hs > 0.5) { this._walkPh += dt * hs * 2.2; bob = Math.sin(this._walkPh) * 0.035 * Math.min(1, hs / PHYS.walk); }
    // auto step-up: the body pops up a slab, the eye follows smoothly
    if (this._stepCam > 0) { this._stepCam = Math.min(0.6, this._stepCam) * Math.exp(-dt * 16); if (this._stepCam < 1e-3) this._stepCam = 0; }
    // on a sculpted landing floor the eye follows the surface you see, not the half blocks under it
    let rise = 0; if (this.mode !== 'playing' && this.grounded && this.ground && this.ground.sculpted) { const d = this.ground.heightAt(this.pos.x, this.pos.z) - (this.pos.y - PHYS.hy); if (Math.abs(d) < 0.6) rise = d; }
    this._rise = (this._rise || 0) + (rise - (this._rise || 0)) * (1 - Math.exp(-dt * 12));
    cam.position.set(this.pos.x + n1 * sh * 0.5, this.pos.y + PHYS.eye + bob + this._rise - this._stepCam - (this._landDip || 0) + n2 * sh * 0.5, this.pos.z + n2 * sh * 0.5);
    // wind zones lean the view a little toward where the wind pushes you
    const lean = this.mode === 'playing' ? ((this._pushX || 0) * Math.cos(this.camYaw) - (this._pushZ || 0) * Math.sin(this.camYaw)) / 4.5 : 0;
    this._lean = (this._lean || 0) + (lean - (this._lean || 0)) * (1 - Math.exp(-dt * 5));
    cam.rotation.set(this.camPitch + n2 * sh * 0.05, this.camYaw, n1 * sh * 0.07 - this._lean * 0.07);
    const P = this.pool;
    this._setUnderwater(!!P && cam.position.y < WATER_SURF && cam.position.x > P.x0 && cam.position.x < P.x1 && cam.position.z > P.z0 && cam.position.z < P.z1);
  }
  _setUnderwater(u) {
    if (u === this._underwater || !this.scene.fog || !this._fogBase) return;
    this._underwater = u;
    const f = this.scene.fog, b = this._fogBase;
    if (u) { f.color.copy(this._fogWater); f.near = 0.1; f.far = 7; }
    else { f.color.copy(b.color); f.near = b.near; f.far = b.far; }
  }
}
