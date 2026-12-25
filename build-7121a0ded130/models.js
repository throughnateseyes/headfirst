// HEADFIRST model library: small voxel sculptures (8 or 16 micro-voxels per block) authored as code.
// Public API per docs/DEPTH.md section 11. Pure: no three.js, no DOM, no Node-only imports.
// How to add a model: docs/MODELS.md.

import { REGISTRY, info as _info, build as _build, rotate as _rotate, rotateBoxes, boxesOf } from './models-core.js';
import './models-farm.js';
import './models-mine.js';
import './models-ice.js';
import './models-reef.js';
import './models-cathedral.js';
import './models-abstract.js';
import './models-xmas.js';

/** All model names, in registration order. */
export function modelNames() { return [...REGISTRY.keys()]; }

/** Metadata (a fresh copy each call): name, tags, size, res, slots, anchor, solid, light?, variants. */
export function modelInfo(name) {
  const m = _info(name);
  const out = {
    name: m.name, tags: [...m.tags], size: [...m.size], res: m.res, slots: { ...m.slots },
    anchor: m.anchor, solid: m.solid, variants: m.variants,
  };
  if (m.light) out.light = { color: m.light.color, intensity: m.light.intensity, at: [...m.light.at] };
  return out;
}

/**
 * Build (cached, deterministic) a model. opts: { colors?: { [slot]: hex }, variant?: int, seed?: int }.
 * Returns { name, res, nx, ny, nz, vox, palette, boxes }. Treat the result as read-only (it is shared).
 */
export function buildModel(name, opts) { return _build(name, opts || {}); }

/** Quarter turns about +Y; rot 1 maps model +x to world +z. Returns a rotated (cached) copy. */
export function rotateModel(built, rot) { return _rotate(built, rot); }

/** Size in blocks after rot quarter turns. */
export function rotatedSize(name, rot) {
  const s = _info(name).size;
  return (((rot | 0) % 4) + 4) % 2 ? [s[2], s[1], s[0]] : [s[0], s[1], s[2]];
}

/**
 * Extra helper (not in the section 11 contract, additive): the world-space light of an instance
 * { model, at, rot, colors? } as { color, intensity, at: [x, y, z] }, or null when the model has no light.
 * modelInfo().light.at is given at rot 0 from the min corner; this applies the same rotation as rotateModel.
 * If the instance recolours the model's glowing slot the light colour is NOT changed here (engine's choice).
 */
export function placedLight(inst) {
  const m = _info(inst.model);
  if (!m.light) return null;
  const [bx, , bz] = m.size, [lx, ly, lz] = m.light.at;
  const rot = (((inst.rot | 0) % 4) + 4) % 4;
  let x = lx, z = lz;
  if (rot === 1) { x = bz - lz; z = lx; }
  else if (rot === 2) { x = bx - lx; z = bz - lz; }
  else if (rot === 3) { x = lz; z = bx - lx; }
  return { color: m.light.color, intensity: m.light.intensity, at: [inst.at[0] + x, inst.at[1] + ly, inst.at[2] + z] };
}

/**
 * World-space collision boxes of an instance { model, at, rot, variant?, solid? } as a flat
 * [x0,y0,z0,x1,y1,z1, ...] array (appended to out when given). [] when the instance is not solid.
 * inst.solid overrides the model default; a non-solid model forced solid uses its declared boxes
 * (or its whole bounding box when it declares none).
 */
export function placedBoxes(inst, out = []) {
  const m = _info(inst.model);
  const solid = inst.solid ?? m.solid;
  if (!solid) return out;
  const rot = (((inst.rot | 0) % 4) + 4) % 4;
  const bx = rotateBoxes(boxesOf(inst.model, inst.variant), rot, m.size[0], m.size[2]);
  const [ax, ay, az] = inst.at;
  for (let i = 0; i < bx.length; i += 6) {
    out.push(bx[i] + ax, bx[i + 1] + ay, bx[i + 2] + az, bx[i + 3] + ax, bx[i + 4] + ay, bx[i + 5] + az);
  }
  return out;
}
