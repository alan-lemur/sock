/*
  The electronics of one test run, stepped in lockstep with the physics.

  Every physics step:
    1. Batteries: terminal voltage = open-circuit voltage − current × internal resistance.
       (Open-circuit voltage falls in a straight line from full to empty: a rough model.)
    2. Boards: each Arduino's 5 V rail comes from USB or from VIN through its regulator.
       If it sags below 4.0 V the chip resets (brown-out) and restarts when power returns.
    3. Programs: each running board's program advances to the current physics time.
    4. Outputs: motor drivers turn pin levels into motor voltages; servos get their
       target angle; LEDs light.
    5. After the physics moves: currents are worked out from the motor and servo torques
       (current = stall current × torque ÷ stall torque) and drawn from the batteries.

  Sensors read the physics directly: the ultrasonic sensor and limit switch cast a ray
  in front of themselves; the IMU uses its body's motion.

  Trust: pin logic, PWM averaging and timing rules are like the real chip
  ("reliable"); motor current, battery sag and the brown-out level are
  estimates; sensor noise follows the datasheet but is a simple model.
*/
import type { Design, Part } from '../core/design'
import { isBoardKind, FIXED_SIZES } from '../core/electronicsParts'
import { add, rotate, scale, sub, type Quat, type Vec3 } from '../core/math'
import type { Simulation, SimActuator, StepController } from '../sim/Simulation'
import { arduinoGlobals, INPUT, INPUT_PULLUP, OUTPUT, type BoardIO, type ImuReading } from './arduino'
import { Circuit, type PowerRef } from './circuit'
import { Interpreter, ProgramError } from './interpreter'
import { I2C, PIN_COUNT, pinName } from './pins'

type LogLevel = 'info' | 'warn' | 'error'
export type Logger = (text: string, level?: LogLevel) => void

const num = (p: Part, key: string) => Number(p.params[key])
const qInv = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]]

const SPEED_OF_SOUND = 343 // m/s at 20 °C
const BOARD_CURRENT = 0.05 // A, an Uno running
const LED_CURRENT = 0.015 // A per lit LED
const REGULATOR_DROPOUT = 1.1 // V (NCP1117 on the Uno)
const USB_RESISTANCE = 0.5 // Ω, cable + fuse, rough
const REGULATOR_RESISTANCE = 0.2 // Ω, rough
const BROWNOUT = 4.0 // V on the 5 V rail: below this the 16 MHz chip is out of spec and resets (rough)
const RESTART_LEVEL = 4.3 // V needed to start again
const RESTART_DELAY = 0.065 // s, start-up delay after power returns
const IMU_ACC_NOISE = 0.0065 // g rms (400 µg/√Hz × √260 Hz)
const IMU_GYRO_NOISE = 0.08 // °/s rms (0.005 °/s/√Hz × √260 Hz)
const G = 9.80665

/** Seeded random numbers, so a test gives the same result every run. */
function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface SerialLine {
  t: number
  board: string
  text: string
}

interface BatteryState {
  part: Part
  soc: number // 1 = full
  current: number // A drawn last step
  voltage: number // terminal V
  empty: boolean
}

interface BoardState {
  part: Part
  source: string
  interp: Interpreter | null
  status: 'running' | 'error' | 'off' | 'done'
  error: ProgramError | null
  bootTime: number // s
  restartAt: number | null
  modes: number[]
  out: number[] // 0/1 or PWM duty 0…1
  servo: Map<number, number | null> // pin → angle (°) or null (detached)
  trigHigh: Map<number, number> // pin → board µs when it went HIGH
  trigPulse: Map<number, number> // pin → board µs of the last falling edge after ≥10 µs HIGH
  rail: number // 5 V rail voltage
  railCurrent: number
  serialIn: string
  partial: string
  notes: Set<string>
  random: () => number
  floating: () => number
}

interface ImuState {
  part: Part
  piece: number
  lastVel: Vec3 | null
  acc: Vec3 // proper acceleration, chip frame, g
  gyro: Vec3 // °/s, chip frame
  yaw: number // ° integrated from the gyro
}

export interface Channel {
  label: string
  unit: string
}

export class ElectronicsSystem implements StepController {
  readonly circuit: Circuit
  readonly boards: BoardState[] = []
  readonly batteries = new Map<string, BatteryState>()
  readonly serial: SerialLine[] = []
  /** Live inputs from the Controls panel: buttons (0/1), knobs (0…1), manual servo angles (−1…1). */
  readonly inputs = new Map<string, number>()
  readonly channels: Channel[] = []
  /** Brightness 0…1 of each LED part. */
  readonly leds = new Map<string, number>()
  /** Motor current (A) per driver channel "driverId:OUTA". */
  readonly motorCurrent = new Map<string, number>()
  /** Share of the time each driver channel connects the battery to its motor. */
  private readonly driveFraction = new Map<string, number>()
  private readonly sim: Simulation
  private readonly log: Logger
  private readonly parts: Part[]
  private readonly actuatorOf = new Map<string, SimActuator>()
  private readonly imus: ImuState[] = []
  private readonly logged = new Set<string>()
  private readonly noise = rng(12345)
  private serialVersion = 0

  constructor(sim: Simulation, design: Design, log: Logger) {
    this.sim = sim
    this.log = log
    this.parts = design.parts
    this.circuit = new Circuit(design)
    for (const a of sim.actuators) this.actuatorOf.set(a.partId, a)

    for (const p of design.parts) {
      if (p.kind === 'battery') {
        const soc = Math.min(1, Math.max(0, num(p, 'charge')))
        this.batteries.set(p.id, { part: p, soc, current: 0, voltage: this.openCircuit(p, soc), empty: soc <= 0 })
      }
      if (p.kind === 'pot') this.inputs.set(p.id, num(p, 'start'))
      if (p.kind === 'imu') {
        this.imus.push({ part: p, piece: sim.pieceIndex(p.id), lastVel: null, acc: [0, 0, 1], gyro: [0, 0, 0], yaw: 0 })
      }
    }
    this.boards = this.parts.filter((p) => isBoardKind(p.kind)).map((part, i) => this.makeBoard(part, i))
    for (const b of this.boards) this.boot(b)

    // Things worth plotting.
    for (const b of this.batteries.values()) {
      this.channels.push({ label: `${b.part.name}: voltage`, unit: 'V' }, { label: `${b.part.name}: current`, unit: 'A' }, { label: `${b.part.name}: charge`, unit: '%' })
    }
    for (const b of this.boards) this.channels.push({ label: `${b.part.name}: 5 V rail`, unit: 'V' })
    for (const d of this.parts.filter((p) => p.kind === 'driver')) {
      for (const out of ['OUTA', 'OUTB'] as const) {
        const m = this.circuit.motor(d.id, out)
        if (m) this.channels.push({ label: `${d.name} ${out === 'OUTA' ? 'A' : 'B'}: motor current`, unit: 'A' })
      }
    }

    this.updateImus(0)
    // Motors on a driver are controlled only by the electronics.
    for (const a of sim.actuators) if (a.kind === 'motor' && this.circuit.driverOfMotor(a.partId)) a.coast = true
    this.updatePower()
    this.applyOutputs()
  }

  /** Is this motor or servo driven by the electronics (not by keys or sliders)? */
  drives(partId: string): boolean {
    const part = this.parts.find((p) => p.id === partId)
    if (!part) return false
    if (part.kind === 'motor') return !!this.circuit.driverOfMotor(partId)
    if (part.kind === 'servo') return !!this.circuit.gpio(partId, 'SIG')
    return false
  }

  /** Changes whenever new serial text arrives (for the Serial Monitor). */
  get serialRevision() {
    return this.serialVersion
  }

  sendSerial(boardId: string, text: string) {
    const b = this.boards.find((x) => x.part.id === boardId)
    if (b) b.serialIn += text
  }

  /* ---------------- boards ---------------- */

  private makeBoard(part: Part, index: number): BoardState {
    return {
      part,
      source: String(part.params.code ?? ''),
      interp: null,
      status: 'off',
      error: null,
      bootTime: 0,
      restartAt: null,
      modes: new Array(PIN_COUNT).fill(INPUT),
      out: new Array(PIN_COUNT).fill(0),
      servo: new Map(),
      trigHigh: new Map(),
      trigPulse: new Map(),
      rail: 5,
      railCurrent: BOARD_CURRENT,
      serialIn: '',
      partial: '',
      notes: new Set(),
      random: rng(1 + index),
      floating: rng(1000 + index),
    }
  }

  private boot(b: BoardState) {
    b.modes.fill(INPUT)
    b.out.fill(0)
    b.servo.clear()
    b.trigHigh.clear()
    b.trigPulse.clear()
    b.bootTime = this.sim.t
    b.restartAt = null
    b.partial = ''
    try {
      b.interp = new Interpreter(b.source, arduinoGlobals(this.io(b)))
      b.interp.start((i) => i.arduinoMain())
      b.status = 'running'
      b.error = null
    } catch (e) {
      b.interp = null
      b.status = 'error'
      b.error = e instanceof ProgramError ? e : new ProgramError(String(e), null)
      this.reportError(b)
    }
  }

  private reportError(b: BoardState) {
    const e = b.error!
    this.log(`${b.part.name} stopped${e.line ? ` at line ${e.line}` : ''}: ${e.message}`, 'error')
  }

  private shutDown(b: BoardState, reason: string) {
    b.interp = null
    b.status = 'off'
    b.modes.fill(INPUT)
    b.out.fill(0)
    b.servo.clear()
    this.log(`${b.part.name} reset at t = ${this.sim.t.toFixed(3)} s: ${reason}`, 'warn')
  }

  /** Board-local time in µs. */
  private boardUs(b: BoardState) {
    return b.interp ? b.interp.clock : (this.sim.t - b.bootTime) * 1e6
  }

  private io(b: BoardState): BoardIO {
    const sys = this
    const note = (text: string) => {
      if (b.notes.has(text)) return
      b.notes.add(text)
      sys.log(`${b.part.name}: ${text}`, 'warn')
    }
    return {
      pinMode(pin, mode) {
        b.modes[pin] = mode
        if (mode !== OUTPUT) b.out[pin] = 0
      },
      write(pin, level) {
        const now = sys.boardUs(b)
        const was = b.out[pin]
        b.out[pin] = level
        // Remember TRIG pulses for ultrasonic sensors.
        if (was < 0.5 && level >= 0.5) b.trigHigh.set(pin, now)
        if (was >= 0.5 && level < 0.5) {
          const since = b.trigHigh.get(pin)
          if (since !== undefined && now - since >= 10) b.trigPulse.set(pin, now)
        }
      },
      readDigital(pin) {
        return sys.readDigital(b, pin, note)
      },
      readAnalog(pin) {
        return sys.readAnalog(b, pin, note)
      },
      pulseIn(pin, level, timeout) {
        return sys.pulseIn(b, pin, level, timeout)
      },
      servoWrite(pin, angle) {
        b.servo.set(pin, angle)
      },
      imu() {
        return sys.readImu(b)
      },
      serialOut(text) {
        sys.serialOut(b, text)
      },
      serialIn: () => b.serialIn,
      consumeSerialIn(n) {
        b.serialIn = b.serialIn.slice(n)
      },
      note,
      random: () => b.random(),
      seed(n) {
        b.random = rng(n)
      },
    }
  }

  private serialOut(b: BoardState, text: string) {
    const parts = (b.partial + text).split('\n')
    b.partial = parts.pop() ?? ''
    for (const line of parts) this.serial.push({ t: this.sim.t, board: b.part.name, text: line })
    if (b.partial.length > 200) {
      this.serial.push({ t: this.sim.t, board: b.part.name, text: b.partial })
      b.partial = ''
    }
    if (this.serial.length > 5000) this.serial.splice(0, this.serial.length - 5000)
    this.serialVersion++
  }

  /* ---------------- reading pins ---------------- */

  /** The voltage (as a fraction of the 5 V rail) something drives onto a board pin, or null if nothing does. */
  private pinSource(b: BoardState, pin: number): number | null {
    for (const { part, terminal } of this.circuit.onPin(b.part.id, pin)) {
      if (terminal.role === 'digital-out' && (part.kind === 'button' || part.kind === 'limitSwitch')) {
        // Switch to ground: pressed pulls the pin LOW; released leaves it to the pull-up (or floating).
        if (this.switchPressed(part)) return 0
      }
      if (terminal.role === 'analog-out' && part.kind === 'pot') return Math.min(1, Math.max(0, this.inputs.get(part.id) ?? 0.5))
      if (part.kind === 'ultrasonic' && terminal.id === 'ECHO') return 0
    }
    return null
  }

  private readDigital(b: BoardState, pin: number, note: (t: string) => void): 0 | 1 {
    if (b.modes[pin] === OUTPUT) return b.out[pin] >= 0.5 ? 1 : 0
    const v = this.pinSource(b, pin)
    if (v !== null) {
      if (v >= 0.6) return 1
      if (v <= 0.3) return 0
      return b.floating() < 0.5 ? 0 : 1 // between the logic levels: unreliable
    }
    if (b.modes[pin] === INPUT_PULLUP) return 1
    note(`pin ${pinName(pin)} is an INPUT with nothing pulling it HIGH or LOW, so it "floats" and reads random values. Use INPUT_PULLUP for buttons and switches.`)
    return b.floating() < 0.5 ? 0 : 1
  }

  private readAnalog(b: BoardState, pin: number, note: (t: string) => void): number {
    if (b.modes[pin] === OUTPUT) return Math.round(b.out[pin] * 1023)
    const v = this.pinSource(b, pin)
    // The ADC measures against the 5 V rail, so a pot (wired across the rail) reads the same when the rail sags.
    const noise = Math.round((b.floating() - 0.5) * 2) // ±1 count, like a real ADC
    if (v !== null) return Math.min(1023, Math.max(0, Math.round(v * 1023) + noise))
    if (b.modes[pin] === INPUT_PULLUP) return 1023
    note(`analogRead(${pinName(pin)}) with nothing connected: an open analog pin reads random values.`)
    return Math.round(300 + b.floating() * 200)
  }

  private pulseIn(b: BoardState, pin: number, level: number, timeout: number): { length: number; waited: number } {
    const now = this.boardUs(b)
    for (const { part, terminal } of this.circuit.onPin(b.part.id, pin)) {
      if (part.kind !== 'ultrasonic' || terminal.id !== 'ECHO' || level !== 1) continue
      const trig = this.circuit.gpio(part.id, 'TRIG')
      const pulsedAt = trig && trig.board === b.part.id ? b.trigPulse.get(trig.pin) : undefined
      if (pulsedAt === undefined || now - pulsedAt > 1000) continue
      b.trigPulse.delete(trig!.pin)
      const d = this.distance(part)
      // No echo: the HC-SR04 holds ECHO high for about 38 ms.
      const length = d === null ? 38000 : (2 * Math.max(d, 0.02) * 1e6) / SPEED_OF_SOUND
      const burst = 450 // µs from trigger to the start of the echo pulse (8 cycles at 40 kHz + processing)
      if (burst + length > timeout) return { length: 0, waited: timeout }
      return { length: Math.round(length), waited: burst + length }
    }
    return { length: 0, waited: timeout }
  }

  /* ---------------- sensors ---------------- */

  private pose(partId: string) {
    const i = this.sim.pieceIndex(partId)
    return { piece: i, body: this.sim.pieces[i].body, ...this.sim.piecePose(i) }
  }

  /** Distance from an ultrasonic sensor's face to the nearest object in front, or null if beyond its range. */
  distance(part: Part): number | null {
    const { body, position, rotation } = this.pose(part.id)
    const dir = rotate(rotation, [0, 1, 0])
    const origin = add(position, rotate(rotation, [0, FIXED_SIZES.ultrasonic[1], 0]))
    return this.sim.castRay(origin, dir, num(part, 'maxRange'), body)
  }

  switchPressed(part: Part): boolean {
    if (part.kind === 'button') return (this.inputs.get(part.id) ?? 0) > 0
    if (part.kind !== 'limitSwitch') return false
    const { body, position, rotation } = this.pose(part.id)
    const [sx, sy] = FIXED_SIZES.limitSwitch
    const dir = rotate(rotation, [0, 1, 0])
    const reach = num(part, 'reach')
    for (const x of [-sx * 0.4, 0, sx * 0.4]) {
      const origin = add(position, rotate(rotation, [x, sy, 0]))
      if (this.sim.castRay(origin, dir, reach, body) !== null) return true
    }
    return false
  }

  private readImu(b: BoardState): ImuReading | null {
    const imu = this.imus.find((m) => {
      const sda = this.circuit.gpio(m.part.id, 'SDA')
      const scl = this.circuit.gpio(m.part.id, 'SCL')
      return sda?.board === b.part.id && scl?.board === b.part.id && sda.pin === I2C.sda && scl.pin === I2C.scl
    })
    if (!imu) return null
    const noisy = imu.part.params.noise !== 'none'
    const gauss = () => {
      // Box–Muller
      const u = Math.max(1e-12, this.noise()), v = this.noise()
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
    }
    const acc = imu.acc.map((x) => x + (noisy ? gauss() * IMU_ACC_NOISE : 0)) as [number, number, number]
    const gyro = imu.gyro.map((x) => x + (noisy ? gauss() * IMU_GYRO_NOISE : 0)) as [number, number, number]
    // Tilt from the direction of gravity (true orientation, i.e. a well-tuned filter).
    const { rotation } = this.pose(imu.part.id)
    const up = this.toChip(rotate(qInv(rotation), [0, 1, 0]))
    const deg = 180 / Math.PI
    const angle: [number, number, number] = [Math.atan2(up[1], up[2]) * deg, Math.atan2(-up[0], Math.hypot(up[1], up[2])) * deg, imu.yaw]
    return { acc, gyro, angle, temp: 25 + (noisy ? gauss() * 0.1 : 0) }
  }

  /** Part axes → MPU-6050 chip axes: chip Z is out of the board (part +Y), chip X is part X. */
  private toChip(v: Vec3): Vec3 {
    return [v[0], -v[2], v[1]]
  }

  private updateImus(dt: number) {
    for (const m of this.imus) {
      const { body, position, rotation } = this.pose(m.part.id)
      const at = add(position, rotate(rotation, [0, FIXED_SIZES.imu[1] / 2, 0]))
      const vel = this.sim.pointVelocity(body, at)
      const accWorld: Vec3 = m.lastVel && dt > 0 ? scale(sub(vel, m.lastVel), 1 / dt) : [0, 0, 0]
      m.lastVel = vel
      const gravity = this.sim.gravity
      const proper = sub(accWorld, gravity) // what an accelerometer feels
      const inv = qInv(rotation)
      m.acc = scale(this.toChip(rotate(inv, proper)), 1 / G)
      const w = this.sim.bodies[body].isFixed() ? ([0, 0, 0] as Vec3) : this.sim.angularVelocity(body)
      m.gyro = scale(this.toChip(rotate(inv, w)), 180 / Math.PI)
      m.yaw += m.gyro[2] * dt
    }
  }

  /* ---------------- power ---------------- */

  private openCircuit(p: Part, soc: number) {
    if (soc <= 0) return 0
    return num(p, 'emptyVoltage') + (num(p, 'fullVoltage') - num(p, 'emptyVoltage')) * soc
  }

  private supplyVoltage(ref: PowerRef | null): number {
    if (!ref) return 0
    if (ref.kind === 'battery') return this.batteries.get(ref.id)?.voltage ?? 0
    return this.boards.find((b) => b.part.id === ref.id)?.rail ?? 0
  }

  private updatePower() {
    for (const bat of this.batteries.values()) {
      bat.voltage = Math.max(0, this.openCircuit(bat.part, bat.soc) - bat.current * num(bat.part, 'internalResistance'))
    }
    for (const b of this.boards) {
      const vin = this.circuit.power(b.part.id, 'VIN')
      if (!vin) b.rail = Math.max(0, 5 - b.railCurrent * USB_RESISTANCE)
      else b.rail = Math.max(0, Math.min(5, this.supplyVoltage(vin) - REGULATOR_DROPOUT) - b.railCurrent * REGULATOR_RESISTANCE)

      if (b.status === 'running' || b.status === 'done') {
        if (b.rail < BROWNOUT) this.shutDown(b, `its 5 V supply fell to ${b.rail.toFixed(2)} V (brown-out). ${vin ? 'The battery is too weak or something draws too much current.' : 'Too much current from the board.'}`)
      } else if (b.status === 'off') {
        if (b.rail >= RESTART_LEVEL) {
          b.restartAt ??= this.sim.t + RESTART_DELAY
          if (this.sim.t >= b.restartAt) this.boot(b)
        } else {
          b.restartAt = null
        }
      }
    }
  }

  /* ---------------- each step ---------------- */

  beforeStep(dt: number) {
    this.updatePower()
    const target = this.sim.t + dt
    for (const b of this.boards) {
      if (b.status !== 'running' || !b.interp) continue
      b.interp.runUntil((target - b.bootTime) * 1e6)
      if (b.interp.state === 'error') {
        b.status = 'error'
        b.error = b.interp.error
        this.reportError(b)
      } else if (b.interp.state === 'done') {
        b.status = 'done'
      }
    }
    this.applyOutputs()
  }

  /** Level 0…1 of a board pin as seen by a component terminal (0 if the board is off or the pin isn't an output). */
  private level(partId: string, terminal: string): number | null {
    const g = this.circuit.gpio(partId, terminal)
    if (!g) return null
    const b = this.boards.find((x) => x.part.id === g.board)
    if (!b || b.status === 'off') return 0
    return b.modes[g.pin] === OUTPUT ? b.out[g.pin] : 0
  }

  private applyOutputs() {
    // Motor drivers (L298N): IN1/IN2 set direction, EN sets the share of time the motor is driven.
    for (const d of this.parts) {
      if (d.kind !== 'driver') continue
      const vs = this.supplyVoltage(this.circuit.power(d.id, 'VS'))
      const vmax = Math.max(0, vs - num(d, 'dropVoltage'))
      for (const [out, i1, i2, en] of [['OUTA', 'IN1', 'IN2', 'ENA'], ['OUTB', 'IN3', 'IN4', 'ENB']] as const) {
        const motorId = this.circuit.motor(d.id, out)
        const a = motorId ? this.actuatorOf.get(motorId) : undefined
        if (!a) continue
        const in1 = this.level(d.id, i1) ?? 0
        const in2 = this.level(d.id, i2) ?? 0
        const enable = this.level(d.id, en) ?? 1 // unconnected: the module's jumper holds EN high
        const drive = enable * (in1 - in2)
        this.driveFraction.set(`${d.id}:${out}`, vmax > 0 ? Math.abs(drive) : 0)
        if (vmax <= 0 || enable <= 0) {
          a.coast = true // outputs off: the motor spins freely
        } else if (Math.abs(in1 - in2) < 1e-9) {
          a.coast = false // both inputs equal with EN on: motor terminals shorted = brake
          a.command = 0
        } else {
          a.coast = false
          a.command = (drive * vmax) / (num(a.part, 'ratedVoltage') || 12)
        }
      }
    }

    // Servos: target angle from the board's Servo library, or from the Controls panel if unwired.
    for (const p of this.parts) {
      if (p.kind !== 'servo') continue
      const a = this.actuatorOf.get(p.id)
      if (!a) continue
      const range = num(p, 'range')
      const sig = this.circuit.gpio(p.id, 'SIG')
      const power = this.circuit.power(p.id, 'V+')
      const rated = num(p, 'ratedVoltage') || 6
      if (!sig) {
        a.target = (this.inputs.get(p.id) ?? 0) * (range / 2)
        a.supply = power ? this.supplyVoltage(power) / rated : 1
        continue
      }
      const b = this.boards.find((x) => x.part.id === sig.board)
      const angle = b && b.status !== 'off' ? b.servo.get(sig.pin) : null
      a.supply = this.supplyVoltage(power) / rated
      a.target = angle === null || angle === undefined || a.supply <= 0 ? null : (angle / 180 - 0.5) * range
    }

    // LEDs
    for (const p of this.parts) if (p.kind === 'led') this.leds.set(p.id, Math.min(1, Math.max(0, this.level(p.id, 'SIG') ?? 0)))
  }

  afterStep(dt: number) {
    this.updateImus(dt)
    const draw = new Map<string, number>() // battery id → A
    const add5v = new Map<string, number>() // board id → A on its 5 V rail
    const take = (ref: PowerRef | null, amps: number) => {
      if (!ref || amps <= 0) return
      if (ref.kind === 'battery') draw.set(ref.id, (draw.get(ref.id) ?? 0) + amps)
      else add5v.set(ref.id, (add5v.get(ref.id) ?? 0) + amps)
    }

    for (const d of this.parts) {
      if (d.kind !== 'driver') continue
      for (const out of ['OUTA', 'OUTB'] as const) {
        const motorId = this.circuit.motor(d.id, out)
        const a = motorId ? this.actuatorOf.get(motorId) : undefined
        if (!a) continue
        const stall = num(a.part, 'stallTorque')
        const iMotor = a.coast || stall <= 0 ? 0 : (num(a.part, 'stallCurrent') * a.effort) / stall
        this.motorCurrent.set(`${d.id}:${out}`, iMotor)
        if (Math.abs(iMotor) > num(d, 'maxCurrent')) {
          this.once(`over:${d.id}:${out}`, `${d.name} channel ${out === 'OUTA' ? 'A' : 'B'} carries ${Math.abs(iMotor).toFixed(1)} A, over its ${num(d, 'maxCurrent')} A rating (t = ${this.sim.t.toFixed(2)} s). A real driver would overheat or shut down.`, 'warn')
        }
        // The supply only delivers current while the driver connects it to the motor (that share of the time).
        const fraction = this.driveFraction.get(`${d.id}:${out}`) ?? 0
        take(this.circuit.power(d.id, 'VS'), Math.max(0, iMotor * Math.sign(a.command)) * fraction)
      }
    }
    for (const p of this.parts) {
      if (p.kind !== 'servo') continue
      const a = this.actuatorOf.get(p.id)
      if (!a || a.target === null) continue
      const stall = num(p, 'stallTorque')
      const amps = 0.01 + (stall > 0 ? (num(p, 'stallCurrent') * Math.abs(a.effort)) / stall : 0)
      take(this.circuit.power(p.id, 'V+'), amps)
    }
    for (const p of this.parts) {
      if (p.kind !== 'led') continue
      const g = this.circuit.gpio(p.id, 'SIG')
      if (g) add5v.set(g.board, (add5v.get(g.board) ?? 0) + LED_CURRENT * (this.leds.get(p.id) ?? 0))
    }
    for (const b of this.boards) {
      b.railCurrent = (b.status === 'off' ? 0.005 : BOARD_CURRENT) + (add5v.get(b.part.id) ?? 0)
      // A linear regulator draws the same current from VIN as it delivers.
      take(this.circuit.power(b.part.id, 'VIN'), b.railCurrent)
    }
    for (const bat of this.batteries.values()) {
      bat.current = draw.get(bat.part.id) ?? 0
      const capacity = num(bat.part, 'capacity')
      if (capacity > 0 && !bat.empty) {
        bat.soc = Math.max(0, bat.soc - (bat.current * dt) / capacity)
        if (bat.soc <= 0) {
          bat.empty = true
          this.log(`${bat.part.name} is empty at t = ${this.sim.t.toFixed(2)} s.`, 'warn')
        }
      }
    }
  }

  private once(key: string, text: string, level: LogLevel) {
    if (this.logged.has(key)) return
    this.logged.add(key)
    this.log(text, level)
  }

  record(): Float32Array {
    const out: number[] = []
    for (const b of this.batteries.values()) out.push(b.voltage, b.current, b.soc * 100)
    for (const b of this.boards) out.push(b.rail)
    for (const d of this.parts.filter((p) => p.kind === 'driver')) {
      for (const o of ['OUTA', 'OUTB'] as const) if (this.circuit.motor(d.id, o)) out.push(this.motorCurrent.get(`${d.id}:${o}`) ?? 0)
    }
    return Float32Array.from(out)
  }

  /** For the Controls panel: a board's status and pin states. */
  boardState(partId: string) {
    return this.boards.find((b) => b.part.id === partId)
  }

  batteryState(partId: string) {
    return this.batteries.get(partId)
  }

  /** Ultrasonic reading for display (m), or null. */
  sensorReading(part: Part): string {
    if (part.kind === 'ultrasonic') {
      const d = this.distance(part)
      return d === null ? 'no echo' : `${(d * 1000).toFixed(0)} mm`
    }
    if (part.kind === 'limitSwitch') return this.switchPressed(part) ? 'pressed' : 'open'
    if (part.kind === 'imu') {
      const m = this.imus.find((x) => x.part.id === part.id)
      return m ? `acc ${m.acc.map((v) => v.toFixed(2)).join(', ')} g` : ''
    }
    return ''
  }
}
