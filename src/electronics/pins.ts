/*
  Pins and terminals: what can be wired to what.

  Boards have PINS (D0–D13, A0–A5, 5V, VIN). Components have TERMINALS
  (a driver's IN1, a servo's signal wire, a battery's + lead...). The
  Wiring panel connects each component terminal to one target.

  Ground is not drawn: every part is assumed to share one ground, which a
  real build must also have (forgetting it is a classic mistake, so the
  wiring check reminds you once).
*/
import { isBoardKind } from '../core/electronicsParts'
import type { PartKind } from '../core/parts'

/** What a terminal does, which decides what it may connect to. */
export type TerminalRole =
  | 'logic-in' // driven by a board pin (driver IN1, LED, servo signal, TRIG)
  | 'pwm-in' // like logic-in, but should be a PWM pin (driver ENA)
  | 'digital-out' // read by a board pin (button, limit switch, ECHO)
  | 'analog-out' // read by a board analog pin (potentiometer)
  | 'sda'
  | 'scl'
  | 'power-in' // needs a battery or the board's 5 V pin
  | 'motor-out' // drives a DC motor

export interface Terminal {
  id: string
  label: string
  role: TerminalRole
  hint?: string
}

/* ---------------- Boards (Arduino Uno / Nano: ATmega328P) ---------------- */

export const PWM_PINS = new Set([3, 5, 6, 9, 10, 11])
/** Pin numbers as Arduino code uses them: 0–13 digital, A0 = 14 … A5 = 19. */
export const ANALOG_BASE = 14
export const PIN_COUNT = 20
export const I2C = { sda: 18, scl: 19 } // A4, A5

export const pinName = (n: number) => (n >= ANALOG_BASE ? `A${n - ANALOG_BASE}` : `D${n}`)
export function pinNumber(name: string): number | null {
  const m = /^([DA])(\d+)$/.exec(name)
  if (!m) return null
  const k = Number(m[2])
  if (m[1] === 'D') return k < ANALOG_BASE ? k : null
  return k < PIN_COUNT - ANALOG_BASE ? ANALOG_BASE + k : null
}

export interface BoardPin {
  id: string // "D9", "A0", "5V", "VIN"
  number: number | null
  pwm: boolean
  analog: boolean
}

export const BOARD_PINS: BoardPin[] = [
  ...Array.from({ length: PIN_COUNT }, (_, i) => ({ id: pinName(i), number: i, pwm: PWM_PINS.has(i), analog: i >= ANALOG_BASE })),
  { id: '5V', number: null, pwm: false, analog: false },
]

/** The board's own power input. */
export const BOARD_TERMINALS: Terminal[] = [
  { id: 'VIN', label: 'VIN (power in)', role: 'power-in', hint: 'Battery for a robot that drives around. Unconnected = powered over USB.' },
]

/* ---------------- Components ---------------- */

const TERMINALS: Partial<Record<PartKind, Terminal[]>> = {
  driver: [
    { id: 'VS', label: 'Motor power (+12V)', role: 'power-in', hint: 'The battery that powers the motors' },
    { id: 'IN1', label: 'IN1', role: 'logic-in' },
    { id: 'IN2', label: 'IN2', role: 'logic-in' },
    { id: 'ENA', label: 'ENA (speed A)', role: 'pwm-in', hint: 'PWM pin for speed control. Unconnected = jumper fitted: always full speed.' },
    { id: 'OUTA', label: 'OUT A → motor', role: 'motor-out' },
    { id: 'IN3', label: 'IN3', role: 'logic-in' },
    { id: 'IN4', label: 'IN4', role: 'logic-in' },
    { id: 'ENB', label: 'ENB (speed B)', role: 'pwm-in', hint: 'PWM pin for speed control. Unconnected = jumper fitted: always full speed.' },
    { id: 'OUTB', label: 'OUT B → motor', role: 'motor-out' },
  ],
  servo: [
    { id: 'SIG', label: 'Signal (orange)', role: 'logic-in', hint: 'Unconnected = you set the angle in the Controls panel' },
    { id: 'V+', label: 'Power (red)', role: 'power-in' },
  ],
  led: [{ id: 'SIG', label: 'Anode (+)', role: 'logic-in' }],
  button: [{ id: 'SIG', label: 'Switch', role: 'digital-out', hint: 'Other side to ground. Use INPUT_PULLUP.' }],
  limitSwitch: [{ id: 'SIG', label: 'NO contact', role: 'digital-out', hint: 'COM to ground. Use INPUT_PULLUP.' }],
  pot: [{ id: 'WIPER', label: 'Wiper (middle)', role: 'analog-out', hint: 'Outer legs to 5V and ground' }],
  ultrasonic: [
    { id: 'TRIG', label: 'TRIG', role: 'logic-in' },
    { id: 'ECHO', label: 'ECHO', role: 'digital-out' },
  ],
  imu: [
    { id: 'SDA', label: 'SDA', role: 'sda' },
    { id: 'SCL', label: 'SCL', role: 'scl' },
  ],
}

export function terminalsOf(kind: PartKind): Terminal[] {
  if (isBoardKind(kind)) return BOARD_TERMINALS
  return TERMINALS[kind] ?? []
}

export const hasTerminals = (kind: PartKind) => terminalsOf(kind).length > 0

/** Target pin ids on a battery and a motor. */
export const BATTERY_PLUS = '+'
export const MOTOR_POWER = 'M'

/** Which role a terminal's target must have: a board GPIO pin, a power source, or a motor. */
export function targetKind(role: TerminalRole): 'gpio' | 'power' | 'motor' {
  if (role === 'power-in') return 'power'
  if (role === 'motor-out') return 'motor'
  return 'gpio'
}
