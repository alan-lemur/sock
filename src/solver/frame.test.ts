/*
  Frame solver validation against textbook answers
  (e.g. Hibbeler, Structural Analysis; Gere & Goodno, Mechanics of Materials;
  Roark's Formulas). Each test builds a small structure, solves it, and
  compares with the closed-form result.
*/
import { describe, expect, it } from 'vitest'
import type { Vec3 } from '../core/math'
import { FrameSolver, MechanismError, sectionForcesAt, type FrameElement, type FrameModel } from './frame'

const E = 200e9
const G = E / (2 * (1 + 0.3))
const sec = { A: 1e-3, Iy: 2e-6, Iz: 1e-6, J: 3e-6 }
const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b)
type Supports = [boolean, boolean, boolean, boolean, boolean, boolean]
const FIXED: Supports = [true, true, true, true, true, true]

/** A straight member from a to b split into `parts` elements. Returns node indices. */
function line(m: FrameModel, a: Vec3, b: Vec3, parts: number, props = sec, ref: Vec3 = [0, 1, 0]): number[] {
  const ids: number[] = []
  for (let i = 0; i <= parts; i++) {
    const t = i / parts
    ids.push(m.nodes.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]) - 1)
  }
  for (let i = 0; i < parts; i++) m.elements.push({ n1: ids[i], n2: ids[i + 1], E, G, ...props, ref })
  return ids
}
const model = (): FrameModel => ({ nodes: [], elements: [], supports: new Map() })
const loads = (m: FrameModel, entries: [number, number, number][]) => {
  const F = new Float64Array(m.nodes.length * 6)
  for (const [node, dof, v] of entries) F[node * 6 + dof] += v
  return F
}

describe('frame solver vs. textbook answers', () => {
  it('cantilever, tip load: δ = PL³/3EI, θ = PL²/2EI, M_root = PL', () => {
    const m = model()
    const L = 2, P = -1000
    const ids = line(m, [0, 0, 0], [L, 0, 0], 4)
    m.supports.set(ids[0], FIXED)
    const r = new FrameSolver(m).solve(loads(m, [[ids[4], 1, P]]))
    expect(rel(r.displacements[ids[4] * 6 + 1], (P * L ** 3) / (3 * E * sec.Iz))).toBeLessThan(1e-9)
    expect(rel(r.displacements[ids[4] * 6 + 5], (P * L ** 2) / (2 * E * sec.Iz))).toBeLessThan(1e-9)
    expect(rel(r.reactions[ids[0] * 6 + 5], -P * L)).toBeLessThan(1e-9)
    // Same beam loaded sideways uses the other bending stiffness.
    const r2 = new FrameSolver(m).solve(loads(m, [[ids[4], 2, P]]))
    expect(rel(r2.displacements[ids[4] * 6 + 2], (P * L ** 3) / (3 * E * sec.Iy))).toBeLessThan(1e-9)
  })

  it('simply supported, center load: δ = PL³/48EI, M_max = PL/4', () => {
    const m = model()
    const L = 3, P = -2000
    const ids = line(m, [0, 0, 0], [L, 0, 0], 4)
    m.supports.set(ids[0], [true, true, true, true, false, false])
    m.supports.set(ids[4], [false, true, true, false, false, false])
    const s = new FrameSolver(m)
    const r = s.solve(loads(m, [[ids[2], 1, P]]))
    expect(rel(r.displacements[ids[2] * 6 + 1], (P * L ** 3) / (48 * E * sec.Iz))).toBeLessThan(1e-9)
    // Element 1 ends at midspan.
    const mid = sectionForcesAt(r.endForces, 1 * 12, s.axes[1].L)
    expect(rel(Math.abs(mid.Mz), Math.abs(P * L) / 4)).toBeLessThan(1e-9)
  })

  it('simply supported, uniform load: δ = 5wL⁴/384EI', () => {
    const m = model()
    const L = 4, w = -500
    const ids = line(m, [0, 0, 0], [L, 0, 0], 4)
    m.supports.set(ids[0], [true, true, true, true, false, false])
    m.supports.set(ids[4], [false, true, true, false, false, false])
    const r = new FrameSolver(m).solve(new Float64Array(m.nodes.length * 6), m.elements.map(() => [0, w, 0]))
    expect(rel(r.displacements[ids[2] * 6 + 1], (5 * w * L ** 4) / (384 * E * sec.Iz))).toBeLessThan(1e-9)
  })

  it('propped cantilever (statically indeterminate): R_B = 5P/16, M_A = 3PL/16', () => {
    const m = model()
    const L = 2, P = -1000
    const ids = line(m, [0, 0, 0], [L, 0, 0], 2)
    m.supports.set(ids[0], FIXED)
    m.supports.set(ids[2], [false, true, true, false, false, false])
    const r = new FrameSolver(m).solve(loads(m, [[ids[1], 1, P]]))
    expect(rel(r.reactions[ids[2] * 6 + 1], (-5 * P) / 16)).toBeLessThan(1e-9)
    expect(rel(Math.abs(r.reactions[ids[0] * 6 + 5]), Math.abs((3 * P * L) / 16))).toBeLessThan(1e-9)
  })

  it('axial bar δ = PL/EA and twisted shaft φ = TL/GJ', () => {
    const m = model()
    const L = 1.5
    const ids = line(m, [0, 0, 0], [0, L, 0], 3, sec, [1, 0, 0])
    m.supports.set(ids[0], FIXED)
    const r = new FrameSolver(m).solve(loads(m, [[ids[3], 1, 5000], [ids[3], 4, 200]]))
    expect(rel(r.displacements[ids[3] * 6 + 1], (5000 * L) / (E * sec.A))).toBeLessThan(1e-9)
    expect(rel(r.displacements[ids[3] * 6 + 4], (200 * L) / (G * sec.J))).toBeLessThan(1e-9)
  })

  it('3D L-bracket (bending + torsion): δ = P(a³+b³)/3EI + P·a·b²/GJ', () => {
    const m = model()
    const a = 1, b = 0.5, P = -300
    const props = { A: 1e-3, Iy: 1.5e-6, Iz: 1.5e-6, J: 2e-6 }
    const arm1 = line(m, [0, 0, 0], [a, 0, 0], 3, props)
    const arm2Nodes = [arm1[3]]
    for (let i = 1; i <= 2; i++) arm2Nodes.push(m.nodes.push([a, 0, (b * i) / 2]) - 1)
    for (let i = 0; i < 2; i++) m.elements.push({ n1: arm2Nodes[i], n2: arm2Nodes[i + 1], E, G, ...props, ref: [0, 1, 0] })
    m.supports.set(arm1[0], FIXED)
    const tip = arm2Nodes[2]
    const r = new FrameSolver(m).solve(loads(m, [[tip, 1, P]]))
    const I = props.Iy
    const expected = (P * (a ** 3 + b ** 3)) / (3 * E * I) + (P * a * b * b) / (G * props.J)
    expect(rel(r.displacements[tip * 6 + 1], expected)).toBeLessThan(1e-9)
  })

  it('triangular truss (method of joints): AC = BC = −P/(2 sin θ), AB = P/(2 tan θ)', () => {
    const m: FrameModel = { nodes: [[0, 0, 0], [4, 0, 0], [2, 3, 0]], elements: [], supports: new Map() }
    const bar = (n1: number, n2: number): FrameElement => ({ n1, n2, E, G, ...sec, ref: [0, 0, 1], truss: true })
    m.elements.push(bar(0, 1), bar(0, 2), bar(1, 2))
    m.supports.set(0, [true, true, true, false, false, false])
    m.supports.set(1, [false, true, true, false, false, false])
    m.supports.set(2, [false, false, true, false, false, false])
    const P = 1000
    const r = new FrameSolver(m).solve(loads(m, [[2, 1, -P]]))
    const theta = Math.atan2(3, 2)
    const axial = (ei: number) => r.endForces[ei * 12 + 6] // force at end 2 along local x: tension +
    expect(rel(axial(0), P / (2 * Math.tan(theta)))).toBeLessThan(1e-9)
    expect(rel(axial(1), -P / (2 * Math.sin(theta)))).toBeLessThan(1e-9)
    expect(rel(axial(2), -P / (2 * Math.sin(theta)))).toBeLessThan(1e-9)
  })

  it('reports a structure that is free to move (a mechanism)', () => {
    const m = model()
    line(m, [0, 0, 0], [1, 0, 0], 2)
    expect(() => new FrameSolver(m)).toThrow(MechanismError)
  })
})
