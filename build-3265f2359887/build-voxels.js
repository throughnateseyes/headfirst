// Level blocks: turns LevelData.voxels / shapes / skin into the visible skin. Called with `this` = the Game.
// The geometry comes from src/skin-mesh.js (smooth, fair, tested by tools/check-skin.mjs), the surface from
// src/fx-blocks.js. Each set of materials shares one vertex buffer; every height chunk has two index ranges, a detailed
// one for what is near the camera and a light one for the rest of the shaft.
import * as THREE from 'three';
import { buildSkin, SET, DOWN_SAFE } from './skin-mesh.js';
import { withoutGround } from './floor-terrain.js';      // floor hook
import { blockMaterial, looksFor } from './fx-blocks.js';
import { depthStyle } from './depth-style.js';
import { Q } from './quality.js';
import { ANIMS, CHUNK, WALL_EXTRA, clamp, safeColor, viewTop } from './build-util.js';

// how far (blocks, up and down) chunks show the detailed mesh, per quality
const DETAIL = { high: 62, mid: 16, low: -1 };
// The 800k triangles of DEPTH.md section 36, with a little air, less what carved walls, air and movers take (OTHER) and the
// ground when it is in view (GROUND). Models and blocks share what is left: LEAST = the least reach of detail they keep.
const MOST = 775000, OTHER = 300000, GROUND = 90000, LEAST = 20, LEAST_MODEL = 14;

export function buildVoxels(level) {
  const { W, H, D } = level, WD = W * D, mats = level.materials || [], th = level.theme || {};
  const t0 = performance.now();
  // ---- what each material index is
  const col = new Float32Array(256 * 3), set = new Uint8Array(256), bucket = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    const m = mats[i], c = safeColor(m && m.color, '#999999'), e = m ? clamp(+m.emissive || 0, 0, 1) : 0, glow = e > 0.3;
    const bright = glow ? 0.8 + 0.45 * e : 1 + e * 0.6;
    col[i * 3] = c.r * bright; col[i * 3 + 1] = c.g * bright; col[i * 3 + 2] = c.b * bright;
    const a = m && m.anim ? ANIMS.indexOf(m.anim) + 1 : 0;
    set[i] = a ? SET.ANIM : glow ? (m.hazard ? SET.HAZARD : SET.GLOW) : SET.LIT; bucket[i] = a;
  }
  // painted colour of a floor cell, for the cut sides of the terrain (DEPTH.md section 12)
  const art = level.art || {}, artN = art.size > 0 ? art.size | 0 : 64, C = new THREE.Color();
  let rgb = art.floorRGB || null;
  if (typeof rgb === 'string') { try { const bin = atob(rgb); rgb = Uint8Array.from(bin, (q) => q.charCodeAt(0)); } catch { rgb = null; } }
  const paint = new Float32Array(WD * 3).fill(0.5);
  if (rgb && rgb.length >= artN * artN * 3) for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) {
    const i = (clamp(Math.floor((z + 0.5) / D * artN), 0, artN - 1) * artN + clamp(Math.floor((x + 0.5) / W * artN), 0, artN - 1)) * 3;
    C.setRGB(rgb[i] / 255, rgb[i + 1] / 255, rgb[i + 2] / 255, THREE.SRGBColorSpace);
    paint.set([C.r, C.g, C.b], (x + z * W) * 3);
  }
  const tint = (x, z, o) => { const i = (x + z * W) * 3; o[0] = paint[i]; o[1] = paint[i + 1]; o[2] = paint[i + 2]; };

  // ---- geometry
  const looks = looksFor(level), fine = Q.round;
  const look = { ...looks.mesh, ...(fine ? {} : looks.coarse), fine, wallH: H + WALL_EXTRA, wallOut: Math.min(1.1, depthStyle(level, 'wall').wall || 0.4) };
  const R = buildSkin({ ...level, voxels: withoutGround(level) }, { col, set, bucket }, look, tint, CHUNK);

  // ---- materials (floor and wall art are finished by build-floor.js / build-walls.js)
  const vis = th.visibility, glowU = vis && vis.glow !== false ? this._glowU : null;
  this._animT = { value: 0 };
  this._skin = { floor: R.sets[SET.FLOOR] ? new THREE.MeshLambertMaterial({ vertexColors: true }) : null, wall: R.sets[SET.WALL] ? new THREE.MeshBasicMaterial({ vertexColors: true }) : null, wallSides: 0 };
  if (this._skin.wall) for (const s of level.skin) if (s >= 2 && s <= 5) this._skin.wallSides |= 1 << (s - 2);
  const cache = new Map();
  const material = (s, bk) => {
    if (s === SET.FLOOR) return this._skin.floor;
    if (s === SET.WALL) return this._skin.wall;
    const key = s === SET.HAZARD ? SET.GLOW * 16 : s * 16 + bk;
    if (!cache.has(key)) {
      const kind = s === SET.ANIM ? ANIMS[bk - 1] : null;
      cache.set(key, blockMaterial(this, level, s === SET.BALLOON ? { balloon: true } : s === SET.CLIFF ? { mode: 'cliff' } : s === SET.LIT || kind === 'water' ? { mode: 'lit', anim: kind } : { mode: 'glow', anim: kind, glowU }));
    }
    return cache.get(key);
  };

  // ---- buffers, shared by all chunks of a set
  const attrs = R.sets.map((S, s) => {
    if (!S) return null;
    const A = { position: new THREE.BufferAttribute(S.pos, 3) }, nrm = new THREE.BufferAttribute(S.nrm, 4, true);
    A.normal = nrm;
    if (S.uv) {                                 // floor and wall art: plain attributes, so any material can wear them
      A.uv = new THREE.BufferAttribute(S.uv, 2);
      const n = S.pos.length / 3, c = new Float32Array(n * 3);
      for (let i = 0; i < n * 3; i++) { const q = S.col[((i / 3) | 0) * 4 + i % 3] / 255; c[i] = q * q * 2; }
      A.color = new THREE.BufferAttribute(c, 3);
    } else { A.aN = nrm; A.aC = new THREE.BufferAttribute(S.col, 4, true); }
    if (S.ext) { A.aE = new THREE.BufferAttribute(S.ext, 4); A.aG = new THREE.BufferAttribute(S.col2, 4, true); }
    return { A, lo: new THREE.BufferAttribute(R.index[s].lo, 1), hi: new THREE.BufferAttribute(R.index[s].hi, 1) };
  });
  const chunks = [], r = Math.hypot(W / 2 + 1.5, D / 2 + 1.5, CHUNK / 2 + 1);
  for (const p of R.parts) {
    const S = attrs[p.set], mat = material(p.set, p.bucket), y0 = p.y0, y1 = Math.min(H, p.y1), e = { y0, y1, part: p, lo: null, hi: null };
    for (const k of fine ? ['lo', 'hi'] : ['lo']) {
      if (!p[k].count) continue;
      const g = new THREE.BufferGeometry();
      for (const [n, a] of Object.entries(S.A)) g.setAttribute(n, a);
      g.setIndex(S[k]); g.setDrawRange(p[k].start, p[k].count);
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(W / 2, (y0 + y1) / 2, D / 2), r);
      const m = new THREE.Mesh(g, mat);
      m.matrixAutoUpdate = false; m.updateMatrix(); m.visible = k === 'lo';
      this.levelGroup.add(m); e[k] = m;
    }
    chunks.push(e);
  }
  // ---- detail follows the camera
  const safe = DOWN_SAFE * Math.hypot(W, D), BAND = CHUNK / 2, tris = new Map();     // per height chunk: light, its part that faces down, what detail adds
  for (const p of R.parts) { const t = tris.get(p.y0) || [0, 0, 0]; t[0] += p.lo.count / 3; t[1] += p.lo.down / 3; if (fine) t[2] += (p.hi.count - p.lo.count) / 3; tris.set(p.y0, t); }
  // crowded views get a shorter reach: per quality and camera height, the furthest that keeps the view under MOST
  const plan = (far) => {
    const out = {}, lods = (this.models && this.models.lods) || [];
    for (const q in DETAIL) {
      const most = DETAIL[q], skin = [], model = [];
      for (let b = 0; b * BAND <= H + CHUNK; b++) {
        const y = b * BAND, up = y + BAND + 4;             // the worst of the band: what is nearest from its lower end, all that shows from its upper end
        const seen = [...tris].filter(([y0]) => y0 < up && y0 + CHUNK > y - far), ms = lods.filter((e) => e.y0 < up && e.y1 > y - far);
        const skinCost = (d) => seen.reduce((n, [y0, t]) => n + t[0] + (y < y0 + CHUNK + d ? t[2] : 0) - (y > y0 + CHUNK + safe ? t[1] : 0), 0);
        const modelCost = (d) => ms.reduce((n, e) => n + (e.hi.length && y < e.y1 + d ? e.tris.hi : e.tris.lo - (y > e.top + safe ? e.tris.down : 0)), 0);
        const left = MOST - OTHER - (y - far < 8 ? GROUND : 0);
        let m = most > LEAST ? 46 : 99, d = most;
        if (most > LEAST) {
          while (m > LEAST_MODEL && modelCost(m) + skinCost(LEAST) > left) m -= 4;
          while (d > LEAST && skinCost(d) + modelCost(m) > left) d -= 4;
        }
        skin.push(Math.max(Math.min(LEAST, most), d)); model.push(m);
      }
      out[q] = { skin, model };
    }
    return out;
  };
  let reach = null, withModels = null;
  const at = (y, key) => { const T = (reach[Q.tier] || reach.mid)[key]; return T[clamp(Math.floor(y / BAND), 0, T.length - 1)]; };
  const pick = (y, top = Infinity) => {
    const d = reach ? at(y, 'skin') : Math.min(LEAST, DETAIL[Q.tier] ?? LEAST);
    for (const c of chunks) {
      const near = !!c.hi && d > 0 && y > c.y0 - d * 0.6 && y < c.y1 + d;
      if (c.hi) c.hi.visible = near && c.y0 < top;
      if (c.lo) { c.lo.visible = !near && c.y0 < top; c.lo.geometry.drawRange.count = y > c.y1 + safe ? c.part.lo.count - c.part.lo.down : c.part.lo.count; }
    }
  };
  pick(H);
  this.parts.push({ update: ({ camera }) => {
    if (!reach || withModels !== (this.models || null)) {       // once more when the models are there
      withModels = this.models || null; reach = plan(camera.far); this.stats.reach = reach.high;
      if (withModels) withModels.reach = (y) => at(y, 'model');
    }
    pick(camera.position.y, viewTop(camera));
  } });
  this.stats.faces = R.stats.faces; this.stats.chunks = chunks.length; this.stats.skinMs = Math.round(performance.now() - t0); this.stats.skinVerts = R.stats.verts;
}
