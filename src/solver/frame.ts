/*
  3D frame solver: the direct stiffness method, the same method used by
  frame-analysis programs (and taught in structural analysis courses).

  A structure is NODES joined by ELEMENTS (straight beams). Each node can
  move and turn: 6 degrees of freedom (u, v, w, θx, θy, θz).

    1. Each element gets a 12×12 stiffness matrix k (Euler–Bernoulli beam
       theory: axial EA/L, torsion GJ/L, bending 12EI/L³ etc.), written in
       the element's own axes, then rotated to world axes with T: Kₑ = Tᵀ k T.
    2. All element matrices are added into one big matrix K.
    3. Supports remove degrees of freedom. Then solve K·u = F for the
       displacements u.
    4. Each element's end forces come back from f = k·T·uₑ − f_fixed-end,
       and give internal forces (N, V, T, M) anywhere along the element.

  Solving uses a banded Cholesky factorization. Nodes are renumbered with
  the reverse Cuthill–McKee ordering so the band stays narrow. K depends
  only on geometry and materials, so it is factorized ONCE; every new load
  case (every frame of a test) is then just a fast back-substitution.

  Limits (shown in the app): linear elastic, small deflections, no shear
  deformation (Euler–Bernoulli), no buckling inside the solve (checked separately).
*/
import type { Vec3 } from '../core/math'

export interface FrameElement {
  n1: number
  n2: number
  E: number // Pa
  G: number // Pa
  A: number // m²
  /** Second moment about the element's local y axis (bending in the local x–z plane), m⁴. */
  Iy: number
  /** Second moment about the element's local z axis (bending in the local x–y plane), m⁴. */
  Iz: number
  J: number // m⁴
  /** Any vector NOT along the element; local y is its part perpendicular to the element. */
  ref: Vec3
  /** Axial force only (pin-ended truss bar). */
  truss?: boolean
}

export interface FrameModel {
  nodes: Vec3[]
  elements: FrameElement[]
  /** Per node: which of the 6 degrees of freedom are held fixed. */
  supports: Map<number, [boolean, boolean, boolean, boolean, boolean, boolean]>
}

export class MechanismError extends Error {
  readonly node: number
  readonly dof: number
  constructor(node: number, dof: number) {
    super(`The structure can move freely at node ${node} (${['X', 'Y', 'Z', 'rotation X', 'rotation Y', 'rotation Z'][dof]}): it needs more supports or connections.`)
    this.node = node
    this.dof = dof
  }
}

export interface FrameResult {
  /** 6 per node: u, v, w (m), θx, θy, θz (rad), world axes. */
  displacements: Float64Array
  /** 12 per element, element local axes: forces/moments the nodes exert on the element at end 1 then end 2. */
  endForces: Float64Array
  /** 6 per node: support reactions (zero at free nodes). */
  reactions: Float64Array
}

/** Element axes: rows ex, ey, ez of the 3×3 rotation. */
export function elementAxes(a: Vec3, b: Vec3, ref: Vec3): { L: number; R: number[] } {
  const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
  const L = Math.hypot(...d)
  const ex = d.map((v) => v / L) as Vec3
  let r = ref
  let dot = r[0] * ex[0] + r[1] * ex[1] + r[2] * ex[2]
  if (Math.abs(dot) / (Math.hypot(...r) || 1) > 0.999) {
    r = Math.abs(ex[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]
    dot = r[0] * ex[0] + r[1] * ex[1] + r[2] * ex[2]
  }
  const eyRaw: Vec3 = [r[0] - dot * ex[0], r[1] - dot * ex[1], r[2] - dot * ex[2]]
  const ny = Math.hypot(...eyRaw)
  const ey = eyRaw.map((v) => v / ny) as Vec3
  const ez: Vec3 = [ex[1] * ey[2] - ex[2] * ey[1], ex[2] * ey[0] - ex[0] * ey[2], ex[0] * ey[1] - ex[1] * ey[0]]
  return { L, R: [...ex, ...ey, ...ez] }
}

/** The 12×12 local stiffness matrix (row-major). */
export function localStiffness(e: FrameElement, L: number): Float64Array {
  const k = new Float64Array(144)
  const set = (i: number, j: number, v: number) => {
    k[i * 12 + j] += v
    if (i !== j) k[j * 12 + i] += v
  }
  const EA = (e.E * e.A) / L
  set(0, 0, EA); set(6, 6, EA); set(0, 6, -EA)
  if (e.truss) return k
  const GJ = (e.G * e.J) / L
  set(3, 3, GJ); set(9, 9, GJ); set(3, 9, -GJ)
  const z = e.E * e.Iz // bending in x–y plane: v, θz
  set(1, 1, (12 * z) / L ** 3); set(1, 5, (6 * z) / L ** 2); set(1, 7, (-12 * z) / L ** 3); set(1, 11, (6 * z) / L ** 2)
  set(5, 5, (4 * z) / L); set(5, 7, (-6 * z) / L ** 2); set(5, 11, (2 * z) / L)
  set(7, 7, (12 * z) / L ** 3); set(7, 11, (-6 * z) / L ** 2); set(11, 11, (4 * z) / L)
  const y = e.E * e.Iy // bending in x–z plane: w, θy
  set(2, 2, (12 * y) / L ** 3); set(2, 4, (-6 * y) / L ** 2); set(2, 8, (-12 * y) / L ** 3); set(2, 10, (-6 * y) / L ** 2)
  set(4, 4, (4 * y) / L); set(4, 8, (6 * y) / L ** 2); set(4, 10, (2 * y) / L)
  set(8, 8, (12 * y) / L ** 3); set(8, 10, (6 * y) / L ** 2); set(10, 10, (4 * y) / L)
  return k
}

/** Fixed-end (equivalent nodal) loads in local axes for a uniform load w (local, N/m). */
export function fixedEndLoads(w: Vec3, L: number, truss = false): Float64Array {
  const f = new Float64Array(12)
  f[0] = f[6] = (w[0] * L) / 2
  f[1] = f[7] = (w[1] * L) / 2
  f[2] = f[8] = (w[2] * L) / 2
  if (!truss) {
    f[5] = (w[1] * L * L) / 12
    f[11] = (-w[1] * L * L) / 12
    f[4] = (-w[2] * L * L) / 12
    f[10] = (w[2] * L * L) / 12
  }
  return f
}

const toLocal = (R: number[], v: Vec3): Vec3 => [
  R[0] * v[0] + R[1] * v[1] + R[2] * v[2],
  R[3] * v[0] + R[4] * v[1] + R[5] * v[2],
  R[6] * v[0] + R[7] * v[1] + R[8] * v[2],
]
const toGlobal = (R: number[], v: ArrayLike<number>, o = 0): Vec3 => [
  R[0] * v[o] + R[3] * v[o + 1] + R[6] * v[o + 2],
  R[1] * v[o] + R[4] * v[o + 1] + R[7] * v[o + 2],
  R[2] * v[o] + R[5] * v[o + 1] + R[8] * v[o + 2],
]

/** Reverse Cuthill–McKee node ordering: keeps the stiffness matrix's band narrow. */
function rcmOrder(nNodes: number, elements: FrameElement[]): number[] {
  const adj: number[][] = Array.from({ length: nNodes }, () => [])
  for (const e of elements) {
    adj[e.n1].push(e.n2)
    adj[e.n2].push(e.n1)
  }
  const seen = new Uint8Array(nNodes)
  const order: number[] = []
  const byDegree = [...adj.keys()].sort((a, b) => adj[a].length - adj[b].length)
  for (const start of byDegree) {
    if (seen[start]) continue
    seen[start] = 1
    const queue = [start]
    while (queue.length) {
      const v = queue.shift()!
      order.push(v)
      for (const w of [...adj[v]].sort((a, b) => adj[a].length - adj[b].length)) {
        if (!seen[w]) {
          seen[w] = 1
          queue.push(w)
        }
      }
    }
  }
  order.reverse()
  const position = new Array<number>(nNodes)
  order.forEach((node, i) => (position[node] = i))
  return position
}

export class FrameSolver {
  readonly model: FrameModel
  readonly axes: { L: number; R: number[] }[]
  private readonly klocal: Float64Array[]
  private readonly pos: number[] // node -> position in the ordering
  private readonly n: number
  private readonly bw: number
  private readonly chol: Float64Array
  private readonly fixed: Uint8Array // per global dof (in node numbering)
  /** Degrees of freedom with no stiffness at all (e.g. rotations at truss-only nodes) that were held automatically. */
  readonly autoFixed: number[] = []

  constructor(model: FrameModel) {
    this.model = model
    const nn = model.nodes.length
    this.n = nn * 6
    this.axes = model.elements.map((e) => elementAxes(model.nodes[e.n1], model.nodes[e.n2], e.ref))
    this.klocal = model.elements.map((e, i) => localStiffness(e, this.axes[i].L))
    this.pos = rcmOrder(nn, model.elements)
    const dofOf = (node: number, k: number) => this.pos[node] * 6 + k

    let bw = 5
    for (const e of model.elements) bw = Math.max(bw, Math.abs(this.pos[e.n1] - this.pos[e.n2]) * 6 + 5)
    this.bw = bw

    // Assemble K into band storage: row i holds columns i−bw … i.
    const W = bw + 1
    const band = new Float64Array(this.n * W)
    const at = (i: number, j: number) => i * W + (j - i + bw) // requires j ≤ i, i − j ≤ bw
    const ke = new Float64Array(144)
    model.elements.forEach((e, ei) => {
      const { R } = this.axes[ei]
      const k = this.klocal[ei]
      // Kₑ = Tᵀ k T, done block-by-block with the 3×3 rotation R.
      for (let bi = 0; bi < 4; bi++)
        for (let bj = 0; bj < 4; bj++)
          for (let r = 0; r < 3; r++)
            for (let c = 0; c < 3; c++) {
              let s = 0
              for (let p = 0; p < 3; p++)
                for (let q = 0; q < 3; q++) s += R[p * 3 + r] * k[(bi * 3 + p) * 12 + bj * 3 + q] * R[q * 3 + c]
              ke[(bi * 3 + r) * 12 + bj * 3 + c] = s
            }
      const dofs = [...Array(6).keys()].map((k) => dofOf(e.n1, k)).concat([...Array(6).keys()].map((k) => dofOf(e.n2, k)))
      for (let a = 0; a < 12; a++)
        for (let b = 0; b < 12; b++) {
          const i = dofs[a], j = dofs[b]
          if (j <= i) band[at(i, j)] += ke[a * 12 + b]
        }
    })

    // Supports, and dofs nothing is attached to, are held fixed.
    this.fixed = new Uint8Array(this.n)
    let maxDiag = 0
    for (let i = 0; i < this.n; i++) maxDiag = Math.max(maxDiag, Math.abs(band[at(i, i)]))
    for (let node = 0; node < nn; node++) {
      const s = model.supports.get(node)
      for (let k = 0; k < 6; k++) {
        const i = dofOf(node, k)
        if (s?.[k]) this.fixed[i] = 1
        else if (band[at(i, i)] <= maxDiag * 1e-14) {
          this.fixed[i] = 1
          this.autoFixed.push(node * 6 + k)
        }
      }
    }
    for (let i = 0; i < this.n; i++) {
      if (!this.fixed[i]) continue
      for (let j = Math.max(0, i - bw); j < i; j++) band[at(i, j)] = 0
      for (let r = i + 1; r <= Math.min(this.n - 1, i + bw); r++) band[at(r, i)] = 0
      band[at(i, i)] = 1
    }

    // Banded Cholesky: K = L·Lᵀ (in place).
    for (let i = 0; i < this.n; i++) {
      for (let j = Math.max(0, i - bw); j <= i; j++) {
        let sum = band[at(i, j)]
        for (let k = Math.max(0, i - bw, j - bw); k < j; k++) sum -= band[at(i, k)] * band[at(j, k)]
        if (i === j) {
          if (sum <= maxDiag * 1e-13) {
            const node = this.pos.indexOf(Math.floor(i / 6))
            throw new MechanismError(node, i % 6)
          }
          band[at(i, i)] = Math.sqrt(sum)
        } else {
          band[at(i, j)] = sum / band[at(j, j)]
        }
      }
    }
    this.chol = band
  }

  /**
   * Solve one load case.
   * nodalLoads: 6 per node (Fx, Fy, Fz, Mx, My, Mz), world axes.
   * elementLoads: optional uniform load per element (N/m, world axes), e.g. self-weight.
   */
  solve(nodalLoads: Float64Array, elementLoads?: (Vec3 | null)[]): FrameResult {
    const { model, n, bw } = this
    const nn = model.nodes.length
    const W = bw + 1
    const at = (i: number, j: number) => i * W + (j - i + bw)
    const F = new Float64Array(n)
    for (let node = 0; node < nn; node++) for (let k = 0; k < 6; k++) F[this.pos[node] * 6 + k] = nodalLoads[node * 6 + k]

    const fixedEnd: (Float64Array | null)[] = model.elements.map((e, ei) => {
      const w = elementLoads?.[ei]
      if (!w) return null
      const { L, R } = this.axes[ei]
      const fl = fixedEndLoads(toLocal(R, w), L, e.truss)
      for (let blk = 0; blk < 4; blk++) {
        const g = toGlobal(R, fl, blk * 3)
        const node = blk < 2 ? e.n1 : e.n2
        const base = this.pos[node] * 6 + (blk % 2) * 3
        for (let c = 0; c < 3; c++) F[base + c] += g[c]
      }
      return fl
    })

    const rhs = F.slice()
    for (let i = 0; i < n; i++) if (this.fixed[i]) rhs[i] = 0
    // Forward then back substitution with the Cholesky factor.
    const y = new Float64Array(n)
    for (let i = 0; i < n; i++) {
      let s = rhs[i]
      for (let k = Math.max(0, i - bw); k < i; k++) s -= this.chol[at(i, k)] * y[k]
      y[i] = s / this.chol[at(i, i)]
    }
    const x = new Float64Array(n)
    for (let i = n - 1; i >= 0; i--) {
      let s = y[i]
      for (let k = i + 1; k <= Math.min(n - 1, i + bw); k++) s -= this.chol[at(k, i)] * x[k]
      x[i] = s / this.chol[at(i, i)]
    }

    const displacements = new Float64Array(nn * 6)
    for (let node = 0; node < nn; node++) for (let k = 0; k < 6; k++) displacements[node * 6 + k] = x[this.pos[node] * 6 + k]

    // Element end forces (local) and support reactions.
    const endForces = new Float64Array(model.elements.length * 12)
    const nodeSum = new Float64Array(nn * 6) // what elements push on each node... (equal and opposite)
    model.elements.forEach((e, ei) => {
      const { R } = this.axes[ei]
      const ul = new Float64Array(12)
      for (let blk = 0; blk < 4; blk++) {
        const node = blk < 2 ? e.n1 : e.n2
        const g: Vec3 = [0, 1, 2].map((c) => displacements[node * 6 + (blk % 2) * 3 + c]) as Vec3
        ul.set(toLocal(R, g), blk * 3)
      }
      const k = this.klocal[ei]
      const fe = fixedEnd[ei]
      for (let a = 0; a < 12; a++) {
        let s = 0
        for (let b = 0; b < 12; b++) s += k[a * 12 + b] * ul[b]
        endForces[ei * 12 + a] = s - (fe ? fe[a] : 0)
      }
      for (let blk = 0; blk < 4; blk++) {
        const node = blk < 2 ? e.n1 : e.n2
        const g = toGlobal(R, endForces, ei * 12 + blk * 3)
        for (let c = 0; c < 3; c++) nodeSum[node * 6 + (blk % 2) * 3 + c] += g[c]
      }
    })
    const reactions = new Float64Array(nn * 6)
    for (let node = 0; node < nn; node++)
      for (let k = 0; k < 6; k++)
        if (this.fixed[this.pos[node] * 6 + k]) reactions[node * 6 + k] = nodeSum[node * 6 + k] - nodalLoads[node * 6 + k]
    return { displacements, endForces, reactions }
  }
}

export interface SectionForces {
  x: number // distance from end 1 (m)
  N: number // axial, tension positive (N)
  Vy: number
  Vz: number
  T: number // torsion (N·m)
  My: number
  Mz: number
}

/**
 * Internal forces at distance x along an element, from its end-1 forces and
 * a uniform load w (local axes). Found by equilibrium of the piece [0, x].
 */
export function sectionForcesAt(endForces: ArrayLike<number>, offset: number, x: number, wLocal: Vec3 = [0, 0, 0]): SectionForces {
  const f: Vec3 = [endForces[offset], endForces[offset + 1], endForces[offset + 2]]
  const m: Vec3 = [endForces[offset + 3], endForces[offset + 4], endForces[offset + 5]]
  // Force the rest of the beam exerts on the piece at the cut.
  const S: Vec3 = [-(f[0] + wLocal[0] * x), -(f[1] + wLocal[1] * x), -(f[2] + wLocal[2] * x)]
  // Moments about the cut: end moment + end force at (−x, 0, 0) + distributed resultant at (−x/2, 0, 0).
  const My = -(m[1] + x * f[2] + (x * x * wLocal[2]) / 2)
  const Mz = -(m[2] - x * f[1] - (x * x * wLocal[1]) / 2)
  return { x, N: S[0], Vy: S[1], Vz: S[2], T: -m[0], My, Mz }
}
