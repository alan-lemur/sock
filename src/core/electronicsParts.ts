/*
  Electronics parts: microcontroller boards, a motor driver, a battery, a
  hobby servo, and simple inputs, outputs and sensors.

  They are real physical parts too: they have a size and a datasheet mass,
  and they attach to the structure like any other part (so a heavy battery
  really does move your center of mass).

  How they are WIRED and how they BEHAVE electrically lives in
  src/electronics/. Defaults are typical values for common hobby modules
  (Arduino Uno R3, L298N driver, 2S LiPo pack, MG996R servo, HC-SR04,
  MPU-6050). Replace them with your own part's datasheet values.
*/
import type { Params, PartDef } from './parts'

const n = (p: Params, key: string) => Number(p[key])
const mm = (v: number) => v / 1000
const deg = (v: number) => (v * Math.PI) / 180

/** The program a new board starts with: the classic "Blink". */
export const DEFAULT_PROGRAM = `// Runs once when the board powers up.
function setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  Serial.begin(9600);
}

// Runs over and over, forever.
function loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  Serial.println("on");
  delay(500);
  digitalWrite(LED_BUILTIN, LOW);
  delay(500);
}
`

/** Parameters every board stores (its program). Not shown as fields: the Code panel edits them. */
const programDefaults = { code: DEFAULT_PROGRAM, blocks: '', codeMode: 'code' }

/** Fixed outline sizes (X × Y × Z, m) for parts whose size isn't editable. */
export const FIXED_SIZES: Record<string, [number, number, number]> = {
  arduinoUno: [mm(68.6), mm(15), mm(53.4)],
  arduinoNano: [mm(45), mm(8), mm(18)],
  driver: [mm(43), mm(27), mm(43)],
  led: [mm(5.8), mm(8.6), mm(5.8)],
  button: [mm(12), mm(7.3), mm(12)],
  pot: [mm(17), mm(22), mm(17)],
  limitSwitch: [mm(20), mm(10), mm(6.4)],
  ultrasonic: [mm(45), mm(14), mm(20)],
  imu: [mm(21), mm(3), mm(16)],
}

export const fixedBox = (kind: string) => (): [number, number, number] => FIXED_SIZES[kind]

const sizeY = (kind: string) => () => FIXED_SIZES[kind][1]

export const ELECTRONICS_DEFS: PartDef[] = [
  {
    kind: 'arduinoUno',
    label: 'Arduino Uno',
    category: 'Electronics',
    description: 'Arduino Uno R3 (ATmega328P, 16 MHz). Digital pins D0–D13 (PWM on 3, 5, 6, 9, 10, 11), analog inputs A0–A5. Program it in the Code panel.',
    massMode: 'spec',
    params: [{ key: 'mass', label: 'Mass', quantity: 'mass', group: 'Spec', min: 0 }],
    defaults: { mass: 0.025, ...programDefaults },
    volume: () => 0,
    height: sizeY('arduinoUno'),
    box: fixedBox('arduinoUno'),
  },
  {
    kind: 'arduinoNano',
    label: 'Arduino Nano',
    category: 'Electronics',
    description: 'Arduino Nano (ATmega328P, 16 MHz). Same pins and code as the Uno, smaller board.',
    massMode: 'spec',
    params: [{ key: 'mass', label: 'Mass', quantity: 'mass', group: 'Spec', min: 0 }],
    defaults: { mass: 0.007, ...programDefaults },
    volume: () => 0,
    height: sizeY('arduinoNano'),
    box: fixedBox('arduinoNano'),
  },
  {
    kind: 'driver',
    label: 'Motor driver (L298N)',
    category: 'Electronics',
    description: 'Dual H-bridge motor driver. Each channel takes two direction pins (IN1/IN2) and a speed pin (ENA, PWM) and drives one DC motor from the battery.',
    massMode: 'spec',
    params: [
      { key: 'dropVoltage', label: 'Voltage drop', quantity: 'voltage', group: 'Spec', min: 0, hint: 'Voltage lost inside the driver. About 2 V for an L298N, about 0.2 V for MOSFET drivers (TB6612, DRV8833).' },
      { key: 'maxCurrent', label: 'Max current / channel', quantity: 'current', group: 'Spec', min: 0 },
      { key: 'mass', label: 'Mass', quantity: 'mass', group: 'Spec', min: 0 },
    ],
    defaults: { dropVoltage: 2.0, maxCurrent: 2.0, mass: 0.03 },
    volume: () => 0,
    height: sizeY('driver'),
    box: fixedBox('driver'),
  },
  {
    kind: 'battery',
    label: 'Battery',
    category: 'Electronics',
    description: 'A battery pack. Its voltage falls as it empties and sags while it delivers current (internal resistance). Defaults: 2-cell LiPo, 2200 mAh.',
    massMode: 'spec',
    params: [
      { key: 'length', label: 'Length (X)', quantity: 'length', group: 'Size', min: mm(1) },
      { key: 'height', label: 'Height (Y)', quantity: 'length', group: 'Size', min: mm(1) },
      { key: 'width', label: 'Width (Z)', quantity: 'length', group: 'Size', min: mm(1) },
      { key: 'fullVoltage', label: 'Voltage when full', quantity: 'voltage', group: 'Spec', min: 0 },
      { key: 'emptyVoltage', label: 'Voltage when empty', quantity: 'voltage', group: 'Spec', min: 0 },
      { key: 'capacity', label: 'Capacity', quantity: 'charge', group: 'Spec', min: 0 },
      { key: 'internalResistance', label: 'Internal resistance', quantity: 'resistance', group: 'Spec', min: 0 },
      { key: 'charge', label: 'Starting charge', quantity: 'ratio', group: 'Spec', min: 0, hint: '1 = full, 0.5 = half' },
      { key: 'mass', label: 'Mass', quantity: 'mass', group: 'Spec', min: 0 },
    ],
    defaults: { length: mm(105), height: mm(18), width: mm(34), fullVoltage: 8.4, emptyVoltage: 6.6, capacity: 2.2 * 3600, internalResistance: 0.03, charge: 1, mass: 0.12 },
    volume: () => 0,
    height: (p) => n(p, 'height'),
    box: (p) => [n(p, 'length'), n(p, 'height'), n(p, 'width')],
    validate: (p) => (n(p, 'emptyVoltage') >= n(p, 'fullVoltage') ? 'Empty voltage must be below full voltage.' : n(p, 'charge') > 1 ? 'Starting charge is at most 1 (full).' : null),
  },
  {
    kind: 'servo',
    label: 'Servo',
    category: 'Motion',
    description: 'A hobby servo: turns its output horn to the angle the board asks for (0–180°), limited by its torque and speed. The horn turns about local Y, offset from the center like a real servo.',
    massMode: 'spec',
    params: [
      { key: 'stallTorque', label: 'Stall torque', quantity: 'torque', group: 'Spec', min: 0, hint: 'At the rated voltage. 0.94 N·m = 9.4 kg·cm.' },
      { key: 'speed', label: 'No-load speed', quantity: 'angularSpeed', group: 'Spec', min: 0, hint: 'Datasheets give "0.17 s/60°" = 59 rpm' },
      { key: 'range', label: 'Range', quantity: 'angle', group: 'Spec', min: 0 },
      { key: 'ratedVoltage', label: 'Rated voltage', quantity: 'voltage', group: 'Spec', min: 0 },
      { key: 'maxVoltage', label: 'Max voltage', quantity: 'voltage', group: 'Spec', min: 0 },
      { key: 'stallCurrent', label: 'Stall current', quantity: 'current', group: 'Spec', min: 0 },
      { key: 'mass', label: 'Mass', quantity: 'mass', group: 'Spec', min: 0 },
    ],
    defaults: { stallTorque: 0.94, speed: deg(60) / 0.17, range: deg(180), ratedVoltage: 6, maxVoltage: 7.2, stallCurrent: 2.5, mass: 0.055 },
    volume: () => 0,
    height: () => SERVO.body[1] + SERVO.hornThickness,
    box: () => [SERVO.body[0], SERVO.body[1] + SERVO.hornThickness, SERVO.body[2]],
  },
  {
    kind: 'led',
    label: 'LED',
    category: 'Electronics',
    description: 'A 5 mm LED with its resistor built in. Lights up when its pin is HIGH; analogWrite dims it.',
    massMode: 'spec',
    params: [
      {
        key: 'color', label: 'Color', quantity: 'count', group: 'Spec',
        options: [
          { value: '#ff3b30', label: 'Red' },
          { value: '#34c759', label: 'Green' },
          { value: '#ffcc00', label: 'Yellow' },
          { value: '#0a84ff', label: 'Blue' },
          { value: '#ffffff', label: 'White' },
        ],
      },
      { key: 'mass', label: 'Mass', quantity: 'mass', group: 'Spec', min: 0 },
    ],
    defaults: { color: '#ff3b30', mass: 0.0003 },
    volume: () => 0,
    height: sizeY('led'),
    box: fixedBox('led'),
  },
  {
    kind: 'button',
    label: 'Push button',
    category: 'Electronics',
    description: 'A momentary push button. Press it in Test mode with its key or in the Controls panel. Wire it to a pin set to INPUT_PULLUP: it reads LOW while pressed.',
    massMode: 'spec',
    params: [
      { key: 'key', label: 'Press key', quantity: 'count', group: 'Control', input: 'key' },
      { key: 'mass', label: 'Mass', quantity: 'mass', group: 'Spec', min: 0 },
    ],
    defaults: { key: ' ', mass: 0.002 },
    volume: () => 0,
    height: sizeY('button'),
    box: fixedBox('button'),
  },
  {
    kind: 'pot',
    label: 'Potentiometer',
    category: 'Electronics',
    description: 'A knob. Turn it in the Controls panel during a test; analogRead gives 0–1023.',
    massMode: 'spec',
    params: [
      { key: 'start', label: 'Starting position', quantity: 'ratio', group: 'Spec', min: 0, hint: '0 = fully left, 1 = fully right' },
      { key: 'mass', label: 'Mass', quantity: 'mass', group: 'Spec', min: 0 },
    ],
    defaults: { start: 0.5, mass: 0.01 },
    volume: () => 0,
    height: sizeY('pot'),
    box: fixedBox('pot'),
  },
  {
    kind: 'limitSwitch',
    label: 'Limit switch',
    category: 'Electronics',
    description: 'A lever microswitch. It closes when something comes within its lever reach in front of it (local +Y). Wire to a pin set to INPUT_PULLUP: it reads LOW when pressed.',
    massMode: 'spec',
    params: [
      { key: 'reach', label: 'Lever reach', quantity: 'length', group: 'Spec', min: mm(0.1), hint: 'How far in front of the switch an object closes it' },
      { key: 'mass', label: 'Mass', quantity: 'mass', group: 'Spec', min: 0 },
    ],
    defaults: { reach: mm(3), mass: 0.002 },
    volume: () => 0,
    height: sizeY('limitSwitch'),
    box: fixedBox('limitSwitch'),
  },
  {
    kind: 'ultrasonic',
    label: 'Ultrasonic sensor (HC-SR04)',
    category: 'Electronics',
    description: 'Measures the distance to the nearest object in front of it (local +Y), 2 cm to 4 m. Pulse TRIG, then pulseIn(ECHO, HIGH) gives the echo time in µs.',
    massMode: 'spec',
    params: [
      { key: 'maxRange', label: 'Max range', quantity: 'length', group: 'Spec', min: mm(20) },
      { key: 'mass', label: 'Mass', quantity: 'mass', group: 'Spec', min: 0 },
    ],
    defaults: { maxRange: 4, mass: 0.0085 },
    volume: () => 0,
    height: sizeY('ultrasonic'),
    box: fixedBox('ultrasonic'),
  },
  {
    kind: 'imu',
    label: 'IMU (MPU-6050)',
    category: 'Electronics',
    description: 'Accelerometer + gyroscope. Wire SDA/SCL to A4/A5 and use the MPU6050 object to read acceleration (g), rotation rate (°/s) and tilt angles.',
    massMode: 'spec',
    params: [
      {
        key: 'noise', label: 'Sensor noise', quantity: 'count', group: 'Spec',
        options: [
          { value: 'datasheet', label: 'Datasheet (realistic)' },
          { value: 'none', label: 'None (ideal)' },
        ],
      },
      { key: 'mass', label: 'Mass', quantity: 'mass', group: 'Spec', min: 0 },
    ],
    defaults: { noise: 'datasheet', mass: 0.002 },
    volume: () => 0,
    height: sizeY('imu'),
    box: fixedBox('imu'),
  },
]

/** MG996R-style servo outline: body X × Y × Z, and the output shaft's X offset from the center. */
export const SERVO = {
  body: [mm(40), mm(37), mm(20)] as [number, number, number],
  shaftOffset: mm(10),
  hornDiameter: mm(22),
  hornThickness: mm(4),
}

export const BOARD_KINDS = ['arduinoUno', 'arduinoNano'] as const
export const isBoardKind = (kind: string) => (BOARD_KINDS as readonly string[]).includes(kind)
