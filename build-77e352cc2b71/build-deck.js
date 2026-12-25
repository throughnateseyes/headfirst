// Start deck, hatch, gate and exit tunnel. Called with `this` = the Game.
import * as THREE from 'three';
import { HATCH, TUN_D, WALL_EXTRA, clamp, hexToVec3, safeColor, fallbackBlocks, fallbackWall, grateTex, boxBuf, addBox, bufGeo, TUN_H, TUN_HALF } from './build-util.js';
import { blockMaterial } from './fx-blocks.js';
import { warnMaterial } from './fx-warn.js';

export function accentColor(level) {
  const own = (level.theme || {}).accent; if (own) return safeColor(own);        // the deck and the exit in a colour the stage picks itself
  let best = null, bs = -1;
  for (const m of level.materials || []) {
    if (!m) continue;
    const c = safeColor(m.color);
    const mx = Math.max(c.r, c.g, c.b), mn = Math.min(c.r, c.g, c.b);
    const s = mx + (mx - mn);
    if (s > bs) { bs = s; best = c; }
  }
  if (!best || bs < 0.5) { const wc = hexToVec3((level.theme || {}).waterColor, '#3fa9ff'); best = new THREE.Color(wc.x, wc.y, wc.z); }
  return best;
}

export function themedMat(level, kind, color) {
  const th = level.theme || {};
  const fb = kind === 'wall' ? fallbackWall() : fallbackBlocks(4);
  fb.wrapS = fb.wrapT = THREE.MirroredRepeatWrapping; fb.magFilter = THREE.NearestFilter;
  const mat = new THREE.MeshLambertMaterial({ map: fb, color });
  this._loadTex(th.textures && th.textures[kind], (tex) => { this._setupTex(tex, kind !== 'wall'); mat.map = tex; mat.needsUpdate = true; });
  return mat;
}

export function buildDeck(level) {
  const { W, H, D } = level, h = this.hatch;
  const th = level.theme || {};
  const m1 = level.materials && level.materials[1];
  const deckCol = safeColor(m1 && m1.color, '#8a8f99').lerp(new THREE.Color('#9a9a9a'), 0.35).multiplyScalar(0.85);
  const deckMat = blockMaterial(this, level, { plain: true, color: deckCol });
  const B = boxBuf(), s = 4;
  const y0 = H - 1, y1 = H;
  addBox(B, 0, y0, 0, W, y1, h.z0, s);
  addBox(B, 0, y0, h.z1, W, y1, D, s);
  addBox(B, 0, y0, h.z0, h.x0, y1, h.z1, s);
  addBox(B, h.x1, y0, h.z0, W, y1, h.z1, s);
  const deck = new THREE.Mesh(bufGeo(B), deckMat);
  // low outer rim against the shaft walls
  const wallMat = this._themedMat(level, 'wall', safeColor(th.wallTint, '#ffffff').multiplyScalar(0.7));
  const R = boxBuf(), rh = 0.45, rw = 0.3;
  addBox(R, 0, H, 0, W, H + rh, rw, 3); addBox(R, 0, H, D - rw, W, H + rh, D, 3);
  addBox(R, 0, H, rw, rw, H + rh, D - rw, 3); addBox(R, W - rw, H, rw, W, H + rh, D - rw, 3);
  const rim = new THREE.Mesh(bufGeo(R), wallMat);
  // glowing hazard frame around the hatch (flat, walkable) + glowing inner lip of the hole
  const acc = this._accentColor(level);
  const F = boxBuf(), fw = 0.45, fh = 0.06;
  addBox(F, h.x0 - fw, H, h.z0 - fw, h.x1 + fw, H + fh, h.z0, 0.6);
  addBox(F, h.x0 - fw, H, h.z1, h.x1 + fw, H + fh, h.z1 + fw, 0.6);
  addBox(F, h.x0 - fw, H, h.z0, h.x0, H + fh, h.z1, 0.6);
  addBox(F, h.x1, H, h.z0, h.x1 + fw, H + fh, h.z1, 0.6);
  addBox(F, h.x0, H - 1, h.z0, h.x1, H, h.z1, 0.6, '+y-y');
  const frame = new THREE.Mesh(bufGeo(F), warnMaterial({ color: acc.clone().multiplyScalar(1.15), uvScale: 0.6, dark: 0.08, side: THREE.DoubleSide }));
  // gate: two grate halves that slide away under the deck when the hatch opens
  const gt = grateTex(); gt.repeat.set(HATCH / 4, HATCH / 2);
  const gateMat = new THREE.MeshBasicMaterial({ map: gt, color: acc.clone().lerp(new THREE.Color('#ff4040'), 0.5), transparent: true, alphaTest: 0.3, side: THREE.DoubleSide });
  const half = () => new THREE.Mesh(new THREE.BoxGeometry(HATCH / 2, 0.18, HATCH), gateMat);
  const gA = half(), gB = half();
  const gy = H - 0.11;
  gA.position.set(h.x0 + HATCH / 4, gy, h.cz); gB.position.set(h.x1 - HATCH / 4, gy, h.cz);
  this.gate = { a: gA, b: gB, ax: gA.position.x, bx: gB.position.x };
  // marker light over the hatch
  const lamp = new THREE.PointLight(acc, 14, 16, 1.6);
  lamp.position.set(h.cx, H + 4, h.cz);
  this.levelGroup.add(deck, rim, frame, gA, gB, lamp);
}

export function buildExit(level) {
  const E = this.exit; if (!E) return;
  const th = level.theme || {};
  const acc = this._accentColor(level);
  const c = E.c, TD = TUN_D, TH = TUN_H;
  const wb = (u0, u1, v0, v1, y0, y1) => {
    const [ax, az] = E.toWorld(u0, v0), [bx, bz] = E.toWorld(u1, v1);
    return [Math.min(ax, bx), y0, Math.min(az, bz), Math.max(ax, bx), y1, Math.max(az, bz)];
  };
  // tunnel shell (sides, ceiling, end wall) and floor
  // The shell wears the shaft wall material at the wall's own scale (W blocks per image), and its faces that lie
  // in the shaft wall plane are left out: the arch is cut into the wall, not a panel pasted on it.
  const S = boxBuf(), W = level.W, HH = level.H + WALL_EXTRA;
  const mouth = E.axis === 'x' ? (E.sign < 0 ? '+x' : '-x') : (E.sign < 0 ? '+z' : '-z');
  addBox(S, ...wb(0, TD, c - TUN_HALF - 1, c - TUN_HALF, 0, 2 + TH), W, mouth);
  addBox(S, ...wb(0, TD, c + TUN_HALF, c + TUN_HALF + 1, 0, 2 + TH), W, mouth);
  addBox(S, ...wb(0, TD, c - TUN_HALF - 1, c + TUN_HALF + 1, 1 + TH, 2 + TH), W, mouth);
  addBox(S, ...wb(TD, TD + 1, c - TUN_HALF - 1, c + TUN_HALF + 1, 0, 2 + TH), W);
  for (let i = 1; i < S.u.length; i += 2) S.u[i] *= W / HH;     // pre-repeat v, like the wall planes
  const shell = new THREE.Mesh(bufGeo(S), this._wallMat);
  const Fl = boxBuf();
  addBox(Fl, ...wb(0, TD, c - TUN_HALF, c + TUN_HALF, 0, 1), 3);
  const floor = new THREE.Mesh(bufGeo(Fl), blockMaterial(this, level, { plain: true, color: safeColor('#b0b0b0') }));
  // glowing frame: posts + arch + centre guide strip
  const glow = warnMaterial({ color: acc.clone().multiplyScalar(1.35), dark: 0.42, fog: false });
  const G = boxBuf();
  addBox(G, ...wb(-0.3, 0.2, c - TUN_HALF - 0.4, c - TUN_HALF, 1, 3), 1);
  addBox(G, ...wb(-0.3, 0.2, c + TUN_HALF, c + TUN_HALF + 0.4, 1, 3), 1);
  addBox(G, ...wb(-0.6, TD, c - 0.15, c + 0.15, 1, 1.04), 1);
  const posts = new THREE.Mesh(bufGeo(G), glow);
  const ag = new THREE.TorusGeometry(TUN_HALF + 0.2, 0.2, 8, 28, Math.PI), au = ag.attributes.uv;
  for (let i = 0; i < au.count; i++) au.setXY(i, au.getX(i) * Math.PI * (TUN_HALF + 0.2), au.getY(i) * 0.9);      // in blocks, one turn = one stripe
  const arch = new THREE.Mesh(ag, glow);
  const [axw, azw] = E.toWorld(-0.05, c);
  arch.position.set(axw, 3, azw); arch.rotation.y = E.ry;
  // end portal
  const portalMat = new THREE.ShaderMaterial({
    uniforms: { t: { value: 0 }, col: { value: new THREE.Vector3(acc.r, acc.g, acc.b) } },
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform float t; uniform vec3 col; varying vec2 vUv;
      void main(){
        vec2 p = vUv - 0.5; float r = length(p); float a = atan(p.y, p.x);
        float sw = 0.5 + 0.5 * sin(a * 5.0 + r * 18.0 - t * 4.0);
        vec3 c = mix(col, vec3(1.0), 0.35 + 0.4 * sw * (1.0 - r * 1.6));
        gl_FragColor = vec4(c, clamp(1.15 - r * 1.4, 0.0, 1.0));
      }`,
  });
  const portal = new THREE.Mesh(new THREE.PlaneGeometry(2 * TUN_HALF, TH), portalMat);
  const [pxw, pzw] = E.toWorld(TD - 0.03, c);
  portal.position.set(pxw, 1 + TH / 2, pzw); portal.rotation.y = E.ry;
  // light spill from the doorway into the shaft (narrow at the door, wide in the shaft)
  const beamMat = new THREE.ShaderMaterial({
    uniforms: { t: { value: 0 }, col: { value: new THREE.Vector3(acc.r, acc.g, acc.b) } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform float t; uniform vec3 col; varying vec2 vUv;
      void main(){
        float a = pow(1.0 - vUv.y, 1.6) * (0.75 + 0.25 * sin(vUv.x * 6.2832 * 5.0 + t * 1.5));
        gl_FragColor = vec4(col * 1.2 + 0.2, a * 0.32);
      }`,
  });
  const len = 9;
  const cone = new THREE.Mesh(new THREE.CylinderGeometry(4.6, TUN_HALF, len, 24, 1, true), beamMat);
  const [ix, iz] = E.axis === 'x' ? [-E.sign, 0] : [0, -E.sign];
  cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(ix, 0, iz));
  const [cxw, czw] = E.toWorld(-len / 2 + 0.3, c);
  cone.position.set(cxw, 3, czw);
  const light = new THREE.PointLight(acc, 30, 18, 1.5);
  const [lxw, lzw] = E.toWorld(1.5, c);
  light.position.set(lxw, 3.5, lzw);
  // EXIT sign
  const scv = document.createElement('canvas'); scv.width = 512; scv.height = 112;
  const stx = new THREE.CanvasTexture(scv); stx.colorSpace = THREE.SRGBColorSpace;
  const sign = new THREE.Sprite(new THREE.SpriteMaterial({ map: stx, depthTest: false, transparent: true, fog: false }));
  sign.renderOrder = 999;
  sign.userData = { canvas: scv, color: '#' + acc.getHexString() };
  this._exitSign = sign;
  this._drawExitSign(sign);
  const [sxw, szw] = E.toWorld(-0.4, c);
  sign.position.set(sxw, 6.1, szw);
  this.levelGroup.add(shell, floor, posts, arch, portal, cone, light, sign);
  this.exitFx = { portalMat, beamMat };
}
