/*
  The Arduino functions a board program can call: the same names and
  behavior as the real Arduino library (pinMode, digitalWrite, analogRead,
  delay, millis, Serial, Servo...), so code moves to a real board with
  only small syntax changes.

  Each function costs about as much board time as it does on a real Uno
  (analogRead ≈ 112 µs, digitalWrite ≈ 5 µs...), and Serial output is
  limited by the baud rate, exactly like the real 64-byte send buffer.

  The physical side (what a pin is connected to, what a sensor sees) is
  answered by a BoardIO object from the electronics system.
*/
import { HostFunction, HostObject, host, hostBlocking, toText, type Interpreter, type Value } from './interpreter'
import { ANALOG_BASE, PIN_COUNT, PWM_PINS } from './pins'

export const HIGH = 1
export const LOW = 0
export const INPUT = 0
export const OUTPUT = 1
export const INPUT_PULLUP = 2

/** Board time costs in µs (measured on a 16 MHz Uno; rounded). */
const COST = { pinMode: 3, digitalWrite: 5, digitalRead: 5, analogWrite: 7, analogRead: 112, servoWrite: 10, imuRead: 600 }
const TX_BUFFER = 64

export interface ImuReading {
  acc: [number, number, number] // g
  gyro: [number, number, number] // °/s
  angle: [number, number, number] // °
  temp: number // °C
}

/** The board's connection to the simulated world. */
export interface BoardIO {
  pinMode(pin: number, mode: number): void
  /** level: 0 or 1 for digital; a PWM duty 0…1 when pwm is true. */
  write(pin: number, level: number, pwm: boolean): void
  readDigital(pin: number): 0 | 1
  /** 0…1023 */
  readAnalog(pin: number): number
  /** Length of the next pulse at `level` on `pin`, in µs (0 = timed out), and how long pulseIn waited in total. */
  pulseIn(pin: number, level: number, timeoutUs: number): { length: number; waited: number }
  servoWrite(pin: number, angleDeg: number | null): void
  /** null when no IMU answers on the I2C pins. */
  imu(): ImuReading | null
  serialOut(text: string): void
  serialIn(): string
  consumeSerialIn(n: number): void
  /** A one-time note for the Console (e.g. "Serial.print before Serial.begin"). */
  note(text: string): void
  random(): number
  seed(n: number): void
}

const pinArg = (interp: Interpreter, v: Value, fn: string): number => {
  const pin = Number(v)
  if (!Number.isInteger(pin) || pin < 0 || pin >= PIN_COUNT) interp.fail(`${fn}: there is no pin ${toText(v)} on this board (use 0–13 or A0–A5).`)
  return pin
}

/** Arduino prints whole numbers as-is and other numbers with 2 decimals (or the number you pass). */
function printable(v: Value, format: Value): string {
  if (typeof v === 'number') {
    if (format === 16 || format === 2 || format === 8) return Math.trunc(v).toString(format as number).toUpperCase()
    if (typeof format === 'number' && format !== 10) return v.toFixed(Math.min(20, Math.max(0, format)))
    if (Number.isInteger(v)) return String(v)
    if (!Number.isFinite(v)) return Number.isNaN(v) ? 'nan' : 'inf'
    return v.toFixed(2)
  }
  if (typeof v === 'boolean') return v ? '1' : '0'
  return toText(v)
}

export function arduinoGlobals(io: BoardIO): Record<string, Value> {
  const modes = new Array<number>(PIN_COUNT).fill(INPUT)
  const servoPins = new Set<number>()
  let serialBaud = 0
  let txFreeAt = 0 // µs when the send buffer will be empty

  const wait = (ms: number) =>
    function* (interp: Interpreter) {
      interp.clock += ms
      yield* interp.wait()
    }

  const sendSerial = (interp: Interpreter, text: string) => {
    if (!serialBaud) {
      io.note('Serial.print was used before Serial.begin(…): nothing is sent until Serial.begin is called.')
      return
    }
    const charUs = 1e7 / serialBaud // 10 bits per character
    txFreeAt = Math.max(txFreeAt, interp.clock) + text.length * charUs
    // The real board waits when its 64-character buffer is full.
    const backlog = txFreeAt - interp.clock - TX_BUFFER * charUs
    if (backlog > 0) interp.clock += backlog
    io.serialOut(text)
  }

  const Serial = new HostObject('Serial', {
    begin: host('Serial.begin', (a) => {
      serialBaud = Number(a[0]) || 9600
      return undefined
    }),
    print: host('Serial.print', (a, _s, interp) => sendSerial(interp, printable(a[0], a[1]))),
    println: host('Serial.println', (a, _s, interp) => sendSerial(interp, (a.length ? printable(a[0], a[1]) : '') + '\n')),
    available: host('Serial.available', () => io.serialIn().length),
    read: host('Serial.read', () => {
      const s = io.serialIn()
      if (!s.length) return -1
      io.consumeSerialIn(1)
      return s.charCodeAt(0)
    }),
    readString: host('Serial.readString', () => {
      const s = io.serialIn()
      io.consumeSerialIn(s.length)
      return s
    }),
    readStringUntil: host('Serial.readStringUntil', (a) => {
      const s = io.serialIn()
      const stop = String(a[0] ?? '\n')[0]
      const i = s.indexOf(stop)
      const out = i < 0 ? s : s.slice(0, i)
      io.consumeSerialIn(i < 0 ? s.length : i + 1)
      return out
    }),
    parseInt: host('Serial.parseInt', () => {
      const s = io.serialIn()
      const m = /-?\d+/.exec(s)
      if (!m) return 0
      io.consumeSerialIn(m.index + m[0].length)
      return Number(m[0])
    }),
  })

  const ServoCtor = new HostFunction('Servo', () => {
    let pin: number | null = null
    let angle = 90
    return new HostObject('Servo', {
      attach: host('attach', (a, _s, interp) => {
        pin = pinArg(interp, a[0], 'servo.attach')
        servoPins.add(pin)
        if (servoPins.size === 1) io.note('The Servo library uses Timer1: analogWrite on pins 9 and 10 stops working while a servo is attached (same as a real Uno).')
        return 1
      }),
      write: host('write', (a, _s, interp) => {
        interp.clock += COST.servoWrite
        let v = Number(a[0])
        // Like the real library: values ≥ 544 are pulse widths in µs.
        if (v >= 544) v = ((v - 544) / (2400 - 544)) * 180
        angle = Math.min(180, Math.max(0, v))
        if (pin !== null) io.servoWrite(pin, angle)
        return undefined
      }),
      writeMicroseconds: host('writeMicroseconds', (a) => {
        angle = Math.min(180, Math.max(0, ((Number(a[0]) - 544) / (2400 - 544)) * 180))
        if (pin !== null) io.servoWrite(pin, angle)
        return undefined
      }),
      read: host('read', () => Math.round(angle)),
      attached: host('attached', () => pin !== null),
      detach: host('detach', () => {
        if (pin !== null) {
          io.servoWrite(pin, null)
          servoPins.delete(pin)
        }
        pin = null
        return undefined
      }),
    })
  }, { constructible: true })

  const MPU = new HostFunction('MPU6050', () => {
    let last: ImuReading | null = null
    const read = (interp: Interpreter) => {
      interp.clock += COST.imuRead
      last = io.imu()
      return last
    }
    const axis = (pick: (r: ImuReading) => number) =>
      host('get', (_a, _s, interp) => {
        const r = last ?? read(interp)
        return r ? pick(r) : 0
      })
    return new HostObject('MPU6050', {
      begin: host('begin', (_a, _s, interp) => (read(interp) ? 0 : 2)), // 0 = OK, 2 = no answer (like MPU6050_light)
      calcOffsets: host('calcOffsets', () => undefined),
      update: host('update', (_a, _s, interp) => void read(interp)),
      getAccX: axis((r) => r.acc[0]),
      getAccY: axis((r) => r.acc[1]),
      getAccZ: axis((r) => r.acc[2]),
      getGyroX: axis((r) => r.gyro[0]),
      getGyroY: axis((r) => r.gyro[1]),
      getGyroZ: axis((r) => r.gyro[2]),
      getAngleX: axis((r) => r.angle[0]),
      getAngleY: axis((r) => r.angle[1]),
      getAngleZ: axis((r) => r.angle[2]),
      getTemp: axis((r) => r.temp),
    })
  }, { constructible: true })

  const num = (v: Value) => Number(v)
  const math = (name: string, f: (...x: number[]) => number) => host(name, (a) => f(...a.map(num)))

  const globals: Record<string, Value> = {
    HIGH, LOW, INPUT, OUTPUT, INPUT_PULLUP,
    LED_BUILTIN: 13,
    DEC: 10, HEX: 16, OCT: 8, BIN: 2,
    PI: Math.PI, HALF_PI: Math.PI / 2, TWO_PI: Math.PI * 2, DEG_TO_RAD: Math.PI / 180, RAD_TO_DEG: 180 / Math.PI,
    ...Object.fromEntries(Array.from({ length: PIN_COUNT - ANALOG_BASE }, (_, i) => [`A${i}`, ANALOG_BASE + i])),

    pinMode: host('pinMode', (a, _s, interp) => {
      interp.clock += COST.pinMode
      const pin = pinArg(interp, a[0], 'pinMode')
      const mode = num(a[1])
      if (![INPUT, OUTPUT, INPUT_PULLUP].includes(mode)) interp.fail('pinMode: the mode must be INPUT, OUTPUT or INPUT_PULLUP.')
      modes[pin] = mode
      io.pinMode(pin, mode)
      return undefined
    }),
    digitalWrite: host('digitalWrite', (a, _s, interp) => {
      interp.clock += COST.digitalWrite
      const pin = pinArg(interp, a[0], 'digitalWrite')
      const level = num(a[1]) ? 1 : 0
      if (modes[pin] !== OUTPUT) {
        // Real Arduino: writing HIGH to an input turns on its pull-up resistor.
        modes[pin] = level ? INPUT_PULLUP : INPUT
        io.pinMode(pin, modes[pin])
        io.note(`digitalWrite on pin ${pin} before pinMode(${pin}, OUTPUT): the pin is still an input, so it won't drive anything.`)
        return undefined
      }
      io.write(pin, level, false)
      return undefined
    }),
    digitalRead: host('digitalRead', (a, _s, interp) => {
      interp.clock += COST.digitalRead
      return io.readDigital(pinArg(interp, a[0], 'digitalRead'))
    }),
    analogWrite: host('analogWrite', (a, _s, interp) => {
      interp.clock += COST.analogWrite
      const pin = pinArg(interp, a[0], 'analogWrite')
      const v = Math.min(255, Math.max(0, Math.round(num(a[1]))))
      modes[pin] = OUTPUT // analogWrite sets the pin to OUTPUT, like the real one
      io.pinMode(pin, OUTPUT)
      const timerLost = servoPins.size > 0 && (pin === 9 || pin === 10)
      if (!PWM_PINS.has(pin) || timerLost || v === 0 || v === 255) {
        if (!PWM_PINS.has(pin)) io.note(`analogWrite on pin ${pin}, which has no PWM: it acts as digitalWrite (HIGH from 128 up). PWM pins: 3, 5, 6, 9, 10, 11.`)
        io.write(pin, v >= 128 ? 1 : 0, false)
      } else {
        io.write(pin, v / 255, true)
      }
      return undefined
    }),
    analogRead: host('analogRead', (a, _s, interp) => {
      interp.clock += COST.analogRead
      let pin = pinArg(interp, a[0], 'analogRead')
      if (pin < ANALOG_BASE && pin < PIN_COUNT - ANALOG_BASE) pin += ANALOG_BASE // analogRead(0) means A0
      if (pin < ANALOG_BASE) interp.fail(`analogRead: pin ${pin} isn't an analog pin. Use A0–A5.`)
      return io.readAnalog(pin)
    }),
    delay: hostBlocking('delay', function* (a, _s, interp) {
      const ms = Math.max(0, num(a[0]) || 0)
      yield* wait(ms * 1000)(interp)
      return undefined
    }),
    delayMicroseconds: hostBlocking('delayMicroseconds', function* (a, _s, interp) {
      yield* wait(Math.max(0, num(a[0]) || 0))(interp)
      return undefined
    }),
    millis: host('millis', (_a, _s, interp) => Math.floor(interp.clock / 1000)),
    micros: host('micros', (_a, _s, interp) => Math.floor(interp.clock / 4) * 4), // 4 µs resolution on a 16 MHz board
    pulseIn: hostBlocking('pulseIn', function* (a, _s, interp) {
      const pin = pinArg(interp, a[0], 'pulseIn')
      const timeout = a[2] === undefined ? 1_000_000 : num(a[2])
      const { length, waited } = io.pulseIn(pin, num(a[1]) ? 1 : 0, timeout)
      yield* wait(waited)(interp)
      return length
    }),

    // Arduino math helpers. map() uses whole-number math like the real one.
    map: host('map', (a) => {
      const [x, inMin, inMax, outMin, outMax] = a.map(num)
      return Math.trunc(((x - inMin) * (outMax - outMin)) / (inMax - inMin)) + outMin
    }),
    constrain: math('constrain', (x, lo, hi) => Math.min(hi, Math.max(lo, x))),
    abs: math('abs', Math.abs),
    min: math('min', Math.min),
    max: math('max', Math.max),
    sq: math('sq', (x) => x * x),
    sqrt: math('sqrt', Math.sqrt),
    pow: math('pow', Math.pow),
    sin: math('sin', Math.sin),
    cos: math('cos', Math.cos),
    tan: math('tan', Math.tan),
    atan2: math('atan2', Math.atan2),
    radians: math('radians', (d) => (d * Math.PI) / 180),
    degrees: math('degrees', (r) => (r * 180) / Math.PI),
    random: host('random', (a) => {
      const [lo, hi] = a.length >= 2 ? [num(a[0]), num(a[1])] : [0, num(a[0])]
      return hi <= lo ? lo : lo + Math.floor(io.random() * (hi - lo))
    }),
    randomSeed: host('randomSeed', (a) => void io.seed(num(a[0]))),

    Serial,
    Servo: ServoCtor,
    MPU6050: MPU,
    Math: new HostObject('Math', {
      PI: Math.PI, E: Math.E,
      ...Object.fromEntries(
        (['abs', 'floor', 'ceil', 'round', 'trunc', 'sign', 'sqrt', 'cbrt', 'pow', 'exp', 'log', 'log2', 'log10', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'hypot', 'min', 'max'] as const)
          .map((k) => [k, math(`Math.${k}`, Math[k] as (...x: number[]) => number)]),
      ),
      random: host('Math.random', () => io.random()),
    }),
    String: host('String', (a) => (a.length ? toText(a[0]) : '')),
    Number: host('Number', (a) => (a.length ? Number(typeof a[0] === 'object' && a[0] !== null ? NaN : a[0]) : 0)),
    Boolean: host('Boolean', (a) => !!a[0]),
    parseInt: host('parseInt', (a) => parseInt(toText(a[0]), a[1] === undefined ? 10 : num(a[1]))),
    parseFloat: host('parseFloat', (a) => parseFloat(toText(a[0]))),
    isNaN: host('isNaN', (a) => Number.isNaN(Number(typeof a[0] === 'object' ? NaN : a[0]))),
    console: new HostObject('console', {
      log: host('console.log', (a) => void io.serialOut(a.map((x) => toText(x)).join(' ') + '\n')),
    }),
  }
  return globals
}
