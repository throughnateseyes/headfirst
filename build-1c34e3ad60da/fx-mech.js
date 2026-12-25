// HEADFIRST round 6 looks (docs/DEPTH.md sections 28 to 32): key orbs, the pool lid, slipstream and mirror bands on
// the walls, warp rings and the descending ceiling grid. Physics lives in game.js; this file only draws.
// Everything is unlit and fog-free with its own distance fade, so it reads from far above in any theme or darkness.
import * as THREE from 'three';

let _haloTex = null;
function haloTex() {
  if (_haloTex) return _haloTex;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  _haloTex = new THREE.CanvasTexture(c);
  return _haloTex;
}

const VS_UV = 'varying vec2 vUv; varying vec3 vW; void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }';
const add = (o) => Object.assign(o, { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });

export const KEY_COLOR = '#ffd23a';
export const STREAM_COLOR = '#35e0ff';
export const MIRROR_COLOR = '#ff3bd4';
export const LID_LOCKED = '#ff3a2a';
export const CEIL_COLOR = '#ff5a1f';

export class MechFx {
  /**
   * @param level LevelData
   * @param parent THREE.Group (the level group; disposed with it)
   * @param o { keys, lid, warps, streams, mirrors, ceiling, solidAt(x,y,z) }
   */
  constructor(level, parent, o) {
    this.parent = parent;
    this.W = level.W; this.D = level.D;
    this.u = { t: { value: 0 }, camY: { value: 0 } };
    this.keys = (o.keys || []).map((k) => this._key(k));
    this.lid = o.lid ? this._lid(o.lid) : null;
    this.warps = (o.warps || []).map((w) => this._warp(w, o.solidAt));
    this.bands = [];
    for (const z of o.streams || []) this.bands.push(this._band(z, 'stream'));
    for (const z of o.mirrors || []) this.bands.push(this._band(z, 'mirror'));
    this.streaks = (o.streams || []).length ? this._streaks(o.streams) : null;
    this.ceil = o.ceiling ? this._ceiling() : null;
  }

  // ---- keys: a glowing orb, a halo and a slowly turning ring, readable from 90 blocks
  _key(k) {
    const g = new THREE.Group();
    g.position.set(k.x, k.y, k.z);
    const col = new THREE.Color(KEY_COLOR);
    const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.55, 1), new THREE.MeshBasicMaterial({ color: col.clone().multiplyScalar(1.2), fog: false }));
    const halo = new THREE.Sprite(new THREE.SpriteMaterial(add({ map: haloTex(), color: col })));
    halo.scale.set(4.2, 4.2, 1);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(k.r, 0.07, 6, 48), new THREE.MeshBasicMaterial(add({ color: col, opacity: 0.85 })));
    const ring2 = new THREE.Mesh(new THREE.TorusGeometry(k.r * 0.8, 0.04, 6, 40), new THREE.MeshBasicMaterial(add({ color: new THREE.Color('#fff4c0'), opacity: 0.6 })));
    ring2.rotation.x = Math.PI / 2;
    g.add(core, halo, ring, ring2);
    this.parent.add(g);
    return { g, core, halo, ring, ring2, taken: false, popT: -1 };
  }
  setKeyTaken(i, taken) {
    const K = this.keys[i]; if (!K) return;
    K.taken = taken;
    K.popT = taken ? 0 : -1;
    K.g.visible = true; K.g.scale.setScalar(1);
    K.core.visible = K.ring2.visible = !taken;
  }

  // ---- the lid: a bright locked grid over the pool and its rim; slides apart when the last key is in
  _lid(L) {
    const w = L.x1 - L.x0, d = L.z1 - L.z0;
    const mat = new THREE.ShaderMaterial(add({
      uniforms: { t: this.u.t, col: { value: new THREE.Color(LID_LOCKED) }, open: { value: 0 }, size: { value: new THREE.Vector2(w, d) } },
      side: THREE.DoubleSide,
      vertexShader: VS_UV,
      fragmentShader: `uniform float t; uniform vec3 col; uniform float open; uniform vec2 size; varying vec2 vUv;
        void main(){
          vec2 p = vUv * size * 2.0;                       // a half-block grid
          vec2 g = abs(fract(p) - 0.5);
          float line = smoothstep(0.38, 0.5, max(g.x, g.y));
          vec2 e = min(vUv, 1.0 - vUv) * size;
          float frame = 1.0 - smoothstep(0.0, 0.18, min(e.x, e.y));
          float pulse = 0.7 + 0.3 * sin(t * 6.0);
          float a = (0.22 + line * 0.75 * pulse + frame) * (1.0 - open);
          gl_FragColor = vec4(col * (0.6 + line + frame), a);
        }`,
    }));
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), mat);
    m.position.set((L.x0 + L.x1) / 2, L.y + 0.02, (L.z0 + L.z1) / 2);
    m.renderOrder = 3;
    const glow = new THREE.PointLight(new THREE.Color(LID_LOCKED), 18, 9, 1.6);
    glow.position.set(m.position.x, L.y + 1.2, m.position.z);
    this.parent.add(m, glow);
    return { m, mat, glow, open: 0, target: 0 };
  }
  setLidOpen(open) { if (this.lid) { this.lid.target = open ? 1 : 0; if (!open) this.lid.open = 0; } }

  // ---- warp rings: a swirling entry ring over the slab (the trigger plane) and a matching exit ring under it
  _warp(w, solidAt) {
    const [fx, fz] = w.from, [tx, tz] = w.to;
    // slab top under the entry, slab bottom over the exit (from the voxels; fall back to the contract's y-3 / y-4)
    let top = w.y - 2, bot = w.y - 4;
    if (solidAt) {
      for (let y = w.y; y > w.y - 8; y -= 0.25) if (solidAt(fx, y, fz)) { top = Math.ceil(y); break; }
      let inside = false;
      for (let y = w.y; y > w.y - w.drop; y -= 0.25) { const s = solidAt(tx, y, tz); if (s) inside = true; else if (inside) { bot = Math.floor(y + 0.25); break; } }
    }
    const swirl = (r, flip) => new THREE.ShaderMaterial(add({
      uniforms: { t: this.u.t, a: { value: 1 }, flip: { value: flip ? -1 : 1 } },
      side: THREE.DoubleSide,
      vertexShader: VS_UV,
      fragmentShader: `uniform float t; uniform float a; uniform float flip; varying vec2 vUv;
        void main(){
          vec2 p = vUv * 2.0 - 1.0; float d = length(p); if (d > 1.0) discard;
          float ang = atan(p.y, p.x);
          float s = 0.5 + 0.5 * sin(ang * 4.0 + flip * (d * 9.0 - t * 5.0));
          float rim = smoothstep(0.75, 0.97, d) * (1.0 - smoothstep(0.97, 1.0, d));
          vec3 c = mix(vec3(0.35, 0.2, 1.0), vec3(0.4, 1.0, 1.0), s);
          gl_FragColor = vec4(c, (s * 0.5 * smoothstep(1.0, 0.2, d) + rim * 1.4) * a);
        }`,
    }));
    const disc = (r, flip) => { const m = new THREE.Mesh(new THREE.CircleGeometry(r, 48).rotateX(-Math.PI / 2), swirl(r, flip)); m.renderOrder = 3; return m; };
    const torus = (r) => { const m = new THREE.Mesh(new THREE.TorusGeometry(r, 0.12, 8, 56).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial(add({ color: new THREE.Color('#9fe8ff') }))); return m; };
    const entry = new THREE.Group();
    const ringA = torus(w.r); ringA.position.set(fx, w.y, fz);
    const discA = disc(w.r, false); discA.position.set(fx, top + 0.04, fz);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial(add({ map: haloTex(), color: new THREE.Color('#7a6bff') })));
    halo.scale.set(w.r * 4, w.r * 4, 1); halo.position.set(fx, w.y - 0.6, fz);
    entry.add(ringA, discA, halo);
    const exit = new THREE.Group();
    const ringB = torus(w.r * 0.85); ringB.position.set(tx, bot - 0.15, tz);
    const discB = disc(w.r * 0.85, true); discB.position.set(tx, bot - 0.05, tz);
    exit.add(ringB, discB);
    const light = new THREE.PointLight(new THREE.Color('#7fd8ff'), 10, 10, 1.6); light.position.set(fx, top + 1, fz);
    this.parent.add(entry, exit, light);
    return { w, entry, exit, ringA, ringB, flash: 0 };
  }
  flashWarp(i) { const W = this.warps[i]; if (W) W.flash = 1; }

  // ---- stream and mirror bands on the four walls
  _band(z, kind) {
    const W = this.W, D = this.D, h = z.y1 - z.y0;
    const col = new THREE.Color(kind === 'stream' ? STREAM_COLOR : MIRROR_COLOR);
    const mat = new THREE.ShaderMaterial(add({
      uniforms: { t: this.u.t, camY: this.u.camY, col: { value: col }, y0: { value: z.y0 }, y1: { value: z.y1 }, kind: { value: kind === 'stream' ? 0 : 1 } },
      side: THREE.DoubleSide,
      vertexShader: VS_UV,
      fragmentShader: `uniform float t; uniform float camY; uniform vec3 col; uniform float y0; uniform float y1; uniform float kind; varying vec2 vUv; varying vec3 vW;
        float h(float n){ return fract(sin(n * 127.1) * 43758.5453); }
        void main(){
          float y = vW.y, u = vW.x + vW.z;
          float edge = min(y - y0, y1 - y);
          float bandA = smoothstep(0.0, 2.0, edge);
          float lip = 1.0 - smoothstep(0.0, 0.6, edge);            // bright top and bottom edges
          // visible from 70 blocks above (and a little below)
          float dist = camY > y1 ? camY - y1 : (camY < y0 ? y0 - camY : 0.0);
          float vis = 1.0 - smoothstep(70.0, 95.0, dist);
          float a;
          if (kind < 0.5) {
            // slipstream: fast downward streaks over a tint
            float col_ = floor(u * 3.0);
            float sp = 30.0 + 40.0 * h(col_);
            float s = fract((y + t * sp) / (6.0 + 8.0 * h(col_ + 3.1)) + h(col_ + 7.7));
            float streak = smoothstep(0.75, 1.0, s) * step(0.35, h(col_ + 1.3));
            a = 0.16 + streak * 0.75;
          } else {
            // mirror: magenta scanlines rolling upward, with a slow interference shimmer
            float sl = 0.5 + 0.5 * sin((y - t * 3.0) * 6.2832 * 1.5);
            float sh = 0.75 + 0.25 * sin(u * 0.9 + t * 2.0);
            a = 0.1 + smoothstep(0.55, 1.0, sl) * 0.6 * sh;
          }
          // section 34: the way out of a mirror band is marked: its last blocks fade to the cyan of normal steering
          vec3 c = kind > 0.5 ? mix(vec3(0.16, 0.95, 1.0), col, smoothstep(1.0, 9.0, y - y0)) : col;
          gl_FragColor = vec4(c * (1.0 + lip), (a * bandA + lip * 0.8) * vis);
        }`,
    }));
    const g = new THREE.Group();
    const e = 0.03;
    const quad = (w, x, zz, ry) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat); m.position.set(x, (z.y0 + z.y1) / 2, zz); m.rotation.y = ry; m.renderOrder = 2; g.add(m); };
    quad(W, W / 2, e, 0); quad(W, W / 2, D - e, Math.PI); quad(D, e, D / 2, Math.PI / 2); quad(D, W - e, D / 2, -Math.PI / 2);
    this.parent.add(g);
    return { z, kind, g, mat };
  }
  // falling streak lines inside the slipstream bands (shader-moved, one draw)
  _streaks(streams) {
    const W = this.W, D = this.D, per = 160, pos = [], seed = [];
    for (const z of streams) for (let i = 0; i < per; i++) {
      const x = 0.5 + Math.random() * (W - 1), zz = 0.5 + Math.random() * (D - 1), s = Math.random();
      for (const k of [0, 1]) { pos.push(x, z.y0, zz); seed.push(s, k, z.y0, z.y1); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('seed', new THREE.Float32BufferAttribute(seed, 4));
    const mat = new THREE.ShaderMaterial(add({
      uniforms: { t: this.u.t, camY: this.u.camY, col: { value: new THREE.Color(STREAM_COLOR) } },
      vertexShader: `attribute vec4 seed; uniform float t; uniform float camY; varying float vA;
        void main(){
          float len = seed.w - seed.z;
          float y = seed.z + mod(seed.x * len - t * (55.0 + 30.0 * seed.x), len) + seed.y * (2.5 + 2.0 * seed.x);
          vec3 p = vec3(position.x, min(y, seed.w), position.z);
          float d = abs(camY - y);
          vA = (1.0 - smoothstep(40.0, 90.0, d)) * (1.0 - seed.y * 0.85);
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: 'uniform vec3 col; varying float vA; void main(){ gl_FragColor = vec4(col, vA * 0.7); }',
    }));
    const L = new THREE.LineSegments(g, mat);
    L.frustumCulled = false;
    this.parent.add(L);
    return L;
  }

  // ---- the ceiling: a glowing grid plane, drawn only within 80 blocks of the player
  _ceiling() {
    const W = this.W, D = this.D;
    const mat = new THREE.ShaderMaterial(add({
      uniforms: { t: this.u.t, col: { value: new THREE.Color(CEIL_COLOR) }, near: { value: 0 } },
      side: THREE.DoubleSide,
      vertexShader: VS_UV,
      fragmentShader: `uniform float t; uniform vec3 col; uniform float near; varying vec2 vUv; varying vec3 vW;
        void main(){
          vec2 g = abs(fract(vW.xz * 0.5) - 0.5);
          float line = smoothstep(0.42, 0.5, max(g.x, g.y));
          float wave = 0.6 + 0.4 * sin(t * 9.0 + (vW.x + vW.z) * 0.6);
          gl_FragColor = vec4(col * (0.7 + line * 1.4), (0.28 + line * 0.7 * wave) * (0.5 + 0.5 * near));
        }`,
    }));
    const m = new THREE.Mesh(new THREE.PlaneGeometry(W, D).rotateX(-Math.PI / 2), mat);
    m.position.set(W / 2, 0, D / 2);
    m.renderOrder = 4;
    // a hot haze hanging just under it
    const haze = new THREE.Mesh(new THREE.PlaneGeometry(W, D).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial(add({ color: new THREE.Color(CEIL_COLOR), opacity: 0.12, side: THREE.DoubleSide })));
    haze.position.set(W / 2, 0, D / 2);
    this.parent.add(m, haze);
    return { m, mat, haze };
  }

  /**
   * @param t level time, @param dt frame dt, @param camY camera height, @param ceilY ceiling height or null,
   * @param playerY player centre (for the ceiling's draw range)
   */
  update(t, dt, camY, ceilY, playerY) {
    this.u.t.value = t; this.u.camY.value = camY;
    for (const K of this.keys) {
      if (K.taken) {
        if (K.popT >= 0) {
          K.popT += dt;
          const k = K.popT / 0.35;
          K.halo.scale.setScalar(4.2 * (1 + k * 1.6)); K.halo.material.opacity = Math.max(0, 1 - k);
          K.ring.scale.setScalar(1 + k * 1.5); K.ring.material.opacity = Math.max(0, 0.85 * (1 - k));
          if (k >= 1) { K.popT = -1; K.g.visible = false; }
        }
        continue;
      }
      K.halo.material.opacity = 0.75 + 0.25 * Math.sin(t * 3.0);
      K.halo.scale.set(4.2, 4.2, 1);
      K.ring.material.opacity = 0.85; K.ring.scale.setScalar(1);
      K.ring.rotation.set(Math.sin(t * 0.7) * 0.6, t * 0.9, 0);
      K.ring2.rotation.z = t * 1.3;
      K.core.rotation.y = t * 1.5;
    }
    if (this.lid) {
      const L = this.lid;
      L.open += (L.target - L.open) * Math.min(1, dt * 5);
      L.mat.uniforms.open.value = L.open;
      L.m.visible = L.open < 0.99;
      L.glow.intensity = 18 * (1 - L.open);
    }
    for (const W of this.warps) {
      W.ringA.rotation.y = t * 0.8;
      W.ringB.rotation.y = -t * 0.8;
      if (W.flash > 0) { W.flash = Math.max(0, W.flash - dt * 2.5); }
      const s = 1 + W.flash * 0.5;
      W.ringA.scale.setScalar(s); W.ringB.scale.setScalar(s);
    }
    if (this.ceil) {
      const C = this.ceil;
      const on = ceilY != null && Math.abs(ceilY - playerY) < 80;
      C.m.visible = C.haze.visible = on;
      if (on) {
        C.m.position.y = ceilY; C.haze.position.y = ceilY - 0.6;
        C.mat.uniforms.near.value = Math.max(0, 1 - Math.abs(ceilY - playerY) / 80);
      }
    }
  }
}
