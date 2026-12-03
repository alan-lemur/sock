/*
  Electronics validation: small circuits run against the physics, checked
  against hand calculations and real Arduino behavior.
*/
import { describe, expect, it } from 'vitest'
import { createPart, newDesign, newId, type Design, type Part } from '../core/design'
import type { Quat, Vec3 } from '../core/math'
import { Simulation } from '../sim/Simulation'
import { Circuit } from './circuit'
import { ElectronicsSystem } from './system'

const deg = (d: number) => (d * Math.PI) / 180

function bench() {
  const d = newDesign()
  d.tests[0].gravity = [0, 0, 0]
  d.tests[0].ground = false
  let x = 0
  const add = (kind: Part['kind'], opts: { position?: Vec3; rotation?: Quat; params?: Part['params'] } = {}) => {
    // Space parts out so they don't touch.
    const p = createPart(d, kind, { position: opts.position ?? [x, 0, 0], rotation: opts.rotation, params: opts.params })
    x += 0.3
    d.parts.push(p)
    return p
  }
  const wire = (part: Part, terminal: string, target: Part, pin: string) => d.wires.push({ id: newId(), a: { partId: part.id, pin: terminal }, b: { partId: target.id, pin } })
  return { d, add, wire }
}

async function run(d: Design, seconds: number, each?: (sim: Simulation, sys: ElectronicsSystem) => void) {
  const logs: { text: string; level?: string }[] = []
  const sim = await Simulation.create(d, d.tests[0])
  const sys = new ElectronicsSystem(sim, d, (text, level) => logs.push({ text, level }))
  sim.controller = sys
  while (sim.t < seconds - 1e-9) {
    sim.step()
    each?.(sim, sys)
  }
  return { sim, sys, logs }
}

const program = (setup: string, loop: string) => `function setup() {\n${setup}\n}\nfunction loop() {\n${loop}\n}\n`

describe('boards and programs', () => {
  it('Blink: the LED toggles every 500 ms and Serial lines arrive on time', async () => {
    const { d, add, wire } = bench()
    const uno = add('arduinoUno', { params: { code: program('pinMode(13, OUTPUT); Serial.begin(115200);', 'digitalWrite(13, HIGH); Serial.println(millis()); delay(500); digitalWrite(13, LOW); delay(500);') } })
    const led = add('led')
    wire(led, 'SIG', uno, 'D13')
    const changes: number[] = []
    let last = -1
    const { sys } = await run(d, 2.2, (sim, sys) => {
      const v = sys.leds.get(led.id)!
      if (v !== last) changes.push(Number(sim.t.toFixed(3)))
      last = v
    })
    // On at 0, off at 0.5, on at 1.0, ... (one physics step of resolution)
    expect(changes.slice(0, 5)).toEqual([0.001, 0.501, 1.001, 1.501, 2.001])
    expect(sys.serial.map((l) => l.text)).toEqual(['0', '1000', '2000'])
  })

  it('reports a program error with its line number and stops the board', async () => {
    const { d, add } = bench()
    const uno = add('arduinoUno', { params: { code: 'function setup() {}\nfunction loop() {\n  let x = nope + 1;\n}' } })
    const { sys, logs } = await run(d, 0.01)
    expect(sys.boardState(uno.id)!.status).toBe('error')
    expect(logs.some((l) => /line 3: nope is not defined/.test(l.text))).toBe(true)
  })

  it('reads a button with INPUT_PULLUP (LOW while pressed), and warns about a floating input', async () => {
    const { d, add, wire } = bench()
    const uno = add('arduinoUno', { params: { code: program('pinMode(2, INPUT_PULLUP); pinMode(3, INPUT); Serial.begin(9600);', 'Serial.println(digitalRead(2)); digitalRead(3); delay(100);') } })
    const button = add('button')
    wire(button, 'SIG', uno, 'D2')
    const { sys, logs } = await run(d, 0.35, (sim, sys) => {
      sys.inputs.set(button.id, sim.t > 0.15 && sim.t < 0.25 ? 1 : 0)
    })
    expect(sys.serial.map((l) => l.text)).toEqual(['1', '1', '0', '1'])
    expect(logs.some((l) => /floats/.test(l.text))).toBe(true)
  })

  it('reads a potentiometer with analogRead (0–1023)', async () => {
    const { d, add, wire } = bench()
    const uno = add('arduinoUno', { params: { code: program('Serial.begin(9600);', 'Serial.println(analogRead(A0)); delay(1000);') } })
    const pot = add('pot', { params: { start: 0.25 } })
    wire(pot, 'WIPER', uno, 'A0')
    const { sys } = await run(d, 0.01)
    expect(Math.abs(Number(sys.serial[0].text) - 256)).toBeLessThanOrEqual(1)
  })

  it('Serial output is limited by the baud rate (a 64-character buffer, then the program waits)', async () => {
    const { d, add } = bench()
    const line = 'x'.repeat(99) // + newline = 100 characters = 104 ms at 9600 baud
    add('arduinoUno', { params: { code: program('Serial.begin(9600);', `Serial.println("${line}");`) } })
    const { sys } = await run(d, 1.0)
    // About 1 s ÷ (100 chars × 1.04 ms) ≈ 9.6 lines, plus the first ~0.6 that fit in the buffer.
    expect(sys.serial.length).toBeGreaterThanOrEqual(9)
    expect(sys.serial.length).toBeLessThanOrEqual(11)
  })
})

describe('motor driver, battery and motor', () => {
  function motorBench(code: string, battery: Part['params'], wireEnable = true, flywheel = false) {
    const b = bench()
    const motor = b.add('motor')
    b.d.tests[0].clamps = [motor.id]
    if (flywheel) {
      // A 200 mm steel disc on the shaft, so the motor takes ~0.6 s to spin up (and draws stall current meanwhile).
      const tip: Vec3 = [motor.position[0], 0.08, 0]
      const wheel = createPart(b.d, 'wheel', { position: tip, params: { diameter: 0.2, width: 0.03 }, materialId: 'steel-a36' })
      b.d.parts.push(wheel)
      b.d.connections.push({ id: newId(), type: 'fixed', a: motor.id, b: wheel.id, anchor: tip, axis: [0, 1, 0] })
    }
    const uno = b.add('arduinoUno', { params: { code } })
    const driver = b.add('driver')
    const bat = b.add('battery', { params: battery })
    b.wire(driver, 'VS', bat, '+')
    b.wire(driver, 'IN1', uno, 'D7')
    b.wire(driver, 'IN2', uno, 'D8')
    if (wireEnable) b.wire(driver, 'ENA', uno, 'D5')
    b.wire(driver, 'OUTA', motor, 'M')
    return { ...b, motor, uno, driver, bat }
  }

  it('PWM sets motor speed: analogWrite(ENA, 128) on 12 V gives ≈ 128/255 of no-load speed', async () => {
    // 14 V battery − 2 V driver drop = 12 V, the motor's rated voltage. No internal resistance.
    const { d, motor } = motorBench(
      program('pinMode(7, OUTPUT); pinMode(8, OUTPUT); digitalWrite(7, HIGH); digitalWrite(8, LOW); analogWrite(5, 128);', 'delay(10);'),
      { fullVoltage: 14, emptyVoltage: 10, internalResistance: 0, charge: 1 },
    )
    const { sim } = await run(d, 1.5)
    const a = sim.actuators.find((x) => x.partId === motor.id)!
    const expected = (128 / 255) * Number(motor.params.noLoadSpeed)
    expect(Math.abs(a.speed - expected) / expected).toBeLessThan(0.01)
  })

  it('direction pins: IN1 LOW, IN2 HIGH reverses; IN1 = IN2 brakes', async () => {
    const { d, motor } = motorBench(
      program('pinMode(7, OUTPUT); pinMode(8, OUTPUT); analogWrite(5, 255);', 'digitalWrite(7, LOW); digitalWrite(8, HIGH); delay(1000); digitalWrite(7, HIGH); delay(1000);'),
      { fullVoltage: 14, emptyVoltage: 10, internalResistance: 0, charge: 1 },
    )
    let speedAt1 = 0
    const { sim } = await run(d, 1.6, (sim) => {
      if (Math.abs(sim.t - 0.99) < 5e-4) speedAt1 = sim.actuators.find((x) => x.partId === motor.id)!.speed
    })
    expect(speedAt1).toBeLessThan(-0.95 * Number(motor.params.noLoadSpeed))
    expect(Math.abs(sim.actuators.find((x) => x.partId === motor.id)!.speed)).toBeLessThan(0.01)
  })

  it('battery: voltage sags by current × internal resistance and the charge drains', async () => {
    const { d, bat } = motorBench(
      program('pinMode(7, OUTPUT); pinMode(8, OUTPUT); digitalWrite(7, HIGH); digitalWrite(8, LOW);', 'delay(10);'),
      { fullVoltage: 14, emptyVoltage: 10, internalResistance: 0.1, charge: 1, capacity: 3600 * 0.01 }, // 10 mAh, so it drains visibly
      false,
      true,
    )
    let sag = 0, current = 0
    let charge = 0
    const { sys } = await run(d, 0.5, (sim, sys) => {
      const s = sys.batteryState(bat.id)!
      if (Math.abs(sim.t - 0.005) < 5e-4) {
        sag = 14 * 1 - s.voltage // still nearly full, so open-circuit ≈ 14 V
        current = s.current
      }
      charge += s.current * 0.001
    })
    const s = sys.batteryState(bat.id)!
    // Just after start the motor is nearly stalled: current ≈ stall current (5.5 A at 12 V), sag ≈ 0.55 V.
    expect(current).toBeGreaterThan(5.0)
    expect(current).toBeLessThan(5.6)
    expect(sag).toBeGreaterThan(0.5)
    expect(sag).toBeLessThan(0.58)
    // Charge used = ∫ I dt ÷ capacity.
    expect(Math.abs(1 - s.soc - charge / 36)).toBeLessThan(0.01)
  })

  it('brown-out: a board on the same weak battery as a stalling motor resets, then restarts', async () => {
    const { d, uno, bat } = motorBench(
      program('pinMode(7, OUTPUT); pinMode(8, OUTPUT); digitalWrite(7, HIGH); digitalWrite(8, LOW);', 'delay(10);'),
      { fullVoltage: 8.4, emptyVoltage: 6.6, internalResistance: 1.5, charge: 1 },
      false,
      true,
    )
    d.wires.push({ id: newId(), a: { partId: uno.id, pin: 'VIN' }, b: { partId: bat.id, pin: '+' } })
    const { logs } = await run(d, 0.5)
    const resets = logs.filter((l) => /brown-out/.test(l.text))
    expect(resets.length).toBeGreaterThanOrEqual(2) // it keeps resetting: the classic symptom
  })
})

describe('servo', () => {
  it('servo.write(45) turns the horn to 45° (−45° from center) within its speed', async () => {
    const { d, add, wire } = bench()
    const servo = add('servo')
    d.tests[0].clamps = [servo.id]
    const uno = add('arduinoUno', { params: { code: 'let s = new Servo();\n' + program('s.attach(9); s.write(45);', 'delay(20);') } })
    const bat = add('battery', { params: { fullVoltage: 6, emptyVoltage: 5, internalResistance: 0, charge: 1 } })
    wire(servo, 'SIG', uno, 'D9')
    wire(servo, 'V+', bat, '+')
    let reachedAt = Infinity
    const { sim } = await run(d, 0.6, (sim) => {
      const a = sim.actuators[0]
      if (reachedAt === Infinity && Math.abs(a.position + deg(45)) < deg(3)) reachedAt = sim.t
    })
    const a = sim.actuators[0]
    expect(Math.abs(a.position + deg(45))).toBeLessThan(deg(1))
    // No-load speed 60°/0.17 s: getting within 3° (42°) takes at least 0.119 s.
    expect(reachedAt).toBeGreaterThan(0.118)
    expect(reachedAt).toBeLessThan(0.25)
  })

  it('a servo with signal but no power hangs limp', async () => {
    const { d, add, wire } = bench()
    const servo = add('servo')
    d.tests[0].clamps = [servo.id]
    const uno = add('arduinoUno', { params: { code: 'let s = new Servo();\n' + program('s.attach(9); s.write(0);', 'delay(20);') } })
    wire(servo, 'SIG', uno, 'D9')
    const { sim } = await run(d, 0.3)
    expect(Math.abs(sim.actuators[0].position)).toBeLessThan(deg(0.5))
    expect(sim.actuators[0].effort).toBe(0)
  })
})

describe('sensors', () => {
  it('ultrasonic: pulseIn echo time gives the distance to a block 0.5 m away (within 1 mm)', async () => {
    const { d, add, wire } = bench()
    const s45 = Math.SQRT1_2
    // Sensor at the origin facing +X; block face at x = 0.5 + 14 mm (the sensor's face is 14 mm in front of its base).
    const sensor = add('ultrasonic', { position: [0, 0, 0], rotation: [0, 0, -s45, s45] })
    const block = add('block', { position: [0.564, -0.05, 0], params: { length: 0.1, height: 0.1, width: 0.1 } })
    // The block's left face sits 50 mm left of its center: at 0.514 m.
    d.tests[0].clamps = [sensor.id, block.id]
    const uno = add('arduinoUno', {
      position: [0, 1, 0],
      params: { code: program('pinMode(2, OUTPUT); pinMode(3, INPUT); Serial.begin(115200);', 'digitalWrite(2, HIGH); delayMicroseconds(10); digitalWrite(2, LOW); let t = pulseIn(3, HIGH); Serial.println(t * 0.0343 / 2); delay(60);') },
    })
    wire(sensor, 'TRIG', uno, 'D2')
    wire(sensor, 'ECHO', uno, 'D3')
    const { sys } = await run(d, 0.2)
    const cm = Number(sys.serial[0].text)
    expect(Math.abs(cm - 50.0)).toBeLessThan(0.1 + 0.02) // printed with 2 decimals
  })

  it('limit switch closes when an object is within its lever reach', async () => {
    const { d, add, wire } = bench()
    const sw = add('limitSwitch', { position: [0, 0, 0] })
    add('block', { position: [0, 0.012, 0], params: { length: 0.05, height: 0.02, width: 0.05 } }) // 2 mm above the switch top (10 mm)
    const uno = add('arduinoUno', { position: [1, 0, 0], params: { code: program('pinMode(4, INPUT_PULLUP); Serial.begin(9600);', 'Serial.println(digitalRead(4)); delay(100);') } })
    wire(sw, 'SIG', uno, 'D4')
    const { sys } = await run(d, 0.05)
    expect(sys.serial[0].text).toBe('0')
  })

  it('IMU reads 1 g on Z when flat, and tilt angles when tilted 30° about X', async () => {
    for (const [tilt, expectAngle] of [[0, 0], [30, 30]] as const) {
      const { d, add, wire } = bench()
      d.tests[0].gravity = [0, -9.80665, 0]
      const half = deg(tilt) / 2
      const imu = add('imu', { position: [0, 0, 0], rotation: [Math.sin(half), 0, 0, Math.cos(half)], params: { noise: 'none' } })
      d.tests[0].clamps = [imu.id]
      const uno = add('arduinoUno', { position: [1, 0, 0], params: { code: 'let mpu = new MPU6050();\n' + program('Serial.begin(115200); Serial.println(mpu.begin());', 'mpu.update(); Serial.println(mpu.getAccZ()); Serial.println(mpu.getAngleX()); delay(100);') } })
      d.tests[0].clamps.push(uno.id)
      wire(imu, 'SDA', uno, 'A4')
      wire(imu, 'SCL', uno, 'A5')
      const { sys } = await run(d, 0.05)
      const [status, accZ, angleX] = sys.serial.map((l) => Number(l.text))
      expect(status).toBe(0)
      expect(accZ).toBeCloseTo(Math.cos(deg(tilt)), 2)
      expect(Math.abs(Math.abs(angleX) - expectAngle)).toBeLessThan(0.02)
    }
  })
})

describe('wiring checks', () => {
  it('warns about real-world mistakes', () => {
    const { d, add, wire } = bench()
    const uno = add('arduinoUno')
    const driver = add('driver')
    const motor = add('motor')
    const servo = add('servo')
    const imu = add('imu')
    wire(driver, 'OUTA', motor, 'M')
    wire(driver, 'IN1', uno, 'D7')
    wire(driver, 'IN2', uno, 'D8')
    wire(driver, 'ENA', uno, 'D4') // not PWM
    wire(servo, 'SIG', uno, 'D9')
    wire(servo, 'V+', uno, '5V')
    wire(imu, 'SDA', uno, 'A2')
    const text = new Circuit(d).checks.map((c) => c.text).join('\n')
    expect(text).toMatch(/can't do PWM/)
    expect(text).toMatch(/no motor power/)
    expect(text).toMatch(/Expect the board to reset/)
    expect(text).toMatch(/SDA must go to A4/)
    expect(text).toMatch(/powered over USB/)
  })
})
