/*
  Small vector and rotation math, written without three.js so the
  engineering core can run anywhere (tests, Web Workers, a future server).

  Vec3 = [x, y, z]
  Quat = [x, y, z, w]   (a unit quaternion describing a rotation)
  Mat3 = 9 numbers, row-major: [m00, m01, m02, m10, ...]
*/

export type Vec3 = [number, number, number]
export type Quat = [number, number, number, number]
export type Mat3 = [number, number, number, number, number, number, number, number, number]

export const IDENTITY_QUAT: Quat = [0, 0, 0, 1]

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s]
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const length = (a: Vec3) => Math.hypot(a[0], a[1], a[2])

/** Multiply quaternions: the result applies b first, then a. */
export function quatMultiply(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a
  const [bx, by, bz, bw] = b
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ]
}

export function quatNormalize(q: Quat): Quat {
  const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n]
}

/** Rotate vector v by quaternion q. */
export function rotate(q: Quat, v: Vec3): Vec3 {
  return mat3MulVec(quatToMat3(q), v)
}

export function quatToMat3(q: Quat): Mat3 {
  const [x, y, z, w] = q
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
  ]
}

/** Convert a proper rotation matrix back to a quaternion (Shepperd's method). */
export function mat3ToQuat(m: Mat3): Quat {
  const [m00, m01, m02, m10, m11, m12, m20, m21, m22] = m
  const trace = m00 + m11 + m22
  let q: Quat
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1)
    q = [(m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s]
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22)
    q = [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s]
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22)
    q = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s]
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11)
    q = [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s]
  }
  return quatNormalize(q)
}

export function mat3Mul(a: Mat3, b: Mat3): Mat3 {
  const r = new Array(9).fill(0) as Mat3
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++)
      for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j]
  return r
}

export function mat3MulVec(m: Mat3, v: Vec3): Vec3 {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ]
}

export type Axis = 0 | 1 | 2

/** A reflection matrix that flips one axis (a mirror plane). */
export function reflection(axis: Axis): Mat3 {
  const m: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1]
  m[axis * 4] = -1
  return m
}

/**
 * Mirror a part's pose across the world plane where `axis` = 0.
 *
 * A mirror image of a rotated part is not a pure rotation. But SOCK parts
 * are symmetric about their own local X = 0 plane, so the mirrored part
 * looks identical to the part turned by the proper rotation
 *   R' = M_world * R * M_localX
 * which is what we return. Position is simply reflected.
 */
export function mirrorPose(position: Vec3, rotation: Quat, axis: Axis): { position: Vec3; rotation: Quat } {
  const p: Vec3 = [...position]
  p[axis] = -p[axis]
  const r = mat3Mul(mat3Mul(reflection(axis), quatToMat3(rotation)), reflection(0))
  return { position: p, rotation: mat3ToQuat(r) }
}
