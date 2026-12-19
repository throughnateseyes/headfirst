// The landing scene: one sculpted ground mesh, the pool, its basin and the light beam (docs/DEPTH.md section 36).
// Called with `this` = the Game. Geometry comes from floor-terrain.js, looks from fx-floor.js and fx-pool.js.
import * as THREE from 'three';
import { floorMaskTexture } from './fx.js';
import { POOL_DEPTH, WATER_SURF, hexToVec3, fallbackFloor } from './build-util.js';
import { buildTerrain } from './floor-terrain.js';
import { floorLook, groundUniforms, groundMaterial, GroundBake, detailTile, Footprints, prepareBake } from './fx-floor.js';
import { waterMaterial, basinMaterial, beamMaterial } from './fx-pool.js';
import { leanGround, leanWater, leanBasin, leanBeam } from './fx-floor-lean.js';
import { loadDepth } from './depthmap.js';
import { sculptTexture } from './floor-sculpt.js';
import { DU } from './depth-glsl.js';
import { Q } from './quality.js';

const TIER = { low: 0, mid: 1, high: 2 };

export function buildFloorAndPool(level) {
  const { W, D } = level, th = level.theme || {}, tx = th.textures || {};
  const wtr = level.water || { x0: (W >> 1) - 1, z0: (D >> 1) - 1, x1: W >> 1, z1: D >> 1 };
  const px0 = wtr.x0, pz0 = wtr.z0, px1 = wtr.x1 + 1, pz1 = wtr.z1 + 1;
  this.pool = { x0: px0, z0: pz0, x1: px1, z1: pz1 };
  const pw = px1 - px0, pd = pz1 - pz0, cx = px0 + pw / 2, cz = pz0 + pd / 2;
  this.poolCenter = new THREE.Vector3(cx, 1, cz);
  this._floorU = null;

  // ---- ground
  const look = floorLook(level), tier = TIER[Q.tier] ?? 2, U = groundUniforms(level, look, tier);
  U.gPool.value.set(cx, cz, pw / 2, 1);
  const ter = buildTerrain(level, { grid: Q.floorGrid, sub: [1, 2, 3][tier], pool: this.pool, exit: this.exit, swell: look.swell, ledge: look.ledge, crisp: look.crisp || 0, coarseToo: tier < 2, budget: [16000, 40000, 150000][tier] });
  // a sculpted floor is real geometry: nothing is left for the shaders to fake
  if (ter.sculpted) U.gAmp.value.x = 0;
  const carved = ter.sculpted && level.art.sculpt.fine ? level.art.sculpt : null, far = tier < 2 || ter.sculpted;
  const lean = tier < 2, mask = level.floorMask || [];
  if (lean) U.gCliff.value.x = 1.6 / (th.texScale > 0 ? th.texScale : 14);
  const ground = new THREE.Mesh(ter.geo, lean ? leanGround(U, DU, { wet: mask.includes(1), hot: mask.includes(2), lace: U.gLook2.value.z > 0, stone: tier === 1 }) : groundMaterial(U));
  // once fog hides all of the land, only the target around the pool is drawn (the quad of fog-cull.js stands in for the
  // rest); the lean ground also has a version in whole blocks for when it is far below
  const g = ter.geo, all = g.index.count, start = far ? ter.fineN : 0, near = targetFirst(g, start, cx, cz, pw / 2 + 4.6);
  g.computeBoundingBox(); const roof = g.boundingBox.max.y + 0.2;
  ground.onBeforeRender = (r, sc, cam) => {
    const f = this.fogCull;
    if (f && f.plug.visible && f.plug.position.y >= roof) g.setDrawRange(start, near);
    else if (far && cam.position.y > (lean ? 14 : 45)) g.setDrawRange(start, all - start);
    else g.setDrawRange(0, far ? start : all);
  };
  ground.matrixAutoUpdate = false; ground.userData.throughFog = true;      // the landing target shines through fog
  this.ground = { heightAt: ter.heightAt, look, U, sculpted: !!ter.sculpted };
  this.levelGroup.add(ground);

  // ---- pool
  const wc = hexToVec3(th.waterColor, '#3fa9ff'), lin = new THREE.Color().setRGB(wc.x, wc.y, wc.z, THREE.SRGBColorSpace);
  const mid = new THREE.Vector3(cx, WATER_SURF, cz);
  U.gBeam.value.copy(wc);      // the bake tints its veins with it, before the first frame
  const PU = {
    t: { value: 0 }, col: { value: new THREE.Vector3(lin.r, lin.g, lin.b) }, beam: U.gBeam, mid: { value: mid }, half3: { value: new THREE.Vector3(pw / 2, (POOL_DEPTH + WATER_SURF) / 2, pd / 2) },
    air: U.gAir, stone: { value: U.gB.value }, stoneScale: { value: th.texScale > 0 ? th.texScale : 14 }, splash: { value: 99 }, tier: U.gTier,
  };
  const water = new THREE.Mesh(new THREE.PlaneGeometry(pw, pd).rotateX(-Math.PI / 2), lean ? leanWater(PU) : waterMaterial(PU));
  water.position.copy(mid); water.renderOrder = 2;
  // the basin is POOL_DEPTH + 1 deep, so the splashdown can decelerate smoothly
  const bh = POOL_DEPTH + 1, bg = new THREE.BoxGeometry(pw - 0.01, bh, pd - 0.01); bg.translate(0, 1 - bh / 2 - WATER_SURF, 0);
  const bi = Array.from(bg.index.array); bi.splice(12, 6); bg.setIndex(bi); bg.clearGroups();      // no top face
  const basin = new THREE.Mesh(bg, lean ? leanBasin(PU) : basinMaterial(PU)); basin.position.copy(mid);
  const beamH = 80, rad = Math.max(pw, pd) / 2 + 0.15;
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(rad, rad, beamH, 32, 1, true), (lean ? leanBeam : beamMaterial)({ t: { value: 0 }, col: { value: wc } }));
  beam.position.set(cx, 1 + beamH / 2, cz);
  const light = new THREE.PointLight(new THREE.Color(wc.x, wc.y, wc.z), 40 * (1 + 0.5 * (look.dark ? look.dark[2] : 0)), 30, 1.6);
  light.position.set(cx, 3, cz);
  // the ring and the pulses around the pool are drawn by the ground, so they follow its relief; the engine still turns these handles
  const target = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ transparent: true })); target.visible = false;
  this.levelGroup.add(water, basin, beam, target, light);
  this.fx = { water, beam, target, ripples: [], light, beamCol: wc.clone() };

  // ---- art: the painting, its depth map and the cell mask are baked into the ground's maps once they have arrived
  const bake = new GroundBake(this.renderer, tier > 1 ? 2048 : 1024, lean), cells = floorMaskTexture(level), wet = paintUnder(level, 1);
  let dead = false, art = null, again = false;
  prepareBake(this.renderer);
  const setArt = (tex, dep) => { tex.wrapS = tex.wrapT = THREE.MirroredRepeatWrapping; const cut = carved ? { tex: sculptTexture(carved), range: carved.hi - carved.lo } : null; bake.run(U, tex, dep, cells, look, level, wet, cut); tex.dispose(); if (cut) cut.tex.dispose(); };
  const paint = () => {
  const got = this._loadTex(tx.floor, (tex) => { tex.colorSpace = THREE.SRGBColorSpace; tex.generateMipmaps = false; tex.minFilter = THREE.LinearFilter; art = tex; });
  const done = got.then(async (ok) => {
    const dep = ok && art ? await loadDepth(tx.floor, art.image) : null;
    if (dead) { if (art) art.dispose(); return; }
    U.gT.value = detailTile(this.renderer, again);
    if (ok && art) setArt(art, dep); else setArt(fallbackFloor(), null);
  });
  if (this._texWait) this._texWait.push(done);
  const stone = this._loadTex(tx.blocks, (tex) => { if (dead) { tex.dispose(); return; } this._setupTex(tex, false); tex.generateMipmaps = false; tex.minFilter = THREE.LinearFilter; U.gB.value = PU.stone.value = bake.stone(tex); tex.dispose(); });
  return Promise.all([done, stone]);
  };
  paint();
  if (tx.blocks) { const w = loadDepth(tx.blocks).then((d) => { if (d && !dead) U.gBD.value = d.tex; }); if (this._texWait) this._texWait.push(w); }

  const onQ = (q) => { U.gTier.value = TIER[q.tier] ?? 2; };
  Q.onChange.add(onQ);
  const prints = this._prints = look.mark > 0 && !lean ? new Footprints(level, this.renderer, U) : null;
  let splashAt = -1, was = this.mode;
  this.parts.push({
    update: ({ game, t, camera }) => {
      if (lean) basin.visible = camera.position.y < WATER_SURF + 0.2;
      U.gT0.value = t; U.gBeam.value.copy(beam.material.uniforms.col.value);
      if (game.mode === 'landed' && was === 'playing') { splashAt = game.t; U.gSplash.value.set(game.pos.x, game.pos.z, 0); }
      if (game.mode !== 'landed') splashAt = -1;
      was = game.mode;
      if (prints && game.mode === 'landed' && game.grounded && !game.inWater) prints.walk(game.pos.x, game.pos.z);
      U.gSplash.value.z = PU.splash.value = splashAt < 0 ? 99 : game.t - splashAt;
    },
    // a lost graphics context takes the baked maps with it: bake them again
    restore: () => { again = true; art = null; return paint(); },
    dispose: () => { dead = true; Q.onChange.delete(onQ); bake.dispose(true); if (prints) prints.dispose(); if (cells) cells.dispose(); this.ground = null; },
  });
}

/** Puts the triangles within `reach` of the pool first in the index, counted from entry `start`; returns how many entries that is. */
function targetFirst(geo, start, cx, cz, reach) {
  const I = geo.index.array, p = geo.attributes.position.array, rest = []; let n = start;
  const far = (k) => Math.abs(p[k * 3] - cx) > reach || Math.abs(p[k * 3 + 2] - cz) > reach;
  for (let i = start; i < I.length; i += 3) { const a = I[i], b = I[i + 1], c = I[i + 2]; if (far(a) && far(b) && far(c)) rest.push(a, b, c); else { I[n++] = a; I[n++] = b; I[n++] = c; } }
  I.set(rest, n); return n - start;
}

/** Average painted colour (sRGB 0..1) of the cells that carry floorMask code `c`. */
function paintUnder(level, c) {
  const { W, D, floorMask: m } = level, rgb = level.art && level.art.floorRGB, S = (level.art && level.art.size) || 64, out = new THREE.Vector3(0.2, 0.5, 0.8);
  if (!m || !rgb || typeof rgb === 'string' || rgb.length < S * S * 3) return out;
  let r = 0, g = 0, b = 0, n = 0;
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    if (m[((i + 0.5) / S * W | 0) + ((j + 0.5) / S * D | 0) * W] !== c) continue;
    const k = (j * S + i) * 3; r += rgb[k]; g += rgb[k + 1]; b += rgb[k + 2]; n++;
  }
  return n ? out.set(r / n / 255, g / n / 255, b / n / 255) : out;
}
