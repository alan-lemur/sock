/*
  Placement math: where a new part goes when you hover a surface.

  1. Turn the part so its +Y axis points out of the surface (the face normal).
  2. Apply the user's extra quarter turns: R spins about the normal, T tips it over.
  3. Snap the point to the grid. On a part, the grid is that part's own
     local grid (so things line up with its edges and center).
  4. Push the part out along the normal until it sits ON the surface
     instead of inside it.
*/
import * as THREE from 'three'
import type { Design } from '../core/design'
import type { Quat, Vec3 } from '../core/math'
import type { Params, PartKind } from '../core/parts'
import { partGeometry } from './partGeometry'

export interface Hit {
  partId: string | null // null = the ground
  point: THREE.Vector3
  normal: THREE.Vector3 // world-space, unit length
}

const UP = new THREE.Vector3(0, 1, 0)
const X = new THREE.Vector3(1, 0, 0)

const snap = (v: number, step: number) => Math.round(v / step) * step

export function partMatrix(position: Vec3, rotation: Quat) {
  return new THREE.Matrix4().compose(new THREE.Vector3(...position), new THREE.Quaternion(...rotation), new THREE.Vector3(1, 1, 1))
}

/** Snap a point to the grid: the world grid on the ground, the part's own grid on a part. */
export function snapPoint(hit: Hit, design: Design, step: number): THREE.Vector3 {
  const p = hit.point.clone()
  if (step <= 0) return p
  const target = hit.partId ? design.parts.find((x) => x.id === hit.partId) : null
  if (!target) {
    return new THREE.Vector3(snap(p.x, step), 0, snap(p.z, step))
  }
  const m = partMatrix(target.position, target.rotation)
  const local = p.applyMatrix4(m.clone().invert())
  // Don't snap along the normal (that would lift the point off the face).
  const localNormal = hit.normal.clone().transformDirection(m.clone().invert())
  const abs = [Math.abs(localNormal.x), Math.abs(localNormal.y), Math.abs(localNormal.z)]
  const normalAxis = abs.indexOf(Math.max(...abs))
  if (abs[normalAxis] < 0.999) return hit.point.clone() // slanted face: no grid
  const coords = [local.x, local.y, local.z].map((v, i) => (i === normalAxis ? v : snap(v, step)))
  return new THREE.Vector3(...coords).applyMatrix4(m)
}

export function placementPose(
  kind: PartKind,
  params: Params,
  hit: Hit,
  design: Design,
  opts: { spin: number; tip: number; step: number },
): { position: Vec3; rotation: Quat; anchor: Vec3 } {
  const normal = hit.normal.clone().normalize()
  const q = new THREE.Quaternion().setFromUnitVectors(UP, normal)
  q.multiply(new THREE.Quaternion().setFromAxisAngle(UP, (opts.spin * Math.PI) / 2))
  q.multiply(new THREE.Quaternion().setFromAxisAngle(X, (opts.tip * Math.PI) / 2))

  const anchor = snapPoint(hit, design, opts.step)

  // Lowest point of the rotated part, measured along the normal.
  const box = partGeometry(kind, params).boundingBox!
  let minAlong = Infinity
  for (const x of [box.min.x, box.max.x])
    for (const y of [box.min.y, box.max.y])
      for (const z of [box.min.z, box.max.z]) {
        minAlong = Math.min(minAlong, new THREE.Vector3(x, y, z).applyQuaternion(q).dot(normal))
      }
  const position = anchor.clone().addScaledVector(normal, -minAlong)
  return {
    position: position.toArray() as Vec3,
    rotation: [q.x, q.y, q.z, q.w],
    anchor: anchor.toArray() as Vec3,
  }
}
