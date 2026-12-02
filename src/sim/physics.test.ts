/*
  Physics validation: each test builds a small design, runs it, and
  compares against the textbook answer. These are the numbers behind the
  "estimate (validated)" label on motion results.
*/
import { describe, expect, it } from 'vitest'
import { createPart, newDesign, newId, type Design, type Part } from '../core/design'
import { partInertia } from '../core/inertia'
import type { Quat, Vec3 } from '../core/math'
import { quatMultiply } from '../core/math'
import { Simulation } from './Simulation'

const g = 9.80665
const deg = (d: number) => (d * Math.PI) / 180
const relErr = (a: number, b: number) => Math.abs(a - b) / Math.abs(b)

function setup(configure: (d: Design) => void) {
  const d = newDesign()
  configure(d)
  return d
}
const add = (d: Design, p: Part) => (d.parts.push(p), p)
const join = (d: Design, a: Part, b: Part, anchor: Vec3, type: 'fixed' | 'hinge' | 'slider' = 'fixed', axis: Vec3 = [0, 1, 0]) =>
  d.connections.push({ id: newId(), type, a: a.id, b: b.id, anchor, axis })

/** Times at which a sampled signal crosses `level` going upward (linear interpolation). */
function upCrossings(ts: number[], ys: number[], level: number) {
  const out: number[] = []
  for (let i = 1; i < ys.length; i++) {
    if (ys[i - 1] < level && ys[i] >= level) out.push(ts[i - 1] + ((level - ys[i - 1]) / (ys[i] - ys[i - 1])) * (ts[i] - ts[i - 1]))
  }
  return out
}
const meanPeriod = (c: number[]) => (c[c.length - 1] - c[0]) / (c.length - 1)

describe('physics validation vs. textbook answers', () => {
  it('free fall: h = ½gt² (within 0.5%)', async () => {
    let block!: Part
    const d = setup((d) => {
      block = add(d, createPart(d, 'block', { position: [0, 10, 0] }))
      d.tests[0].ground = false
    })
    const sim = await Simulation.create(d, d.tests[0])
    sim.runUntil(1)
    const fell = 10 - sim.piecePose(sim.pieceIndex(block.id)).position[1]
    expect(relErr(fell, 0.5 * g * 1)).toBeLessThan(0.005)
    sim.dispose()
  })

  it('pendulum: T = 2π√(I/(m·g·d)) (within 1%)', async () => {
    let bar!: Part
    const L = 0.5
    const d = setup((d) => {
      const pivot = add(d, createPart(d, 'block', { position: [0, 1, 0], params: { length: 0.02, height: 0.02, width: 0.02 } }))
      // Bar hanging down from the pivot (rotated 180° about X), swung out by 5°.
      const hangDown: Quat = [1, 0, 0, 0]
      const tilt: Quat = [0, 0, Math.sin(deg(5) / 2), Math.cos(deg(5) / 2)]
      bar = add(d, createPart(d, 'beam', { position: [0, 1, 0], rotation: quatMultiply(tilt, hangDown), params: { section: 'solid-round', diameter: 0.01, length: L } }))
      join(d, pivot, bar, [0, 1, 0], 'hinge', [0, 0, 1])
      d.tests[0].ground = false
      d.tests[0].clamps = [pivot.id]
    })
    const sim = await Simulation.create(d, d.tests[0])
    const ts: number[] = [], xs: number[] = []
    const pi = sim.pieceIndex(bar.id)
    while (sim.t < 4) {
      sim.step()
      const { rotation } = sim.piecePose(pi)
      // x of the bar's tip direction ~ swing angle
      const [qx, qy, qz, qw] = rotation
      const tipX = 2 * (qx * qy - qz * qw) // x-component of the bar's local +Y axis
      ts.push(sim.t)
      xs.push(tipX)
    }
    const { mass, inertia } = partInertia(bar)
    const Ipivot = inertia[0] + mass * (L / 2) ** 2
    const amplitudeCorrection = 1 + deg(5) ** 2 / 16
    const expected = 2 * Math.PI * Math.sqrt(Ipivot / (mass * g * (L / 2))) * amplitudeCorrection
    const measured = meanPeriod(upCrossings(ts, xs, 0))
    expect(relErr(measured, expected)).toBeLessThan(0.01)
    sim.dispose()
  })

  it('mass on a spring: T = 2π√(m/k) (within 1%)', async () => {
    let mass!: Part
    let spring!: Part
    const d = setup((d) => {
      const base = add(d, createPart(d, 'block', { params: { length: 0.05, height: 0.05, width: 0.05 } }))
      spring = add(d, createPart(d, 'spring', { position: [0, 0.05, 0], params: { stiffness: 2000, damping: 0, mass: 0.05 } }))
      mass = add(d, createPart(d, 'block', { position: [0, 0.15, 0], materialId: 'steel-a36', params: { length: 0.05, height: 0.05, width: 0.05 } }))
      join(d, base, spring, [0, 0.05, 0])
      join(d, spring, mass, [0, 0.15, 0])
      d.tests[0].ground = false
      d.tests[0].clamps = [base.id]
    })
    const sim = await Simulation.create(d, d.tests[0])
    const ts: number[] = [], ys: number[] = []
    const pi = sim.pieceIndex(mass.id)
    while (sim.t < 1.5) {
      sim.step()
      ts.push(sim.t)
      ys.push(sim.piecePose(pi).position[1])
    }
    const m = partInertia(mass).mass + 0.05 / 2 // block + the spring's moving end
    const mid = (Math.max(...ys) + Math.min(...ys)) / 2
    const measured = meanPeriod(upCrossings(ts, ys, mid))
    expect(relErr(measured, 2 * Math.PI * Math.sqrt(m / 2000))).toBeLessThan(0.01)
    expect(spring).toBeTruthy()
    sim.dispose()
  })

  it('motor: spins up to its no-load speed with time constant τ = I·ω₀/T_stall', async () => {
    let motor!: Part
    let wheel!: Part
    const d = setup((d) => {
      motor = add(d, createPart(d, 'motor'))
      // Aluminum wheel, 200 mm: spin-up time constant ≈ 0.15 s, well resolved at 1 kHz.
      wheel = add(d, createPart(d, 'wheel', { position: [0, 0.06, 0], materialId: 'al-6061-t6', params: { diameter: 0.2, width: 0.02 } }))
      join(d, motor, wheel, [0, 0.06, 0])
      d.tests[0].ground = false
      d.tests[0].gravity = [0, 0, 0]
      d.tests[0].clamps = [motor.id]
    })
    const sim = await Simulation.create(d, d.tests[0])
    sim.setCommand(motor.id, 1)
    const act = sim.actuators[0]
    const w0 = Number(motor.params.noLoadSpeed)
    const I = partInertia(wheel).inertia[1] + sim.pieces.find((p) => p.partId === motor.id && p.role === 'moving')!.inertia[1]
    const tau = (I * w0) / Number(motor.params.stallTorque)
    sim.runUntil(tau)
    expect(relErr(act.speed, w0 * (1 - Math.exp(-1)))).toBeLessThan(0.02)
    sim.runUntil(20 * tau)
    expect(relErr(act.speed, w0)).toBeLessThan(0.01)
    sim.dispose()
  })

  it('piston: extends at its rated speed and stops at full stroke', async () => {
    let piston!: Part
    const d = setup((d) => {
      piston = add(d, createPart(d, 'piston'))
      const load = add(d, createPart(d, 'block', { position: [0, 0.2, 0], params: { length: 0.04, height: 0.04, width: 0.04 } }))
      join(d, piston, load, [0, 0.2, 0])
      d.tests[0].ground = false
      d.tests[0].gravity = [0, 0, 0]
      d.tests[0].clamps = [piston.id]
    })
    const sim = await Simulation.create(d, d.tests[0])
    sim.setCommand(piston.id, 1)
    sim.runUntil(1)
    expect(relErr(sim.actuators[0].position, 0.05)).toBeLessThan(0.02) // 50 mm/s × 1 s
    sim.runUntil(3)
    expect(relErr(sim.actuators[0].position, 0.1)).toBeLessThan(0.01) // full 100 mm stroke
    sim.dispose()
  })

  it('friction: a block on a slope slides only when tan θ > μ', async () => {
    const run = async (slope: number) => {
      let block!: Part
      const d = setup((d) => {
        block = add(d, createPart(d, 'block', { params: { length: 0.1, height: 0.05, width: 0.1 } }))
        // Tilt gravity instead of the ground: same physics.
        d.tests[0].gravity = [g * Math.sin(deg(slope)), -g * Math.cos(deg(slope)), 0]
        d.tests[0].friction = 0.5
        d.tests[0].restitution = 0
      })
      const sim = await Simulation.create(d, d.tests[0])
      sim.runUntil(1)
      const x = sim.piecePose(sim.pieceIndex(block.id)).position[0]
      sim.dispose()
      return x
    }
    expect(Math.abs(await run(20))).toBeLessThan(0.001) // tan 20° = 0.36 < 0.5: stays put
    const slid = await run(35) // tan 35° = 0.70 > 0.5: slides with a = g(sin θ − μ cos θ)
    const expected = 0.5 * g * (Math.sin(deg(35)) - 0.5 * Math.cos(deg(35)))
    expect(relErr(slid, expected)).toBeLessThan(0.05)
  })
})

describe('recorded forces (input to the structural analysis)', () => {
  it('contact forces under a resting block add up to its weight', async () => {
    let block!: Part
    const d = setup((d) => {
      block = add(d, createPart(d, 'block', { materialId: 'steel-a36', params: { length: 0.1, height: 0.1, width: 0.1 } }))
    })
    const sim = await Simulation.create(d, d.tests[0])
    sim.runUntil(1)
    const frame = sim.frames[sim.frames.length - 1]
    let up = 0
    for (const c of frame.forces!.contacts) {
      // Force on the block: +normal·F if the block is body 2, −normal·F if body 1.
      const sign = c.b2 === 0 ? 1 : c.b1 === 0 ? -1 : 0
      up += sign * c.normal[1] * c.force
    }
    expect(relErr(up, partInertia(block).mass * g)).toBeLessThan(0.01)
    sim.dispose()
  })
})
