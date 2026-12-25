// HEADFIRST characters and skins (docs/DEPTH.md section 17). Original box-limbed voxel characters written as code.
// One spec per skin drives both the 3D character (buildCharacter) and the 2D menu portrait (drawSkin2D), so they
// always use the same shapes and colours.
//
// Character space: standing, feet at y = 0, height ~1.8, facing -z (its right hand side is +x).
// Parts (named groups, pivot at the joint): head, torso, armL, armR, legL, legR. buildCharacter centres the
// figure on its middle (y - 0.9) so it can stand in for the player's collision box directly.
import * as THREE from 'three';

// shared body boxes: [x0, y0, z0, x1, y1, z1, colourKey]
const BODY = {
  legL: { pivot: [-0.14, 0.72, 0], boxes: [[-0.27, 0.1, -0.12, -0.02, 0.72, 0.12, 'pants'], [-0.28, 0, -0.16, -0.01, 0.12, 0.12, 'shoes']] },
  legR: { pivot: [0.14, 0.72, 0], boxes: [[0.02, 0.1, -0.12, 0.27, 0.72, 0.12, 'pants'], [0.01, 0, -0.16, 0.28, 0.12, 0.12, 'shoes']] },
  torso: { pivot: [0, 1.0, 0], boxes: [[-0.28, 0.7, -0.15, 0.28, 1.32, 0.15, 'shirt']] },
  armL: { pivot: [-0.36, 1.27, 0], boxes: [[-0.45, 0.82, -0.1, -0.28, 1.32, 0.1, 'sleeve'], [-0.44, 0.7, -0.09, -0.29, 0.82, 0.09, 'hands']] },
  armR: { pivot: [0.36, 1.27, 0], boxes: [[0.28, 0.82, -0.1, 0.45, 1.32, 0.1, 'sleeve'], [0.29, 0.7, -0.09, 0.44, 0.82, 0.09, 'hands']] },
  head: { pivot: [0, 1.32, 0], boxes: [[-0.22, 1.32, -0.22, 0.22, 1.76, 0.22, 'face']] },
};
const PART_NAMES = ['legL', 'legR', 'torso', 'armL', 'armR', 'head'];

// eyes on the front of the head (z = -0.22): two small dark squares
const EYES = (k = 'eyes', y = 1.55) => [[-0.14, y, -0.235, -0.06, y + 0.07, -0.215, k], [0.06, y, -0.235, 0.14, y + 0.07, -0.215, k]];

export const SKINS = [
  {
    id: 'sky-diver', name: 'Sky Diver',
    colors: { face: '#f0c29a', shirt: '#ffd23a', sleeve: '#ffd23a', pants: '#ffd23a', shoes: '#2a2a33', hands: '#2a2a33', helmet: '#ffd23a', visor: '#1d2b3a', stripe: '#e8412c', eyes: '#1d2b3a' },
    extra: {
      head: [[-0.24, 1.6, -0.24, 0.24, 1.8, 0.24, 'helmet'], [-0.24, 1.48, -0.25, 0.24, 1.6, -0.2, 'visor'], [-0.25, 1.52, -0.2, -0.22, 1.58, 0.24, 'stripe'], [0.22, 1.52, -0.2, 0.25, 1.58, 0.24, 'stripe']],
      torso: [[-0.29, 1.0, -0.16, 0.29, 1.06, 0.16, 'stripe'], [-0.2, 0.86, 0.15, 0.2, 1.24, 0.27, 'stripe']],
    },
  },
  {
    id: 'astronaut', name: 'Astronaut',
    colors: { face: '#f4f4f0', shirt: '#f4f4f0', sleeve: '#e9e9e4', pants: '#e9e9e4', shoes: '#9aa3ad', hands: '#9aa3ad', visor: '#e8a923', pack: '#c9ccd2', patch: '#3b6fd8', eyes: '#e8a923' },
    extra: {
      head: [[-0.26, 1.3, -0.26, 0.26, 1.82, 0.26, 'face'], [-0.19, 1.44, -0.275, 0.19, 1.7, -0.25, 'visor']],
      torso: [[-0.22, 0.78, 0.15, 0.22, 1.26, 0.32, 'pack'], [-0.24, 1.12, -0.165, -0.08, 1.24, -0.15, 'patch'], [0.06, 0.92, -0.17, 0.2, 1.02, -0.15, 'shoes']],
    },
  },
  {
    id: 'robot', name: 'Robot',
    colors: { face: '#8d97a3', shirt: '#6f7a86', sleeve: '#8d97a3', pants: '#56606b', shoes: '#3a4048', hands: '#3a4048', eyes: '#35f0ff', antenna: '#ff4a3a', panel: '#2d343c', light: '#9bff5a' },
    glow: ['eyes', 'antenna', 'light'],
    extra: {
      head: [[-0.2, 1.5, -0.235, 0.2, 1.6, -0.215, 'eyes'], [-0.03, 1.76, -0.03, 0.03, 1.92, 0.03, 'panel'], [-0.06, 1.92, -0.06, 0.06, 2.0, 0.06, 'antenna'], [-0.26, 1.44, -0.08, -0.22, 1.62, 0.08, 'panel'], [0.22, 1.44, -0.08, 0.26, 1.62, 0.08, 'panel']],
      torso: [[-0.18, 0.9, -0.17, 0.18, 1.2, -0.15, 'panel'], [-0.12, 1.08, -0.18, -0.04, 1.14, -0.165, 'light'], [0.04, 1.08, -0.18, 0.12, 1.14, -0.165, 'eyes']],
    },
    noEyes: true,
  },
  {
    id: 'frog', name: 'Frog',
    colors: { face: '#4fbf3a', shirt: '#4fbf3a', sleeve: '#4fbf3a', pants: '#3f9e2e', shoes: '#3f9e2e', hands: '#3f9e2e', belly: '#d9f07a', eyeWhite: '#ffffff', eyes: '#141414', mouth: '#2b6b22' },
    extra: {
      head: [[-0.24, 1.32, -0.24, 0.24, 1.64, 0.22, 'face'], [-0.23, 1.58, -0.26, -0.05, 1.8, -0.08, 'eyeWhite'], [0.05, 1.58, -0.26, 0.23, 1.8, -0.08, 'eyeWhite'],
        [-0.17, 1.64, -0.275, -0.09, 1.73, -0.255, 'eyes'], [0.09, 1.64, -0.275, 0.17, 1.73, -0.255, 'eyes'], [-0.18, 1.42, -0.255, 0.18, 1.45, -0.235, 'mouth']],
      torso: [[-0.2, 0.74, -0.165, 0.2, 1.22, -0.15, 'belly']],
    },
    noEyes: true,
  },
  {
    id: 'knight', name: 'Knight',
    colors: { face: '#b9c1c9', shirt: '#2f5fbf', sleeve: '#a9b2bb', pants: '#8f98a2', shoes: '#5c636b', hands: '#5c636b', slit: '#15181c', plume: '#d8352a', trim: '#e3b53a', eyes: '#15181c' },
    extra: {
      head: [[-0.24, 1.3, -0.24, 0.24, 1.8, 0.24, 'face'], [-0.18, 1.55, -0.255, 0.18, 1.6, -0.235, 'slit'], [-0.04, 1.8, -0.18, 0.04, 1.98, 0.22, 'plume']],
      torso: [[-0.3, 1.18, -0.16, 0.3, 1.34, 0.16, 'sleeve'], [-0.05, 0.76, -0.165, 0.05, 1.18, -0.15, 'trim']],
    },
    noEyes: true,
  },
  {
    id: 'chef', name: 'Chef',
    colors: { face: '#e8b48c', shirt: '#fbfbf7', sleeve: '#fbfbf7', pants: '#2d2d33', shoes: '#151518', hands: '#e8b48c', hat: '#ffffff', scarf: '#e23b3b', button: '#9a9a9a', eyes: '#2a1a12', moustache: '#4a2c1a' },
    extra: {
      head: [[-0.2, 1.76, -0.2, 0.2, 2.02, 0.2, 'hat'], [-0.24, 1.98, -0.24, 0.24, 2.12, 0.24, 'hat'], [-0.13, 1.42, -0.235, 0.13, 1.47, -0.215, 'moustache']],
      torso: [[-0.2, 1.22, -0.17, 0.2, 1.31, -0.15, 'scarf'], [-0.1, 1.08, -0.165, -0.05, 1.13, -0.15, 'button'], [-0.1, 0.94, -0.165, -0.05, 0.99, -0.15, 'button'], [0.05, 1.08, -0.165, 0.1, 1.13, -0.15, 'button'], [0.05, 0.94, -0.165, 0.1, 0.99, -0.15, 'button']],
    },
  },
  {
    id: 'fox', name: 'Fox',
    colors: { face: '#ee7a22', shirt: '#ee7a22', sleeve: '#ee7a22', pants: '#ee7a22', shoes: '#2a1d16', hands: '#2a1d16', muzzle: '#fff3e6', nose: '#1a1a1a', ear: '#2a1d16', tail: '#ee7a22', tip: '#fff3e6', eyes: '#1a1a1a' },
    extra: {
      head: [[-0.12, 1.36, -0.34, 0.12, 1.52, -0.2, 'muzzle'], [-0.04, 1.47, -0.36, 0.04, 1.53, -0.33, 'nose'],
        [-0.22, 1.76, -0.06, -0.08, 1.92, 0.08, 'face'], [0.08, 1.76, -0.06, 0.22, 1.92, 0.08, 'face'], [-0.2, 1.88, -0.04, -0.1, 1.96, 0.06, 'ear'], [0.1, 1.88, -0.04, 0.2, 1.96, 0.06, 'ear']],
      torso: [[-0.18, 0.74, -0.165, 0.18, 1.18, -0.15, 'muzzle'], [-0.1, 0.72, 0.15, 0.1, 0.92, 0.46, 'tail'], [-0.12, 0.7, 0.46, 0.12, 0.94, 0.62, 'tip']],
    },
  },
  {
    id: 'wizard', name: 'Wizard',
    colors: { face: '#e6b998', shirt: '#5b2fa8', sleeve: '#5b2fa8', pants: '#4a2590', shoes: '#2a1640', hands: '#e6b998', hat: '#4a2590', star: '#ffd84a', beard: '#efefef', belt: '#ffd84a', eyes: '#1c1430' },
    glow: ['star'],
    extra: {
      head: [[-0.27, 1.74, -0.27, 0.27, 1.8, 0.27, 'hat'], [-0.18, 1.8, -0.18, 0.18, 1.96, 0.18, 'hat'], [-0.11, 1.96, -0.11, 0.11, 2.1, 0.11, 'hat'], [-0.05, 2.1, -0.05, 0.05, 2.22, 0.05, 'hat'],
        [-0.06, 1.86, -0.19, 0.06, 1.94, -0.17, 'star'], [-0.18, 1.3, -0.245, 0.18, 1.46, -0.215, 'beard'], [-0.1, 1.18, -0.245, 0.1, 1.3, -0.215, 'beard']],
      torso: [[-0.29, 0.96, -0.16, 0.29, 1.02, 0.16, 'belt']],
      legL: [[-0.3, 0.3, -0.16, 0.0, 0.72, 0.16, 'shirt']],
      legR: [[0.0, 0.3, -0.16, 0.3, 0.72, 0.16, 'shirt']],
    },
  },
];
export const DEFAULT_SKIN = 'sky-diver';

export function skinById(id) { return SKINS.find((s) => s.id === id) || SKINS.find((s) => s.id === DEFAULT_SKIN); }

/** All boxes of a part for a skin: [[x0,y0,z0,x1,y1,z1,key], ...] in character space. */
function partBoxes(skin, part) {
  const out = BODY[part].boxes.slice();
  if (part === 'head' && !skin.noEyes) out.push(...EYES());
  if (skin.extra && skin.extra[part]) out.push(...skin.extra[part]);
  return out;
}

const FACE_SHADE = [0.86, 0.86, 1.0, 0.62, 0.78, 0.94];   // +x -x +y -y +z(back) -z(front)

/**
 * A THREE.Group (centred on the body middle, feet at y = -0.9) with named child groups head, torso, armL, armR,
 * legL, legR, each pivoting at its joint. One vertex-coloured mesh per part; fog: false so friends stay visible.
 * userData: { skin, parts: { name: Group }, palette: [THREE.Color] (for chunks / splats) }.
 */
export function buildCharacter(skinId) {
  const skin = skinById(skinId);
  const root = new THREE.Group();
  root.name = 'character';
  const c = new THREE.Color();
  const glow = new Set(skin.glow || []);
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, fog: false, emissive: new THREE.Color(0x262626) });
  const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false });
  const parts = {};
  for (const name of PART_NAMES) {
    const P = BODY[name], pv = P.pivot;
    const g = new THREE.Group();
    g.name = name;
    g.position.set(pv[0], pv[1] - 0.9, pv[2]);
    const bufs = [{ p: [], n: [], c: [], i: [] }, { p: [], n: [], c: [], i: [] }];
    for (const b of partBoxes(skin, name)) {
      const key = b[6], B = bufs[glow.has(key) ? 1 : 0];
      c.set(skin.colors[key] || '#ff00ff');
      const x0 = b[0] - pv[0], y0 = b[1] - pv[1], z0 = b[2] - pv[2], x1 = b[3] - pv[0], y1 = b[4] - pv[1], z1 = b[5] - pv[2];
      const F = [
        [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], [1, 0, 0]],
        [[x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [x0, y0, z0], [-1, 0, 0]],
        [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [0, 1, 0]],
        [[x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [0, -1, 0]],
        [[x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [x0, y0, z1], [0, 0, 1]],
        [[x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0], [0, 0, -1]],
      ];
      F.forEach((f, fi) => {
        const vi = B.p.length / 3, k = glow.has(key) ? 1 : FACE_SHADE[fi];
        for (let v = 0; v < 4; v++) { B.p.push(...f[v]); B.n.push(...f[4]); B.c.push(c.r * k, c.g * k, c.b * k); }
        B.i.push(vi, vi + 1, vi + 2, vi, vi + 2, vi + 3);
      });
    }
    bufs.forEach((B, gi) => {
      if (!B.p.length) return;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(B.p, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(B.n, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(B.c, 3));
      geo.setIndex(B.i);
      geo.computeBoundingSphere();
      g.add(new THREE.Mesh(geo, gi ? glowMat : mat));
    });
    root.add(g);
    parts[name] = g;
  }
  const palette = [...new Set(Object.values(skin.colors))].map((h) => new THREE.Color(h));
  root.userData = { skin: skin.id, parts, palette, main: new THREE.Color(skin.colors.shirt || '#ffffff'), rest: Object.fromEntries(PART_NAMES.map((n) => [n, parts[n].position.clone()])) };
  return root;
}

/**
 * Front view on a 2D canvas (no WebGL): crisp pixels, transparent background, same boxes and colours as
 * buildCharacter. Boxes are drawn back to front; side shading is implied by a darker 1px outline.
 */
export function drawSkin2D(canvas, skinId) {
  const skin = skinById(skinId);
  const g = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  g.clearRect(0, 0, W, H);
  g.imageSmoothingEnabled = false;
  const all = [];
  for (const name of PART_NAMES) for (const b of partBoxes(skin, name)) all.push(b);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const b of all) { minX = Math.min(minX, b[0]); maxX = Math.max(maxX, b[3]); minY = Math.min(minY, b[1]); maxY = Math.max(maxY, b[4]); }
  const pad = 0.08;
  const s = Math.floor(Math.min(W / (maxX - minX + pad * 2), H / (maxY - minY + pad * 2)) * 4) / 4;
  const ox = Math.round(W / 2 - ((minX + maxX) / 2) * s), oy = Math.round(H / 2 + ((minY + maxY) / 2) * s);
  // back to front: larger front z (z0) first
  all.sort((a, b) => b[2] - a[2]);
  const shade = (hex, k) => { const c = new THREE.Color(hex); c.multiplyScalar(k); return '#' + c.getHexString(); };
  for (const b of all) {
    const col = skin.colors[b[6]] || '#ff00ff';
    const x0 = Math.round(ox + b[0] * s), x1 = Math.round(ox + b[3] * s);
    const y0 = Math.round(oy - b[4] * s), y1 = Math.round(oy - b[1] * s);
    const w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0);
    g.fillStyle = shade(col, 0.55); g.fillRect(x0, y0, w, h);
    g.fillStyle = col; g.fillRect(x0 + (w > 3 ? 1 : 0), y0 + (h > 3 ? 1 : 0), w - (w > 3 ? 2 : 0), h - (h > 3 ? 2 : 0));
  }
  return canvas;
}
