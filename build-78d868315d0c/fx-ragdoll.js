// HEADFIRST death ragdolls (docs/DEPTH.md section 18): the character's parts fly apart from the impact with spin, fall
// under gravity and bounce once on whatever was hit; a burst of small voxel chunks in the skin's colours; a short
// splat mark on the surface. Used for the local player's death cam and for remotes whose state says dead.
import * as THREE from 'three';
import { buildCharacter } from './characters.js';

const G = 30;
const CHUNKS = 28;
let _splatTex = null;
function splatTexture() {
  if (_splatTex) return _splatTex;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  let s = 7;
  const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  // blocky splat: a fat centre plus pixel droplets
  for (let i = 0; i < 260; i++) {
    const a = r() * Math.PI * 2, d = Math.pow(r(), 1.8) * 30;
    const x = Math.round(32 + Math.cos(a) * d), y = Math.round(32 + Math.sin(a) * d);
    const sz = d < 14 ? 5 : 2 + Math.round(r() * 2);
    g.fillRect(x - (sz >> 1), y - (sz >> 1), sz, sz);
  }
  _splatTex = new THREE.CanvasTexture(c);
  _splatTex.magFilter = THREE.NearestFilter; _splatTex.minFilter = THREE.NearestFilter;
  return _splatTex;
}

export class Ragdolls {
  /** solidAt(x, y, z) -> true when the point is inside something solid (blocks, shapes, models). */
  constructor(parent, solidAt) {
    this.parent = parent;
    this.solidAt = solidAt;
    this.list = [];
    this._v = new THREE.Vector3();
  }

  /**
   * @param skin skin id
   * @param pos  THREE.Vector3 player centre at impact
   * @param opts { yaw, normal: Vector3 (surface normal, default up), pose: 'fall' | 'stand', life (s), color (splat) }
   */
  spawn(skin, pos, opts = {}) {
    const life = opts.life || 1.2;
    const n = (opts.normal || new THREE.Vector3(0, 1, 0)).clone().normalize();
    const ch = buildCharacter(skin);
    ch.position.copy(pos);
    ch.rotation.y = opts.yaw || 0;
    if (opts.pose !== 'stand') ch.rotation.x = -Math.PI / 2 * 0.85;     // skydiver: belly toward the impact
    this.parent.add(ch);
    ch.updateMatrixWorld(true);
    const parts = [];
    const rnd = (a, b) => a + Math.random() * (b - a);
    // detach each part into world space, give it an outward kick
    for (const name of ['head', 'torso', 'armL', 'armR', 'legL', 'legR']) {
      const p = ch.userData.parts[name];
      const wp = new THREE.Vector3(); p.getWorldPosition(wp);
      const wq = new THREE.Quaternion(); p.getWorldQuaternion(wq);
      const out = wp.clone().sub(pos); out.y *= 0.3;
      if (out.lengthSq() < 1e-4) out.set(rnd(-1, 1), 0, rnd(-1, 1));
      out.normalize();
      const up = name === 'torso' ? 3.5 : rnd(5, 8.5);
      const spd = name === 'torso' ? 1.2 : rnd(2.5, 4.5);
      const vel = out.multiplyScalar(spd).addScaledVector(n, up);
      parts.push({ o: p, pos: wp, q: wq, vel, spin: new THREE.Vector3(rnd(-14, 14), rnd(-10, 10), rnd(-14, 14)), bounced: false, rest: false });
    }
    ch.rotation.set(0, 0, 0); ch.position.set(0, 0, 0);
    for (const P of parts) { P.o.position.copy(P.pos); P.o.quaternion.copy(P.q); }
    // chunk burst: one instanced mesh of small cubes in the skin's colours
    const pal = ch.userData.palette;
    const cm = new THREE.InstancedMesh(new THREE.BoxGeometry(0.13, 0.13, 0.13), new THREE.MeshLambertMaterial({ fog: false, emissive: new THREE.Color(0x202020) }), CHUNKS);
    cm.frustumCulled = false;
    const chunks = [];
    for (let i = 0; i < CHUNKS; i++) {
      const a = Math.random() * Math.PI * 2, s = rnd(2.5, 7);
      const vel = new THREE.Vector3(Math.cos(a) * s, 0, Math.sin(a) * s).addScaledVector(n, rnd(3, 9));
      chunks.push({ pos: pos.clone().addScaledVector(n, -0.4).add(new THREE.Vector3(rnd(-0.3, 0.3), rnd(-0.3, 0.3), rnd(-0.3, 0.3))), vel, bounced: false, rest: false, rot: rnd(0, 6), spin: rnd(-12, 12) });
      cm.setColorAt(i, pal[i % pal.length]);
    }
    cm.instanceColor.needsUpdate = true;
    this.parent.add(cm);
    // splat mark on the surface hit, just above it
    const splatCol = new THREE.Color(opts.color || ch.userData.main || pal[0]).multiplyScalar(0.8);
    const sm = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 1.9), new THREE.MeshBasicMaterial({ map: splatTexture(), color: splatCol, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    const at = opts.surface ? opts.surface.clone() : pos.clone().addScaledVector(n, -0.9);
    sm.position.copy(at).addScaledVector(n, 0.02);
    sm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
    sm.rotateZ(Math.random() * Math.PI * 2);
    sm.scale.setScalar(0.2);
    if (opts.surface === null) sm.visible = false;   // nothing under the impact (mid-air mover hit)
    this.parent.add(sm);
    const R = { ch, parts, cm, chunks, sm, t: 0, life, m4: new THREE.Matrix4(), q: new THREE.Quaternion(), e: new THREE.Euler() };
    this.list.push(R);
    this._writeChunks(R);
    return R;
  }

  _move(o, dt, bounceK) {
    if (o.rest) return;
    o.vel.y -= G * dt;
    const v = this._v.copy(o.pos).addScaledVector(o.vel, dt);
    if (this.solidAt(v.x, v.y, v.z)) {
      // which axis entered the solid? reflect that one (bounce once, then settle)
      const ax = this.solidAt(v.x, o.pos.y, o.pos.z) ? 'x' : this.solidAt(o.pos.x, v.y, o.pos.z) ? 'y' : this.solidAt(o.pos.x, o.pos.y, v.z) ? 'z' : 'y';
      if (!o.bounced) { o.vel[ax] *= -bounceK; o.vel.multiplyScalar(0.6); o.bounced = true; if (o.spin && o.spin.multiplyScalar) o.spin.multiplyScalar(0.5); }
      else { o.vel.set(0, 0, 0); o.rest = true; }
      return;
    }
    o.pos.copy(v);
  }
  _writeChunks(R) {
    for (let i = 0; i < R.chunks.length; i++) {
      const c = R.chunks[i];
      R.e.set(c.rot, c.rot * 0.7, 0); R.q.setFromEuler(R.e);
      const k = Math.max(0.01, 1 - Math.max(0, R.t - R.life * 0.75) / (R.life * 0.25));
      R.m4.compose(c.pos, R.q, this._v.set(k, k, k));
      R.cm.setMatrixAt(i, R.m4);
    }
    R.cm.instanceMatrix.needsUpdate = true;
  }

  update(dt) {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const R = this.list[i];
      R.t += dt;
      for (const P of R.parts) {
        this._move(P, dt, 0.42);
        P.o.position.copy(P.pos);
        if (!P.rest) { R.e.set(P.spin.x * dt, P.spin.y * dt, P.spin.z * dt); R.q.setFromEuler(R.e); P.o.quaternion.multiply(R.q); }
      }
      for (const c of R.chunks) { this._move(c, dt, 0.35); if (!c.rest) c.rot += c.spin * dt; }
      this._writeChunks(R);
      // splat grows fast then fades in the last third
      const g = Math.min(1, R.t / 0.12);
      R.sm.scale.setScalar(0.2 + 0.8 * g * (2 - g));
      R.sm.material.opacity = R.t < R.life * 0.65 ? 0.9 : Math.max(0, 0.9 * (1 - (R.t - R.life * 0.65) / (R.life * 0.35)));
      if (R.t >= R.life) { this._dispose(R); this.list.splice(i, 1); }
    }
  }
  _dispose(R) {
    for (const o of [R.ch, R.cm, R.sm]) {
      this.parent.remove(o);
      o.traverse((x) => { if (x.geometry) x.geometry.dispose(); if (x.material) x.material.dispose(); });
    }
  }
  clear() { for (const R of this.list) this._dispose(R); this.list.length = 0; }
}
