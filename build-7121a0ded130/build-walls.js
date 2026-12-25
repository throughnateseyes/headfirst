// The four shaft walls: the painting as real relief behind the wall plane. Called with `this` = the Game.
// Surface, shading and movement live in fx-walls.js; this file sets a stage up.
import * as THREE from 'three';
import { wallAnimSpec } from './fx.js';
import { patchWall, buildMask, WallTiles } from './fx-walls.js';
import { prepareWallBake, bakeWall } from './wall-bake.js';
import { loadDepth } from './depthmap.js';
import { depthStyle } from './depth-style.js';
import { Q } from './quality.js';
import { WALL_EXTRA, safeColor, fallbackWall, TUN_HALF } from './build-util.js';

let flatTex = null;
/** Stands in until the depth map has loaded: flat, nothing marked. */
function flatDepth() {
  if (flatTex) return flatTex;
  flatTex = new THREE.DataTexture(new Uint8Array([128, 128, 255, 128]), 1, 1, THREE.RGBAFormat);
  flatTex.wrapS = flatTex.wrapT = THREE.MirroredRepeatWrapping; flatTex.needsUpdate = true;
  return flatTex;
}

export function buildWalls(level) {
  const { W, H, D } = level;
  const th = level.theme || {};
  const HH = H + WALL_EXTRA;
  const st = depthStyle(level, 'wall');
  const ws = this._skin && this._skin.wall;
  const url = th.textures && th.textures.wall;
  const anim = wallAnimSpec(th.wallAnim);
  const strength = anim ? anim.strength : 0.4;
  // a stage that borrows another stage's painting runs it faster and harsher
  const remix = typeof url === 'string' && !!level.id && !url.includes('/' + level.id + '/');
  // paint must not slide off blocks that were extruded from it
  const slide = anim && anim.mode === 'scroll' && !ws ? anim.speed : [0, 0];

  const fb = fallbackWall();
  const setRep = (t) => { t.wrapS = t.wrapT = THREE.MirroredRepeatWrapping; t.repeat.set(1, HH / W); };
  setRep(fb);
  const tint = safeColor(th.wallTint, '#ffffff');
  const mask = buildMask(level, this.exit, HH);
  const E = this.exit;
  const side = E ? ['-x', '+x', '-z', '+z'].indexOf(E.key) : 0;
  const doorA = E ? (side === 0 ? D - E.c : side === 3 ? W - E.c : E.c) : -99;
  this._wallU = { t: { value: 0 }, amt: { value: 1 } };            // the engine eases amt: full standing, calmer falling
  const life = new THREE.Vector4((st.rate || 0.6) * (remix ? 1.5 : 1), (0.55 + strength) * (remix ? 1.25 : 1), st.gloss, 1);
  const S = {
    tier: Q.tier, flow: st.flow, storm: st.flow === 'drift' && remix, swell: st.flow === 'drift',
    uniforms: {
      dMap: { value: flatDepth() }, mMap: { value: mask.tex }, uMaskS: { value: mask.dims },
      uDims: { value: new THREE.Vector4(W, H, D, 1) }, uRel: { value: st.wall },
      uFlow: { value: new THREE.Vector3(slide[0] / W, slide[1] / W, 0.5) },
      uGlowC: { value: new THREE.Vector3(st.glow.r, st.glow.g, st.glow.b) }, uLife: { value: life }, uPeri: { value: 2 * (W + D) }, uPar: { value: Q.parallax > 0 ? 1 : 0 },
      uShade: { value: st.flow === 'drift' ? 0.25 : 1 },           // an open sky has no dark corners
      glowNear: this._glowU.near, glowFar: this._glowU.far, uDoor: { value: new THREE.Vector4(side, doorA, TUN_HALF, 3) },
    },
  };

  const mk = (kind, m = new THREE.MeshBasicMaterial()) => { m.map = fb; m.color.copy(tint); patchWall(m, kind, S); return m; };
  const mat = this._wallMat = mk('mesh');                            // the exit tunnel wears this one
  const wmats = [mat, mk('tile'), mk('door')];
  if (ws) wmats.push(mk('skin', ws));
  if (this._vis) for (const m of wmats) { m.userData.baseColor = m.color.clone(); this._wallMats.push(m); }

  const tiles = new WallTiles(this, level, HH, [wmats[1], wmats[2]]);
  this.levelGroup.add(tiles.group);
  const onQ = () => { S.uniforms.uPar.value = Q.parallax > 0 ? 1 : 0; tiles.setQuality(); };
  Q.onChange.add(onQ);
  let alive = true, depth = null, redraw = null, art = null;
  const back = () => { if (alive && art) redraw(depth); }, cv = this.renderer.domElement;      // the browser took the graphics card away and gave it back
  cv.addEventListener('webglcontextrestored', back);
  this.parts.push({
    update: () => { life.w = this._wallU ? this._wallU.amt.value : 1; },
    dispose: () => { alive = false; cv.removeEventListener('webglcontextrestored', back); Q.onChange.delete(onQ); mask.tex.dispose(); },
  });

  // filtering along the line of sight is what costs most on a weak graphics chip
  const an = Math.min(this.maxAniso || 1, Q.tier === 'high' ? 8 : 2);
  const wear = (tex) => { for (const m of wmats) m.map = tex; };
  prepareWallBake(this.renderer, Q.tier);
  const got = this._loadTex(url, (tex) => { this._setupTex(tex, false); setRep(tex); tex.anisotropy = an; art = tex; if (alive) wear(tex); else tex.dispose(); });
  const dp = loadDepth(url).catch(() => null).then((d) => {
    if (!d || !alive) return null;
    S.uniforms.dMap.value = d.tex; S.uniforms.uDims.value.w = d.size;
    return d;
  });
  // the stairs and dots of the pixel art go while the stage loads; a fall that began without us keeps the plain painting
  redraw = (d) => {
    const b = bakeWall(this.renderer, url, art, d, { tier: Q.tier, sky: st.flow === 'drift', aniso: an });
    if (b) { setRep(b.art); wear(b.art); art.dispose(); }
    if (b && b.depth) { S.uniforms.dMap.value = b.depth; S.uniforms.uDims.value.w = b.depth.image.width; }
    // looked at along the wall, relief needs the same sharp filtering as the painting
    else if (d && d.tex.anisotropy < an) { d.tex.anisotropy = an; d.tex.needsUpdate = true; }
  };
  const bp = Promise.all([got, dp]).then(([ok, d]) => { depth = d; if (ok && art && alive && this.mode !== 'playing') redraw(d); });
  if (this._texWait) this._texWait.push(bp);
}
