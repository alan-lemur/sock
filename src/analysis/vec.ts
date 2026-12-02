/* Small vector helpers for the analysis code. */
export type { Vec3, Quat } from '../core/math'
export { add, dot, rotate, scale, sub, quatMultiply } from '../core/math'
import type { Vec3 } from '../core/math'
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
export const norm = (a: Vec3) => Math.hypot(a[0], a[1], a[2])
