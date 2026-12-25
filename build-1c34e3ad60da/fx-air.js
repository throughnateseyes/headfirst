// HEADFIRST air and light (docs/DEPTH.md section 36): what hangs in the shaft and how light falls through it.
//   particles   snow, dust, plankton, bubbles, sparks, rain, speed lines, puffs of veil: one instanced draw. Each one is
//               a seed; the vertex shader places it from the seed, the level clock and the camera, wrapped in a box
//               around the player, then stretches it along its motion relative to the eye. No per-frame CPU.
//   shafts      daylight falling from the open hatch, thinning with depth: one instanced draw
//   halos       a soft glow in the air round everything that shines: one instanced draw
//   grade       high detail only: a 2x-multiply quad (vignette and a theme tint) inside the normal pass, no extra target
//   splash      crown, droplets, mist and plunge bubbles at the landing (two draws, only for two seconds)
// Also here: fog that is paler above and deeper below (same distances), with dithering so dark gradients do not band.
// Pure decoration: nothing in this file is read by physics. The shaders live in fx-air-glsl.js.
import * as THREE from 'three';
import { Q } from './quality.js';
import { depthStyle } from './depth-style.js';
import { noise3D } from './fx-veil.js';
import { windSpeed } from './fx-wind.js';
import { safeColor } from './build-util.js';
import { RU } from './fx-react.js';
import { AIR_VS, AIR_FS, SHAFT_VS, SHAFT_FS, HALO_VS, HALO_FS, GRADE_VS, GRADE_FS, SPLASH_VS, CROWN_VS, CROWN_FS, patchFog } from './fx-air-glsl.js';

patchFog(THREE.ShaderChunk);
const QUIET = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------------------------------------------------------------- what hangs in the air, per theme
const K = { flake: 0, mote: 1, ember: 2, bubble: 3, spark: 4, plankton: 5, line: 6, puff: 7, wisp: 8, rain: 9, thread: 10, blow: 11 };
// [kind, how many, box width (0 = the whole shaft), box height, size from, to, rise (blocks/s), sway, alpha, additive 0..1, colours]
// colours: a hex, or a theme colour: sun, ambient, fog, water, glow (the stage's accent). 'blow' only shows inside wind.
const AIR = {
  snow: [
    ['flake', 340, 11, 26, 0.022, 0.06, -1.5, 0.5, 0.95, 0.15, ['#ffffff', '#ffffff', 'sun']],
    ['flake', 540, 0, 60, 0.04, 0.085, -1.9, 0.9, 0.9, 0.15, ['#ffffff', 'sun']],
    ['flake', 520, 0, 130, 0.07, 0.12, -2.3, 1.2, 0.7, 0.2, ['#ffffff', 'sun', 'ambient']],
    ['blow', 260, 0, 60, 0.03, 0.065, 0, 0.3, 0.85, 0.2, ['#ffffff']],
  ],
  dust: [
    ['mote', 380, 10, 22, 0.011, 0.032, -0.12, 0.35, 0.85, 0.7, ['sun', '#e8b27a', '#c98f5c']],
    ['mote', 320, 0, 44, 0.02, 0.05, 0.1, 0.6, 0.65, 0.7, ['sun', '#d9b08a']],
    ['ember', 170, 0, 70, 0.03, 0.075, 1.7, 0.8, 0.95, 0.85, ['#ff7a2a', '#ff5a1c', '#ff9a4a']],
    ['blow', 180, 0, 50, 0.02, 0.04, 0.2, 0.4, 0.55, 0.7, ['sun']],
  ],
  plankton: [
    ['plankton', 320, 12, 24, 0.018, 0.045, 0.12, 0.5, 0.8, 0.9, ['glow', '#8affc8', '#c79bff']],
    ['plankton', 380, 0, 60, 0.04, 0.085, 0.2, 0.9, 0.65, 0.9, ['glow', '#7dffd0', '#b48cff']],
    ['bubble', 70, 0, 44, 0.05, 0.16, 2.4, 0.5, 0.6, 0.6, ['#d8fbff', 'glow']],
    ['blow', 160, 0, 50, 0.025, 0.05, 0.6, 0.4, 0.6, 0.8, ['#c8fff0', 'glow']],
  ],
  bubbles: [
    ['bubble', 110, 0, 44, 0.05, 0.17, 2.6, 0.55, 0.65, 0.55, ['#e2fbff', '#bff0ea']],
    ['bubble', 60, 9, 22, 0.02, 0.05, 1.9, 0.3, 0.6, 0.6, ['#e2fbff']],
    ['mote', 320, 11, 24, 0.013, 0.034, 0.08, 0.5, 0.6, 0.6, ['sun', '#bfe9e2']],
    ['mote', 260, 0, 56, 0.028, 0.06, 0.12, 0.8, 0.55, 0.6, ['sun', 'ambient']],
    ['blow', 170, 0, 50, 0.025, 0.06, 0.8, 0.5, 0.6, 0.7, ['#d8f6f2']],
  ],
  wisp: [
    ['wisp', 60, 0, 110, 1.0, 2.8, -0.1, 1.5, 0.34, 0.1, ['#ffffff']],
    ['mote', 190, 12, 26, 0.014, 0.032, -0.35, 0.8, 0.75, 0.2, ['#ffffff', 'sun']],
    ['mote', 190, 0, 70, 0.03, 0.055, -0.4, 1.4, 0.65, 0.2, ['#ffffff', 'sun']],
    ['blow', 160, 0, 60, 0.025, 0.05, -0.2, 0.5, 0.7, 0.2, ['#ffffff']],
  ],
  glitter: [
    ['spark', 130, 12, 26, 0.016, 0.04, -0.25, 0.5, 0.9, 0.9, ['sun', '#ffe2b4', '#ffd0ee']],
    ['mote', 320, 0, 60, 0.025, 0.055, -0.15, 0.7, 0.75, 0.85, ['sun', '#ffe9c8', '#dcb8ff']],
    ['spark', 150, 0, 80, 0.05, 0.1, -0.3, 0.9, 0.8, 0.9, ['#ffd0ee', '#dcb8ff', '#ffe2b4']],
    ['blow', 160, 0, 50, 0.02, 0.045, -0.2, 0.4, 0.6, 0.8, ['sun', '#ffffff']],
  ],
  rain: [
    ['rain', 460, 13, 34, 0.008, 0.013, -19, 0.0, 0.6, 0.45, ['#c4cdf2', 'sun']],
    ['rain', 460, 0, 70, 0.014, 0.024, -22, 0.0, 0.5, 0.45, ['#aab4e0', 'sun']],
    ['wisp', 46, 0, 110, 1.2, 3.0, -0.3, 1.8, 0.26, 0.0, ['ambient', 'fog']],
    ['blow', 160, 0, 60, 0.014, 0.03, -3, 0.3, 0.55, 0.4, ['#c9d2f4']],
  ],
  spark: [
    ['spark', 170, 12, 26, 0.03, 0.075, 0.3, 0.6, 0.85, 0.9, ['rainbow']],
    ['spark', 280, 0, 80, 0.06, 0.13, 0.4, 1.0, 0.75, 0.9, ['rainbow']],
    ['thread', 90, 0, 64, 0.014, 0.024, 0.5, 1.0, 0.6, 0.7, ['rainbow']],
    ['blow', 150, 0, 60, 0.02, 0.045, 0.3, 0.4, 0.6, 0.8, ['rainbow', '#ffffff']],
  ],
};
// light per air: shafts { how many, reach in blocks, strength, waver 0..1, colour }, halo strength, grade { edge tint, strength, middle lift }
const LIGHT = {
  snow: { n: 11, reach: 120, a: 0.36, waver: 0.1, col: ['sun', '#ffffff', 0.4], halo: 0.7, edge: ['#1c3a78', 0.62], lift: 1.03 },
  dust: { n: 9, reach: 80, a: 0.42, waver: 0.05, col: ['sun', '#ffd9a8', 0.5], halo: 0.95, edge: ['#2a1408', 0.8], lift: 1.05 },
  plankton: { n: 10, reach: 130, a: 0.36, waver: 0.6, col: ['glow', 'sun', 0.35], halo: 0.8, edge: ['#0a1038', 0.7], lift: 1.04 },
  bubbles: { n: 12, reach: 170, a: 0.36, waver: 0.55, col: ['sun', 'glow', 0.5], halo: 0.8, edge: ['#05303a', 0.68], lift: 1.04 },
  wisp: { n: 9, reach: 190, a: 0.3, waver: 0.05, col: ['sun', '#ffffff', 0.2], halo: 0.4, edge: ['#4a86d8', 0.3], lift: 1.02 },
  glitter: { n: 10, reach: 110, a: 0.32, waver: 0.12, col: ['sun', '#ffe9c8', 0.4], halo: 0.8, edge: ['#2a0f4a', 0.66], lift: 1.04 },
  rain: { n: 7, reach: 90, a: 0.26, waver: 0.1, col: ['sun', '#cfd4ff', 0.6], halo: 0.6, edge: ['#1a1838', 0.75], lift: 1.0 },
  spark: { n: 10, reach: 110, a: 0.3, waver: 0.2, col: ['ambient', '#ffffff', 0.4], halo: 0.8, edge: ['#1e1050', 0.62], lift: 1.04 },
};

// ---------------------------------------------------------------- helpers
const srgb = (c) => { const o = {}; c.getRGB(o, THREE.SRGBColorSpace); return [o.r, o.g, o.b]; };
const lum = (c) => { const [r, g, b] = srgb(c); return r * 0.3 + g * 0.59 + b * 0.11; };
// Many small quads in one plain mesh. Not instanced: weak graphics chips are slow at instances of four corners.
function quad(corners) { const g = new THREE.BufferGeometry(); g.userData.corners = corners; return g; }
/** Adds a value per quad (`a`: `s` numbers for each), repeated on its four corners. The first one sets how many quads there are. */
function inst(g, name, a, s) {
  const n = a.length / s, out = new Float32Array(n * 4 * s);
  for (let i = 0; i < n; i++) for (let c = 0; c < 4; c++) for (let k = 0; k < s; k++) out[(i * 4 + c) * s + k] = a[i * s + k];
  g.setAttribute(name, new THREE.BufferAttribute(out, s));
  if (g.index) return;
  const C = g.userData.corners, pos = new Float32Array(n * 12), idx = new (n * 4 > 65535 ? Uint32Array : Uint16Array)(n * 6);
  for (let i = 0; i < n; i++) { pos.set(C, i * 12); idx.set([0, 1, 2, 0, 2, 3].map((v) => v + i * 4), i * 6); }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.userData.n = n;
}
const show = (m, n) => m.geometry.setDrawRange(0, 6 * Math.min(n, m.geometry.userData.n));
const STREAK = [0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0];
// colour comes out already times alpha: alpha 0 adds light, alpha 1 covers, anything between is a mix of the two
function layer(g, vertexShader, fragmentShader, uniforms, order) {
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false, side: THREE.DoubleSide, premultipliedAlpha: true }));
  m.frustumCulled = false; m.renderOrder = order; m.matrixAutoUpdate = false;
  return m;
}

export class Air {
  constructor(game, level) {
    const th = level.theme || {}, group = game.levelGroup, style = depthStyle(level, 'wall');
    this.game = game; this.level = level;
    let air = AIR[style.air] ? style.air : 'dust';
    if (air === 'wisp' && lum(safeColor(th.sky, '#0b1020')) < 0.35) air = 'rain';   // the sky art under a dark sky is a storm
    this.air = air;
    const light = LIGHT[air], dark = !!game._vis;
    const named = { sun: safeColor(th.sun, '#ffffff'), ambient: safeColor(th.ambient, '#8899bb'), fog: safeColor(th.fog || th.sky, '#0b1020'), water: safeColor(th.waterColor, '#3fa9ff'), glow: style.glow.clone() };
    this.pick = (n) => (named[n] || safeColor(n, '#ffffff')).clone();
    let seed = 1234567;
    this.rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    // the colour of the air shifts a little on the way down: daylight at the top, the pool's colour at the bottom
    this.baseFog = game._fogBase ? game._fogBase.color.clone() : named.fog.clone();
    const bl = Math.min(1, lum(this.baseFog) * 2);
    this.topFog = this.baseFog.clone().lerp(named.sun, 0.02 + 0.07 * bl);
    this.lowFog = this.baseFog.clone().lerp(named.water, 0.05 + 0.05 * bl);

    const V4 = (n) => Array.from({ length: n }, () => new THREE.Vector4(-1e4, -1e4, 0, 0));
    this.u = {
      t: { value: 0 }, vel: { value: new THREE.Vector3() }, shaft: { value: new THREE.Vector2(level.W, level.D) }, res: { value: new THREE.Vector2(1280, 720) },
      fogR: { value: new THREE.Vector2(30, 160) }, glowR: { value: new THREE.Vector2(30, 160) }, bias: { value: 0 }, zone: { value: V4(3) },
      veil: { value: V4(2) }, veilC: { value: [new THREE.Vector3(1, 1, 1), new THREE.Vector3(1, 1, 1)] }, lineK: { value: 0 }, lineD: { value: 0 },
      lamp: { value: dark ? 0.12 : 0.35 + 0.65 * Math.min(1, lum(named.ambient) * 1.6) }, topY: { value: level.H }, clearY: { value: 1e5 }, eddy: { value: 1 }, noise: { value: noise3D() },
      ...RU,                                                                                   // the world answering a fall (fx-react.js)
    };
    group.add(this.points = this._particles(air, named, level));
    group.add(this.shafts = this._shafts(light, level, dark));
    this.halos = this._halos(level, named.water, light.halo * (bl >= 1 ? 0.6 : 1));
    if (this.halos) group.add(this.halos);
    group.add(this.grade = this._grade(light));
    this._splashLayers(group, named.water);

    // the bands the particles answer to
    this.zones = (Array.isArray(level.zones) ? level.zones : []).filter((z) => z && z.kind === 'wind' && Array.isArray(z.push) && +z.y1 > +z.y0)
      .map((z) => ({ y: (+z.y0 + +z.y1) / 2, v: new THREE.Vector4(+z.y0, +z.y1, (+z.push[0] || 0) * windSpeed(z), (+z.push[1] || 0) * windSpeed(z)) }));
    this.veils = (game.veils ? game.veils.list : []).map((v) => ({ y: (v.y0 + v.y1) / 2, v: new THREE.Vector4(v.y0, v.y1, v.density, 0), c: new THREE.Vector3(...srgb(v.color)) }));
    this._tune = () => this._quality();
    Q.onChange.add(this._tune);
    this._quality();
  }

  _quality() {
    const low = Q.tier === 'low', p = low ? Q.particles * 0.7 : Q.particles;                // low: fewer specks, no eddies at the walls, only the larger glows
    show(this.points, this.lines + Math.round((this.count - this.lines) * p));
    this.u.eddy.value = low ? 0 : 1;
    if (this.halos) show(this.halos, Math.round(this.halos.geometry.userData.n * (low ? 0.4 : 1)));
    show(this.shafts, Math.max(4, Math.round(this.shafts.geometry.userData.n * Math.min(1, p + 0.15))));
    this.grade.visible = Q.tier === 'high';
    if (this._q && this._q !== Q.tier && this.game.veils) this.game.veils.requality();
    this._q = Q.tier;
  }

  _particles(air, named, level) {
    const { rnd, pick } = this, scale = Math.min(1.7, (level.W * level.D) / (28 * 28));   // a wider shaft holds as much air per block
    const rows = AIR[air].map((r) => [...r]);
    const pale = '#' + named.sun.clone().lerp(new THREE.Color('#ffffff'), 0.35).getHexString();
    rows.push(['line', 200, 13, 40, 0.012, 0.022, 0, 0, 0.68, 0.75, [pale]]);
    if (this.game.veils) rows.push(['puff', 110, 20, 30, 0.8, 2.8, 0, 0.4, 1, 0.0, ['#ffffff']]);
    const warm = named.fog.r > named.fog.b * 2.2 && named.fog.r > 0.03;                    // a stage on fire: more embers
    const list = [], slow = QUIET ? 0.5 : 1;
    for (const [kind, count, bx, by, s0, s1, rise, sway, alpha, add, cols] of rows) {
      const n = Math.round(count * (bx > 0 ? 1 : scale) * (QUIET ? 0.45 : 1) * (warm && kind === 'ember' ? 2.2 : 1));
      for (let i = 0; i < n; i++) {
        let c = cols[i % cols.length];
        if (c === 'rainbow') {
          let h = rnd() * 0.84; if (h > 0.08) h += 0.1;                                    // no yellow: that is the keys' colour
          c = new THREE.Color().setHSL(h % 1, 0.9, 0.68);
          if (named.fog.r > named.fog.b * 1.5) c.lerp(named.water, 0.55);
        } else c = pick(c);
        const vary = 0.7 + rnd() * 0.6;
        list.push({
          o: kind === 'line' && i < n * 0.5 ? -1 : rnd(), s: [rnd(), rnd(), rnd(), rnd()], k: [K[kind], bx, by, s0 + (s1 - s0) * rnd() ** 1.6],
          v: [rise * vary * slow, sway * vary, alpha * (0.55 + 0.45 * rnd()) * (kind === 'line' && QUIET ? 0.5 : 1), add], c: srgb(c),
        });
      }
    }
    list.sort((a, b) => a.o - b.o);                                                        // any first part of the list is a fair sample of it
    this.count = list.length; this.lines = list.filter((p) => p.o < 0).length;
    const g = quad(STREAK);
    for (const [n, k, s] of [['aS', 's', 4], ['aK', 'k', 4], ['aV', 'v', 4], ['aC', 'c', 3]]) inst(g, n, list.flatMap((p) => p[k]), s);
    return layer(g, AIR_VS, AIR_FS, this.u, 5);
  }

  _shafts(light, level, dark) {
    const { rnd, pick, u } = this, h = this.game.hatch || { cx: level.W / 2, cz: level.D / 2 }, B = [], Dd = [];
    const a0 = rnd() * 6.28, tilt = 0.035;
    for (let i = 0; i < light.n; i++) {
      const gx = ((i * 0.7548777) % 1) - 0.5, gz = ((i * 0.5698403) % 1) - 0.5;            // evenly spread over the opening (R2 sequence)
      const x = h.cx + gx * 8.5, z = h.cz + gz * 8.5, len = light.reach * (0.7 + 0.6 * rnd());
      // lean with the sun, open out a little, never into a wall
      const ex = Math.min(level.W - 1.5, Math.max(1.5, x + (Math.cos(a0) * tilt + gx * 0.1) * len));
      const ez = Math.min(level.D - 1.5, Math.max(1.5, z + (Math.sin(a0) * tilt + gz * 0.1) * len));
      B.push(x, level.H + 1.5, z, 0.7 + 1.5 * rnd()); Dd.push((ex - x) / len, (ez - z) / len, len, rnd());
    }
    const c = pick(light.col[0]).lerp(pick(light.col[1]), light.col[2]), g = quad([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]);
    inst(g, 'aB', B, 4); inst(g, 'aD', Dd, 4);
    return layer(g, SHAFT_VS, SHAFT_FS, { t: u.t, noise: u.noise, clearY: u.clearY, fogR: dark ? u.glowR : u.fogR, col: { value: new THREE.Vector3(...srgb(c)) }, str: { value: light.a * (dark ? 1.3 : 1) }, waver: { value: light.waver } }, 3);
  }

  // Everything that shines: the lights of lamps, crystals and fires, and the glowing blocks, gathered into clumps.
  _halos(level, water, str) {
    const src = [], lfx = this.game.lfx;
    const push = (x, y, z, c, r, fl = 0) => { if (!src.some((s) => Math.abs(s.y - y) < 2.2 && Math.abs(s.x - x) < 2.2 && Math.abs(s.z - z) < 2.2)) src.push({ x, y, z, c, r, fl }); };
    for (const l of (lfx && lfx.lightSrc) || []) push(l.x, l.y, l.z, srgb(l.color), Math.min(5.5, 2.2 + (l.distance || 8) * 0.2), l.flicker ? 1 + (l.seed || 0) % 5 : 0);
    const glow = (level.materials || []).map((m) => (m && +m.emissive > 0.3 ? srgb(safeColor(m.color, '#ffffff')) : null));
    if (glow.some(Boolean) && level.voxels) {
      const { W, D, voxels } = level, cells = new Map(), S = 4;
      for (let i = 0, n = voxels.length; i < n; i++) {
        const v = voxels[i]; if (v === 0 || v > 254 || !glow[v]) continue;
        const x = i % W, z = Math.floor(i / W) % D, y = Math.floor(i / (W * D));
        const k = ((y / S) | 0) * 4096 + ((z / S) | 0) * 64 + ((x / S) | 0);
        let c = cells.get(k); if (!c) cells.set(k, c = { n: 0, x: 0, y: 0, z: 0, v });
        c.n++; c.x += x + 0.5; c.y += y + 0.5; c.z += z + 0.5;
      }
      const used = [];                                                                     // the biggest clumps of every 20 blocks of height, so no part of the fall is left out
      for (const c of [...cells.values()].sort((a, b) => b.n - a.n)) {
        const part = Math.floor(c.y / c.n / 20);
        if ((used[part] = (used[part] || 0) + 1) > 24) continue;
        push(c.x / c.n, c.y / c.n, c.z / c.n, glow[c.v], 2.4 + Math.min(2.4, Math.sqrt(c.n) * 0.5));
      }
    }
    if (this.game.pool) { const P = this.game.pool; src.push({ x: (P.x0 + P.x1) / 2, y: 2, z: (P.z0 + P.z1) / 2, c: srgb(water), r: 7, fl: 0 }); }
    this.haloSrc = src;
    if (!src.length) return null;
    const g = quad([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]);
    inst(g, 'aB', src.flatMap((s) => [s.x, s.y, s.z, s.r]), 4); inst(g, 'aC', src.flatMap((s) => [...s.c, s.fl]), 4);
    const land = this.game.ground; inst(g, 'aF', src.map((s) => (land && s.y < 14 ? Math.min(s.y - 0.3, land.heightAt(s.x, s.z)) : -99)), 1);
    return layer(g, HALO_VS, HALO_FS, { ...RU, t: this.u.t, glowR: this.u.glowR, clearY: this.u.clearY, str: { value: str * Math.min(1, 0.45 + 0.2 * level.H / src.length) } }, 4);   // where everything glows, each thing glows less
  }

  _grade(light) {
    const e = srgb(safeColor(light.edge[0])), m = Math.max(...e), g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    const q = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: { edge: { value: new THREE.Vector3(...e.map((v) => 0.35 + 0.6 * (v / m))) }, k: { value: light.edge[1] }, lift: { value: light.lift }, aspect: { value: 1.78 }, amt: { value: 0 } },
      vertexShader: GRADE_VS, fragmentShader: GRADE_FS, transparent: true, depthTest: false, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.SrcColorFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    }));
    q.frustumCulled = false; q.renderOrder = 900;
    return q;
  }

  _splashLayers(group, water) {
    const rnd = this.rnd, S = [], k = [], p = Math.max(0.5, Q.particles);
    [150 * p, 16 * p, 60 * p].forEach((c, kind) => {
      for (let i = 0; i < c; i++) {
        S.push(kind === 0 ? (Math.floor(rnd() * 11) + 0.5 + (rnd() - 0.5) * 0.7) / 11 : rnd(), rnd(), rnd(), rnd());
        k.push(kind, kind === 1 ? 0.7 + rnd() * 0.7 : kind === 2 ? 0.02 + rnd() * 0.05 : 0.018 + rnd() ** 2 * 0.05);
      }
    });
    const g = quad(STREAK); inst(g, 'aS', S, 4); inst(g, 'aK', k, 2);
    const U = this.sp = { pw: { value: 1 }, age: { value: 9 }, at: { value: new THREE.Vector3() }, res: this.u.res, col: { value: new THREE.Vector3(...srgb(water)) }, noise: this.u.noise, t: this.u.t };
    const N = 88, R = 7, pos = [], idx = [];
    for (let j = 0; j < R; j++) for (let i = 0; i <= N; i++) pos.push(i / N, j / (R - 1), 0);
    for (let j = 0; j < R - 1; j++) for (let i = 0; i < N; i++) { const a = j * (N + 1) + i; idx.push(a, a + 1, a + N + 1, a + 1, a + N + 2, a + N + 1); }
    const cg = new THREE.BufferGeometry(); cg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); cg.setIndex(idx);
    group.add(this.drops = layer(g, SPLASH_VS, AIR_FS, U, 6), this.crown = layer(cg, CROWN_VS, CROWN_FS, U, 6));
  }
  /** The player hits the water at (x, y, z). */
  splash(x, y, z) { this.sp.age.value = 0; this.sp.at.value.set(x, y, z); }

  update({ game, t, dt, camera }) {
    const U = this.u, cam = camera.position, falling = game.mode === 'playing' && !game._deathCam, cv = game.renderer.domElement;
    U.t.value = t;
    U.res.value.set(cv.width, cv.height);
    const G = this.grade.material.uniforms, idle = game.mode === 'idle', lay = idle && game.lettering && game.lettering.lay;
    G.aspect.value = cv.width / Math.max(1, cv.height);
    G.amt.value = idle ? 0 : Math.min(1, G.amt.value + dt * 2);                            // the title keeps its own colours; the grade eases in with the run
    U.clearY.value = lay ? lay.eye - Math.max(...lay.words.map((w) => w.D)) : 1e5;
    if (!game.paused) {
      // the speed of the eye, eased so streaks never snap; it holds still with the game while paused
      const k = 1 - Math.exp(-dt * 12), v = U.vel.value, sp = falling ? -game.vel.y : 0;
      v.x += ((falling ? game.vel.x : 0) - v.x) * k; v.z += ((falling ? game.vel.z : 0) - v.z) * k;
      v.y += ((falling ? game.vel.y : game.mode === 'idle' ? -7 : 0) - v.y) * k;
      U.lineK.value += (Math.min(1, Math.max(0, (sp - 18) / 40)) - U.lineK.value) * (1 - Math.exp(-dt * 10));
      U.lineD.value = Math.min(1, Math.max(0.18, 0.18 + (sp - 20) / 45));                   // sparse when braking, thick when diving
      if (this.sp.age.value < 9) this.sp.age.value += dt * 0.75;   // a little slower than life: you surface into the last of it
    }
    // keep the box of air where you are looking: most of it ahead of you
    U.bias.value += (-camera.matrixWorld.elements[9] * 0.36 - U.bias.value) * Math.min(1, dt * 4);
    const near = (list, n, set) => { if (!list.length) return; list.sort((a, b) => Math.abs(a.y - cam.y) - Math.abs(b.y - cam.y)); for (let i = 0; i < n && i < list.length; i++) set(i, list[i]); };
    near(this.zones, 3, (i, z) => U.zone.value[i].copy(z.v));
    near(this.veils, 2, (i, v) => { U.veil.value[i].copy(v.v); U.veilC.value[i].copy(v.c); });
    // colour of the air by depth (the engine's veils and water start from _fogBase)
    const f = game.scene.fog, b = game._fogBase, V = game._vis;
    if (f && b) {
      if (!V) {
        const k = Math.min(1, Math.max(0, cam.y / this.level.H));
        b.color.copy(this.baseFog).lerp(k > 0.5 ? this.topFog : this.lowFog, Math.abs(k - 0.5) * 2);
        if (!game._underwater && !game.veils) f.color.copy(b.color);
      }
      U.fogR.value.set(f.near, f.far);
      if (V && !game._underwater) U.glowR.value.set(Math.min(game._glowU.near.value, f.far * 2.2), Math.min(game._glowU.far.value, f.far * 3.2));
      else U.glowR.value.set(f.near, f.far);
    }
    if (game.veils) game.veils.bright = V ? 0.22 + 0.78 * Math.min(1, Math.max(0, V.e)) : 1;
    const age = this.sp.age.value;
    this.drops.visible = age < 2.2; this.crown.visible = age < 1;                         // src/warmup.js has drawn both once by now
  }
  dispose() { Q.onChange.delete(this._tune); }
}
