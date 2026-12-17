// Leaves out what the fog hides completely (docs/DEPTH.md section 36, speed). Looking down a shaft, everything past
// the fog distance is one flat colour, yet it used to be drawn in full: in a dark stage that is most of the level.
// Below a height where every point of the shaft is past the fog, opaque fogged chunks are skipped and one quad in the
// fog's colour stands in for them, drawn first so anything that shines through fog still shows on top.
// A mesh takes part when it is static (matrixAutoUpdate = false, like the chunk meshes), frustumCulled, opaque and uses
// the ordinary fog. A material that changes the fog step of its shader (glow that carries further) is left alone.
// Anything else that must be seen past the fog: mesh.userData.throughFog = true.
// Skipping is done with mesh.layers, so a builder may switch `visible` as it likes (near and far versions of a chunk).
// Fairness: a dark block in front of something that shines through the fog is seen as a silhouette long before the fog
// lets go of it. So nothing is skipped within the reach of glowing things, nor at or above a slipstream or mirror band.
import * as THREE from 'three';

const LIB = { MeshLambertMaterial: 'lambert', MeshBasicMaterial: 'basic', MeshStandardMaterial: 'physical', MeshPhysicalMaterial: 'physical', MeshPhongMaterial: 'phong' };
const FOG = '#include <fog_fragment>';
// does the material end in plain fog, as three.js wrote it? Its own patch is run on the stock shader to find out
function plainFog(m) {
  const lib = THREE.ShaderLib[LIB[m.type]];
  if (!lib || m.fog !== true || m.transparent) return false;
  const src = lib.fragmentShader, tail = src.slice(src.indexOf(FOG));
  const sh = { uniforms: {}, vertexShader: lib.vertexShader, fragmentShader: src, defines: {} };
  try { m.onBeforeCompile(sh, null); } catch { return false; }
  return sh.fragmentShader.endsWith(tail);
}

export class FogCull {
  /** glowFar: a uniform { value }, how far glowing things are seen in this level. */
  constructor(level, group, glowFar) {
    this.W = level.W; this.D = level.D; this.glowFar = glowFar;
    this.list = []; this.off = 0;
    this.bright = (Array.isArray(level.zones) ? level.zones : []).filter((z) => z && (z.kind === 'stream' || z.kind === 'mirror')).map((z) => ({ y0: Math.min(+z.y0, +z.y1), y1: Math.max(+z.y0, +z.y1) }));
    const c = new THREE.Vector3(), known = new Map(), plain = (m) => { if (!known.has(m)) known.set(m, plainFog(m)); return known.get(m); };
    group.traverse((o) => {
      if (!o.isMesh || o.matrixAutoUpdate || !o.frustumCulled || o.userData.throughFog || o.isInstancedMesh) return;
      if (!(Array.isArray(o.material) ? o.material : [o.material]).every(plain)) return;
      const g = o.geometry; if (!g.boundingSphere) g.computeBoundingSphere();
      c.copy(g.boundingSphere.center).applyMatrix4(o.matrixWorld);
      this.list.push({ o, top: c.y + g.boundingSphere.radius * o.matrixWorld.getMaxScaleOnAxis() });
    });
    this.list.sort((a, b) => a.top - b.top);      // lowest first: the skipped ones are always the start of the list
    const plug = this.plug = new THREE.Mesh(new THREE.PlaneGeometry(level.W, level.D).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
    plug.renderOrder = -1000; plug.visible = false; plug.position.set(level.W / 2, 0, level.D / 2);
    group.add(plug);
  }
  update(camera, fog) {
    const e = camera.matrixWorld.elements, p = camera.position;
    const dx = -e[8], dy = -e[9], dz = -e[10];                     // where the camera looks
    let cut = -Infinity;
    if (dy < -0.25 && p.x > 0 && p.z > 0 && p.x < this.W && p.z < this.D) {
      const m = Math.min(-p.x * dx, (this.W - p.x) * dx) + Math.min(-p.z * dz, (this.D - p.z) * dz);     // the nearest corner
      cut = p.y - (Math.max(fog.far, this.glowFar ? this.glowFar.value : 0) + 1 - m) / -dy;
      for (const z of this.bright) if (z.y0 < p.y && p.y - z.y1 < camera.far && z.y0 < cut) cut = z.y0;
    }
    this.to(cut);
  }
  to(cut) {
    const L = this.list; let n = this.off;
    while (n < L.length && L[n].top < cut) L[n++].o.layers.mask = 0;
    while (n > 0 && L[n - 1].top >= cut) L[--n].o.layers.mask = 1;
    this.off = n;
    this.plug.visible = n > 0;
    if (n) this.plug.position.y = cut;
  }
}
