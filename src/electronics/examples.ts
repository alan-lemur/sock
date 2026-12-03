/*
  Example programs for the Code panel. Each one says how to wire it.
  They are written like Arduino sketches, in JavaScript syntax:
  `let`/`const` instead of `int`/`float`, `function` instead of `void`.
*/
import { DEFAULT_PROGRAM } from '../core/electronicsParts'

export interface Example {
  name: string
  code: string
}

export const EXAMPLES: Example[] = [
  { name: 'Blink (built-in LED)', code: DEFAULT_PROGRAM },
  {
    name: 'Button turns on an LED',
    code: `// Wiring: Button → D2, LED → D13.
// A button wired to ground reads LOW while pressed (INPUT_PULLUP).
const BUTTON = 2;
const LED = 13;

function setup() {
  pinMode(BUTTON, INPUT_PULLUP);
  pinMode(LED, OUTPUT);
}

function loop() {
  const pressed = digitalRead(BUTTON) == LOW;
  digitalWrite(LED, pressed ? HIGH : LOW);
}
`,
  },
  {
    name: 'Servo sweep',
    code: `// Wiring: Servo signal → D9, Servo power → a 5–6 V battery.
const servo = new Servo();

function setup() {
  servo.attach(9);
}

function loop() {
  for (let angle = 0; angle <= 180; angle += 5) {
    servo.write(angle);
    delay(30);
  }
  for (let angle = 180; angle >= 0; angle -= 5) {
    servo.write(angle);
    delay(30);
  }
}
`,
  },
  {
    name: 'Knob controls a servo',
    code: `// Wiring: Potentiometer wiper → A0, Servo signal → D9.
const servo = new Servo();

function setup() {
  servo.attach(9);
}

function loop() {
  const value = analogRead(A0);          // 0–1023
  const angle = map(value, 0, 1023, 0, 180);
  servo.write(angle);
  delay(15);
}
`,
  },
  {
    name: 'DC motor with L298N driver',
    code: `// Wiring (L298N): IN1 → D7, IN2 → D8, ENA → D5 (PWM),
// OUT A → motor, motor power (VS) → battery.
const IN1 = 7, IN2 = 8, ENA = 5;

function drive(speed) {            // speed: -255 (full reverse) … 255 (full forward)
  digitalWrite(IN1, speed > 0 ? HIGH : LOW);
  digitalWrite(IN2, speed < 0 ? HIGH : LOW);
  analogWrite(ENA, Math.min(255, Math.abs(speed)));
}

function setup() {
  pinMode(IN1, OUTPUT);
  pinMode(IN2, OUTPUT);
  pinMode(ENA, OUTPUT);
  Serial.begin(9600);
}

function loop() {
  Serial.println("forward, half speed");
  drive(128);
  delay(2000);
  Serial.println("stop");
  drive(0);
  delay(1000);
  Serial.println("reverse, full speed");
  drive(-255);
  delay(2000);
  drive(0);
  delay(1000);
}
`,
  },
  {
    name: 'Ultrasonic distance',
    code: `// Wiring: HC-SR04 TRIG → D2, ECHO → D3. Points along its +Y.
const TRIG = 2, ECHO = 3;

function setup() {
  pinMode(TRIG, OUTPUT);
  pinMode(ECHO, INPUT);
  Serial.begin(9600);
}

function loop() {
  digitalWrite(TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG, HIGH);             // a 10 µs pulse starts a measurement
  delayMicroseconds(10);
  digitalWrite(TRIG, LOW);
  const echo = pulseIn(ECHO, HIGH, 30000); // µs for the sound to go and come back
  if (echo == 0) {
    Serial.println("nothing in range");
  } else {
    const cm = echo * 0.0343 / 2;
    Serial.print("distance: ");
    Serial.print(cm);
    Serial.println(" cm");
  }
  delay(100);
}
`,
  },
  {
    name: 'Stop before hitting a wall',
    code: `// A robot that drives forward and stops 20 cm from an obstacle.
// Wiring: HC-SR04 TRIG → D2, ECHO → D3;
// L298N IN1 → D7, IN2 → D8, ENA → D5, IN3 → D9, IN4 → D10, ENB → D6.
const TRIG = 2, ECHO = 3;

function distanceCm() {
  digitalWrite(TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG, LOW);
  const echo = pulseIn(ECHO, HIGH, 30000);
  return echo == 0 ? 999 : echo * 0.0343 / 2;
}

function motors(speed) {
  digitalWrite(7, speed > 0 ? HIGH : LOW);  digitalWrite(8, LOW);
  digitalWrite(9, speed > 0 ? HIGH : LOW);  digitalWrite(10, LOW);
  analogWrite(5, speed);
  analogWrite(6, speed);
}

function setup() {
  for (const pin of [7, 8, 9, 10, 5, 6, TRIG]) pinMode(pin, OUTPUT);
  pinMode(ECHO, INPUT);
  Serial.begin(9600);
}

function loop() {
  const d = distanceCm();
  if (d < 20) {
    motors(0);
    Serial.println("obstacle at " + d.toFixed(1) + " cm: stopped");
  } else {
    motors(180);
  }
  delay(50);
}
`,
  },
  {
    name: 'IMU tilt readout',
    code: `// Wiring: MPU-6050 SDA → A4, SCL → A5.
const mpu = new MPU6050();

function setup() {
  Serial.begin(115200);
  const status = mpu.begin();
  Serial.println(status == 0 ? "MPU-6050 found" : "MPU-6050 not found: check SDA/SCL");
}

function loop() {
  mpu.update();
  Serial.print("tilt X: ");
  Serial.print(mpu.getAngleX(), 1);
  Serial.print("  tilt Y: ");
  Serial.println(mpu.getAngleY(), 1);
  delay(200);
}
`,
  },
]
