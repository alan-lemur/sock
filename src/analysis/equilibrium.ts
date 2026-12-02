/*
  Finding the forces the physics engine doesn't report.

  Rapier tells us contact pressures (normal forces) but not the forces
  inside hinges, motors and sliders, nor friction. We recover them from
  Newton's laws for every moving body (Newton–Euler):

      Σ F = m·a                      (forces)
      Σ M = I·α + ω × (I·ω)          (moments about the center of mass)

  Known: gravity, motor/piston/spring forces, loads, wind, and the
  measured motion (a, α, ω). Unknown: the reaction in every joint and the
  full force at every contact point. Each body gives 6 equations; the
  unknowns are chosen to satisfy ALL of them exactly while staying as close
  as possible to Rapier's measured contact forces (and as small as possible
  where there is no measurement). That is a minimum-norm solve:

      x = x₀ + Aᵀ (A·Aᵀ)⁻¹ (b − A·x₀)

  When a body is held in more places than statics can decide (e.g. a table
  with four legs on the floor), the split between supports is an estimate.
*/
import { add, cross, dot, scale, sub, type Vec3 } from './vec'
import { MOTION_STRIDE, type Frame, type Simulation } from '../sim/Simulation'

export interface JointReaction {
  /** Force and moment on body 2 at the joint (world axes). Body 1 gets the opposite. */
  force: Vec3
  moment: Vec3
  point: Vec3
}

export interface ContactForce {
  b1: number
  b2: number
  piece1: number
  piece2: number
  point: Vec3
  /** Force on body 2 (world). Body 1 gets the opposite. */
  force: Vec3
}

export interface EquilibriumResult {
  joints: JointReaction[]
  contacts: ContactForce[]
  /** Largest leftover force imbalance on any body ÷ its weight-scale load (≈ 0 when solved). */
  residual: number
}

function orthonormal(axis: Vec3): [Vec3, Vec3] {
  const a = Math.abs(axis[0]) < 0.9 ? ([1, 0, 0] as Vec3) : ([0, 1, 0] as Vec3)
  const u = cross(axis, a)
  const ul = Math.hypot(...u)
  const e1 = scale(u, 1 / ul)
  return [e1, cross(axis, e1)]
}

/** Solve the small symmetric positive system M·y = r (Gaussian elimination with partial pivoting). */
function solveDense(M: Float64Array, r: Float64Array, n: number): Float64Array {
  const a = M.slice()
  const b = r.slice()
  for (let c = 0; c < n; c++) {
    let p = c
    for (let i = c + 1; i < n; i++) if (Math.abs(a[i * n + c]) > Math.abs(a[p * n + c])) p = i
    if (p !== c) {
      for (let j = 0; j < n; j++) [a[c * n + j], a[p * n + j]] = [a[p * n + j], a[c * n + j]]
      ;[b[c], b[p]] = [b[p], b[c]]
    }
    const piv = a[c * n + c]
    if (Math.abs(piv) < 1e-300) continue
    for (let i = c + 1; i < n; i++) {
      const f = a[i * n + c] / piv
      if (f === 0) continue
      for (let j = c; j < n; j++) a[i * n + j] -= f * a[c * n + j]
      b[i] -= f * b[c]
    }
  }
  const y = new Float64Array(n)
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i]
    for (let j = i + 1; j < n; j++) s -= a[i * n + j] * y[j]
    y[i] = Math.abs(a[i * n + i]) < 1e-300 ? 0 : s / a[i * n + i]
  }
  return y
}

export function solveEquilibrium(sim: Simulation, frame: Frame, gravity: Vec3): EquilibriumResult {
  const rec = frame.forces!
  const nb = sim.bodies.length
  const motion = rec.motion
  const com = (b: number): Vec3 => [motion[b * MOTION_STRIDE], motion[b * MOTION_STRIDE + 1], motion[b * MOTION_STRIDE + 2]]
  const dynamic = (b: number) => b >= 0 && motion[b * MOTION_STRIDE + 18] > 0
  const rowOf = new Map<number, number>()
  for (let b = 0; b < nb; b++) if (dynamic(b)) rowOf.set(b, rowOf.size * 6)
  const m = rowOf.size * 6

  // Right-hand side: what the unknowns must supply = m·a − m·g − known forces (and moments).
  const rhs = new Float64Array(m)
  const scaleOf = new Float64Array(rowOf.size)
  for (const [b, r] of rowOf) {
    const o = b * MOTION_STRIDE
    const mass = motion[o + 18]
    const a: Vec3 = [motion[o + 3], motion[o + 4], motion[o + 5]]
    const al: Vec3 = [motion[o + 6], motion[o + 7], motion[o + 8]]
    const w: Vec3 = [motion[o + 9], motion[o + 10], motion[o + 11]]
    const [xx, xy, xz, yy, yz, zz] = [motion[o + 12], motion[o + 13], motion[o + 14], motion[o + 15], motion[o + 16], motion[o + 17]]
    const I = (v: Vec3): Vec3 => [xx * v[0] + xy * v[1] + xz * v[2], xy * v[0] + yy * v[1] + yz * v[2], xz * v[0] + yz * v[1] + zz * v[2]]
    const F = sub(scale(a, mass), scale(gravity, mass))
    const M = add(I(al), cross(w, I(w)))
    rhs.set([...F, ...M], r)
    scaleOf[r / 6] = mass * Math.max(Math.hypot(...gravity), Math.hypot(...a), 1)
  }
  for (const wr of rec.wrenches) {
    const r = rowOf.get(wr.body)
    if (r === undefined) continue
    const arm = sub(wr.point, com(wr.body))
    const M = add(cross(arm, wr.force), wr.torque)
    for (let k = 0; k < 3; k++) {
      rhs[r + k] -= wr.force[k]
      rhs[r + 3 + k] -= M[k]
    }
  }

  // Unknown columns: each is a unit force or moment applied to body 2 (and reversed on body 1).
  type Col = { b1: number; b2: number; point: Vec3; dir: Vec3; moment: boolean; prior: number }
  const cols: Col[] = []
  const jointCols: number[][] = []
  for (const j of sim.joints) {
    const pose = frame.poses
    const q: [number, number, number, number] = [pose[j.b1 * 7 + 3], pose[j.b1 * 7 + 4], pose[j.b1 * 7 + 5], pose[j.b1 * 7 + 6]]
    const t1: Vec3 = [pose[j.b1 * 7], pose[j.b1 * 7 + 1], pose[j.b1 * 7 + 2]]
    const rot = (v: Vec3): Vec3 => {
      const [x, y, z, w] = q
      const u: Vec3 = [x, y, z]
      const t = scale(cross(u, v), 2)
      return add(add(v, scale(t, w)), cross(u, t))
    }
    const axis = rot(j.axis)
    const point = add(t1, rot(j.anchor1))
    const [e1, e2] = orthonormal(axis)
    const ids: number[] = []
    const addCol = (dir: Vec3, moment: boolean) => {
      ids.push(cols.length)
      cols.push({ b1: j.b1, b2: j.b2, point, dir, moment, prior: 0 })
    }
    if (j.kind === 'revolute') {
      for (const d of [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]) addCol(d, false)
      addCol(e1, true)
      addCol(e2, true)
    } else {
      addCol(e1, false)
      addCol(e2, false)
      for (const d of [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]) addCol(d, true)
    }
    jointCols.push(ids)
  }
  const contactCols: number[] = []
  for (const c of rec.contacts) {
    contactCols.push(cols.length)
    for (let k = 0; k < 3; k++) {
      const dir: Vec3 = [0, 0, 0]
      dir[k] = 1
      cols.push({ b1: c.b1, b2: c.b2, point: c.point, dir, moment: false, prior: c.normal[k] * c.force })
    }
  }

  // Build A (m × n) and solve for the smallest change from the prior.
  const n = cols.length
  const A = new Float64Array(m * n)
  cols.forEach((col, ci) => {
    for (const [body, sign] of [[col.b2, 1], [col.b1, -1]] as const) {
      const r = rowOf.get(body)
      if (r === undefined) continue
      const d = scale(col.dir, sign)
      if (col.moment) {
        for (let k = 0; k < 3; k++) A[(r + 3 + k) * n + ci] += d[k]
      } else {
        const M = cross(sub(col.point, com(body)), d)
        for (let k = 0; k < 3; k++) {
          A[(r + k) * n + ci] += d[k]
          A[(r + 3 + k) * n + ci] += M[k]
        }
      }
    }
  })
  const x0 = Float64Array.from(cols, (c) => c.prior)
  const resid = rhs.slice()
  for (let i = 0; i < m; i++) {
    let s = 0
    for (let j = 0; j < n; j++) s += A[i * n + j] * x0[j]
    resid[i] -= s
  }
  const AAt = new Float64Array(m * m)
  let trace = 0
  for (let i = 0; i < m; i++)
    for (let k = i; k < m; k++) {
      let s = 0
      for (let j = 0; j < n; j++) s += A[i * n + j] * A[k * n + j]
      AAt[i * m + k] = AAt[k * m + i] = s
      if (i === k) trace += s
    }
  const eps = (trace / Math.max(m, 1)) * 1e-10 + 1e-12
  for (let i = 0; i < m; i++) AAt[i * m + i] += eps
  const y = m > 0 ? solveDense(AAt, resid, m) : new Float64Array(0)
  const x = x0.slice()
  for (let j = 0; j < n; j++) {
    let s = 0
    for (let i = 0; i < m; i++) s += A[i * n + j] * y[i]
    x[j] += s
  }

  // How well each body now balances.
  let residual = 0
  for (let i = 0; i < m; i++) {
    let s = 0
    for (let j = 0; j < n; j++) s += A[i * n + j] * x[j]
    if (i % 6 < 3) residual = Math.max(residual, Math.abs(s - rhs[i]) / (scaleOf[Math.floor(i / 6)] || 1))
  }

  const joints: JointReaction[] = sim.joints.map((_, ji) => {
    const force: Vec3 = [0, 0, 0]
    const moment: Vec3 = [0, 0, 0]
    let point: Vec3 = [0, 0, 0]
    for (const ci of jointCols[ji]) {
      const c = cols[ci]
      point = c.point
      const target = c.moment ? moment : force
      for (let k = 0; k < 3; k++) target[k] += c.dir[k] * x[ci]
    }
    return { force, moment, point }
  })
  const contacts: ContactForce[] = rec.contacts.map((c, i) => {
    const base = contactCols[i]
    return { b1: c.b1, b2: c.b2, piece1: c.piece1, piece2: c.piece2, point: c.point, force: [x[base], x[base + 1], x[base + 2]] }
  })
  void dot
  return { joints, contacts, residual }
}
