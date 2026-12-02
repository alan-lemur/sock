/*
  End-to-end checks of the structural analysis of a test run:
  physics → equilibrium → frame solver → stress.
  A beam sticking out sideways from a clamped block is a cantilever, so the
  root bending stress has a hand-calculated answer: σ = M·c / I.
*/
import { describe, expect, it } from 'vitest'
import { createPart, newDesign, newId, type Design, type Part } from '../core/design'
import { getMaterial } from '../core/materials'
import { sectionProperties } from '../core/sections'
import { newTestCase } from '../core/testSetup'
import { Simulation } from '../sim/Simulation'
import { AnalysisRun } from './run'

const g = 9.80665
const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b)
const s45 = Math.SQRT1_2

/** A 1 m steel tube cantilevered sideways (+X) from a block. */
function cantilever(opts: { clamp: boolean; tipLoad?: number; ground?: boolean }) {
  const d: Design = newDesign()
  d.tests = [newTestCase()]
  const test = d.tests[0]
  const block = createPart(d, 'block', { position: [0, 0, 0], params: { length: 0.1, height: 0.1, width: 0.1 } })
  d.parts.push(block)
  // Rotate the beam −90° about Z so its +Y (length) points along +X.
  const beam = createPart(d, 'beam', { position: [0.05, 0.05, 0], rotation: [0, 0, -s45, s45], params: { length: 1 } }) as Part
  d.parts.push(beam)
  d.connections.push({ id: newId(), type: 'fixed', a: block.id, b: beam.id, anchor: [0.05, 0.05, 0], axis: [1, 0, 0] })
  test.ground = opts.ground ?? false
  test.clamps = opts.clamp ? [block.id] : []
  if (opts.tipLoad) {
    test.loads.push({ id: newId(), partId: beam.id, point: [0, 1, 0], kind: 'force', vector: [0, 0, 0], space: 'world', profile: 'constant', start: 0, rampTime: 0 })
    test.loads[0].vector = [0, -opts.tipLoad, 0]
  }
  return { d, test, beam }
}

async function analyze(d: Design, test: ReturnType<typeof newTestCase>, until: number) {
  const sim = await Simulation.create(d, test)
  sim.runUntil(until)
  const run = new AnalysisRun(sim, d, test)
  run.processPending(1e9)
  return { sim, run }
}

describe('structural analysis of a test run', () => {
  it('clamped cantilever under its own weight: σ_root = (wL²/2)·c/I', async () => {
    const { d, test, beam } = cantilever({ clamp: true })
    const { sim, run } = await analyze(d, test, 0.2)
    const last = run.at(sim.frames.length - 1)!
    const ps = last.parts.get(beam.id)!
    const S = sectionProperties(beam.params)
    const w = S.A * 7850 * g // N/m (mass uses the handbook area; within 0.1% of S.A)
    const sigma = ((w * 1 * 1) / 2) * S.ch / S.Ih
    expect(rel(ps.stationStress[0], sigma)).toBeLessThan(0.01)
    expect(rel(ps.utilization, sigma / getMaterial('steel-a36').yieldStrength)).toBeLessThan(0.01)
    sim.dispose()
  })

  it('adding a 200 N tip load: σ_root = (PL + wL²/2)·c/I', async () => {
    const { d, test, beam } = cantilever({ clamp: true, tipLoad: 200 })
    const { sim, run } = await analyze(d, test, 0.2)
    const ps = run.at(sim.frames.length - 1)!.parts.get(beam.id)!
    const S = sectionProperties(beam.params)
    const w = S.A * 7850 * g
    const sigma = (200 * 1 + (w * 1) / 2) * S.ch / S.Ih
    expect(rel(ps.stationStress[0], sigma)).toBeLessThan(0.01)
    sim.dispose()
  })

  it('in free fall the beam carries (almost) no stress, and loads balance', async () => {
    const { d, test, beam } = cantilever({ clamp: false })
    const { sim, run } = await analyze(d, test, 0.2)
    const ps = run.at(sim.frames.length - 1)!.parts.get(beam.id)!
    const S = sectionProperties(beam.params)
    const staticSigma = ((S.A * 7850 * g) / 2) * S.ch / S.Ih
    expect(ps.stationStress[0] / staticSigma).toBeLessThan(0.01)
    expect(run.maxImbalance).toBeLessThan(0.01)
    sim.dispose()
  })

  it('a beam resting on the ground on a block: equilibrium is satisfied', async () => {
    const { d, test } = cantilever({ clamp: false, ground: true })
    const { sim, run } = await analyze(d, test, 1)
    expect(run.maxResidual).toBeLessThan(1e-3)
    sim.dispose()
  })
})
