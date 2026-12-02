/*
  Test setups ("test cases") saved with a design: the environment and the
  loads a design is tested under. Running a test never changes the design;
  it only reads it together with one of these setups.

  All values SI: m, s, N, N·m, kg, m/s².
*/
import { newId } from './ids'
import type { Vec3 } from './math'

export interface Load {
  id: string
  partId: string
  /** Where the load acts, in the part's local frame (m). */
  point: Vec3
  kind: 'force' | 'torque'
  /** Force (N) or torque (N·m) vector. */
  vector: Vec3
  /** 'local' = turns with the part (e.g. a thrust); 'world' = fixed direction (e.g. a hanging weight). */
  space: 'local' | 'world'
  /** constant: always on; step: switches on at `start`; ramp: grows from 0 at `start` to full over `rampTime`. */
  profile: 'constant' | 'step' | 'ramp'
  start: number
  rampTime: number
}

export interface DropWeight {
  id: string
  mass: number // kg
  /** The point it falls toward (m, world). */
  target: Vec3
  /** Height above the target it is released from (m). */
  height: number
}

export interface TestCase {
  id: string
  name: string
  duration: number // s
  gravity: Vec3 // m/s²
  ground: boolean
  friction: number // Coulomb μ, used for all contacts
  restitution: number // bounciness 0–1
  wind: { speed: number; direction: Vec3; airDensity: number }
  /** Raise the whole design this high before releasing it (drop test). */
  dropHeight: number
  /** Parts bolted to the world, like a test bench vise. */
  clamps: string[]
  loads: Load[]
  weights: DropWeight[]
  /** Physics steps per second. Higher is more accurate and slower. */
  stepRate: number
}

export const GRAVITY_PRESETS = [
  { id: 'earth', label: 'Earth', g: 9.80665 },
  { id: 'moon', label: 'Moon', g: 1.62 },
  { id: 'mars', label: 'Mars', g: 3.721 },
  { id: 'zero', label: 'None (space)', g: 0 },
] as const

export const STEP_RATES = [
  { value: 240, label: 'Fast (240 Hz)' },
  { value: 1000, label: 'Normal (1 kHz)' },
  { value: 4000, label: 'Fine (4 kHz)' },
]

export function newTestCase(name = 'Test 1'): TestCase {
  return {
    id: newId(),
    name,
    duration: 10,
    gravity: [0, -9.80665, 0],
    ground: true,
    friction: 0.6,
    restitution: 0.1,
    wind: { speed: 0, direction: [1, 0, 0], airDensity: 1.225 },
    dropHeight: 0,
    clamps: [],
    loads: [],
    weights: [],
    stepRate: 1000,
  }
}

/** How strong a load is at time t (0–1). */
export function loadFactor(load: Pick<Load, 'profile' | 'start' | 'rampTime'>, t: number): number {
  if (load.profile === 'constant') return 1
  if (t < load.start) return 0
  if (load.profile === 'step') return 1
  return load.rampTime > 0 ? Math.min((t - load.start) / load.rampTime, 1) : 1
}
