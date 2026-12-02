/*
  Turns one rigid assembly (a physics body made of welded/bolted parts)
  into a frame model, and finds stresses in it for any set of loads.

  Model:
    - Each BEAM becomes a chain of frame elements along its axis, with nodes
      every 1/8 of its length and wherever something attaches to it.
    - Other parts (plates, blocks, motors, wheels…) are treated as RIGID:
      one node at their center of mass, tied to their attachment points by
      very stiff links. Their own stress is not checked (needs 3D FEA).
    - Each fixed connection gets a node at the joint, joined to both parts.

  Supports:
    - Clamped assemblies are held at their clamped parts.
    - Free (moving) assemblies use "inertia relief": the loads, INCLUDING
      inertia forces from accelerating, balance exactly, so one node is held
      only to stop the model floating away. The force at that hold should be
      ≈ 0 and is reported as an equilibrium check.

  Stress at each end of each beam element:
      σ = N/A ± (bending)          bending = My·c/I + Mz·c/I (corners of rectangles; vector sum for round)
      τ = T·(torsion factor) + shear from V
      von Mises σ_vm = √(σ² + 3τ²)  (a conservative combination: peaks are added)
  Ductile materials fail when σ_vm reaches yield. Brittle ones (concrete)
  are checked in tension and compression separately. Members in compression
  are also checked for Euler buckling, P_cr = π²EI_min/L² (pinned ends, K = 1).
*/
import type { Design, Part } from '../core/design'
import { getMaterial, type Material } from '../core/materials'
import { sectionProperties, type SectionProps } from '../core/sections'
import { FrameSolver, MechanismError, sectionForcesAt, type FrameElement, type FrameModel } from '../solver/frame'
import { FRAME_SOLVER_INFO, type AssemblyAnalyzer, type AssemblyLoadCase, type AssemblyResult, type FailureMode, type PartStress } from '../solver/types'
import type { Simulation } from '../sim/Simulation'
import { add, cross, dot, norm, rotate, scale, sub, type Quat, type Vec3 } from './vec'

const SEGMENTS = 8
const FIXED6: [boolean, boolean, boolean, boolean, boolean, boolean] = [true, true, true, true, true, true]

interface BeamInfo {
  kind: 'beam'
  part: Part
  piece: number
  origin: Vec3 // body frame
  dir: Vec3 // along the beam
  width: Vec3 // section width direction
  L: number
  nodes: number[] // sorted along the beam
  s: number[] // positions along the beam
  elements: number[]
  section: SectionProps
  material: Material
  massPerLength: number
}

interface RigidInfo {
  kind: 'rigid'
  part: Part
  piece: number
  master: number
  com: Vec3
  mass: number
  inertia: Vec3 // principal, along part axes
  rot: Quat // part axes in body frame
}

type PieceInfo = BeamInfo | RigidInfo

export class FrameAssembly implements AssemblyAnalyzer {
  readonly info = FRAME_SOLVER_INFO
  readonly body: number
  readonly beams: BeamInfo[] = []
  readonly error: string | null = null
  private readonly pieces = new Map<number, PieceInfo>()
  private readonly model: FrameModel = { nodes: [], elements: [], supports: new Map() }
  private solver: FrameSolver | null = null
  private reliefNode = -1
  private readonly connLinks: { id: string; ends: { element: number; node: number }[]; rating?: { force: number; moment?: number } }[] = []

  constructor(sim: Simulation, design: Design, body: number) {
    this.body = body
    const partById = new Map(design.parts.map((p) => [p.id, p]))
    const myPieces = sim.pieces.map((p, i) => ({ p, i })).filter(({ p }) => p.body === body)

    // Points on each beam that need a node: connections, joints, and loads.
    const extra = new Map<number, Vec3[]>()
    const want = (piece: number, point: Vec3) => extra.set(piece, [...(extra.get(piece) ?? []), point])
    const conns = sim.internalConnections.filter((c) => c.body === body)
    for (const c of conns) {
      want(c.pieceA, c.anchor)
      want(c.pieceB, c.anchor)
    }
    for (const j of sim.joints) {
      if (j.b1 === body) want(j.p1, j.anchor1)
      if (j.b2 === body) want(j.p2, j.anchor2)
    }

    let maxE = 200e9, maxA = 1e-4, maxI = 1e-9, maxJ = 1e-9
    for (const { p, i } of myPieces) {
      const part = partById.get(p.partId)!
      const rot = p.offsetRot
      if (part.kind === 'beam' && p.role === 'whole' && part.materialId) {
        const section = sectionProperties(part.params)
        const material = getMaterial(part.materialId)
        const L = Number(part.params.length)
        const origin = p.offsetPos
        const dir = rotate(rot, [0, 1, 0])
        const s = new Set<number>()
        for (let k = 0; k <= SEGMENTS; k++) s.add((L * k) / SEGMENTS)
        for (const pt of extra.get(i) ?? []) {
          const along = Math.min(L, Math.max(0, dot(sub(pt, origin), dir)))
          if (![...s].some((x) => Math.abs(x - along) < 1e-6)) s.add(along)
        }
        const sorted = [...s].sort((a, b) => a - b)
        const nodes = sorted.map((x) => this.model.nodes.push(add(origin, scale(dir, x))) - 1)
        const beam: BeamInfo = {
          kind: 'beam', part, piece: i, origin, dir, width: rotate(rot, [1, 0, 0]), L, nodes, s: sorted, elements: [],
          section, material, massPerLength: p.mass / L,
        }
        const G = material.youngsModulus / (2 * (1 + material.poissonRatio))
        for (let k = 0; k < nodes.length - 1; k++) {
          beam.elements.push(this.model.elements.length)
          // Element local y = the section's width direction, so Iz = Iw and Iy = Ih.
          this.model.elements.push({ n1: nodes[k], n2: nodes[k + 1], E: material.youngsModulus, G, A: section.A, Iy: section.Ih, Iz: section.Iw, J: section.J, ref: beam.width })
        }
        this.beams.push(beam)
        this.pieces.set(i, beam)
        maxE = Math.max(maxE, material.youngsModulus)
        maxA = Math.max(maxA, section.A)
        maxI = Math.max(maxI, section.Ih, section.Iw)
        maxJ = Math.max(maxJ, section.J)
      } else {
        const com = add(p.offsetPos, rotate(rot, p.comLocal))
        const master = this.model.nodes.push(com) - 1
        this.pieces.set(i, { kind: 'rigid', part, piece: i, master, com, mass: p.mass, inertia: p.inertia, rot })
      }
    }

    // Stiff links stand in for rigid parts and connection offsets.
    const link = (n1: number, n2: number): number => {
      const d = sub(this.model.nodes[n2], this.model.nodes[n1])
      const ref: Vec3 = Math.abs(d[1]) < 0.9 * norm(d) ? [0, 1, 0] : [1, 0, 0]
      this.model.elements.push({ n1, n2, E: maxE * 100, G: (maxE * 100) / 2.6, A: maxA * 10, Iy: maxI * 10, Iz: maxI * 10, J: maxJ * 10, ref } as FrameElement)
      return this.model.elements.length - 1
    }
    const attachNode = (piece: number, point: Vec3): number => {
      const info = this.pieces.get(piece)!
      if (info.kind === 'rigid') return info.master
      const along = Math.min(info.L, Math.max(0, dot(sub(point, info.origin), info.dir)))
      let best = 0
      info.s.forEach((x, k) => {
        if (Math.abs(x - along) < Math.abs(info.s[best] - along)) best = k
      })
      return info.nodes[best]
    }
    this.attachNode = attachNode

    // Fixed connections: tie both parts to the joint point. If both parts already have a node
    // exactly there (e.g. a beam standing on another beam's end), the two nodes are merged.
    const ratings = new Map(design.connections.map((c) => [c.id, c.rating]))
    const close = (n: number, p: Vec3) => norm(sub(this.model.nodes[n], p)) < 1e-6
    for (const c of conns) {
      const nA = attachNode(c.pieceA, c.anchor)
      const nB = attachNode(c.pieceB, c.anchor)
      const aAt = close(nA, c.anchor), bAt = close(nB, c.anchor)
      let bSide: { element: number; node: number }[]
      if (!aAt && !bAt) {
        const anchor = this.model.nodes.push(c.anchor) - 1
        link(nA, anchor)
        bSide = [{ element: link(nB, anchor), node: anchor }]
      } else if (aAt && !bAt) {
        bSide = [{ element: link(nB, nA), node: nA }]
      } else if (!aAt && bAt) {
        bSide = [{ element: link(nA, nB), node: nB }]
      } else {
        if (nA !== nB) this.mergeNode(nB, nA)
        const infoB = this.pieces.get(c.pieceB)!
        const els = infoB.kind === 'beam' ? infoB.elements : []
        bSide = els.filter((e) => this.model.elements[e].n1 === nA || this.model.elements[e].n2 === nA).map((element) => ({ element, node: nA }))
      }
      this.connLinks.push({ id: c.id, ends: bSide, rating: ratings.get(c.id) })
    }

    // Supports
    const clamped = sim.bodies[body].isFixed()
    if (clamped) {
      for (const info of this.pieces.values()) {
        if (!sim.clampedParts.has(info.part.id)) continue
        if (info.kind === 'rigid') this.model.supports.set(info.master, FIXED6)
        else info.nodes.forEach((nd) => this.model.supports.set(nd, FIXED6))
      }
    }
    if (this.model.supports.size === 0) {
      // Inertia relief: hold the node nearest the center of mass.
      const c = sim.pieces[myPieces[0].i]
      void c
      let best = 0, bestD = Infinity
      const centroid = scale(this.model.nodes.reduce((acc, n) => add(acc, n), [0, 0, 0] as Vec3), 1 / Math.max(1, this.model.nodes.length))
      this.model.nodes.forEach((n, k) => {
        const d = norm(sub(n, centroid))
        if (d < bestD) [best, bestD] = [k, d]
      })
      this.reliefNode = best
      this.model.supports.set(best, FIXED6)
    }

    if (this.beams.length > 0) {
      try {
        this.solver = new FrameSolver(this.model)
      } catch (e) {
        this.error = e instanceof MechanismError ? e.message : String(e)
      }
    }
  }

  /** Replace node `from` by node `to` everywhere (two parts meeting at exactly the same point). */
  private mergeNode(from: number, to: number) {
    for (const e of this.model.elements) {
      if (e.n1 === from) e.n1 = to
      if (e.n2 === from) e.n2 = to
    }
    for (const b of this.beams) b.nodes = b.nodes.map((n) => (n === from ? to : n))
    for (const [k, info] of this.pieces) if (info.kind === 'rigid' && info.master === from) this.pieces.set(k, { ...info, master: to })
  }

  /** Node where a load at `point` on `piece` is applied. */
  private attachNode: (piece: number, point: Vec3) => number

  analyze(lc: AssemblyLoadCase): AssemblyResult {
    const parts: PartStress[] = []
    if (!this.solver) return { parts, connections: [], imbalance: 0 }
    const { nodes, elements } = this.model
    const F = new Float64Array(nodes.length * 6)
    let totalLoad = 0
    const addAt = (node: number, point: Vec3, force: Vec3, moment: Vec3 = [0, 0, 0]) => {
      const M = add(moment, cross(sub(point, nodes[node]), force))
      for (let k = 0; k < 3; k++) {
        F[node * 6 + k] += force[k]
        F[node * 6 + 3 + k] += M[k]
      }
      totalLoad += norm(force)
    }
    // Effective acceleration field on each bit of mass: gravity − acceleration.
    const field = (p: Vec3): Vec3 => sub(sub(lc.gravity, cross(lc.alpha, p)), cross(lc.omega, cross(lc.omega, p)))

    const elementLoads: (Vec3 | null)[] = elements.map(() => null)
    for (const info of this.pieces.values()) {
      if (info.kind === 'beam') {
        info.elements.forEach((ei) => {
          const e = elements[ei]
          const mid = scale(add(nodes[e.n1], nodes[e.n2]), 0.5)
          elementLoads[ei] = scale(field(mid), info.massPerLength)
          totalLoad += norm(elementLoads[ei]!) * norm(sub(nodes[e.n2], nodes[e.n1]))
        })
      } else {
        // Rigid part: weight/inertia force at its center, plus its rotational inertia moment.
        const I = (v: Vec3): Vec3 => {
          const local = rotate([-info.rot[0], -info.rot[1], -info.rot[2], info.rot[3]], v)
          return rotate(info.rot, [info.inertia[0] * local[0], info.inertia[1] * local[1], info.inertia[2] * local[2]])
        }
        const moment = scale(add(I(lc.alpha), cross(lc.omega, I(lc.omega))), -1)
        addAt(info.master, info.com, scale(field(info.com), info.mass), moment)
      }
    }
    for (const pl of lc.pointLoads) {
      if (pl.piece === undefined || !this.pieces.has(pl.piece)) continue
      addAt(this.attachNode(pl.piece, pl.point), pl.point, pl.force, pl.moment)
    }

    const r = this.solver.solve(F, elementLoads)

    for (const beam of this.beams) {
      const { section: S, material: mat } = beam
      const brittle = !!mat.tensileStrength && mat.tensileStrength < 0.5 * mat.yieldStrength
      const stationUtil = new Array(beam.nodes.length).fill(0)
      const stationStress = new Array(beam.nodes.length).fill(0)
      let worst = 0, worstMode: FailureMode = 'yield', worstVm = 0, minN = 0, maxAbsN = 0
      beam.elements.forEach((ei, k) => {
        const e = elements[ei]
        const ax = this.solver!.axes[ei]
        const w = elementLoads[ei] ?? [0, 0, 0]
        const wl: Vec3 = [ax.R[0] * w[0] + ax.R[1] * w[1] + ax.R[2] * w[2], ax.R[3] * w[0] + ax.R[4] * w[1] + ax.R[5] * w[2], ax.R[6] * w[0] + ax.R[7] * w[1] + ax.R[8] * w[2]]
        for (const [x, station] of [[0, k], [ax.L, k + 1]] as const) {
          const f = sectionForcesAt(r.endForces, ei * 12, x, wl)
          const axial = f.N / S.A
          const bending = S.round ? (Math.hypot(f.My, f.Mz) * S.ch) / S.Ih : (Math.abs(f.My) * S.ch) / S.Ih + (Math.abs(f.Mz) * S.cw) / S.Iw
          const tau = Math.abs(f.T) * S.torsionFactor + Math.hypot(S.kw * f.Vy, S.kh * f.Vz) / S.A
          const vm = Math.sqrt((Math.abs(axial) + bending) ** 2 + 3 * tau * tau)
          let util: number, mode: FailureMode
          if (brittle) {
            const ut = Math.max(axial + bending, 0) / mat.tensileStrength!
            const uc = Math.max(-(axial - bending), 0) / (mat.compressiveStrength ?? mat.yieldStrength)
            ;[util, mode] = ut >= uc ? [ut, 'tension'] : [uc, 'compression']
          } else {
            ;[util, mode] = [vm / mat.yieldStrength, 'yield']
          }
          stationUtil[station] = Math.max(stationUtil[station], util)
          stationStress[station] = Math.max(stationStress[station], vm)
          if (util > worst) [worst, worstMode] = [util, mode]
          worstVm = Math.max(worstVm, vm)
          minN = Math.min(minN, f.N)
          if (Math.abs(f.N) > Math.abs(maxAbsN)) maxAbsN = f.N
        }
        void e
      })
      // Euler buckling of the whole member (pinned–pinned, K = 1).
      if (minN < 0) {
        const Pcr = (Math.PI ** 2 * mat.youngsModulus * Math.min(S.Ih, S.Iw)) / beam.L ** 2
        const ub = -minN / Pcr
        if (ub > worst) [worst, worstMode] = [ub, 'buckling']
      }
      parts.push({ partId: beam.part.id, utilization: worst, mode: worstMode, vonMises: worstVm, stations: stationUtil, stationStress, axial: maxAbsN, trust: 'validated' })
    }

    const connections = this.connLinks.map((c) => {
      // Force passing through the joint = sum of the B-side element end forces there (world axes).
      const fsum: Vec3 = [0, 0, 0], msum: Vec3 = [0, 0, 0]
      for (const { element, node } of c.ends) {
        const R = this.solver!.axes[element].R
        const o = element * 12 + (elements[element].n2 === node ? 6 : 0)
        const g = (k: number): Vec3 => [R[0] * r.endForces[o + k] + R[3] * r.endForces[o + k + 1] + R[6] * r.endForces[o + k + 2], R[1] * r.endForces[o + k] + R[4] * r.endForces[o + k + 1] + R[7] * r.endForces[o + k + 2], R[2] * r.endForces[o + k] + R[5] * r.endForces[o + k + 1] + R[8] * r.endForces[o + k + 2]]
        const f = g(0), m = g(3)
        for (let k = 0; k < 3; k++) {
          fsum[k] += f[k]
          msum[k] += m[k]
        }
      }
      const force = norm(fsum)
      const moment = norm(msum)
      const utilization = c.rating ? Math.max(force / c.rating.force, c.rating.moment ? moment / c.rating.moment : 0) : NaN
      return { connectionId: c.id, force, moment, utilization }
    })

    let imbalance = 0
    const scaleLoad = Math.max(totalLoad, lc.referenceLoad ?? 0)
    if (this.reliefNode >= 0 && scaleLoad > 0) {
      const o = this.reliefNode * 6
      imbalance = Math.hypot(r.reactions[o], r.reactions[o + 1], r.reactions[o + 2]) / scaleLoad
    }
    return { parts, connections, imbalance }
  }
}
