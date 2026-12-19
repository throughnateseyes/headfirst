// Shared constants and small geometry / texture helpers for the level builders (build-*.js) and the engine.
import * as THREE from 'three';

export const WATER = 255;
export const ANIMS = ['lava', 'water', 'pulse', 'flicker'];
export const HATCH = 8;              // hatch opening, blocks (square)
export const POOL_DEPTH = 4;         // engine-side basin under the 2x2 water cells (water from y=-POOL_DEPTH to 1)
export const WATER_SURF = 0.88;
export const TUN_D = 7, TUN_H = 4, TUN_HALF = 2;   // exit tunnel depth / interior height (from y=1) / half width
export const CHUNK = 24;
export const WALL_EXTRA = 12;        // the wall planes rise this far above the deck
export const AOF = [0.42, 0.62, 0.8, 1.0];
export const FA = [0, 0, 1, 1, 2, 2];
export const FS = [1, -1, 1, -1, 1, -1];
export const SHADE = [0.88, 0.88, 1.0, 0.6, 0.76, 0.76];
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export function hexToVec3(hex, fallback = '#3fa9ff') {
  let h = typeof hex === 'string' && /^#?[0-9a-f]{6}$/i.test(hex) ? hex.replace('#', '') : fallback.replace('#', '');
  return new THREE.Vector3(parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255);
}
export function safeColor(c, fallback = '#888888') {
  const col = new THREE.Color();
  try { col.set(typeof c === 'string' && c ? c : fallback); } catch { col.set(fallback); }
  return col;
}
// ------------------------------------------------------- fallback textures
export function canvasTex(size, draw) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
export function fallbackBlocks(cells) {
  const n = Math.max(1, Math.round(cells)), px = 16;
  return canvasTex(n * px, (g, S) => {
    g.fillStyle = '#e6e6e6'; g.fillRect(0, 0, S, S);
    for (let i = 0; i < n * n * 6; i++) {
      const v = 200 + Math.random() * 55 | 0;
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(Math.random() * S | 0, Math.random() * S | 0, 2, 2);
    }
    for (let i = 0; i <= n; i++) {
      g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(i * px - 1, 0, 2, S); g.fillRect(0, i * px - 1, S, 2);
      g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(i * px + 1, 0, 1, S); g.fillRect(0, i * px + 1, S, 1);
    }
  });
}
export function fallbackWall() {
  return canvasTex(256, (g, S) => {
    g.fillStyle = '#7a7f8c'; g.fillRect(0, 0, S, S);
    const p = S / 8;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const v = 100 + Math.random() * 40 | 0;
      g.fillStyle = `rgb(${v},${v + 4},${v + 12})`;
      g.fillRect(x * p + 1, y * p + 1, p - 2, p - 2);
    }
    g.strokeStyle = 'rgba(255,255,255,0.12)'; g.lineWidth = 2;
    for (let i = 0; i < 6; i++) { g.beginPath(); g.moveTo(Math.random() * S, 0); g.lineTo(Math.random() * S, S); g.stroke(); }
  });
}
export function fallbackFloor() {
  return canvasTex(256, (g, S) => {
    const n = 8, p = S / n;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      g.fillStyle = (x + y) & 1 ? '#5b5f69' : '#6c707b'; g.fillRect(x * p, y * p, p, p);
    }
    g.fillStyle = 'rgba(0,0,0,0.25)';
    for (let i = 0; i <= n; i++) { g.fillRect(i * p - 1, 0, 2, S); g.fillRect(0, i * p - 1, S, 2); }
  });
}
export function grateTex() {
  const t = canvasTex(128, (g, S) => {
    g.clearRect(0, 0, S, S);
    g.fillStyle = 'rgba(255,255,255,0.95)';
    const n = 8, p = S / n;
    // round bars, one set woven over the other: light on one side, shade on the other, a rivet at every crossing
    const bar = (at, v) => { for (let k = -4; k < 4; k++) { const l = Math.round(150 + 105 * Math.cos((k + 2) / 4.2 * 1.5)); g.fillStyle = `rgb(${l},${l},${l})`; if (v) g.fillRect(at + k, 0, 1, S); else g.fillRect(0, at + k, S, 1); } };
    for (let i = 0; i <= n; i++) bar(i * p, false);
    for (let i = 0; i <= n; i++) bar(i * p, true);
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) { g.fillStyle = '#6a6a6a'; g.fillRect(i * p - 3, j * p - 3, 6, 6); g.fillStyle = '#ffffff'; g.fillRect(i * p - 3, j * p - 3, 4, 4); }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
export function glowTexture() {
  return canvasTex(64, (g, S) => {
    const gr = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, S, S);
  });
}

// Axis-aligned boxes with world-space UVs (u = world axis / uvS), merged into one geometry.
export function boxBuf() { return { p: [], n: [], u: [], i: [] }; }
export function addBox(B, x0, y0, z0, x1, y1, z1, uvS = 4, skip = '') {
  const F = [
    ['+x', [1, 0, 0], [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], 2, 1],
    ['-x', [-1, 0, 0], [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], 2, 1],
    ['+y', [0, 1, 0], [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], 0, 2],
    ['-y', [0, -1, 0], [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], 0, 2],
    ['+z', [0, 0, 1], [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], 0, 1],
    ['-z', [0, 0, -1], [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], 0, 1],
  ];
  for (const [key, nrm, vs, ua, va] of F) {
    if (skip.includes(key)) continue;
    const vi = B.p.length / 3;
    for (const v of vs) { B.p.push(v[0], v[1], v[2]); B.n.push(nrm[0], nrm[1], nrm[2]); B.u.push(v[ua] / uvS, v[va] / uvS); }
    B.i.push(vi, vi + 1, vi + 2, vi, vi + 2, vi + 3);
  }
}
export function bufGeo(B) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(B.p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(B.n, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(B.u, 2));
  g.setIndex(B.i);
  g.computeBoundingSphere();
  return g;
}

/** Height above which nothing can be in view: just over the camera when it looks steeply down (a fall), else no limit. */
export function viewTop(camera) {
  const q = camera.quaternion;
  return 2 * (q.y * q.z - q.w * q.x) > 0.85 ? camera.position.y + 4 : Infinity;
}
