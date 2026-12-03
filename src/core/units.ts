/*
  Units. SOCK stores every value in SI base units (meters, kilograms,
  newtons, pascals, radians, seconds). Conversion happens only when a value
  is shown to the user or typed in by them.

  Each physical "quantity" (length, force, stress...) has a list of units it
  can be typed in, and a default unit it is displayed in. The imperial toggle
  (Milestone 6) will just switch which display unit is used.

  This file is "core": plain TypeScript with no React or 3D code.
*/

/** How many SI units are in one of each unit, per quantity. */
export const QUANTITIES = {
  length: { si: 'm', units: { m: 1, cm: 0.01, mm: 0.001, in: 0.0254, ft: 0.3048 }, display: 'mm', decimals: 1 },
  angle: { si: 'rad', units: { rad: 1, deg: Math.PI / 180, '°': Math.PI / 180 }, display: 'deg', decimals: 1 },
  mass: { si: 'kg', units: { kg: 1, g: 0.001, lb: 0.45359237 }, display: 'kg', decimals: 3 },
  force: { si: 'N', units: { N: 1, kN: 1000, lbf: 4.4482216152605 }, display: 'N', decimals: 1 },
  torque: { si: 'N·m', units: { 'N·m': 1, Nm: 1, 'N*m': 1, 'lbf·in': 0.112984829, lbfin: 0.112984829, 'lbf·ft': 1.3558179483, lbfft: 1.3558179483 }, display: 'N·m', decimals: 3 },
  angularSpeed: { si: 'rad/s', units: { 'rad/s': 1, rpm: (2 * Math.PI) / 60, 'deg/s': Math.PI / 180 }, display: 'rpm', decimals: 0 },
  speed: { si: 'm/s', units: { 'm/s': 1, 'mm/s': 0.001, 'in/s': 0.0254 }, display: 'mm/s', decimals: 1 },
  stiffness: { si: 'N/m', units: { 'N/m': 1, 'N/mm': 1000, 'kN/m': 1000, 'lbf/in': 175.126835 }, display: 'N/mm', decimals: 2 },
  damping: { si: 'N·s/m', units: { 'N·s/m': 1, 'Ns/m': 1, 'N·s/mm': 1000, 'Ns/mm': 1000 }, display: 'N·s/m', decimals: 1 },
  density: { si: 'kg/m³', units: { 'kg/m³': 1, 'kg/m3': 1, 'g/cm³': 1000, 'g/cm3': 1000 }, display: 'kg/m³', decimals: 0 },
  stress: { si: 'Pa', units: { Pa: 1, kPa: 1e3, MPa: 1e6, GPa: 1e9, psi: 6894.757293, ksi: 6894757.293 }, display: 'MPa', decimals: 1 },
  acceleration: { si: 'm/s²', units: { 'm/s²': 1, 'm/s2': 1, g: 9.80665, 'ft/s²': 0.3048, 'ft/s2': 0.3048 }, display: 'm/s²', decimals: 2 },
  time: { si: 's', units: { s: 1, ms: 0.001, min: 60 }, display: 's', decimals: 2 },
  voltage: { si: 'V', units: { V: 1, mV: 0.001 }, display: 'V', decimals: 2 },
  current: { si: 'A', units: { A: 1, mA: 0.001 }, display: 'A', decimals: 2 },
  charge: { si: 'C', units: { C: 1, Ah: 3600, mAh: 3.6 }, display: 'mAh', decimals: 0 },
  resistance: { si: 'Ω', units: { 'Ω': 1, ohm: 1, 'mΩ': 0.001, mohm: 0.001, 'kΩ': 1000 }, display: 'mΩ', decimals: 0 },
  count: { si: '', units: { '': 1 }, display: '', decimals: 0 },
  ratio: { si: '', units: { '': 1 }, display: '', decimals: 2 },
} as const

export type Quantity = keyof typeof QUANTITIES
type UnitsOf<Q extends Quantity> = keyof (typeof QUANTITIES)[Q]['units']

const unitTable = (q: Quantity) => QUANTITIES[q].units as Record<string, number>

/** Convert a value in the given unit to SI. */
export function toSI(value: number, quantity: Quantity, unit: string): number {
  const factor = unitTable(quantity)[unit]
  if (factor === undefined) throw new Error(`Unknown ${quantity} unit "${unit}"`)
  return value * factor
}

/** Convert an SI value to the given unit. */
export function fromSI(value: number, quantity: Quantity, unit: string): number {
  const factor = unitTable(quantity)[unit]
  if (factor === undefined) throw new Error(`Unknown ${quantity} unit "${unit}"`)
  return value / factor
}

/** The unit a quantity is shown in. */
export const displayUnit = (q: Quantity) => QUANTITIES[q].display as string

/**
 * Read typed text like "25 mm", "2in", "1500 rpm" or "-3e-2 m" for a quantity.
 * A bare number uses `defaultUnit` (normally the display unit).
 * Returns the SI value, or null if the text isn't valid.
 */
export function parseQuantity(text: string, quantity: Quantity, defaultUnit: string = displayUnit(quantity)): number | null {
  const match = text.trim().match(/^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*(.*)$/i)
  if (!match) return null
  const value = Number(match[1])
  let unit = match[2].trim()
  if (quantity === 'length' && unit === '"') unit = 'in'
  if (quantity === 'length' && unit === "'") unit = 'ft'
  if (unit === '') unit = defaultUnit
  const table = unitTable(quantity)
  // Accept any capitalization ("MM", "Rpm") if it's unambiguous.
  const key = unit in table ? unit : Object.keys(table).find((k) => k.toLowerCase() === unit.toLowerCase())
  if (key === undefined) return null
  return value * table[key]
}

/** Show an SI value in the quantity's display unit, e.g. "25.0 mm". */
export function formatQuantity(si: number, quantity: Quantity, unit: string = displayUnit(quantity), decimals: number = QUANTITIES[quantity].decimals): string {
  const v = fromSI(si, quantity, unit)
  const text = (Math.abs(v) < 0.5 * 10 ** -decimals ? 0 : v).toFixed(decimals)
  return unit ? `${text} ${unit === 'deg' ? '°' : unit}`.replace(' °', '°') : text
}

/* ---- Length helpers (used widely, kept from Milestone 0) ---- */

export const LENGTH_UNITS = QUANTITIES.length.units
export type LengthUnit = UnitsOf<'length'>

export const toMeters = (value: number, unit: LengthUnit) => toSI(value, 'length', unit)
export const fromMeters = (meters: number, unit: LengthUnit) => fromSI(meters, 'length', unit)
export const parseLength = (text: string, defaultUnit: LengthUnit = 'mm') => parseQuantity(text, 'length', defaultUnit)
export const formatLength = (meters: number, unit: LengthUnit, decimals = 1) => formatQuantity(meters, 'length', unit, decimals)
