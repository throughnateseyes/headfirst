// Depth for the painted art (docs/DEPTH.md section 36). tools/make-depth.mjs turns every Runway painting into
// <slot>.depth.webp beside it: a grey image of two stacked square tiles, HEIGHT on top (0 deep groove .. 1 proud)
// and MARK below (0 ink line .. 0.5 plain .. 1 something that glows). This module loads that file and packs it
// for the shaders. Without the file it derives a rougher map from the painting itself, so new art always works.
import * as THREE from 'three';
import { readDepth } from './depth-pack.js';

const cache = new Map();          // texture url -> Promise<Depth>; shared by every stage that uses the painting
export const depthUrl = (url) => url.replace(/\.(jpe?g|png|webp)(\?.*)?$/i, '.depth.webp');

/**
 * Depth = {
 *   size,                        texels per side (square)
 *   tex,                         THREE.DataTexture RGBA: R,G = normal.xy * 0.5 + 0.5 (+x right, +y UP the image),
 *                                B = height, A = mark. Mirrored repeat, linear, mipmapped, NoColorSpace, flipY as the art.
 *   height, mark,                Float32Array(size * size), row 0 = image TOP, 0..1
 *   at(u, v, map = height),      bilinear read with the art's uv (v up, mirrored repeat)
 *   derived,                     true when it came from the fallback
 * }
 * Textures are shared: never dispose them from a level.
 */
export function loadDepth(url, image = null) {
  if (!url) return Promise.resolve(null);
  if (!cache.has(url)) cache.set(url, build(url, image).catch((e) => { console.info('[headfirst] depth map skipped', url, e); cache.delete(url); return null; }));
  return cache.get(url);
}

// Everything slow runs in a worker (src/depth-pack.js): a map costs the main thread well under a millisecond. Where a
// worker cannot draw images (old Safari) or will not start, the same code runs here, one map at a time.
let worker = null, broken = typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined', seq = 0, rest = 0;
const jobs = new Map();            // id -> { ok, no }
const giveUp = () => { broken = true; if (worker) worker.terminate(); worker = null; for (const j of jobs.values()) j.no(null); jobs.clear(); };
function inWorker(file, art) {
  return new Promise((ok, no) => {
    if (!worker) {
      worker = new Worker(new URL('./depth-pack.js', import.meta.url), { type: 'module' });
      worker.onerror = giveUp; worker.onmessageerror = giveUp;
      worker.onmessage = ({ data }) => { const j = jobs.get(data.id); jobs.delete(data.id); if (j) (data.r ? j.ok(data.r) : j.no(new Error(data.error))); if (!jobs.size) rest = setTimeout(() => { if (!jobs.size && worker) { worker.terminate(); worker = null; } }, 8000); };
    }
    clearTimeout(rest); jobs.set(++seq, { ok, no });
    worker.postMessage({ id: seq, file: new URL(file, document.baseURI).href, art: new URL(art, document.baseURI).href });
  });
}
const loadImage = (src) => new Promise((ok, no) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.decoding = 'async'; i.onload = () => ok(i); i.onerror = () => no(new Error('no image ' + src)); i.src = src; });
let line = Promise.resolve();
function onPage(url, image) {
  const p = line.then(() => new Promise((r) => setTimeout(r, 0))).then(() => readDepth(depthUrl(url), url, (src) => (src === url && image && image.width ? image : loadImage(src))));
  line = p.catch(() => {}); return p;
}
async function build(url, image) {
  let r = null;
  if (!broken) { try { r = await inWorker(depthUrl(url), url); } catch (e) { if (e && !/no image|not an image/.test(e.message)) giveUp(); else if (e) throw e; } }
  return wrap(r || await onPage(url, image));
}

const BYTE = new Float32Array(256); for (let i = 0; i < 256; i++) BYTE[i] = i / 255;
const floats = (a) => { const o = new Float32Array(a.length); for (let i = 0; i < a.length; i++) o[i] = BYTE[a[i]]; return o; };
const mir = (t) => { t = Math.abs(t) % 2; return t > 1 ? 2 - t : t; };

/** The bytes stay bytes: the Float32 copies (`height`, `mark`) are made the first time somebody asks for them. */
function wrap({ size: S, px, height, mark, derived }) {
  const last = S - 1, tex = new THREE.DataTexture(px, S, S, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace; tex.wrapS = tex.wrapT = THREE.MirroredRepeatWrapping;
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.generateMipmaps = true; tex.needsUpdate = true;
  tex.userData.shared = true;
  let hf = null, mf = null;
  const read = (map, u, v) => {
    const x = mir(u) * last, y = (1 - mir(v)) * last, x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, x1 = x0 < last ? x0 + 1 : last, r0 = y0 * S, y1 = (y0 < last ? y0 + 1 : last) * S;
    return (map[r0 + x0] * (1 - fx) + map[r0 + x1] * fx) * (1 - fy) + (map[y1 + x0] * (1 - fx) + map[y1 + x1] * fx) * fy;
  };
  return {
    size: S, tex, derived,
    get height() { return hf || (hf = floats(height)); },
    get mark() { return mf || (mf = floats(mark)); },
    at: (u, v, map) => (map ? read(map, u, v) : read(height, u, v) / 255),
  };
}
