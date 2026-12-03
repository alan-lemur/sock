/*
  The physics simulation of one test run.

  Steps:
    1. Split every part into pieces (sim/pieces.ts).
    2. Glue pieces joined by FIXED joints into rigid bodies ("clusters").
       Rapier's fixed joints are slightly springy, so merging is more stable
       and more honest. Clamped clusters become immovable bodies.
    3. Create rotating/sliding joints for hinges, motors, pistons, springs,
       and for Joint-tool hinges and sliders.
    4. Every step: apply motor torques, piston and spring forces, loads and
       wind as small impulses, then let Rapier move everything.

  Motor, piston and spring forces are computed HERE from the datasheet
  values (not by Rapier's built-in motors), so the physics model is in our
  own code where it can be tested and explained.

  Bodies are created with no rotation, so at the start every body's local
  axes match the world axes. That keeps joint setup simple.
  No React or three.js in this file; it also runs in tests.
*/
import RAPIER from '@dimforge/rapier3d-compat'
import type { Design, Part } from '../core/design'
import { add, dot, quatMultiply, rotate, scale, sub, type Quat, type Vec3 } from '../core/math'
import { loadFactor, type TestCase } from '../core/testSetup'
import { decompose, pieceHalfExtents, sideOf, type ActuatorKind, type Piece, type PieceRole } from './pieces'

let ready: Promise<void> | null = null
/** Load the physics engine (WebAssembly). Safe to call many times. */
export const initPhysics = () => (ready ??= RAPIER.init())

type RV = { x: number; y: number; z: number }
type RQ = RV & { w: number }
const v3 = (v: Vec3) => ({ x: v[0], y: v[1], z: v[2] })
const q4 = (q: Quat) => ({ x: q[0], y: q[1], z: q[2], w: q[3] })
const fromV = (v: RV): Vec3 => [v.x, v.y, v.z]
const fromQ = (q: RQ): Quat => [q.x, q.y, q.z, q.w]
const qInv = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]]
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const num = (p: Part, key: string) => Number(p.params[key])

const WIND_DRAG_COEFFICIENT = 1.1 // bluff body, rough
const PISTON_GAIN = 0.8 // fraction of the velocity error the piston corrects per step

export interface SimPiece extends Piece {
  name: string
  body: number
  /** Pose of the part's frame relative to its body's frame. */
  offsetPos: Vec3
  offsetRot: Quat
  halfExtents: Vec3
}

export interface SimActuator {
  partId: string
  name: string
  kind: ActuatorKind
  b1: number // base body
  b2: number // moving body
  anchor1: Vec3 // in body 1's frame
  anchor2: Vec3 // in body 2's frame
  axis: Vec3 // in body 1's frame
  part: Part
  /** Motors: applied voltage ÷ rated voltage (−1…1 from the Controls panel or keys; a motor driver may go beyond). */
  command: number
  /** Motors: no torque at all (the driver's outputs are off). Otherwise command 0 brakes. */
  coast: boolean
  /** Servos: the angle it is told to hold (rad from its starting position), or null = no signal (limp). */
  target: number | null
  /** Servos: supply voltage ÷ rated voltage (torque and speed scale with it). */
  supply: number
  hold: number | null
  /** Live readouts: angle (rad) or extension (m), and its rate. */
  position: number
  speed: number
  /** Torque (N·m) or force (N) the actuator applied in the last step. */
  effort: number
  /** Piece indices of the base and moving pieces. */
  p1: number
  p2: number
}

/** A rotating or sliding joint between two bodies (from a motion part or the Joint tool). */
export interface SimJoint {
  name: string
  kind: 'revolute' | 'prismatic'
  b1: number
  b2: number
  p1: number // piece on body 1
  p2: number // piece on body 2
  anchor1: Vec3 // body-1 frame
  anchor2: Vec3 // body-2 frame
  axis: Vec3 // body-1 frame
  /** The motion part or Joint-tool connection this joint comes from. */
  partId?: string
  connectionId?: string
}

/** A fixed connection INSIDE a rigid body (welded/bolted parts). The structural solver reports its forces. */
export interface InternalConnection {
  id: string
  body: number
  pieceA: number
  pieceB: number
  anchor: Vec3 // body frame
  name: string
}

/** A force/torque the simulation applied in a step (motor, piston, spring, load, wind). World axes. */
export interface Wrench {
  body: number
  piece: number
  point: Vec3
  force: Vec3
  torque: Vec3
  source: string
}

/** A contact force measured from Rapier (normal part only; friction is found by equilibrium). */
export interface ContactRecord {
  b1: number // −1 = ground
  b2: number
  piece1: number // −1 = ground or drop weight
  piece2: number
  point: Vec3
  normal: Vec3 // from 1 to 2, world
  force: number // N, pushes 2 away from 1
}

export const MOTION_STRIDE = 19

/** Something that runs alongside the physics every step (the electronics). */
export interface StepController {
  beforeStep(dt: number): void
  afterStep(dt: number): void
  /** Extra numbers to record with each frame (battery voltage...). */
  record?(): Float32Array
}

/** How sharply a servo pushes toward its target: full torque beyond this error (rad). */
const SERVO_BAND = (3 * Math.PI) / 180

export interface ForceRecord {
  /** MOTION_STRIDE per body: center of mass (world), linear acc., angular acc., angular velocity,
      world inertia tensor (xx, xy, xz, yy, yz, zz), mass. */
  motion: Float64Array
  wrenches: Wrench[]
  contacts: ContactRecord[]
}

export interface SimWeight {
  id: string
  body: number
  size: number
}

export interface Frame {
  t: number
  poses: Float32Array // 7 numbers per body: x y z qx qy qz qw
  actuators: Float32Array // 3 numbers per actuator: position, speed, effort
  forces?: ForceRecord
  /** Electronics readings (see ElectronicsSystem.channels). */
  extra?: Float32Array
}

export class Simulation {
  readonly world: RAPIER.World
  readonly bodies: RAPIER.RigidBody[] = []
  readonly pieces: SimPiece[] = []
  readonly actuators: SimActuator[] = []
  readonly weights: SimWeight[] = []
  readonly warnings: string[] = []
  /** Accuracy notes that don't need attention for most tests. */
  readonly notes: string[] = []
  readonly frames: Frame[] = []
  readonly joints: SimJoint[] = []
  readonly internalConnections: InternalConnection[] = []
  readonly clampedParts: Set<string>
  readonly dt: number
  private colliders: { collider: RAPIER.Collider; body: number; piece: number }[] = []
  private capture: Wrench[] | null = null
  t = 0
  /** The electronics, if the design has any. */
  controller: StepController | null = null
  private nextFrame = 0
  private readonly test: TestCase
  private readonly frameInterval = 1 / 60

  static async create(design: Design, test: TestCase): Promise<Simulation> {
    await initPhysics()
    return new Simulation(design, test)
  }

  private constructor(design: Design, test: TestCase) {
    this.test = test
    this.clampedParts = new Set(test.clamps)
    this.dt = 1 / test.stepRate
    this.world = new RAPIER.World(v3(test.gravity))
    this.world.timestep = this.dt
    this.world.integrationParameters.lengthUnit = 0.1 // parts are often mm-sized: tighten contact tolerances
    this.world.integrationParameters.numSolverIterations = 8

    // Drop test: lift the whole design.
    const lift: Vec3 = [0, test.dropHeight, 0]
    const parts: Part[] = design.parts.map((p) => ({ ...p, position: add(p.position, lift) }))
    const partById = new Map(parts.map((p) => [p.id, p]))

    // 1. Pieces
    const all: Piece[] = []
    const index = new Map<string, number>() // "partId:role" -> piece index
    const actuatorDefs: { def: NonNullable<ReturnType<typeof decompose>['actuator']>; part: Part }[] = []
    for (const part of parts) {
      const { pieces, actuator } = decompose(part)
      for (const pc of pieces) {
        index.set(`${part.id}:${pc.role}`, all.length)
        all.push(pc)
      }
      if (actuator) actuatorDefs.push({ def: actuator, part })
    }
    const pieceAt = (partId: string, anchorWorld: Vec3): number => {
      const part = partById.get(partId)!
      const local = rotate(qInv(part.rotation), sub(anchorWorld, part.position))
      const role: PieceRole = sideOf(part, local)
      return index.get(`${partId}:${role}`)!
    }
    const mainPiece = (partId: string): number => index.get(`${partId}:whole`) ?? index.get(`${partId}:base`)!

    // 2. Clusters (union-find over pieces joined by fixed joints)
    const parent = all.map((_, i) => i)
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
    const union = (a: number, b: number) => (parent[find(a)] = find(b))
    for (const c of design.connections) {
      if (c.type !== 'fixed') continue
      const anchor = add(c.anchor, lift)
      union(pieceAt(c.a, anchor), pieceAt(c.b, anchor))
    }
    const clampedRoots = new Set(test.clamps.filter((id) => partById.has(id)).map((id) => find(mainPiece(id))))

    const clusters = new Map<number, number[]>()
    all.forEach((_, i) => {
      const r = find(i)
      clusters.set(r, [...(clusters.get(r) ?? []), i])
    })

    const pieceBody = new Array<number>(all.length)
    const bodyOrigin: Vec3[] = []
    for (const [root, members] of clusters) {
      const origin = partById.get(all[members[0]].partId)!.position
      const desc = clampedRoots.has(root) ? RAPIER.RigidBodyDesc.fixed() : RAPIER.RigidBodyDesc.dynamic().setCanSleep(false)
      desc.setTranslation(origin[0], origin[1], origin[2])
      const body = this.world.createRigidBody(desc)
      const bodyIndex = this.bodies.length
      this.bodies.push(body)
      bodyOrigin.push(origin)

      for (const i of members) {
        const pc = all[i]
        const part = partById.get(pc.partId)!
        const offsetPos = sub(part.position, origin)
        const offsetRot = part.rotation
        pieceBody[i] = bodyIndex
        this.pieces.push({ ...pc, name: part.name, body: bodyIndex, offsetPos, offsetRot, halfExtents: pieceHalfExtents(pc) })
        pc.shapes.forEach((shape, k) => {
          const pos = add(offsetPos, rotate(offsetRot, shape.position))
          const rot = quatMultiply(offsetRot, shape.rotation)
          let cd: RAPIER.ColliderDesc
          if (shape.type === 'box') cd = RAPIER.ColliderDesc.cuboid(...shape.half)
          else if (shape.round) cd = RAPIER.ColliderDesc.roundCylinder(shape.halfHeight - shape.round, shape.radius - shape.round, shape.round)
          else cd = RAPIER.ColliderDesc.cylinder(shape.halfHeight, shape.radius)
          cd.setTranslation(pos[0], pos[1], pos[2]).setRotation(q4(rot)).setFriction(test.friction).setRestitution(test.restitution)
          if (k === 0) {
            // All of the piece's mass sits on its first shape, expressed in that shape's frame.
            const com = add(offsetPos, rotate(offsetRot, pc.comLocal))
            cd.setMassProperties(pc.mass, v3(rotate(qInv(rot), sub(com, pos))), v3(pc.inertia), q4(qInv(shape.rotation)))
          } else {
            cd.setDensity(0)
          }
          const collider = this.world.createCollider(cd, body)
          this.colliders.push({ collider, body: bodyIndex, piece: this.pieces.length - 1 })
        })
      }
    }
    // this.pieces is in cluster order; keep a lookup from the original index.
    const simPieceOf = new Map<number, number>()
    {
      let k = 0
      for (const [, members] of clusters) for (const i of members) simPieceOf.set(i, k++)
    }
    this.pieceIndex = (partId: string) => simPieceOf.get(mainPiece(partId))!
    const simPieceAt = (partId: string, anchorWorld: Vec3) => simPieceOf.get(pieceAt(partId, anchorWorld))!

    for (const c of design.connections) {
      if (c.type !== 'fixed') continue
      const anchor = add(c.anchor, lift)
      const pa = simPieceAt(c.a, anchor)
      const pb = simPieceAt(c.b, anchor)
      if (pa === pb) continue
      const body = this.pieces[pa].body
      this.internalConnections.push({
        id: c.id, body, pieceA: pa, pieceB: pb,
        anchor: sub(anchor, bodyOrigin[body]),
        name: `${partById.get(c.a)!.name} ↔ ${partById.get(c.b)!.name}`,
      })
    }

    // 3. Joints
    const makeJoint = (
      kind: 'revolute' | 'prismatic', b1: number, b2: number, anchorW: Vec3, axisW: Vec3, limits: [number, number] | undefined,
      info: { name: string; p1: number; p2: number; partId?: string; connectionId?: string },
    ) => {
      const a1 = sub(anchorW, bodyOrigin[b1])
      const a2 = sub(anchorW, bodyOrigin[b2])
      this.joints.push({ kind, b1, b2, anchor1: a1, anchor2: a2, axis: axisW, ...info })
      const data = kind === 'revolute' ? RAPIER.JointData.revolute(v3(a1), v3(a2), v3(axisW)) : RAPIER.JointData.prismatic(v3(a1), v3(a2), v3(axisW))
      const joint = this.world.createImpulseJoint(data, this.bodies[b1], this.bodies[b2], true) as RAPIER.RevoluteImpulseJoint
      joint.setContactsEnabled(false)
      if (limits) joint.setLimits(limits[0], limits[1])
      return { a1, a2 }
    }

    for (const { def, part } of actuatorDefs) {
      const b1 = pieceBody[index.get(`${part.id}:base`)!]
      const b2 = pieceBody[index.get(`${part.id}:moving`)!]
      if (b1 === b2) {
        this.warnings.push(`${part.name} can't move: both of its sides are fixed to the same rigid assembly.`)
        continue
      }
      if (this.bodies[b1].isFixed() && this.bodies[b2].isFixed()) {
        this.warnings.push(`${part.name} can't move: both sides are clamped.`)
        continue
      }
      const anchorW = add(part.position, rotate(part.rotation, def.anchor))
      const axisW = rotate(part.rotation, def.axis)
      const p1 = simPieceOf.get(index.get(`${part.id}:base`)!)!
      const p2 = simPieceOf.get(index.get(`${part.id}:moving`)!)!
      const { a1, a2 } = makeJoint(def.kind === 'motor' || def.kind === 'hinge' || def.kind === 'servo' ? 'revolute' : 'prismatic', b1, b2, anchorW, axisW, def.limits, { name: part.name, p1, p2, partId: part.id })
      this.actuators.push({ partId: part.id, name: part.name, kind: def.kind, b1, b2, anchor1: a1, anchor2: a2, axis: axisW, part, command: 0, coast: false, target: null, supply: 1, hold: null, position: 0, speed: 0, effort: 0, p1, p2 })
    }

    for (const c of design.connections) {
      if (c.type === 'fixed') continue
      const anchor = add(c.anchor, lift)
      const b1 = pieceBody[pieceAt(c.a, anchor)]
      const b2 = pieceBody[pieceAt(c.b, anchor)]
      const names = `${partById.get(c.a)!.name} ↔ ${partById.get(c.b)!.name}`
      if (b1 === b2) {
        this.warnings.push(`The ${c.type} joint ${names} can't move: both parts are in the same rigid assembly.`)
        continue
      }
      const len = Math.hypot(...c.axis) || 1
      makeJoint(c.type === 'hinge' ? 'revolute' : 'prismatic', b1, b2, anchor, scale(c.axis, 1 / len), undefined, {
        name: `${c.type === 'hinge' ? 'Hinge' : 'Slider'} ${names}`,
        p1: simPieceAt(c.a, anchor),
        p2: simPieceAt(c.b, anchor),
        connectionId: c.id,
      })
    }

    // 4. Ground and drop weights
    if (test.ground) {
      const ground = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
      const collider = this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(500, 0.5, 500).setTranslation(0, -0.5, 0).setFriction(test.friction).setRestitution(test.restitution),
        ground,
      )
      this.colliders.push({ collider, body: -1, piece: -1 })
    }
    for (const w of test.weights) {
      const size = Math.cbrt(w.mass / 7850) // a steel cube of that mass
      const pos = add(w.target, [0, w.height + size / 2, 0])
      const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setCanSleep(false).setTranslation(pos[0], pos[1], pos[2]))
      const I = (w.mass * size * size) / 6
      const collider = this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(size / 2, size / 2, size / 2)
          .setMassProperties(w.mass, { x: 0, y: 0, z: 0 }, { x: I, y: I, z: I }, { x: 0, y: 0, z: 0, w: 1 })
          .setFriction(test.friction)
          .setRestitution(test.restitution),
        body,
      )
      this.colliders.push({ collider, body: this.bodies.length, piece: -1 })
      this.weights.push({ id: w.id, body: this.bodies.length, size })
      this.bodies.push(body)
      bodyOrigin.push(pos)
    }

    this.checkStability()
    this.record()
  }

  /** Index into `pieces` of a part's main (or base) piece. */
  readonly pieceIndex: (partId: string) => number

  private checkStability() {
    for (const a of this.actuators) {
      if (a.kind === 'motor') {
        // Spin-up time constant τ = I·ω₀/T_stall. Fewer than ~20 steps per τ makes timing inaccurate.
        const axis = a.axis
        const invI = this.invInertiaAbout(a.b1, axis) + this.invInertiaAbout(a.b2, axis)
        const w0 = num(a.part, 'noLoadSpeed')
        const tau = invI > 0 ? (w0 / num(a.part, 'stallTorque')) / invI : Infinity
        if (tau < 20 * this.dt) {
          this.notes.push(`${a.name} reaches full speed in about ${(tau * 1000).toFixed(1)} ms, which is only ${Math.max(1, Math.round(tau / this.dt))} steps. Use a finer step rate for accurate spin-up timing.`)
        }
      }
      if (a.kind !== 'spring') continue
      const meff = 1 / (this.bodies[a.b1].invMass() + this.bodies[a.b2].invMass())
      const k = num(a.part, 'stiffness')
      const c = num(a.part, 'damping')
      if (Math.sqrt(k / meff) * this.dt > 0.3 || (c * this.dt) / meff > 0.5) {
        this.warnings.push(`${a.name} is very stiff for how light its parts are. Use a finer step rate (Test Setup) for accurate results.`)
      }
    }
  }

  setCommand(partId: string, value: number) {
    const a = this.actuators.find((x) => x.partId === partId)
    if (a) a.command = clamp(value, -1, 1)
  }

  /* ---------- small helpers ---------- */

  bodyPose(b: number): { position: Vec3; rotation: Quat } {
    const body = this.bodies[b]
    return { position: fromV(body.translation()), rotation: fromQ(body.rotation()) }
  }

  private toWorld(b: number, local: Vec3): Vec3 {
    const { position, rotation } = this.bodyPose(b)
    return add(position, rotate(rotation, local))
  }

  get gravity(): Vec3 {
    return this.test.gravity
  }

  angularVelocity(b: number): Vec3 {
    return fromV(this.bodies[b].angvel())
  }

  /** Velocity of a point fixed to body b (world), m/s. */
  pointVelocity(b: number, point: Vec3): Vec3 {
    return this.velocityAt(b, point)
  }

  /** Distance along a ray to the nearest collider (ground included), ignoring one body. null = nothing within maxDist. */
  castRay(origin: Vec3, dir: Vec3, maxDist: number, excludeBody: number): number | null {
    const ray = new RAPIER.Ray(v3(origin), v3(dir))
    if (this.t === 0) {
      // Rapier's scene index is only built by the first step: check each collider directly until then.
      let best: number | null = null
      for (const c of this.colliders) {
        if (excludeBody >= 0 && c.body === excludeBody) continue
        const toi = c.collider.castRay(ray, maxDist, true)
        if (toi >= 0 && (best === null || toi < best)) best = toi
      }
      return best
    }
    const hit = this.world.castRay(ray, maxDist, true, undefined, undefined, undefined, excludeBody >= 0 ? this.bodies[excludeBody] : undefined)
    return hit ? hit.timeOfImpact : null
  }

  private velocityAt(b: number, point: Vec3): Vec3 {
    const body = this.bodies[b]
    if (body.isFixed()) return [0, 0, 0]
    const r = sub(point, fromV(body.worldCom()))
    return add(fromV(body.linvel()), cross(fromV(body.angvel()), r))
  }

  /** World inertia tensor (xx, xy, xz, yy, yz, zz) about the center of mass, from the principal values. */
  worldInertia(b: number): [number, number, number, number, number, number] {
    const body = this.bodies[b]
    const p = fromV(body.principalInertia())
    const q = quatMultiply(fromQ(body.rotation()), fromQ(body.principalInertiaLocalFrame()))
    const ax = [rotate(q, [1, 0, 0]), rotate(q, [0, 1, 0]), rotate(q, [0, 0, 1])]
    const I = (r: number, c: number) => ax.reduce((s, a, k) => s + p[k] * a[r] * a[c], 0)
    return [I(0, 0), I(0, 1), I(0, 2), I(1, 1), I(1, 2), I(2, 2)]
  }

  private invInertiaAbout(b: number, axis: Vec3): number {
    const body = this.bodies[b]
    if (body.isFixed()) return 0
    // 1/I about an axis, using the principal axes: Σ (axis·eₖ)² / Iₖ.
    const p = fromV(body.principalInertia())
    const q = quatMultiply(fromQ(body.rotation()), fromQ(body.principalInertiaLocalFrame()))
    return [0, 1, 2].reduce((s, k) => {
      const e: Vec3 = [0, 0, 0]
      e[k] = 1
      const c = dot(axis, rotate(q, e))
      return s + (p[k] > 0 ? (c * c) / p[k] : 0)
    }, 0)
  }

  /** World pose of a piece's part frame (where its mesh is drawn). */
  piecePose(i: number): { position: Vec3; rotation: Quat } {
    const pc = this.pieces[i]
    const { position, rotation } = this.bodyPose(pc.body)
    return { position: add(position, rotate(rotation, pc.offsetPos)), rotation: quatMultiply(rotation, pc.offsetRot) }
  }

  /* ---------- one physics step ---------- */

  step() {
    const dt = this.dt
    const recording = this.t + dt + 1e-9 >= this.nextFrame
    let before: Vec3[] | null = null
    if (recording) {
      this.capture = []
      before = this.bodies.flatMap((b) => [fromV(b.linvel()), fromV(b.angvel())])
    }
    this.controller?.beforeStep(dt)
    for (const a of this.actuators) this.applyActuator(a, dt)
    this.applyLoads(dt)
    this.applyWind(dt)
    this.world.step()
    this.t += dt
    for (const a of this.actuators) this.readActuator(a)
    this.controller?.afterStep(dt)
    if (recording) {
      const forces = this.captureForces(before!, dt)
      this.capture = null
      this.record(forces)
    }
  }

  private push(body: number, piece: number, point: Vec3, force: Vec3, torque: Vec3, source: string) {
    this.capture?.push({ body, piece, point, force, torque, source })
  }

  /** After a recorded step: body accelerations and Rapier's contact forces. */
  private captureForces(before: Vec3[], dt: number): ForceRecord {
    const motion = new Float64Array(this.bodies.length * MOTION_STRIDE)
    this.bodies.forEach((b, i) => {
      const v = fromV(b.linvel()), w = fromV(b.angvel())
      const a = scale(sub(v, before[i * 2]), 1 / dt)
      const alpha = scale(sub(w, before[i * 2 + 1]), 1 / dt)
      const fixed = b.isFixed()
      const I = fixed ? null : this.worldInertia(i)
      motion.set([
        ...fromV(b.worldCom()),
        ...(fixed ? [0, 0, 0] : a),
        ...(fixed ? [0, 0, 0] : alpha),
        ...w,
        ...(I ?? [0, 0, 0, 0, 0, 0]),
        fixed ? 0 : b.mass(),
      ], i * MOTION_STRIDE)
    })
    const contacts: ContactRecord[] = []
    const info = new Map(this.colliders.map((c) => [c.collider.handle, c]))
    for (const c1 of this.colliders) {
      if (c1.body < 0) continue
      this.world.contactPairsWith(c1.collider, (other) => {
        const c2 = info.get(other.handle)
        if (!c2 || (c2.body >= 0 && other.handle < c1.collider.handle)) return // each pair once
        this.world.contactPair(c1.collider, other, (manifold, flipped) => {
          // The manifold's "collider 1" is c1 unless flipped.
          const first = flipped ? other : c1.collider
          let n = fromV(manifold.normal())
          if (flipped) n = scale(n, -1) // now points from c1 to c2
          const pos = fromV(first.translation())
          const rot = fromQ(first.rotation())
          for (let k = 0; k < manifold.numContacts(); k++) {
            const impulse = manifold.contactImpulse(k)
            if (!(impulse > 0)) continue
            const local = manifold.localContactPoint1(k)
            if (!local) continue
            contacts.push({
              b1: c1.body, b2: c2.body, piece1: c1.piece, piece2: c2.piece,
              point: add(pos, rotate(rot, fromV(local))),
              normal: n,
              force: impulse / dt,
            })
          }
        })
      })
    }
    return { motion, wrenches: this.capture ?? [], contacts }
  }

  /** Run until time t (s). */
  runUntil(t: number) {
    while (this.t < t - 1e-12) this.step()
  }

  private applyActuator(a: SimActuator, dt: number) {
    const b1 = this.bodies[a.b1]
    const b2 = this.bodies[a.b2]
    const axis = rotate(fromQ(b1.rotation()), a.axis)

    if (a.kind === 'motor' || a.kind === 'servo') {
      // DC motor line: T = Tstall · (command − ω/ω₀). The command is voltage ÷ rated voltage.
      // A servo is the same kind of motor with its own controller: command = how far it is
      // from its target (full beyond SERVO_BAND), times its supply voltage ÷ rated voltage.
      const servo = a.kind === 'servo'
      let command = a.command
      if (servo) command = a.target === null ? NaN : clamp((a.target - a.position) / SERVO_BAND, -1, 1) * a.supply
      if (a.coast || Number.isNaN(command)) {
        a.effort = 0
        return
      }
      const stall = num(a.part, 'stallTorque')
      const w0 = num(a.part, servo ? 'speed' : 'noLoadSpeed')
      const w = dot(sub(fromV(b2.angvel()), fromV(b1.angvel())), axis)
      const peak = stall * Math.max(1, Math.abs(servo ? a.supply : command))
      let torque = w0 > 0 ? stall * (command - w / w0) : stall * command
      torque = clamp(torque, -peak, peak)
      let impulse = torque * dt
      if (w0 > 0) {
        // Never push past the speed the motor would settle at in one step (keeps light shafts stable).
        const invI = this.invInertiaAbout(a.b1, axis) + this.invInertiaAbout(a.b2, axis)
        if (invI > 0) {
          const limit = Math.abs((command * w0 - w) / invI)
          impulse = clamp(impulse, -limit, limit)
        }
      }
      b2.applyTorqueImpulse(v3(scale(axis, impulse)), true)
      b1.applyTorqueImpulse(v3(scale(axis, -impulse)), true)
      a.effort = impulse / dt
      if (this.capture) {
        const at = this.toWorld(a.b1, a.anchor1)
        this.push(a.b2, a.p2, at, [0, 0, 0], scale(axis, a.effort), `${a.name} torque`)
        this.push(a.b1, a.p1, at, [0, 0, 0], scale(axis, -a.effort), `${a.name} torque`)
      }
      return
    }

    if (a.kind === 'piston' || a.kind === 'spring') {
      const p1 = this.toWorld(a.b1, a.anchor1)
      const p2 = this.toWorld(a.b2, a.anchor2)
      const x = dot(sub(p2, p1), axis)
      const v = dot(sub(this.velocityAt(a.b2, p2), this.velocityAt(a.b1, p1)), axis)
      let impulse: number
      if (a.kind === 'spring') {
        impulse = -(num(a.part, 'stiffness') * x + num(a.part, 'damping') * v) * dt
      } else {
        // Velocity servo with a force limit: moves at `speed` while commanded, holds position otherwise.
        const speed = num(a.part, 'speed')
        let target: number
        if (a.command !== 0) {
          target = a.command * speed
          a.hold = null
        } else {
          a.hold ??= x
          target = clamp((a.hold - x) * 50, -speed, speed)
        }
        const meff = 1 / (b1.invMass() + b2.invMass())
        const fmax = num(a.part, 'maxForce')
        impulse = clamp(meff * (target - v) * PISTON_GAIN, -fmax * dt, fmax * dt)
      }
      b2.applyImpulseAtPoint(v3(scale(axis, impulse)), v3(p2), true)
      b1.applyImpulseAtPoint(v3(scale(axis, -impulse)), v3(p1), true)
      a.effort = impulse / dt
      if (this.capture) {
        const label = a.kind === 'spring' ? `${a.name} spring force` : `${a.name} push`
        this.push(a.b2, a.p2, p2, scale(axis, a.effort), [0, 0, 0], label)
        this.push(a.b1, a.p1, p1, scale(axis, -a.effort), [0, 0, 0], label)
      }
    }
  }

  private readActuator(a: SimActuator) {
    const b1 = this.bodies[a.b1]
    const b2 = this.bodies[a.b2]
    const r1 = fromQ(b1.rotation())
    const axis = rotate(r1, a.axis)
    if (a.kind === 'motor' || a.kind === 'hinge' || a.kind === 'servo') {
      const rel = quatMultiply(qInv(r1), fromQ(b2.rotation()))
      a.position = 2 * Math.atan2(dot([rel[0], rel[1], rel[2]], a.axis), rel[3])
      a.speed = dot(sub(fromV(b2.angvel()), fromV(b1.angvel())), axis)
    } else {
      const p1 = this.toWorld(a.b1, a.anchor1)
      const p2 = this.toWorld(a.b2, a.anchor2)
      a.position = dot(sub(p2, p1), axis)
      a.speed = dot(sub(this.velocityAt(a.b2, p2), this.velocityAt(a.b1, p1)), axis)
    }
  }

  private applyLoads(dt: number) {
    for (const load of this.test.loads) {
      const pi = this.pieceIndex(load.partId)
      if (pi === undefined) continue
      const pc = this.pieces[pi]
      const body = this.bodies[pc.body]
      const f = loadFactor(load, this.t)
      if (f === 0) continue
      const { rotation } = this.bodyPose(pc.body)
      const vec = load.space === 'local' ? rotate(rotation, rotate(pc.offsetRot, load.vector)) : load.vector
      const impulse = scale(vec, f * dt)
      const point = this.toWorld(pc.body, add(pc.offsetPos, rotate(pc.offsetRot, load.point)))
      const label = `${load.kind === 'torque' ? 'Torque' : 'Load'} on ${pc.name}`
      if (load.kind === 'torque') {
        body.applyTorqueImpulse(v3(impulse), true)
        this.push(pc.body, pi, point, [0, 0, 0], scale(vec, f), label)
      } else {
        body.applyImpulseAtPoint(v3(impulse), v3(point), true)
        this.push(pc.body, pi, point, scale(vec, f), [0, 0, 0], label)
      }
    }
  }

  private applyWind(dt: number) {
    const { speed, direction, airDensity } = this.test.wind
    if (speed <= 0) return
    const len = Math.hypot(...direction) || 1
    const windV = scale(direction, speed / len)
    for (const [pi, pc] of this.pieces.entries()) {
      const body = this.bodies[pc.body]
      if (body.isFixed()) continue
      const com = this.toWorld(pc.body, add(pc.offsetPos, rotate(pc.offsetRot, pc.comLocal)))
      const rel = sub(windV, this.velocityAt(pc.body, com))
      const s = Math.hypot(...rel)
      if (s < 1e-6) continue
      // Projected area of the piece's bounding box, seen from the wind.
      const d = rotate(qInv(quatMultiply(fromQ(body.rotation()), pc.offsetRot)), scale(rel, 1 / s))
      const [hx, hy, hz] = pc.halfExtents
      const area = 4 * (hy * hz * Math.abs(d[0]) + hx * hz * Math.abs(d[1]) + hx * hy * Math.abs(d[2]))
      const force = scale(rel, 0.5 * airDensity * WIND_DRAG_COEFFICIENT * area * s)
      body.applyImpulseAtPoint(v3(scale(force, dt)), v3(com), true)
      this.push(pc.body, pi, com, force, [0, 0, 0], 'Wind')
    }
  }

  /* ---------- recording for the timeline ---------- */

  private record(forces?: ForceRecord) {
    const poses = new Float32Array(this.bodies.length * 7)
    this.bodies.forEach((b, i) => {
      const t = b.translation()
      const r = b.rotation()
      poses.set([t.x, t.y, t.z, r.x, r.y, r.z, r.w], i * 7)
    })
    const actuators = new Float32Array(this.actuators.length * 3)
    this.actuators.forEach((a, i) => actuators.set([a.position, a.speed, a.effort], i * 3))
    this.frames.push({ t: this.t, poses, actuators, forces, extra: this.controller?.record?.() })
    this.nextFrame = this.frames.length * this.frameInterval
  }

  dispose() {
    this.world.free()
  }
}
