/*
  Section properties vs. published steel tables:
    IPE 100 (EN 10365 / ArcelorMittal):  A = 10.32 cm², Iy = 171.0 cm⁴, Iz = 15.92 cm⁴, It = 1.20 cm⁴
    SHS 40×40×3 (EN 10219):              A = 4.21 cm²,  I = 9.32 cm⁴,  It = 15.7 cm⁴
    CHS 48.3×3.2 (EN 10219):             A = 4.53 cm²,  I = 11.6 cm⁴,  It = 23.2 cm⁴
*/
import { describe, expect, it } from 'vitest'
import { getPartDef } from './parts'
import { sectionProperties } from './sections'

const mm = (v: number) => v / 1000
const cm2 = 1e-4
const cm4 = 1e-8
const rel = (a: number, b: number) => Math.abs(a - b) / b
const base = getPartDef('beam').defaults

describe('section properties vs. steel tables', () => {
  it('IPE 100', () => {
    const s = sectionProperties({ ...base, section: 'i-beam', height: mm(100), width: mm(55), webThickness: mm(4.1), flangeThickness: mm(5.7), rootRadius: mm(7) })
    expect(rel(s.A, 10.32 * cm2)).toBeLessThan(0.005)
    expect(rel(s.Ih, 171.0 * cm4)).toBeLessThan(0.01)
    expect(rel(s.Iw, 15.92 * cm4)).toBeLessThan(0.01)
    expect(rel(s.J, 1.2 * cm4)).toBeLessThan(0.03)
  })

  it('SHS 40×40×3', () => {
    const s = sectionProperties({ ...base, section: 'rect-tube', width: mm(40), height: mm(40), wall: mm(3), cornerRadius: mm(6) })
    expect(rel(s.A, 4.21 * cm2)).toBeLessThan(0.005)
    expect(rel(s.Ih, 9.32 * cm4)).toBeLessThan(0.01)
    expect(rel(s.J, 15.7 * cm4)).toBeLessThan(0.02)
  })

  it('CHS 48.3×3.2', () => {
    const s = sectionProperties({ ...base, section: 'round-tube', diameter: mm(48.3), wall: mm(3.2) })
    expect(rel(s.A, 4.53 * cm2)).toBeLessThan(0.005)
    expect(rel(s.Ih, 11.6 * cm4)).toBeLessThan(0.01)
    expect(rel(s.J, 23.2 * cm4)).toBeLessThan(0.01)
  })

  it('sharp-cornered tube matches (b·h³ − bi·hi³)/12 exactly', () => {
    const s = sectionProperties({ ...base, section: 'rect-tube', width: 0.06, height: 0.04, wall: 0.004, cornerRadius: 0 })
    expect(rel(s.Ih, (0.06 * 0.04 ** 3 - 0.052 * 0.032 ** 3) / 12)).toBeLessThan(1e-9)
    expect(rel(s.Iw, (0.04 * 0.06 ** 3 - 0.032 * 0.052 ** 3) / 12)).toBeLessThan(1e-9)
  })

  it('solid rectangle: bh³/12 and Roark torsion (square: J = 0.1406 a⁴)', () => {
    const s = sectionProperties({ ...base, section: 'solid-rect', width: 0.02, height: 0.02 })
    expect(rel(s.Ih, (0.02 * 0.02 ** 3) / 12)).toBeLessThan(1e-9)
    expect(rel(s.J, 0.1406 * 0.02 ** 4)).toBeLessThan(0.005)
  })
})
