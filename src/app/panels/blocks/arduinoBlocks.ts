/*
  Blockly blocks for Arduino programs, and how each one turns into code.

  The blocks generate the same JavaScript-style Arduino code you could
  type in the Code tab, so Blocks are just a friendlier way to write it.
  Loaded only when the Blocks tab is opened (Blockly is large).
*/
import * as Blockly from 'blockly'
import { javascriptGenerator, Order } from 'blockly/javascript'

const ARDUINO = '#00979c'
const MOTION = '#d9822b'
const SENSORS = '#8a5cc7'
const SERIAL = '#5c81a6'

const digitalPins: [string, string][] = Array.from({ length: 14 }, (_, i) => [`D${i}`, String(i)])
const analogPins: [string, string][] = Array.from({ length: 6 }, (_, i) => [`A${i}`, `A${i}`])
const allPins = [...digitalPins.slice(2), ...analogPins, ...digitalPins.slice(0, 2)]
const pwmPins: [string, string][] = [3, 5, 6, 9, 10, 11].map((p) => [`D${p} ~`, String(p)])

let defined = false

export function defineArduinoBlocks() {
  if (defined) return
  defined = true

  Blockly.common.defineBlocksWithJsonArray([
    {
      type: 'arduino_setup', message0: 'setup (runs once) %1 %2', args0: [{ type: 'input_dummy' }, { type: 'input_statement', name: 'DO' }],
      colour: ARDUINO, tooltip: 'Runs once when the board powers up.',
    },
    {
      type: 'arduino_loop', message0: 'loop (runs forever) %1 %2', args0: [{ type: 'input_dummy' }, { type: 'input_statement', name: 'DO' }],
      colour: ARDUINO, tooltip: 'Runs over and over after setup.',
    },
    {
      type: 'io_pinmode', message0: 'set pin %1 as %2',
      args0: [
        { type: 'field_dropdown', name: 'PIN', options: allPins },
        { type: 'field_dropdown', name: 'MODE', options: [['OUTPUT', 'OUTPUT'], ['INPUT_PULLUP', 'INPUT_PULLUP'], ['INPUT', 'INPUT']] },
      ],
      previousStatement: null, nextStatement: null, colour: ARDUINO, tooltip: 'pinMode: outputs drive things; INPUT_PULLUP for buttons and switches.',
    },
    {
      type: 'io_digitalwrite', message0: 'set pin %1 %2',
      args0: [
        { type: 'field_dropdown', name: 'PIN', options: allPins },
        { type: 'field_dropdown', name: 'STATE', options: [['HIGH', 'HIGH'], ['LOW', 'LOW']] },
      ],
      previousStatement: null, nextStatement: null, colour: ARDUINO, tooltip: 'digitalWrite',
    },
    {
      type: 'io_digitalread', message0: 'pin %1 is HIGH', args0: [{ type: 'field_dropdown', name: 'PIN', options: allPins }],
      output: 'Boolean', colour: ARDUINO, tooltip: 'digitalRead(pin) == HIGH',
    },
    {
      type: 'io_analogwrite', message0: 'PWM pin %1 to %2 (0–255)',
      args0: [{ type: 'field_dropdown', name: 'PIN', options: pwmPins }, { type: 'input_value', name: 'VALUE', check: 'Number' }],
      inputsInline: true, previousStatement: null, nextStatement: null, colour: ARDUINO, tooltip: 'analogWrite: 0 = off, 255 = fully on.',
    },
    {
      type: 'io_analogread', message0: 'analog read %1', args0: [{ type: 'field_dropdown', name: 'PIN', options: analogPins }],
      output: 'Number', colour: ARDUINO, tooltip: 'analogRead: 0–1023',
    },
    {
      type: 'time_delay', message0: 'wait %1 ms', args0: [{ type: 'input_value', name: 'MS', check: 'Number' }],
      inputsInline: true, previousStatement: null, nextStatement: null, colour: ARDUINO, tooltip: 'delay',
    },
    { type: 'time_millis', message0: 'milliseconds since start', output: 'Number', colour: ARDUINO, tooltip: 'millis()' },
    {
      type: 'math_map', message0: 'map %1 from %2 – %3 to %4 – %5',
      args0: ['VALUE', 'FROM_LOW', 'FROM_HIGH', 'TO_LOW', 'TO_HIGH'].map((name) => ({ type: 'input_value', name, check: 'Number' })),
      inputsInline: true, output: 'Number', colour: ARDUINO, tooltip: 'Re-scale a number from one range to another (whole numbers).',
    },
    {
      type: 'serial_begin', message0: 'start Serial at %1 baud',
      args0: [{ type: 'field_dropdown', name: 'BAUD', options: [['9600', '9600'], ['115200', '115200']] }],
      previousStatement: null, nextStatement: null, colour: SERIAL, tooltip: 'Serial.begin',
    },
    {
      type: 'serial_println', message0: 'print line %1', args0: [{ type: 'input_value', name: 'TEXT' }],
      previousStatement: null, nextStatement: null, colour: SERIAL, tooltip: 'Serial.println: shows in the Serial Monitor.',
    },
    {
      type: 'servo_write', message0: 'servo on pin %1 to %2 °',
      args0: [{ type: 'field_dropdown', name: 'PIN', options: allPins }, { type: 'input_value', name: 'ANGLE', check: 'Number' }],
      inputsInline: true, previousStatement: null, nextStatement: null, colour: MOTION, tooltip: 'Turn a servo to an angle (0–180°).',
    },
    {
      type: 'motor_drive', message0: 'motor IN1 %1 IN2 %2 EN %3 speed %4',
      args0: [
        { type: 'field_dropdown', name: 'IN1', options: digitalPins.slice(2) },
        { type: 'field_dropdown', name: 'IN2', options: digitalPins.slice(2) },
        { type: 'field_dropdown', name: 'EN', options: pwmPins },
        { type: 'input_value', name: 'SPEED', check: 'Number' },
      ],
      inputsInline: true, previousStatement: null, nextStatement: null, colour: MOTION, tooltip: 'Drive a DC motor through an L298N: speed −255 (reverse) … 255 (forward).',
    },
    {
      type: 'sensor_distance', message0: 'distance cm (TRIG %1 ECHO %2)',
      args0: [{ type: 'field_dropdown', name: 'TRIG', options: digitalPins.slice(2) }, { type: 'field_dropdown', name: 'ECHO', options: digitalPins.slice(2) }],
      output: 'Number', colour: SENSORS, tooltip: 'HC-SR04 ultrasonic distance in cm (999 if nothing in range).',
    },
    {
      type: 'sensor_button', message0: 'button on pin %1 pressed', args0: [{ type: 'field_dropdown', name: 'PIN', options: allPins }],
      output: 'Boolean', colour: SENSORS, tooltip: 'A button or limit switch wired to ground.',
    },
    {
      type: 'sensor_tilt', message0: 'IMU tilt %1 (°)', args0: [{ type: 'field_dropdown', name: 'AXIS', options: [['X', 'X'], ['Y', 'Y'], ['Z', 'Z']] }],
      output: 'Number', colour: SENSORS, tooltip: 'MPU-6050 tilt angle. Wire SDA → A4, SCL → A5.',
    },
  ])

  const g = javascriptGenerator
  const P = g.FUNCTION_NAME_PLACEHOLDER_
  const pin = (block: Blockly.Block, name = 'PIN') => block.getFieldValue(name) as string
  const value = (block: Blockly.Block, name: string, fallback = '0', order = Order.NONE) => g.valueToCode(block, name, order) || fallback

  g.forBlock['arduino_setup'] = (block) => `function setup() {\n${g.statementToCode(block, 'DO')}}\n`
  g.forBlock['arduino_loop'] = (block) => `function loop() {\n${g.statementToCode(block, 'DO')}}\n`
  g.forBlock['io_pinmode'] = (block) => `pinMode(${pin(block)}, ${block.getFieldValue('MODE')});\n`
  g.forBlock['io_digitalwrite'] = (block) => `digitalWrite(${pin(block)}, ${block.getFieldValue('STATE')});\n`
  g.forBlock['io_digitalread'] = (block) => [`digitalRead(${pin(block)}) == HIGH`, Order.EQUALITY]
  g.forBlock['io_analogwrite'] = (block) => `analogWrite(${pin(block)}, ${value(block, 'VALUE')});\n`
  g.forBlock['io_analogread'] = (block) => [`analogRead(${pin(block)})`, Order.FUNCTION_CALL]
  g.forBlock['time_delay'] = (block) => `delay(${value(block, 'MS')});\n`
  g.forBlock['time_millis'] = () => ['millis()', Order.FUNCTION_CALL]
  g.forBlock['math_map'] = (block) => [`map(${['VALUE', 'FROM_LOW', 'FROM_HIGH', 'TO_LOW', 'TO_HIGH'].map((n) => value(block, n)).join(', ')})`, Order.FUNCTION_CALL]
  g.forBlock['serial_begin'] = (block) => `Serial.begin(${block.getFieldValue('BAUD')});\n`
  g.forBlock['serial_println'] = (block) => `Serial.println(${value(block, 'TEXT', "''")});\n`
  g.forBlock['servo_write'] = (block) => {
    const p = pin(block)
    const name = g.provideFunction_(`servo_${p}`, `var ${P} = new Servo();`)
    return `if (!${name}.attached()) ${name}.attach(${p});\n${name}.write(${value(block, 'ANGLE')});\n`
  }
  g.forBlock['motor_drive'] = (block) => {
    const fn = g.provideFunction_('driveMotor', `function ${P}(in1, in2, en, speed) {
  pinMode(in1, OUTPUT);
  pinMode(in2, OUTPUT);
  digitalWrite(in1, speed > 0 ? HIGH : LOW);
  digitalWrite(in2, speed < 0 ? HIGH : LOW);
  analogWrite(en, Math.min(255, Math.abs(speed)));
}`)
    return `${fn}(${pin(block, 'IN1')}, ${pin(block, 'IN2')}, ${pin(block, 'EN')}, ${value(block, 'SPEED')});\n`
  }
  g.forBlock['sensor_distance'] = (block) => {
    const fn = g.provideFunction_('distanceCm', `function ${P}(trig, echo) {
  pinMode(trig, OUTPUT);
  pinMode(echo, INPUT);
  digitalWrite(trig, HIGH);
  delayMicroseconds(10);
  digitalWrite(trig, LOW);
  var t = pulseIn(echo, HIGH, 30000);
  return t == 0 ? 999 : t * 0.0343 / 2;
}`)
    return [`${fn}(${pin(block, 'TRIG')}, ${pin(block, 'ECHO')})`, Order.FUNCTION_CALL]
  }
  g.forBlock['sensor_button'] = (block) => {
    const fn = g.provideFunction_('buttonPressed', `function ${P}(pin) {
  pinMode(pin, INPUT_PULLUP);
  return digitalRead(pin) == LOW;
}`)
    return [`${fn}(${pin(block)})`, Order.FUNCTION_CALL]
  }
  g.forBlock['sensor_tilt'] = (block) => {
    const mpu = g.provideFunction_('mpu', `var ${P} = new MPU6050();`)
    const started = g.provideFunction_('imuStarted', `var ${P} = false;`)
    const fn = g.provideFunction_('imuTilt', `function ${P}(axis) {
  if (!${started}) { ${mpu}.begin(); ${started} = true; }
  ${mpu}.update();
  return axis == 'X' ? ${mpu}.getAngleX() : axis == 'Y' ? ${mpu}.getAngleY() : ${mpu}.getAngleZ();
}`)
    return [`${fn}('${block.getFieldValue('AXIS')}')`, Order.FUNCTION_CALL]
  }
}

const num = (n: number) => ({ shadow: { type: 'math_number', fields: { NUM: n } } })

export const TOOLBOX = {
  kind: 'categoryToolbox',
  contents: [
    {
      kind: 'category', name: 'Arduino', colour: ARDUINO,
      contents: [
        { kind: 'block', type: 'arduino_setup' },
        { kind: 'block', type: 'arduino_loop' },
        { kind: 'block', type: 'io_pinmode' },
        { kind: 'block', type: 'io_digitalwrite' },
        { kind: 'block', type: 'io_digitalread' },
        { kind: 'block', type: 'io_analogwrite', inputs: { VALUE: num(128) } },
        { kind: 'block', type: 'io_analogread' },
        { kind: 'block', type: 'time_delay', inputs: { MS: num(1000) } },
        { kind: 'block', type: 'time_millis' },
        { kind: 'block', type: 'math_map', inputs: { VALUE: num(512), FROM_LOW: num(0), FROM_HIGH: num(1023), TO_LOW: num(0), TO_HIGH: num(180) } },
      ],
    },
    {
      kind: 'category', name: 'Motors', colour: MOTION,
      contents: [
        { kind: 'block', type: 'servo_write', inputs: { ANGLE: num(90) } },
        { kind: 'block', type: 'motor_drive', inputs: { SPEED: num(200) } },
      ],
    },
    {
      kind: 'category', name: 'Sensors', colour: SENSORS,
      contents: [
        { kind: 'block', type: 'sensor_button' },
        { kind: 'block', type: 'sensor_distance' },
        { kind: 'block', type: 'sensor_tilt' },
      ],
    },
    {
      kind: 'category', name: 'Serial', colour: SERIAL,
      contents: [
        { kind: 'block', type: 'serial_begin' },
        { kind: 'block', type: 'serial_println', inputs: { TEXT: { shadow: { type: 'text', fields: { TEXT: 'hello' } } } } },
      ],
    },
    { kind: 'sep' },
    {
      kind: 'category', name: 'Logic', categorystyle: 'logic_category',
      contents: ['controls_if', 'logic_compare', 'logic_operation', 'logic_negate', 'logic_boolean', 'logic_ternary'].map((type) => ({ kind: 'block', type })),
    },
    {
      kind: 'category', name: 'Loops', categorystyle: 'loop_category',
      contents: [
        { kind: 'block', type: 'controls_repeat_ext', inputs: { TIMES: num(10) } },
        { kind: 'block', type: 'controls_whileUntil' },
        { kind: 'block', type: 'controls_for', inputs: { FROM: num(0), TO: num(180), BY: num(5) } },
        { kind: 'block', type: 'controls_flow_statements' },
      ],
    },
    {
      kind: 'category', name: 'Math', categorystyle: 'math_category',
      contents: [
        { kind: 'block', type: 'math_number' },
        { kind: 'block', type: 'math_arithmetic' },
        { kind: 'block', type: 'math_single' },
        { kind: 'block', type: 'math_round' },
        { kind: 'block', type: 'math_modulo' },
        { kind: 'block', type: 'math_constrain', inputs: { LOW: num(0), HIGH: num(255) } },
        { kind: 'block', type: 'math_random_int', inputs: { FROM: num(1), TO: num(100) } },
      ],
    },
    {
      kind: 'category', name: 'Text', categorystyle: 'text_category',
      contents: ['text', 'text_join', 'text_length'].map((type) => ({ kind: 'block', type })),
    },
    { kind: 'category', name: 'Variables', categorystyle: 'variable_category', custom: 'VARIABLE' },
    { kind: 'category', name: 'Functions', categorystyle: 'procedure_category', custom: 'PROCEDURE' },
  ],
}

/** A Blocks program to start from: blink the built-in LED. */
export const STARTER_BLOCKS = {
  blocks: {
    languageVersion: 0,
    blocks: [
      {
        type: 'arduino_setup', x: 24, y: 24,
        inputs: { DO: { block: { type: 'io_pinmode', fields: { PIN: '13', MODE: 'OUTPUT' } } } },
      },
      {
        type: 'arduino_loop', x: 24, y: 130,
        inputs: {
          DO: {
            block: {
              type: 'io_digitalwrite', fields: { PIN: '13', STATE: 'HIGH' },
              next: {
                block: {
                  type: 'time_delay', inputs: { MS: num(500) },
                  next: {
                    block: {
                      type: 'io_digitalwrite', fields: { PIN: '13', STATE: 'LOW' },
                      next: { block: { type: 'time_delay', inputs: { MS: num(500) } } },
                    },
                  },
                },
              },
            },
          },
        },
      },
    ],
  },
}

export function generateCode(ws: Blockly.Workspace): string {
  return javascriptGenerator.workspaceToCode(ws)
}
