// Shader and texture warm-up (docs/DEPTH.md section 36, speed). Runs behind the loading screen, after a level is
// built: every shader program is compiled, every texture uploaded and every geometry drawn once, so nothing is left
// to do for the first time during a fall. It walks the whole scene, hidden objects included, so a new visual module
// needs nothing special as long as what it shows later already exists:
//   - create it when the level is built and keep it `visible = false` until it is needed, or
//   - return the objects from `warm()` on the part you push onto game.parts (they are compiled and drawn once, and not
//     added to the scene). Do not dispose those materials before the level ends: three.js drops a program with its last user.
// Lights: a program is built for a number of lights. Never show, hide, add or remove a light during a fall (turn its
// intensity to 0 instead), or every lit material compiles again on the spot.
import * as THREE from 'three';

const mc = typeof MessageChannel === 'function' ? new MessageChannel() : null, waiting = [];
if (mc) mc.port1.onmessage = () => { const f = waiting.shift(); if (f) f(); };
/** Lets the browser draw and take input, without the 4 ms a timer costs (and without the 1 s of a hidden tab). */
export const breathe = () => new Promise((r) => { if (mc) { waiting.push(r); mc.port2.postMessage(0); } else setTimeout(r, 0); });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const matsOf = (o) => (o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : []);

function texturesOf(root, out) {
  const add = (t) => { if (t && t.isTexture && !t.isRenderTargetTexture && (t.image || t.isDataTexture)) out.add(t); };
  root.traverse((o) => {
    for (const m of matsOf(o)) {
      for (const k in m) { const v = m[k]; if (v && v.isTexture) add(v); }
      for (const u of [m.uniforms, m.userData]) if (u) for (const k in u) {
        const v = u[k] && u[k].value !== undefined ? u[k].value : u[k];
        if (v && v.isTexture) add(v); else if (Array.isArray(v)) v.forEach(add);
      }
    }
  });
  return out;
}

export class Warmup {
  /** `game` gives renderer, scene, camera and parts; `extras` is a hidden group of things that only appear later. */
  constructor(game, extras) {
    this.game = game; this.extras = extras;
    this.run = 0;                  // a newer run cancels an older one
    this.level = 0;
    this.pinned = new Map();       // WebGLProgram -> last level that used it
    this.keepers = new Map();      // one undisposed copy per custom shader, so three.js keeps its id and its program
  }

  /** Starts every compile and returns at once; the driver works while textures are still on their way. */
  kick() { const g = this.game; if (!this.lost()) g.renderer.compile(g.scene, g.camera); }
  /** Resolves when the driver has finished these shaders (all of them if not told). Asking for one earlier freezes the page. */
  async ready(programs = this.game.renderer.info.programs) {
    for (const until = performance.now() + 12000; performance.now() < until && !this.lost() && programs.some((p) => !p.isReady());) await wait(4);
  }
  lost() { return this.game.renderer.getContext().isContextLost(); }

  /** Resolves true when everything is ready, false when a newer level took over. Never rejects. */
  async warm(ready) {
    const id = ++this.run, G = this.game, r = G.renderer, t0 = performance.now(), gone = () => id !== this.run || this.lost();
    this.level++;
    const guests = [];
    try {
      this.kick();
      await ready;
      if (gone()) return false;
      for (const p of G.parts) if (typeof p.warm === 'function') {
        try { const list = p.warm(); for (const o of Array.isArray(list) ? list : [list]) if (o && o.isObject3D && !o.parent) guests.push(o); } catch (e) { console.error(e); }
      }
      const word = this.word(); if (word) guests.push(word.group);
      const t1 = performance.now();
      // textures, a few per slice: one 1024 px painting is several ms of decoding and copying on a phone
      const tex = texturesOf(G.scene, new Set()); for (const o of guests) texturesOf(o, tex);
      let s = performance.now();
      for (const t of tex) {
        if (t.image && t.image.decode && t.image.complete === false) continue;
        try { r.initTexture(t); } catch (e) { console.warn(e); }
        if (performance.now() - s > 8) { await breathe(); if (gone()) return false; s = performance.now(); }
      }
      const t2 = performance.now();
      if (guests.length) for (const o of guests) this.extras.add(o);
      this.kick();
      const programs = r.info.programs;
      await this.ready();
      if (gone()) return false;
      const t3 = performance.now();
      // the round began without us (art still on its way after the 4 s main.js waits): a draw of everything now would
      // be the very hitch this is here to prevent. What is left is done by the normal frames.
      if (G.mode === 'playing') return true;
      this.drawAll();
      this.keep();
      if (word) G.lettering._free(word);
      await this.drain();
      if (gone()) return false;
      if (G.quality.unknown && G.mode !== 'playing') this.trial();
      G.stats.warm = { textures: Math.round(t2 - t1), compile: Math.round(t3 - t2), draw: Math.round(performance.now() - t3), programs: programs.length };
      return true;
    } catch (e) { console.error('[headfirst] warm-up stopped', e); return false; }
    finally { for (const o of guests) o.removeFromParent(); if (id === this.run) G.stats.warmMs = Math.round(performance.now() - t0); }
  }

  // The counts and "splat" (src/brand3d.js) are built at the moment they are shown: one block of the same material.
  word() {
    const L = this.game.lettering;
    if (!L || !L.level || !L._mesh || !L._mats || !L._free) return null;
    try { return L._mesh([{ x: 0, y: 0, z: 0, i: 0 }], 1, 1, { top: '#fff', sides: ['#fff'], mats: L._mats({ fog: false, transparent: true }) }); } catch (e) { console.warn(e); return null; }
  }

  /** One draw of everything into a single pixel: uploads each geometry and makes the driver finish its pipelines. */
  drawAll() {
    const G = this.game, r = G.renderer, undo = [], vp = r.getViewport(new THREE.Vector4()), hidden = new Set();
    if (G.fogCull) G.fogCull.to(-Infinity);          // (a lost context, mid-fall)
    const set = (o, k, v) => { undo.push([o, k, o[k]]); o[k] = v; };
    (function walk(o, off) {
      off = off || !o.visible;
      // a light inside something hidden is not lit now and must not be counted
      if (o.isLight) { if (off && o.visible) set(o, 'visible', false); } else if (!o.visible) set(o, 'visible', true);
      if (o.geometry) {
        if (o.frustumCulled) set(o, 'frustumCulled', false);
        const d = o.geometry.drawRange;
        if (d.count === 0 && !hidden.has(d)) { hidden.add(d); set(d, 'count', 6); }
        for (const m of matsOf(o)) if (m.visible === false) set(m, 'visible', true);
      }
      for (const c of o.children) walk(c, off);
    })(G.scene, false);
    try { r.setViewport(0, 0, 1, 1); r.render(G.scene, G.camera); }
    finally {
      for (let i = undo.length - 1; i >= 0; i--) undo[i][0][undo[i][1]] = undo[i][2];
      r.setViewport(vp);
    }
    r.render(G.scene, G.camera);     // the same task: the canvas never shows the warm-up draw
  }

  /** First visit: what a real frame costs on this device, looking down the shaft at full size, before anything is shown. */
  trial() {
    const G = this.game, r = G.renderer, L = G.level, gl = r.getContext(), px = new Uint8Array(4);
    if (!L) return;
    const c = new THREE.PerspectiveCamera(G.baseFov, G.camera.aspect, G.camera.near, G.camera.far);
    c.position.set(L.W / 2, L.H - 3, L.D / 2); c.rotation.set(-Math.PI / 2 + 0.12, 0, 0); c.updateMatrixWorld();
    if (G.fogCull) G.fogCull.update(c, G.scene.fog);
    const one = () => { const t = performance.now(); r.render(G.scene, c); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return performance.now() - t; };
    one();
    let best = Infinity;                         // the best of four: a busy moment is not a slow device
    for (let i = 0, sum = 0; i < 4 && sum < 160; i++) { const m = one(); sum += m; best = Math.min(best, m); }
    G.stats.trialMs = +best.toFixed(1);
    if (G.fogCull) G.fogCull.to(-Infinity);
    G.quality.probe(best);
    r.render(G.scene, G.camera);                 // the same task: the canvas never shows the trial
  }

  /** Waits until the graphics card has worked through all of it, without blocking the page. */
  async drain() {
    const gl = this.game.renderer.getContext();
    if (!gl.fenceSync) return;
    const f = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); if (!f) return;
    gl.flush();
    for (let until = performance.now() + 4000; performance.now() < until && !gl.isContextLost();) {
      const s = gl.clientWaitSync(f, 0, 0);
      if (s !== gl.TIMEOUT_EXPIRED) break;
      await wait(4);
    }
    gl.deleteSync(f);
  }

  // three.js deletes a program when its last material goes, which is every program at every level change. Hold on to
  // them, so the next stage, a restart and the death cam find theirs ready; let go of those unused for four levels.
  keep() {
    const G = this.game, r = G.renderer, programs = r.info.programs, used = new Set();
    const proxies = new THREE.Scene();
    G.scene.traverse((o) => {
      for (const m of matsOf(o)) if (m.isShaderMaterial) {
        const key = [m.vertexShader, m.fragmentShader, m.side, m.transparent, m.blending, m.fog, m.lights, m.vertexColors, m.alphaTest, JSON.stringify(m.defines || 0), !!o.isInstancedMesh, !!o.instanceColor, m.customProgramCacheKey()].join('|');
        if (this.keepers.has(key)) continue;
        const k = new THREE.ShaderMaterial();
        for (const p of Object.keys(m)) if (p !== 'uuid' && p !== 'name' && p !== 'version' && (typeof m[p] !== 'object' || m[p] === null)) { try { k[p] = m[p]; } catch { /* read only */ } }
        k.defines = { ...m.defines }; k.extensions = { ...m.extensions };
        k.uniforms = Object.fromEntries(Object.keys(m.uniforms).map((u) => [u, { value: null }]));
        const shared = new THREE.Object3D();
        shared.material = k; shared.geometry = o.geometry; shared.isInstancedMesh = o.isInstancedMesh; shared.instanceColor = o.instanceColor;
        proxies.add(shared); this.keepers.set(key, k);
      }
    });
    if (proxies.children.length) r.compile(proxies, G.camera, G.scene);
    for (const o of proxies.children) { o.material = null; o.geometry = null; }
    for (const p of programs) { if (!this.pinned.has(p)) p.usedTimes++; else if (p.usedTimes <= 1) continue; used.add(p); this.pinned.set(p, this.level); }
    for (const [p, lv] of this.pinned) if (!used.has(p) && this.level - lv >= 4 && p.usedTimes === 1) {
      const i = programs.indexOf(p); if (i >= 0) programs.splice(i, 1);
      this.pinned.delete(p); p.usedTimes = 0; p.destroy();
    }
  }

  /** After a lost context every program is gone with it. */
  forget() { this.run++; this.pinned.clear(); this.keepers.clear(); }
}
