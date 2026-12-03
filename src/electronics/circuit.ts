/*
  The circuit: turns the design's wires into answers like "which board pin
  drives this servo?" and checks the wiring for common real-world mistakes
  (a speed pin that can't do PWM, a servo on the Arduino's 5 V pin, a
  battery too strong for the motors...).

  No physics here, so the Wiring panel can show these checks while you
  build, before any test runs.
*/
import type { Design, Part, WireEnd } from '../core/design'
import { isBoardKind } from '../core/electronicsParts'
import { BATTERY_PLUS, I2C, MOTOR_POWER, PWM_PINS, pinName, pinNumber, terminalsOf, type Terminal } from './pins'

export interface PinRef {
  board: string // board part id
  pin: number
}

export type PowerRef = { kind: 'battery'; id: string } | { kind: 'board5v'; id: string }

export interface WiringCheck {
  level: 'warn' | 'info'
  partId: string
  text: string
}

const num = (p: Part, key: string) => Number(p.params[key])

export class Circuit {
  readonly parts = new Map<string, Part>()
  readonly boards: Part[]
  readonly checks: WiringCheck[] = []
  /** "partId:terminal" → the other end of its wire. */
  private ends = new Map<string, WireEnd>()

  constructor(design: Pick<Design, 'parts' | 'wires'>) {
    for (const p of design.parts) this.parts.set(p.id, p)
    this.boards = design.parts.filter((p) => isBoardKind(p.kind))
    for (const w of design.wires) {
      if (!this.parts.has(w.a.partId) || !this.parts.has(w.b.partId)) continue
      this.ends.set(`${w.a.partId}:${w.a.pin}`, w.b)
      this.ends.set(`${w.b.partId}:${w.b.pin}`, w.a)
    }
    this.check()
  }

  /** The other end of the wire on a component terminal, if any. */
  endOf(partId: string, terminal: string): WireEnd | null {
    return this.ends.get(`${partId}:${terminal}`) ?? null
  }

  /** The board pin a component terminal is wired to. */
  gpio(partId: string, terminal: string): PinRef | null {
    const e = this.endOf(partId, terminal)
    if (!e || !isBoardKind(this.parts.get(e.partId)?.kind ?? '')) return null
    const pin = pinNumber(e.pin)
    return pin === null ? null : { board: e.partId, pin }
  }

  /** Where a power terminal gets its power. */
  power(partId: string, terminal: string): PowerRef | null {
    const e = this.endOf(partId, terminal)
    if (!e) return null
    const kind = this.parts.get(e.partId)?.kind
    if (kind === 'battery' && e.pin === BATTERY_PLUS) return { kind: 'battery', id: e.partId }
    if (kind && isBoardKind(kind) && e.pin === '5V') return { kind: 'board5v', id: e.partId }
    return null
  }

  /** The motor on a driver output. */
  motor(driverId: string, output: 'OUTA' | 'OUTB'): string | null {
    const e = this.endOf(driverId, output)
    return e && this.parts.get(e.partId)?.kind === 'motor' && e.pin === MOTOR_POWER ? e.partId : null
  }

  /** Every component terminal wired to a board pin. */
  onPin(board: string, pin: number): { part: Part; terminal: Terminal }[] {
    const out: { part: Part; terminal: Terminal }[] = []
    for (const part of this.parts.values()) {
      for (const t of terminalsOf(part.kind)) {
        const g = this.gpio(part.id, t.id)
        if (g && g.board === board && g.pin === pin) out.push({ part, terminal: t })
      }
    }
    return out
  }

  /** The driver output a motor is wired to (motors on a driver are not driven by keys or sliders). */
  driverOfMotor(motorId: string): { driver: string; output: 'OUTA' | 'OUTB' } | null {
    const e = this.ends.get(`${motorId}:${MOTOR_POWER}`)
    if (!e || this.parts.get(e.partId)?.kind !== 'driver') return null
    return { driver: e.partId, output: e.pin as 'OUTA' | 'OUTB' }
  }

  private fullVoltage(ref: PowerRef | null): number | null {
    if (!ref) return null
    return ref.kind === 'battery' ? num(this.parts.get(ref.id)!, 'fullVoltage') : 5
  }

  private check() {
    const warn = (partId: string, text: string) => this.checks.push({ level: 'warn', partId, text })
    const info = (partId: string, text: string) => this.checks.push({ level: 'info', partId, text })
    const pinOwners = new Map<string, string[]>() // board:pin → output terminals (things that drive the pin)
    let anyWire = false

    for (const part of this.parts.values()) {
      const name = part.name
      for (const t of terminalsOf(part.kind)) {
        const end = this.endOf(part.id, t.id)
        if (end) anyWire = true
        const g = this.gpio(part.id, t.id)
        if (g) {
          if (g.pin === 0 || g.pin === 1) warn(part.id, `${name} ${t.label} is on ${pinName(g.pin)}. D0 and D1 carry Serial (USB): using them breaks Serial.print and uploading.`)
          if (t.role === 'pwm-in' && !PWM_PINS.has(g.pin)) warn(part.id, `${name} ${t.label} is on ${pinName(g.pin)}, which can't do PWM, so speed is only full or off. PWM pins: 3, 5, 6, 9, 10, 11.`)
          if (t.role === 'analog-out' && g.pin < 14) warn(part.id, `${name} is on ${pinName(g.pin)}; analogRead only works on A0–A5.`)
          if (t.role === 'sda' && g.pin !== I2C.sda) warn(part.id, `${name} SDA must go to A4 on an Uno/Nano (it's on ${pinName(g.pin)}).`)
          if (t.role === 'scl' && g.pin !== I2C.scl) warn(part.id, `${name} SCL must go to A5 on an Uno/Nano (it's on ${pinName(g.pin)}).`)
          if (t.role === 'digital-out' || t.role === 'analog-out') {
            const key = `${g.board}:${g.pin}`
            pinOwners.set(key, [...(pinOwners.get(key) ?? []), `${name} ${t.label}`])
          }
        }
      }

      if (part.kind === 'driver') {
        for (const [out, ins] of [['OUTA', ['IN1', 'IN2']], ['OUTB', ['IN3', 'IN4']]] as const) {
          const motorId = this.motor(part.id, out)
          if (!motorId) continue
          const motor = this.parts.get(motorId)!
          const missing = ins.filter((i) => !this.gpio(part.id, i))
          if (missing.length) warn(part.id, `${name}: ${missing.join(' and ')} not connected, so ${motor.name} can't be switched on.`)
          const vs = this.power(part.id, 'VS')
          if (!vs) warn(part.id, `${name} has no motor power (VS): ${motor.name} won't move.`)
          else if (vs.kind === 'board5v') warn(part.id, `${name} takes motor power from the Arduino's 5 V pin. That pin can't supply motor currents: use a battery.`)
          const v = this.fullVoltage(vs)
          if (v !== null) {
            const atMotor = Math.max(0, v - num(part, 'dropVoltage'))
            const rated = num(motor, 'ratedVoltage')
            if (rated > 0 && atMotor > 1.25 * rated) warn(part.id, `${motor.name} will get about ${atMotor.toFixed(1)} V but is rated ${rated} V: faster and hotter than its datasheet.`)
            if (rated > 0 && atMotor < 0.6 * rated) info(part.id, `${motor.name} will get about ${atMotor.toFixed(1)} V of its rated ${rated} V (the driver loses ${num(part, 'dropVoltage')} V), so it will be slow and weak.`)
          }
        }
      }

      if (part.kind === 'servo') {
        const sig = this.gpio(part.id, 'SIG')
        const pwr = this.power(part.id, 'V+')
        if (sig && !pwr) warn(part.id, `${name} has a signal but no power: it will hang limp.`)
        if (pwr?.kind === 'board5v') warn(part.id, `${name} is powered from the Arduino's 5 V pin, which gives about 0.5 A; this servo can draw ${num(part, 'stallCurrent')} A. Expect the board to reset under load.`)
        const v = this.fullVoltage(pwr)
        if (v !== null && v > num(part, 'maxVoltage')) warn(part.id, `${name} gets ${v} V but is rated ${num(part, 'maxVoltage')} V max: a real one would likely burn out. Use a 5–6 V regulator (BEC).`)
      }

      if (isBoardKind(part.kind)) {
        const vin = this.power(part.id, 'VIN')
        if (!vin) info(part.id, `${name} is powered over USB (5 V). A robot that drives around needs a battery on VIN.`)
        else if (vin.kind === 'battery') {
          const v = this.fullVoltage(vin)!
          const empty = num(this.parts.get(vin.id)!, 'emptyVoltage')
          if (empty < 7) warn(part.id, `${name} VIN: the battery drops to ${empty} V when empty; the Uno's regulator needs about 7 V to give a steady 5 V.`)
          if (v > 12) warn(part.id, `${name} VIN gets ${v} V. Above 12 V the regulator overheats; keep VIN at 7–12 V.`)
        }
      }
    }

    for (const [key, owners] of pinOwners) {
      if (owners.length > 1) {
        const [board, pin] = key.split(':')
        warn(board, `${owners.join(' and ')} share pin ${pinName(Number(pin))}: the board can't tell them apart.`)
      }
    }
    if (anyWire) info('', 'All grounds are assumed connected. On a real build, wire every GND together.')
  }
}
