import { describe, expect, it } from 'vitest'
import { mat3MulVec, mirrorPose, quatToMat3, reflection, rotate, type Quat, type Vec3 } from './math'

const close = (a: Vec3, b: Vec3) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 10))

describe('rotation math', () => {
  it('rotates a vector 90° about Z', () => {
    const s = Math.SQRT1_2
    close(rotate([0, 0, s, s], [1, 0, 0]), [0, 1, 0])
  })

  it('mirror gives a proper rotation that reproduces the mirrored shape', () => {
    // An arbitrary rotation.
    const q: Quat = [0.2, 0.4, -0.3, 0.84]
    const norm = Math.hypot(...q)
    const rot = q.map((v) => v / norm) as Quat
    for (const axis of [0, 1, 2] as const) {
      const mirrored = mirrorPose([0.1, 0.2, 0.3], rot, axis)
      const m = quatToMat3(mirrored.rotation)
      // Determinant +1: a real rotation, not a reflection.
      const det =
        m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6])
      expect(det).toBeCloseTo(1, 10)
      // A point (x, y, z) on the original part, reflected in the world, lands where
      // the mirrored part's point (-x, y, z) is. Parts are symmetric in local x.
      const local: Vec3 = [0.3, -0.2, 0.5]
      const worldMirrored = mat3MulVec(reflection(axis), rotate(rot, local))
      close(rotate(mirrored.rotation, [-local[0], local[1], local[2]]), worldMirrored)
    }
  })
})
