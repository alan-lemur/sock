/*
  Automated tests for units.ts. Run them with: npm test
  Each test feeds in known values and checks the answer.
*/
import { describe, expect, it } from 'vitest'
import { formatLength, fromMeters, parseLength, toMeters } from './units'

describe('length conversion', () => {
  it('converts millimeters and inches to meters', () => {
    expect(toMeters(25, 'mm')).toBeCloseTo(0.025, 12)
    expect(toMeters(2, 'in')).toBeCloseTo(0.0508, 12)
    expect(toMeters(1, 'ft')).toBeCloseTo(0.3048, 12)
  })

  it('round-trips through meters without drift', () => {
    expect(fromMeters(toMeters(123.456, 'in'), 'in')).toBeCloseTo(123.456, 10)
  })
})

describe('parseLength', () => {
  it('reads values with units', () => {
    expect(parseLength('25 mm')).toBeCloseTo(0.025, 12)
    expect(parseLength('2 in')).toBeCloseTo(0.0508, 12)
    expect(parseLength('2in')).toBeCloseTo(0.0508, 12)
    expect(parseLength('2"')).toBeCloseTo(0.0508, 12)
    expect(parseLength('1.5 m')).toBeCloseTo(1.5, 12)
    expect(parseLength('-3e-2 m')).toBeCloseTo(-0.03, 12)
  })

  it('uses the default unit for a bare number', () => {
    expect(parseLength('40')).toBeCloseTo(0.04, 12)
    expect(parseLength('40', 'in')).toBeCloseTo(1.016, 12)
  })

  it('rejects text that is not a length', () => {
    expect(parseLength('')).toBeNull()
    expect(parseLength('abc')).toBeNull()
    expect(parseLength('5 furlongs')).toBeNull()
  })
})

describe('formatLength', () => {
  it('shows meters in the chosen unit', () => {
    expect(formatLength(0.025, 'mm')).toBe('25.0 mm')
    expect(formatLength(0.0508, 'in', 2)).toBe('2.00 in')
  })
})

describe('other quantities', () => {
  it('converts rpm, torque and stress', async () => {
    const { parseQuantity, formatQuantity } = await import('./units')
    expect(parseQuantity('60 rpm', 'angularSpeed')).toBeCloseTo(2 * Math.PI, 12)
    expect(parseQuantity('10 lbf·in', 'torque')).toBeCloseTo(1.12984829, 8)
    expect(parseQuantity('250 MPa', 'stress')).toBeCloseTo(250e6, 3)
    expect(parseQuantity('36 ksi', 'stress')).toBeCloseTo(248.211e6, -3)
    expect(parseQuantity('2 n/mm', 'stiffness')).toBeCloseTo(2000, 9)
    expect(formatQuantity(Math.PI / 2, 'angle')).toBe('90.0°')
    expect(formatQuantity(2 * Math.PI, 'angularSpeed')).toBe('60 rpm')
  })
})
