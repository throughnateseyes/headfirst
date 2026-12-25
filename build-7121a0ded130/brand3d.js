// HEADFIRST lettering in the shaft. docs/BRAND.md. The big words are built from the stage's own blocks.
//   title : the name hangs across the shaft below the camera; the drop goes down through the d
//   run   : the name hangs just under the hatch. It is scenery: it has no collision, the generator keeps that stretch
//           (20 blocks) free of obstacles, it comes from the hatch position (the same for everyone in a room), and any
//           letter you touch comes apart. The hatch itself is ringed as the hole in the d.
//   call  : one word in front of the camera (3 2 1, go, splat, landed). Splat breaks the way the diver does.
// Nothing here changes physics, timing or the level. game.js calls view() through one line (see `brand hook` there).
import * as THREE from 'three';
import { carveRing } from './fx-warn.js';
import { layout } from './font-blocks.js';
import { stageColors } from './brand.js';

const NAME = 'headfirst', NAME_W = layout(NAME).w;
const O_X = 20.5, O_Y = 4.5;              // centre of the hole in the d of "headfirst" (and of "head"), in blocks
const RUN_U = 0.54, RUN_DROP = 7, RUN_E = 1.6;   // run word: block size, distance under the deck, depth of the letters
const still = () => !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
const smooth = (k) => k * k * (3 - 2 * k);

// two unit-cube shells, so faces and sides can take different colours per letter. Origin: the cube's min corner.
function shell(which) {
  const P = [], N = [], C = [], T = [], I = [];
  const q = (vs, n, tone, uv) => { const b = P.length / 3; for (const v of vs) { P.push(...v); N.push(...n); C.push(tone, tone, tone); T.push(...uv(v)); } I.push(b, b + 1, b + 2, b, b + 2, b + 3); };
  if (which === 'top') q([[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]], [0, 1, 0], 1, (v) => [v[0], v[2]]);
  else {
    const t = (a) => (v) => [v[a], v[1]];
    q([[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], [0, 0, 1], 0.62, t(0));
    q([[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], [0, 0, -1], 0.62, t(0));
    q([[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], [1, 0, 0], 0.86, t(2));
    q([[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], [-1, 0, 0], 0.86, t(2));
    q([[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], [0, -1, 0], 0.45, (v) => [v[0], v[2]]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(T, 2));
  g.setIndex(I);
  return g;
}

export class Lettering {
  constructor(game) {
    this.game = game;
    this.mode = 'off';          // off | title | run
    this.level = null; this.col = stageColors(null);
    this.geo = { top: shell('top'), side: shell('side') };
    this.tex = new Map();       // url -> small softened crop of the stage's block painting
    this.word = null; this.ring = null; this.callW = null; this.loose = [];
    this.fallT = -1; this._fallDone = null; this._t = 0; this._mx = 0; this._my = 0; this._px = 0; this._py = 0;
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._e = new THREE.Euler(); this._p = new THREE.Vector3(); this._s = new THREE.Vector3();
    this._gmode = '';
    window.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') { this._mx = e.clientX / innerWidth * 2 - 1; this._my = e.clientY / innerHeight * 2 - 1; } }, { passive: true });
    game.on('load', (level) => { this._drop(); this.level = level; this.col = stageColors(level); this._build(); });
    game.on('respawn', () => this._build());
    game.on('frame', (dt) => this._frame(dt));
  }

  // 'title' hangs the name for the camera above it, 'run' hangs it under the hatch, 'off' takes it away
  setMode(mode) {
    if (mode === this.mode) return;
    this.mode = mode; this.fallT = -1;
    if (mode === 'title') this._endCall();      // left mid-count: the word does not follow onto the title
    if (mode !== 'title') this._releaseCamera();
    this._build();
  }

  // ------------------------------------------------------------ material
  // The painting at block scale, lifted toward white so the stroke stays readable on busy stages.
  _map() {
    const url = this.level && this.level.theme && this.level.theme.textures && this.level.theme.textures.blocks;
    if (!url) return null;
    if (this.tex.has(url)) return this.tex.get(url);
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 256, 256);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.NearestFilter;
    const im = new Image();
    im.onload = () => { g.globalAlpha = 0.5; g.drawImage(im, 0, 0, im.width / 4, im.height / 4, 0, 0, 256, 256); t.needsUpdate = true; };
    im.src = url;
    this.tex.set(url, t);
    return t;
  }
  _mats(opts = {}) {
    const map = this._map();
    // world-sized texture on the instances: each block shows its own patch of the painting
    const patch = (m) => { m.onBeforeCompile = (s) => { s.vertexShader = s.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\n#if defined(USE_MAP) && defined(USE_INSTANCING)\n vMapUv = uv * 0.14 + fract(instanceMatrix[3].xz * 0.173);\n#endif'); }; m.customProgramCacheKey = () => 'headfirst-lettering'; return m; };
    const mk = () => patch(new THREE.MeshBasicMaterial({ map, vertexColors: true, ...opts }));
    return [mk(), mk()];
  }

  // cells: [{ x, y, z, i }] min corners (y = top face), size u, depth e
  _mesh(cells, u, e, { top, sides, mats, basis = null }) {
    const n = cells.length, [mt, ms] = mats;
    const a = new THREE.InstancedMesh(this.geo.top, mt, n), b = new THREE.InstancedMesh(this.geo.side, ms, n);
    const col = new THREE.Color();
    const W = { a, b, u, e, n, basis, cells: cells.map((c) => ({ ...c, off: null })), group: new THREE.Group() };
    for (let k = 0; k < n; k++) {
      this._set(W, k);
      a.setColorAt(k, col.set(top)); b.setColorAt(k, col.set(sides[cells[k].i % sides.length]));
    }
    for (const m of [a, b]) { m.frustumCulled = false; m.instanceMatrix.needsUpdate = true; W.group.add(m); }
    return W;
  }
  _set(W, k) {
    const c = W.cells[k], m = this._m;
    if (!c.off) m.compose(this._p.set(c.x, c.y - W.e, c.z), this._q.identity(), this._s.set(W.u, W.e, W.u));
    else {
      const o = c.off, s = Math.max(0.001, W.u * o.k);
      this._q.setFromEuler(this._e.set(o.rx, o.ry, o.rz));
      // spin about the block's middle
      this._p.set(-0.5 * s, -0.5 * s, -0.5 * s).applyQuaternion(this._q).add(this._s.set(o.x, o.y, o.z));
      m.compose(this._p, this._q, this._s.set(s, s, s));
    }
    W.a.setMatrixAt(k, m); W.b.setMatrixAt(k, m);
  }
  _free(W) {
    if (!W) return;
    if (W.group.parent) W.group.parent.remove(W.group);
    for (const m of [W.a, W.b]) { if (m) { m.material.dispose(); if (m.dispose) m.dispose(); } }
    if (W.mesh) { W.mesh.geometry.dispose(); W.mesh.material.dispose(); }
  }
  // our own scene branch: the engine's level clean-up never disposes the shared shells or textures
  _root() { if (!this.root) { this.root = new THREE.Group(); this.game.scene.add(this.root); } return this.root; }
  _drop() { this._free(this.word); this._free(this.word2); this._free(this.ring); this.word = this.word2 = this.ring = null; }

  _build() {
    this._drop(); this.lay = null;
    if (!this.level) return;
    if (this.mode === 'run') { this._buildRun(); this._buildRing(); }
  }

  // ------------------------------------------------------------ title
  // Laid out on the screen first, then pushed into the shaft along the true perspective of the camera above it.
  _titleLayout(W, H) {
    const L = this.level, sh = L.W / 28;
    const up = H > W * 1.15;
    let f, words;
    if (up) {                                  // a shaft is tall: "head" hangs near, "first" deeper and so smaller
      const c1 = Math.min(W * 0.0331, H * 0.02), c2 = c1 * 0.78, sx = (W - 23 * c1) / 2, sy = H * 0.21 - 4.5 * c1;
      f = W * 0.78;
      words = [{ s: 'head', D: 10 * sh, sx, sy, c: c1, i0: 0 }, { s: 'first', D: 16 * sh, sx: sx + 3 * c1, sy: sy + 11.6 * c1, c: c2, i0: 4 }];
    } else {
      const c = Math.min(W * 0.0132, H * 0.034), sx = (W - NAME_W * c) / 2, sy = H * 0.34 - 4.5 * c;   // above the middle: the stage and the two buttons are under it
      f = c * 28.3;                            // the word spans the shaft wall to wall
      words = [{ s: NAME, D: 15.4 * sh, sx, sy, c, i0: 0 }];
    }
    const vx = words[0].sx + O_X * words[0].c, vy = words[0].sy + O_Y * words[0].c;
    // put the middle of the lettering on the middle of the shaft
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const w of words) {
      const k = w.D / f, wd = layout(w.s).w * w.c;
      w.u = w.c * k; w.ox = (w.sx - vx) * k; w.oz = (w.sy - vy) * k;
      x0 = Math.min(x0, w.ox); x1 = Math.max(x1, w.ox + wd * k); z0 = Math.min(z0, w.oz); z1 = Math.max(z1, w.oz + 9 * w.u);
    }
    return { W, H, f, vx, vy, words, cx: L.W / 2 - (x0 + x1) / 2, cz: L.D / 2 - (z0 + z1) / 2, up, sh };
  }
  _layTitle() {
    const cv = this.game.renderer.domElement, W = cv.clientWidth || innerWidth, H = cv.clientHeight || innerHeight;
    if (this.lay && this.lay.W === W && this.lay.H === H && this.word) return this.lay;
    this._drop();
    const Y = this.lay = this._titleLayout(W, H), eye = this.level.H - 1.3;
    const make = (w) => {
      const cells = layout(w.s).cells.map((c) => ({ x: Y.cx + w.ox + c.x * w.u, z: Y.cz + w.oz + c.y * w.u, y: eye - w.D, i: c.i + w.i0 }));
      const M = this._mesh(cells, w.u, 3.4 * Y.sh * (Y.up ? 0.8 : 1), { top: this.col.top, sides: this.col.sides, mats: this._mats({ fog: false }) });
      this._root().add(M.group); return M;
    };
    this.word = make(Y.words[0]); this.word2 = Y.words[1] ? make(Y.words[1]) : null;
    Y.eye = eye;
    return Y;
  }
  /** The drop: the camera goes down through the d. Resolves when it is through (at once with reduced motion). */
  fall() {
    if (this.mode !== 'title' || !this.level || still()) return Promise.resolve();
    if (this.game.sfx && this.game.sfx.whoosh) try { this.game.sfx.whoosh(); } catch { /* no audio yet */ }
    this.fallT = 0;
    return new Promise((res) => { this._fallDone = res; setTimeout(res, 900); });   // a background tab gets no frames
  }
  // brand hook: the engine asks here first for the camera. True = the title has it.
  view(dt) {
    if (this.mode !== 'title' || !this.level || this.game.mode !== 'idle') return false;
    const Y = this._layTitle(), cam = this.game.camera;
    this._t += dt;
    let dy = 0;
    if (this.fallT >= 0) {
      this.fallT += dt;
      const k = Math.min(1, this.fallT / 0.62);
      dy = (Y.words[0].D + 5) * k * k;
      if (k >= 1 && this._fallDone) { this._fallDone(); this._fallDone = null; }
    }
    // a slight lean with the mouse; a slow breath without one
    const calm = still(), hold = this.fallT >= 0 ? 0 : 1;
    const tx = calm ? 0 : (this._mx * 0.55 + Math.sin(this._t * 0.5) * 0.14) * hold, tz = calm ? 0 : (this._my * 0.4 + Math.cos(this._t * 0.4) * 0.14) * hold;
    const e = 1 - Math.exp(-dt * (hold ? 3 : 14));
    this._px += (tx - this._px) * e; this._py += (tz - this._py) * e;
    cam.position.set(Y.cx + this._px, Y.eye - dy, Y.cz + this._py);
    cam.rotation.set(-Math.PI / 2, 0, 0);
    const fw = 2 * Math.max(Y.vx, Y.W - Y.vx), fh = 2 * Math.max(Y.vy, Y.H - Y.vy);
    const v = cam.view;
    if (!v || !v.enabled || v.fullWidth !== fw || v.fullHeight !== fh || v.width !== Y.W || cam.aspect !== fw / fh) {
      cam.fov = 2 * Math.atan(fh / 2 / Y.f) * 180 / Math.PI;
      cam.aspect = fw / fh;
      cam.setViewOffset(fw, fh, fw / 2 - Y.vx, fh / 2 - Y.vy, Y.W, Y.H);
    }
    return true;
  }
  _releaseCamera() {
    const cam = this.game.camera;
    if (!cam.view || !cam.view.enabled) return;
    cam.clearViewOffset(); cam.fov = this.game.baseFov;
    this.game._resize();
  }

  // ------------------------------------------------------------ run
  _buildRun() {
    const g = this.game, L = this.level, h = g.hatch;
    if (!h) return;
    const lay = layout(NAME), u = RUN_U, [dx, dz] = h.dir;
    // upright for a player walking to the hatch: forward = -dir, right = forward turned clockwise
    const fx = -dx, fz = -dz, rx = -fz, rz = fx;
    const span = rx ? L.W : L.D, c0 = rx ? h.cx : h.cz, sgn = rx || rz;
    // the d goes under the middle of the hatch, as near as the walls allow
    const lo = 1 + (sgn > 0 ? O_X : lay.w - O_X) * u, hi = span - 1 - (sgn > 0 ? lay.w - O_X : O_X) * u;
    const oc = Math.max(lo, Math.min(hi, c0));
    const ox = rx ? oc : h.cx, oz = rx ? h.cz : oc, y = L.H - RUN_DROP;
    const cells = lay.cells.map((c) => {
      const a = (c.x + 0.5 - O_X) * u, b = (O_Y - c.y - 0.5) * u;      // right, forward
      return { x: ox + rx * a + fx * b - u / 2, z: oz + rz * a + fz * b - u / 2, y, i: c.i };
    }).filter((c) => c.x > 0 && c.x + u < L.W && c.z > 0 && c.z + u < L.D);
    this.word = this._mesh(cells, u, RUN_E, { top: this.col.top, sides: this.col.sides, mats: this._mats() });
    this.word.y = y; this.word.o = { x: ox, z: oz };
    this._root().add(this.word.group);
    this.loose = [];
  }
  // The hatch is the hole in the d: a ring one third of the opening wide, flat on the deck, over the engine's own frame.
  _buildRing() {
    const h = this.game.hatch, L = this.level;
    if (!h) return;
    const c = (h.x1 - h.x0) / 3, y = L.H + 0.075, P = [], C = [], T = [], I = [];
    const quad = (vs, col, ua, va) => { const b = P.length / 3; for (const v of vs) { P.push(...v); C.push(col.r, col.g, col.b); T.push(v[ua] * 0.11, v[va] * 0.11); } I.push(b, b + 1, b + 2, b, b + 2, b + 3); };
    const top = new THREE.Color(this.col.top).multiplyScalar(0.62), side = this.col.sides.map((s) => new THREE.Color(s));
    const cl = (v, m) => Math.max(0.3, Math.min(m - 0.3, v));
    for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
      if (i > 0 && i < 4 && j > 0 && j < 4) continue;
      const x0 = cl(h.x0 + (i - 1) * c, L.W), x1 = cl(h.x0 + i * c, L.W), z0 = cl(h.z0 + (j - 1) * c, L.D), z1 = cl(h.z0 + j * c, L.D);
      if (x1 - x0 > 0.01 && z1 - z0 > 0.01) quad([[x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0]], top, 0, 2);
    }
    const s = side[2 % side.length], a = s.clone().multiplyScalar(0.9), b = s.clone().multiplyScalar(0.62), q = 0.02, y0 = L.H - 1.02;
    const X0 = h.x0 + q, X1 = h.x1 - q, Z0 = h.z0 + q, Z1 = h.z1 - q;
    quad([[X0, y0, Z0], [X0, y0, Z1], [X0, y, Z1], [X0, y, Z0]], a, 2, 1); quad([[X1, y0, Z1], [X1, y0, Z0], [X1, y, Z0], [X1, y, Z1]], a, 2, 1);
    quad([[X0, y0, Z1], [X1, y0, Z1], [X1, y, Z1], [X0, y, Z1]], b, 0, 1); quad([[X1, y0, Z0], [X0, y0, Z0], [X0, y, Z0], [X1, y, Z0]], b, 0, 1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(T, 2)); g.setIndex(I);
    const mesh = new THREE.Mesh(g, carveRing(new THREE.MeshBasicMaterial({ map: this._map(), vertexColors: true, side: THREE.DoubleSide }), h, c, [cl(h.x0 - c, L.W), cl(h.z0 - c, L.D), cl(h.x1 + c, L.W), cl(h.z1 + c, L.D)], y));
    this.ring = { group: new THREE.Group(), mesh }; this.ring.group.add(mesh); this._root().add(this.ring.group);
  }
  // Knock blocks loose around a point: they are pushed out of the way and left behind.
  _knock(W, px, pz, r, vy) {
    let hit = 0;
    for (let k = 0; k < W.n; k++) {
      const c = W.cells[k];
      if (c.off) continue;
      const cx = c.x + W.u / 2, cz = c.z + W.u / 2, dx = cx - px, dz = cz - pz, d = Math.hypot(dx, dz);
      if (d > r) continue;
      const f = 1 - d / (r * 1.3), a = Math.atan2(dz, dx) + (Math.random() - 0.5) * 0.9, v = 4 + 9 * f * (0.5 + Math.random());
      c.off = { x: cx, y: c.y - W.u / 2, z: cz, vx: Math.cos(a) * v, vz: Math.sin(a) * v, vy: vy * (0.25 + 0.35 * Math.random()), rx: 0, ry: 0, rz: 0, wx: (Math.random() - 0.5) * 16, wy: (Math.random() - 0.5) * 16, wz: (Math.random() - 0.5) * 16, k: 1, t: 0 };
      this.loose.push(k); hit++;
    }
    return hit;
  }
  _stepRun(dt) {
    const W = this.word, g = this.game;
    if (!W || W.y == null) return;
    const hy = 0.9, test = (p) => {
      if (p.y - hy > W.y + 0.1 || p.y + hy < W.y - W.e) return 0;
      // only a letter that is actually touched gives way
      for (const c of W.cells) if (!c.off && Math.abs(c.x + W.u / 2 - p.x) < 0.3 + W.u / 2 && Math.abs(c.z + W.u / 2 - p.z) < 0.3 + W.u / 2) return this._knock(W, p.x, p.z, 1.7, -22);
      return 0;
    };
    if (g.mode === 'playing' && test(g.pos)) { try { g.sfx.noise(0.16, 0.22, 1500, 'bandpass'); g.sfx.tone(180, 0.12, 'triangle', 0.12); } catch { /* no audio yet */ } }
    if (g.remotes) for (const r of g.remotes.values()) if (r.mode === 'playing' && r.obj.visible) test(r.obj.position);
    this._stepLoose(W, dt, 0.8);
  }
  _stepLoose(W, dt, life) {
    if (!this.loose.length) return;
    this.loose = this.loose.filter((k) => {
      const o = W.cells[k].off; o.t += dt;
      o.vy -= 20 * dt; o.x += o.vx * dt; o.y += o.vy * dt; o.z += o.vz * dt; o.rx += o.wx * dt; o.ry += o.wy * dt; o.rz += o.wz * dt;
      o.k = Math.max(0, 1 - Math.max(0, o.t - life * 0.5) / (life * 0.5));
      this._set(W, k);
      return o.t < life;
    });
    W.a.instanceMatrix.needsUpdate = W.b.instanceMatrix.needsUpdate = true;
  }

  // ------------------------------------------------------------ calls
  /** One word in blocks in front of the camera. kind: '' (a count), 'drop', 'splat', 'finish', 'holiday' (near the top, until hush()). hold in ms. */
  call(text, kind = '', hold = 900) {
    this._endCall();
    const g = this.game, s = String(text).toLowerCase(), lay = layout(s);
    if (!lay.cells.length || !this.level) return false;
    const cam = g.camera;
    if (!cam.parent) g.scene.add(cam);          // children of a camera render only when it is in the scene
    const splat = kind === 'splat';
    const mats = this._mats({ fog: false, transparent: true });
    const cells = lay.cells.map((c) => ({ x: c.x - lay.w / 2, z: c.y - (/[0-9]/.test(s) ? 3.5 : 4.5), y: 0, i: c.i }));
    const W = this._mesh(cells, 1, 3.2, { top: splat ? '#ff5a3c' : this.col.top, sides: splat ? ['#ffc2b0'] : this.col.sides, mats });
    W.group.rotation.x = Math.PI / 2;           // faces the camera; the letters run away from it
    const holder = new THREE.Group(); holder.add(W.group); cam.add(holder);
    W.a.renderOrder = W.b.renderOrder = 1001;
    // drawn over the scene but still solid against itself
    W.b.renderOrder = 1000.5; // (clearing does nothing while the last material has depth writing off, so switch it on first)
    W.b.onBeforeRender = (r) => { r.state.buffers.depth.setMask(true); r.clearDepth(); };
    this.callW = { W, holder, t: 0, hold: hold / 1000, splat, high: kind === 'holiday', w: lay.w, digits: /^[0-9]+$/.test(s), loose: [], broke: false };
    this._placeCall(0);
    return true;
  }
  hush() { this._endCall(); }
  _endCall() { const c = this.callW; if (!c) return; this.callW = null; this._free(c.W); if (c.holder.parent) c.holder.parent.remove(c.holder); }
  _placeCall(dt) {
    const c = this.callW, cam = this.game.camera;
    c.t += dt;
    const D = 10, vh = 2 * D * Math.tan(cam.fov * Math.PI / 360), vw = vh * cam.aspect, up = cam.aspect < 1;
    const cell = Math.min(vw * (up ? 0.8 : 0.46) / Math.max(c.w, 9), vh * (c.digits ? 0.026 : c.high ? 0.02 : 0.022) * (up ? 1 : 1.25));
    const calm = still(), k = calm ? 1 : Math.min(1, c.t / 0.12);
    const out = Math.max(0, (c.t - c.hold + 0.16) / 0.16);
    const s = cell * (0.82 + 0.18 * smooth(k)) * (calm ? 1 : Math.max(0.001, 1 - out));
    c.holder.position.set(0, vh * (c.high ? 0.33 : 0.2), -D); c.holder.scale.setScalar(s);
    if (c.splat && !calm) this._stepSplat(c, dt);
    if (c.t >= c.hold) this._endCall();
  }
  // the word is hit at its last letter: that corner flies, the rest holds long enough to be read, then goes too
  _stepSplat(c, dt) {
    const W = c.W, hit = (hx, hz, r, v0) => {
      for (let k = 0; k < W.n; k++) {
        const q = W.cells[k]; if (q.off) continue;
        const x = q.x + 0.5, z = q.z + 0.5, d = Math.hypot(x - hx, z - hz); if (d > r) continue;
        const a = Math.atan2(z - hz, x - hx) + (Math.random() - 0.5), v = v0 * (0.4 + Math.random()) * (1.2 - d / r);
        q.off = { x, y: -0.5, z, vx: Math.cos(a) * v, vz: Math.sin(a) * v - v0 * 0.3, vy: 4 + Math.random() * 14, rx: 0, ry: 0, rz: 0, wx: (Math.random() - 0.5) * 14, wy: (Math.random() - 0.5) * 14, wz: (Math.random() - 0.5) * 14, k: 1, t: 0 };
        c.loose.push(k);
      }
    };
    if (!c.broke && c.t > 0.2) { c.broke = true; hit(c.w / 2 - 0.5, -3.4, 2.5, 16); }
    if (c.t > c.hold - 0.42 && !c.gone) { c.gone = true; hit(0, 3, 99, 15); }
    for (const k of c.loose) {
      const o = W.cells[k].off; o.t += dt;
      o.vz += 46 * dt;                            // down the screen
      o.x += o.vx * dt; o.y += o.vy * dt; o.z += o.vz * dt; o.rx += o.wx * dt; o.ry += o.wy * dt; o.rz += o.wz * dt;
      this._set(W, k);
    }
    if (c.loose.length) W.a.instanceMatrix.needsUpdate = W.b.instanceMatrix.needsUpdate = true;
  }

  _frame(dt) {
    const g = this.game;
    if (this.callW) this._placeCall(dt);
    if (this.mode !== 'run') return;
    // back on the deck after an instant restart (no 'respawn' from a landed restart): the name is whole again
    if (g.mode !== this._gmode) { if (g.mode === 'deck' && this._gmode && this._gmode !== 'deck') this._build(); this._gmode = g.mode; }
    if (!g.paused) this._stepRun(dt);
    // far below, the name and the ring are not worth drawing
    if (this.word) this.word.group.visible = g.pos.y > this.level.H - 70;
    if (this.ring) this.ring.group.visible = g.pos.y > this.level.H - 70;
  }
}
