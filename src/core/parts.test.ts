/*
  Checks cross-section areas and masses against published steel handbook
  tables. If these pass, beam masses in SOCK match what a supplier quotes.
*/
import { describe, expect, it } from 'vitest'
import { createPart, newDesign } from './design'
import { designMassProps, partMassProps } from './massProps'
import { getPartDef, sectionArea } from './parts'

const mm = (v: number) => v / 1000
const beamDefaults = getPartDef('beam').defaults

/** Relative difference, e.g. 0.01 = 1%. */
const relErr = (a: number, b: number) => Math.abs(a - b) / Math.abs(b)

describe('beam cross-section areas vs. handbook tables', () => {
  it('IPE 100 I-beam: A = 10.32 cm², 8.1 kg/m (EN 10365)', () => {
    const p = { ...beamDefaults, section: 'i-beam', height: mm(100), width: mm(55), webThickness: mm(4.1), flangeThickness: mm(5.7), rootRadius: mm(7) }
    expect(relErr(sectionArea(p), 10.32e-4)).toBeLessThan(0.005)
    expect(relErr(sectionArea(p) * 7850, 8.1)).toBeLessThan(0.01)
  })

  it('SHS 40×40×3 square tube: A = 4.21 cm², 3.30 kg/m (EN 10219)', () => {
    const p = { ...beamDefaults, section: 'rect-tube', width: mm(40), height: mm(40), wall: mm(3), cornerRadius: mm(6) }
    expect(relErr(sectionArea(p), 4.21e-4)).toBeLessThan(0.005)
    expect(relErr(sectionArea(p) * 7850, 3.3)).toBeLessThan(0.01)
  })

  it('CHS 48.3×3.2 round tube: A = 4.53 cm², 3.56 kg/m (EN 10219)', () => {
    const p = { ...beamDefaults, section: 'round-tube', diameter: mm(48.3), wall: mm(3.2) }
    expect(relErr(sectionArea(p), 4.53e-4)).toBeLessThan(0.005)
    expect(relErr(sectionArea(p) * 7850, 3.56)).toBeLessThan(0.01)
  })

  it('solid sections use the plain formulas', () => {
    expect(sectionArea({ ...beamDefaults, section: 'solid-rect', width: 0.02, height: 0.03 })).toBeCloseTo(6e-4, 12)
    expect(sectionArea({ ...beamDefaults, section: 'solid-round', diameter: 0.02 })).toBeCloseTo(Math.PI * 1e-4, 12)
  })

  it('flags impossible dimensions', () => {
    const def = getPartDef('beam')
    expect(def.validate!({ ...beamDefaults, section: 'round-tube', diameter: mm(20), wall: mm(10) })).toMatch(/too thick/)
    expect(def.validate!(beamDefaults)).toBeNull()
  })
})

describe('mass properties', () => {
  it('a 100 mm steel cube weighs 7.85 kg with its center 50 mm up', () => {
    const d = newDesign()
    const cube = createPart(d, 'block', { materialId: 'steel-a36', params: { length: 0.1, height: 0.1, width: 0.1 } })
    const mp = partMassProps(cube)
    expect(mp.mass).toBeCloseTo(7.85, 9)
    expect(mp.com[1]).toBeCloseTo(0.05, 12)
  })

  it('uses the datasheet mass for motors', () => {
    const motor = createPart(newDesign(), 'motor', { params: { mass: 0.45 } })
    expect(partMassProps(motor).mass).toBe(0.45)
    expect(partMassProps(motor).cost).toBeNull()
  })

  it('combines parts into one center of mass', () => {
    const d = newDesign()
    const params = { length: 0.1, height: 0.1, width: 0.1 }
    const a = createPart(d, 'block', { materialId: 'steel-a36', params, position: [0, 0, 0] })
    const b = createPart(d, 'block', { materialId: 'steel-a36', params, position: [1, 0, 0] })
    // Rotate b 90° about Z: its center of mass moves to the side instead of up.
    const s = Math.SQRT1_2
    const c = createPart(d, 'block', { materialId: 'steel-a36', params, position: [0, 0, 1], rotation: [0, 0, s, s] })
    const total = designMassProps([a, b, c])
    expect(total.mass).toBeCloseTo(3 * 7.85, 9)
    expect(total.com![0]).toBeCloseTo((0 + 1 - 0.05) / 3, 9)
    expect(total.com![1]).toBeCloseTo((0.05 + 0.05 + 0) / 3, 9)
    expect(total.com![2]).toBeCloseTo(1 / 3, 9)
  })
})

describe('rotational inertia', () => {
  it('matches textbook formulas for a box and a slender rod', async () => {
    const { partInertia } = await import('./inertia')
    const d = newDesign()
    const block = createPart(d, 'block', { materialId: 'steel-a36', params: { length: 0.2, height: 0.1, width: 0.1 } })
    const m = 0.2 * 0.1 * 0.1 * 7850
    const I = partInertia(block).inertia
    expect(I[0]).toBeCloseTo((m * (0.1 ** 2 + 0.1 ** 2)) / 12, 10)
    expect(I[1]).toBeCloseTo((m * (0.2 ** 2 + 0.1 ** 2)) / 12, 10)

    // A thin round bar: I across ≈ mL²/12 (+ a tiny section term), I along = m r²/2.
    const bar = createPart(d, 'beam', { params: { section: 'solid-round', diameter: 0.01, length: 1 } })
    const bi = partInertia(bar)
    expect(bi.inertia[0]).toBeCloseTo((bi.mass * 1) / 12 + (bi.mass * 0.005 ** 2) / 4, 10)
    expect(bi.inertia[1]).toBeCloseTo((bi.mass * 0.005 ** 2) / 2, 12)
  })
})
