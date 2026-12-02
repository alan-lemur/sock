/*
  The structural-solver plug-in interface.

  The rest of SOCK never talks to a specific solver. It hands an
  `AssemblyAnalyzer` the loads on one rigid assembly (gravity, inertia, and
  forces at points on parts) and gets back stresses per part. Today the
  frame solver (frame.ts, through analysis/frameAnalyzer.ts) implements it.
  A future full 3D FEA solver can implement the same interface and plug in
  without changes to the editor, the physics, or the Results UI.
*/
import type { Vec3 } from '../core/math'

export type Trust = 'validated' | 'estimate' | 'rough' | 'not-checked'

export interface SolverInfo {
  id: string
  name: string
  /** What its results can be trusted for, shown in the app and in reports. */
  trust: Trust
  limits: string[]
}

/** A force (and optional moment) acting at a point on a part. Assembly (body) axes. */
export interface PointLoad {
  partId: string
  /** Which physics piece of the part (motion parts have two). */
  piece?: number
  point: Vec3
  force: Vec3
  moment?: Vec3
  source: string
}

/** Everything acting on one rigid assembly at one instant, in its own (body) axes. */
export interface AssemblyLoadCase {
  /** Gravity minus the acceleration of the assembly's origin (m/s², body axes). Together with
      omega and alpha this gives the inertia ("d'Alembert") load on every bit of mass. */
  gravity: Vec3
  /** Rigid-body motion, for inertia forces: angular velocity (rad/s) and acceleration (rad/s²). */
  omega: Vec3
  alpha: Vec3
  pointLoads: PointLoad[]
  /** A load scale (e.g. the assembly's weight) for judging the equilibrium check. */
  referenceLoad?: number
}

export type FailureMode = 'yield' | 'tension' | 'compression' | 'buckling' | 'connection'

export interface PartStress {
  partId: string
  /** Highest stress ÷ allowable over the part (1 = at its limit). */
  utilization: number
  mode: FailureMode
  /** Peak von Mises stress (Pa). */
  vonMises: number
  /** Utilization at stations along a beam (for coloring), base → tip. Empty for parts that aren't checked. */
  stations: number[]
  stationStress: number[]
  axial: number // N, tension +
  trust: Trust
}

export interface ConnectionForce {
  connectionId: string
  force: number // N
  moment: number // N·m
  /** Force ÷ rating (or moment ÷ rating), whichever is larger; NaN when the connection has no rating. */
  utilization: number
}

export interface AssemblyResult {
  parts: PartStress[]
  connections: ConnectionForce[]
  /** Leftover support reaction ÷ total load: should be ≈ 0 when the loads balance. */
  imbalance: number
}

export interface AssemblyAnalyzer {
  readonly info: SolverInfo
  analyze(loads: AssemblyLoadCase): AssemblyResult
}

export const FRAME_SOLVER_INFO: SolverInfo = {
  id: 'frame-dsm',
  name: '3D frame solver (direct stiffness method)',
  trust: 'validated',
  limits: [
    'Linear elastic, small deflections.',
    'Euler–Bernoulli beams: shear deformation is ignored (fine for slender members).',
    'Plates, blocks, wheels, gears and purchased parts are treated as rigid connectors; their own stress is not checked.',
    'Connections are rigid where parts meet; local stress at welds/bolts is not modeled.',
    'Buckling uses Euler’s formula on the whole member with effective-length factor K = 1.',
  ],
}
