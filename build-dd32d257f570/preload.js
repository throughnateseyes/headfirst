// Loading ahead (docs/DEPTH.md section 36, speed). Started with one line by the engine; nothing here is needed for
// the game to work. While a stage is on screen, the next one's recipe, relief, paintings and depth maps are fetched
// with low priority, so moving on does not wait for the network. Also the shared picture cache behind Game._loadTex:
// one painting is used by several surfaces and by both the menu preview and the stage itself.
import * as THREE from 'three';
import { loadManifest, loadRecipe, loadRelief } from './levelgen.js';
import { depthUrl, loadDepth } from './depthmap.js';
import { sculptUrl, loadSculpt } from './floor-sculpt.js';

// ---------------------------------------------------------------- pictures
const pics = new Map();            // url -> Promise<THREE.Source>; most recently used last
const KEEP = 12;                   // about three stages
/** The decoded painting as a Source: textures made from one Source share one copy on the graphics card. */
export function picture(url) {
  let p = pics.get(url);
  if (p) pics.delete(url);
  else {
    p = new Promise((ok, no) => {
      const i = new Image();
      i.crossOrigin = 'anonymous'; i.decoding = 'async';
      i.onload = () => { (i.decode ? i.decode().catch(() => {}) : Promise.resolve()).then(() => ok(new THREE.Source(i))); };
      i.onerror = () => no(new Error('no image ' + url));
      i.src = url;
    });
    p.catch(() => pics.delete(url));
  }
  pics.set(url, p);
  if (pics.size > KEEP) pics.delete(pics.keys().next().value);
  return p;
}

// ---------------------------------------------------------------- the next stage
const idle = (f, ms = 4000) => (window.requestIdleCallback ? requestIdleCallback(f, { timeout: ms }) : setTimeout(f, 200));
const artOf = (r) => { const t = (r && r.theme && r.theme.textures) || {}; return [...new Set([t.wall, t.blocks, t.floor].filter((u) => typeof u === 'string'))]; };
const seen = new Set();
// Only the bytes, into the browser's cache: decoding a painting or packing a depth map would cost the fall a frame.
const bytes = (url) => { if (seen.has(url)) return null; seen.add(url); return fetch(url, { priority: 'low' }).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => { seen.delete(url); }); };
const saver = () => { const c = navigator.connection; return !!(c && (c.saveData || /(^|-)2g$/.test(c.effectiveType || ''))); };

async function fetchStage(id) {
  const r = await loadRecipe(id);
  const art = artOf(r);
  const rel = await loadRelief(id);
  for (const u of art) await bytes(u);          // one after the other: never in the way of the music or a race
  for (const u of art) await bytes(depthUrl(u));
  const f = r.theme.textures && r.theme.textures.floor; if (rel && rel.sculpt && f) await bytes(sculptUrl(f));
  return art;
}

export function startPreload(game) {
  let next = null, timer = 0;
  const after = async (id) => { const l = (await loadManifest()).levels || [], i = l.indexOf(id); return i >= 0 ? l[i + 1] || null : null; };
  const soon = (id, ms) => { clearTimeout(timer); timer = setTimeout(() => idle(() => fetchStage(id).catch(() => {})), ms); };
  game.on('load', async (level) => {
    try { next = await after(level.id); } catch { next = null; }
    if (next && !saver()) soon(next, game.mode === 'idle' ? 1500 : 4000);
  });
  // in the exit tunnel the fall is over: unpack the next stage's paintings while the intermission is up
  game.on('exit', () => {
    if (!next) return;
    loadRecipe(next).then(async (r) => { for (const u of artOf(r)) { await picture(u).catch(() => {}); await loadDepth(u); } }).catch(() => {});
  });
  const q = new URLSearchParams(location.search);
  // an invite link: the multiplayer code will be wanted as soon as the name is typed
  if (q.get('room')) idle(() => import('./net.js').then((m) => m.loadPeer && m.loadPeer()).catch(() => {}));
  // the paintings and depth maps of the stage that opens first, while the page is still setting up
  (async () => {
    const id = q.get('level') || ((await loadManifest()).levels || [])[0];
    if (id) { const rel = loadRelief(id), r = await loadRecipe(id), f = r.theme && r.theme.textures && r.theme.textures.floor; rel.then((x) => { if (x && x.sculpt && f) loadSculpt(f); }).catch(() => {}); for (const u of artOf(r)) { picture(u).catch(() => {}); loadDepth(u); } }
  })().catch(() => {});
}
