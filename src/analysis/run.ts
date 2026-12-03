/*
  Structural analysis of a whole test run.

  For every recorded frame (60 per second of test):
    1. Find joint and contact forces so every body balances (equilibrium.ts).
    2. For each rigid assembly that contains beams, gather everything acting
       on it — gravity, inertia, loads, motor/piston/spring forces, joint
       reactions, contacts — in the assembly's own axes, and run the frame
       solver (frameAnalyzer.ts).
    3. Keep each part's peak, and record the FIRST time each part reaches its
       limit as a failure event, with the loads acting at that moment.

  This runs while the test plays, a few frames at a time, so the screen stays smooth.
*/
import type { Design } from '../core/design'
import type { TestCase } from '../core/testSetup'
import { getMaterial } from '../core/materials'
import { formatQuantity } from '../core/units'
import { MOTION_STRIDE, type Simulation } from '../sim/Simulation'
import type { ConnectionForce, FailureMode, PartStress, PointLoad } from '../solver/types'
import { solveEquilibrium } from './equilibrium'
import { FrameAssembly } from './frameAnalyzer'
import { add, cross, norm, rotate, scale, sub, type Quat, type Vec3 } from './vec'

export interface FrameAnalysis {
  t: number
  parts: Map<string, PartStress>
  connections: ConnectionForce[]
  /** Peak joint reaction forces (N) and moments (N·m), same order as sim.joints. */
  joints: { force: number; moment: number }[]
  /** Leftover imbalance of the worst assembly (fraction of its total load). */
  imbalance: number
  residual: number
  maxUtilization: number
}

export interface FailureEvent {
  t: number
  frame: number
  partId: string
  name: string
  mode: FailureMode
  utilization: number
  reasons: string[]
}

export interface PeakEntry {
  partId: string
  name: string
  material: string
  utilization: number
  mode: FailureMode
  vonMises: number
  axial: number
  t: number
  frame: number
}

export interface Peak {
  name: string
  quantity?: 'force' | 'torque'
  value: number
  value2?: number
  t: number
  frame: number
  utilization?: number
}

export class AnalysisRun {
  readonly results: (FrameAnalysis | undefined)[] = []
  readonly events: FailureEvent[] = []
  readonly peaks = new Map<string, PeakEntry>()
  readonly connectionPeaks = new Map<string, Peak>()
  readonly jointPeaks: Peak[] = []
  readonly actuatorPeaks: Peak[] = []
  readonly assemblies = new Map<number, FrameAssembly>()
  readonly errors: string[] = []
  maxImbalance = 0
  maxResidual = 0
  analyzedUpTo = 0
  private readonly failed = new Set<string>()
  private readonly sim: Simulation
  private readonly design: Design
  private readonly test: TestCase
  private readonly partNames: Map<string, string>

  constructor(sim: Simulation, design: Design, test: TestCase) {
    this.sim = sim
    this.design = design
    this.test = test
    this.partNames = new Map(design.parts.map((p) => [p.id, p.name]))
    const bodies = new Set(sim.pieces.map((p) => p.body))
    for (const b of bodies) {
      const asm = new FrameAssembly(sim, design, b)
      if (asm.error) this.errors.push(asm.error)
      if (asm.beams.length > 0) this.assemblies.set(b, asm)
    }
    for (const j of sim.joints) this.jointPeaks.push({ name: j.name, value: 0, value2: 0, t: 0, frame: 0 })
    for (const a of sim.actuators) this.actuatorPeaks.push({ name: a.name, quantity: a.kind === 'motor' || a.kind === 'servo' ? 'torque' : 'force', value: 0, t: 0, frame: 0, utilization: NaN })
    const connNames = new Map(design.connections.map((c) => [c.id, `${this.partNames.get(c.a)} ↔ ${this.partNames.get(c.b)}`]))
    for (const c of sim.internalConnections) this.connectionPeaks.set(c.id, { name: connNames.get(c.id) ?? c.name, value: 0, value2: 0, t: 0, frame: 0, utilization: NaN })
  }

  /** Analyze frames that have been recorded but not analyzed yet, for at most `budgetMs`. */
  processPending(budgetMs: number) {
    const t0 = performance.now()
    while (this.analyzedUpTo < this.sim.frames.length && performance.now() - t0 < budgetMs) {
      this.analyzeFrame(this.analyzedUpTo)
      this.analyzedUpTo++
    }
  }

  /** The most recent analysis at or before a frame. */
  at(frame: number): FrameAnalysis | undefined {
    for (let i = Math.min(frame, this.results.length - 1); i >= 0; i--) if (this.results[i]) return this.results[i]
    return undefined
  }

  analyzeFrame(i: number) {
    const sim = this.sim
    const frame = sim.frames[i]
    if (!frame?.forces) return
    const eq = solveEquilibrium(sim, frame, this.test.gravity)
    this.maxResidual = Math.max(this.maxResidual, eq.residual)
    const rec = frame.forces
    const pieceName = (p: number) => (p >= 0 ? sim.pieces[p].name : 'drop weight')

    const parts = new Map<string, PartStress>()
    const connections: ConnectionForce[] = []
    let imbalance = 0

    for (const [b, asm] of this.assemblies) {
      const P = frame.poses
      const T: Vec3 = [P[b * 7], P[b * 7 + 1], P[b * 7 + 2]]
      const q: Quat = [P[b * 7 + 3], P[b * 7 + 4], P[b * 7 + 5], P[b * 7 + 6]]
      const qi: Quat = [-q[0], -q[1], -q[2], q[3]]
      const vec = (v: Vec3) => rotate(qi, v)
      const pt = (p: Vec3) => rotate(qi, sub(p, T))
      const o = b * MOTION_STRIDE
      const m = rec.motion
      const com = pt([m[o], m[o + 1], m[o + 2]])
      const aCom = vec([m[o + 3], m[o + 4], m[o + 5]])
      const alpha = vec([m[o + 6], m[o + 7], m[o + 8]])
      const omega = vec([m[o + 9], m[o + 10], m[o + 11]])
      const r0 = scale(com, -1)
      const aOrigin = add(add(aCom, cross(alpha, r0)), cross(omega, cross(omega, r0)))

      const loads: PointLoad[] = []
      for (const w of rec.wrenches) {
        if (w.body !== b) continue
        loads.push({ partId: sim.pieces[w.piece]?.partId ?? '', piece: w.piece, point: pt(w.point), force: vec(w.force), moment: vec(w.torque), source: w.source })
      }
      sim.joints.forEach((j, ji) => {
        const r = eq.joints[ji]
        if (j.b2 === b) loads.push({ partId: sim.pieces[j.p2].partId, piece: j.p2, point: pt(r.point), force: vec(r.force), moment: vec(r.moment), source: `Reaction at ${j.name}` })
        if (j.b1 === b) loads.push({ partId: sim.pieces[j.p1].partId, piece: j.p1, point: pt(r.point), force: vec(scale(r.force, -1)), moment: vec(scale(r.moment, -1)), source: `Reaction at ${j.name}` })
      })
      for (const c of eq.contacts) {
        if (c.b2 === b && c.piece2 >= 0) loads.push({ partId: sim.pieces[c.piece2].partId, piece: c.piece2, point: pt(c.point), force: vec(c.force), source: `Contact with ${c.b1 < 0 ? 'the ground' : pieceName(c.piece1)}` })
        if (c.b1 === b && c.piece1 >= 0) loads.push({ partId: sim.pieces[c.piece1].partId, piece: c.piece1, point: pt(c.point), force: vec(scale(c.force, -1)), source: `Contact with ${c.b2 < 0 ? 'the ground' : pieceName(c.piece2)}` })
      }

      const gravityField = sub(vec(this.test.gravity), aOrigin)
      const weight = (m[o + 18] || asm.beams.reduce((s, bm) => s + bm.massPerLength * bm.L, 0)) * Math.max(norm(this.test.gravity), 1)
      const result = asm.analyze({ gravity: gravityField, omega, alpha, pointLoads: loads, referenceLoad: weight })
      imbalance = Math.max(imbalance, result.imbalance)
      connections.push(...result.connections)

      for (const ps of result.parts) {
        parts.set(ps.partId, ps)
        const peak = this.peaks.get(ps.partId)
        if (!peak || ps.utilization > peak.utilization) {
          const part = this.design.parts.find((p) => p.id === ps.partId)!
          this.peaks.set(ps.partId, {
            partId: ps.partId, name: this.partNames.get(ps.partId) ?? '?', material: part.materialId ? getMaterial(part.materialId).name : '—',
            utilization: ps.utilization, mode: ps.mode, vonMises: ps.vonMises, axial: ps.axial, t: frame.t, frame: i,
          })
        }
        if (ps.utilization >= 1 && !this.failed.has(ps.partId)) {
          this.failed.add(ps.partId)
          // Why: the biggest loads on this assembly at that moment.
          const mass = sim.bodies[b].isFixed() ? asm.beams.reduce((s, bm) => s + bm.massPerLength * bm.L, 0) : m[o + 18]
          const listed = loads
            .map((l) => ({ text: l.source, mag: norm(l.force), torque: norm(l.moment ?? [0, 0, 0]) }))
            .filter((l) => l.mag > 1e-6 || l.torque > 1e-6)
          const merged = new Map<string, { mag: number; torque: number }>()
          for (const l of listed) {
            const e = merged.get(l.text) ?? { mag: 0, torque: 0 }
            merged.set(l.text, { mag: e.mag + l.mag, torque: e.torque + l.torque })
          }
          const reasons = [...merged.entries()]
            .sort((a, c) => c[1].mag - a[1].mag)
            .slice(0, 4)
            .map(([text, v]) => `${text}: ${v.mag > 1e-6 ? formatQuantity(v.mag, 'force') : formatQuantity(v.torque, 'torque')}`)
          reasons.push(`Own weight and inertia: ${formatQuantity(mass * norm(gravityField), 'force')}`)
          this.events.push({ t: frame.t, frame: i, partId: ps.partId, name: this.partNames.get(ps.partId) ?? '?', mode: ps.mode, utilization: ps.utilization, reasons })
        }
      }
    }

    // Connections, joints and actuators.
    for (const c of connections) {
      const peak = this.connectionPeaks.get(c.connectionId)
      if (peak && c.force > peak.value) Object.assign(peak, { value: c.force, value2: c.moment, t: frame.t, frame: i, utilization: c.utilization })
      if (c.utilization >= 1 && !this.failed.has(c.connectionId)) {
        this.failed.add(c.connectionId)
        this.events.push({ t: frame.t, frame: i, partId: c.connectionId, name: peak?.name ?? 'Connection', mode: 'connection', utilization: c.utilization, reasons: [`Force ${formatQuantity(c.force, 'force')}, moment ${formatQuantity(c.moment, 'torque')} exceed the connection's rating.`] })
      }
    }
    const joints = eq.joints.map((r, ji) => {
      const force = norm(r.force), moment = norm(r.moment)
      const peak = this.jointPeaks[ji]
      if (force > peak.value) Object.assign(peak, { value: force, value2: moment, t: frame.t, frame: i })
      return { force, moment }
    })
    sim.actuators.forEach((a, ai) => {
      const effort = Math.abs(frame.actuators[ai * 3 + 2])
      const rating = a.kind === 'motor' || a.kind === 'servo' ? Number(a.part.params.stallTorque) : a.kind === 'piston' ? Number(a.part.params.maxForce) : NaN
      const peak = this.actuatorPeaks[ai]
      if (effort > peak.value) Object.assign(peak, { value: effort, t: frame.t, frame: i, utilization: rating > 0 ? effort / rating : NaN })
    })

    this.maxImbalance = Math.max(this.maxImbalance, imbalance)
    let maxUtilization = 0
    for (const p of parts.values()) maxUtilization = Math.max(maxUtilization, p.utilization)
    this.results[i] = { t: frame.t, parts, connections, joints, imbalance, residual: eq.residual, maxUtilization }
  }

  /** Lowest safety factor over the run (1 / peak utilization), and where. */
  governing(): PeakEntry | null {
    let worst: PeakEntry | null = null
    for (const p of this.peaks.values()) if (!worst || p.utilization > worst.utilization) worst = p
    return worst
  }
}
