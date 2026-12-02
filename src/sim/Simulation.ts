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
  /** -1…1 from the Controls panel or keys. */
  command: number
  hold: number | null
  /** Live readouts: angle (rad) or extension (m), and its rate. */
  position: number
  speed: number
}

export interface SimWeight {
  id: string
  body: number
  size: number
}

export interface Frame {
  t: number
  poses: Float32Array // 7 numbers per body: x y z qx qy qz qw
  actuators: Float32Array // 2 numbers per actuator: position, speed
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
  readonly dt: number
  t = 0
  private nextFrame = 0
  private readonly test: TestCase
  private readonly frameInterval = 1 / 60

  static async create(design: Design, test: TestCase): Promise<Simulation> {
    await initPhysics()
    return new Simulation(design, test)
  }

  private constructor(design: Design, test: TestCase) {
    this.test = test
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
          this.world.createCollider(cd, body)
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

    // 3. Joints
    const makeJoint = (kind: 'revolute' | 'prismatic', b1: number, b2: number, anchorW: Vec3, axisW: Vec3, limits?: [number, number]) => {
      const a1 = sub(anchorW, bodyOrigin[b1])
      const a2 = sub(anchorW, bodyOrigin[b2])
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
      const { a1, a2 } = makeJoint(def.kind === 'motor' || def.kind === 'hinge' ? 'revolute' : 'prismatic', b1, b2, anchorW, axisW, def.limits)
      this.actuators.push({ partId: part.id, name: part.name, kind: def.kind, b1, b2, anchor1: a1, anchor2: a2, axis: axisW, part, command: 0, hold: null, position: 0, speed: 0 })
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
      makeJoint(c.type === 'hinge' ? 'revolute' : 'prismatic', b1, b2, anchor, scale(c.axis, 1 / len))
    }

    // 4. Ground and drop weights
    if (test.ground) {
      const ground = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(500, 0.5, 500).setTranslation(0, -0.5, 0).setFriction(test.friction).setRestitution(test.restitution),
        ground,
      )
    }
    for (const w of test.weights) {
      const size = Math.cbrt(w.mass / 7850) // a steel cube of that mass
      const pos = add(w.target, [0, w.height + size / 2, 0])
      const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setCanSleep(false).setTranslation(pos[0], pos[1], pos[2]))
      const I = (w.mass * size * size) / 6
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(size / 2, size / 2, size / 2)
          .setMassProperties(w.mass, { x: 0, y: 0, z: 0 }, { x: I, y: I, z: I }, { x: 0, y: 0, z: 0, w: 1 })
          .setFriction(test.friction)
          .setRestitution(test.restitution),
        body,
      )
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
        const tau = invI > 0 ? (num(a.part, 'noLoadSpeed') / num(a.part, 'stallTorque')) / invI : Infinity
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

  private velocityAt(b: number, point: Vec3): Vec3 {
    const body = this.bodies[b]
    if (body.isFixed()) return [0, 0, 0]
    const r = sub(point, fromV(body.worldCom()))
    return add(fromV(body.linvel()), cross(fromV(body.angvel()), r))
  }

  private invInertiaAbout(b: number, axis: Vec3): number {
    const body = this.bodies[b]
    if (body.isFixed()) return 0
    const m = body.effectiveWorldInvInertia()
    const [x, y, z] = axis
    return m.m11 * x * x + m.m22 * y * y + m.m33 * z * z + 2 * (m.m12 * x * y + m.m13 * x * z + m.m23 * y * z)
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
    for (const a of this.actuators) this.applyActuator(a, dt)
    this.applyLoads(dt)
    this.applyWind(dt)
    this.world.step()
    this.t += dt
    for (const a of this.actuators) this.readActuator(a)
    if (this.t + 1e-9 >= this.nextFrame) this.record()
  }

  /** Run until time t (s). */
  runUntil(t: number) {
    while (this.t < t - 1e-12) this.step()
  }

  private applyActuator(a: SimActuator, dt: number) {
    const b1 = this.bodies[a.b1]
    const b2 = this.bodies[a.b2]
    const axis = rotate(fromQ(b1.rotation()), a.axis)

    if (a.kind === 'motor') {
      // DC motor line: T = Tstall · (command − ω/ω₀), limited to ±Tstall.
      const stall = num(a.part, 'stallTorque')
      const w0 = num(a.part, 'noLoadSpeed')
      const w = dot(sub(fromV(b2.angvel()), fromV(b1.angvel())), axis)
      let torque = w0 > 0 ? stall * (a.command - w / w0) : stall * a.command
      torque = clamp(torque, -stall, stall)
      let impulse = torque * dt
      if (w0 > 0) {
        // Never push past the speed the motor would settle at in one step (keeps light shafts stable).
        const invI = this.invInertiaAbout(a.b1, axis) + this.invInertiaAbout(a.b2, axis)
        if (invI > 0) {
          const limit = Math.abs((a.command * w0 - w) / invI)
          impulse = clamp(impulse, -limit, limit)
        }
      }
      b2.applyTorqueImpulse(v3(scale(axis, impulse)), true)
      b1.applyTorqueImpulse(v3(scale(axis, -impulse)), true)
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
    }
  }

  private readActuator(a: SimActuator) {
    const b1 = this.bodies[a.b1]
    const b2 = this.bodies[a.b2]
    const r1 = fromQ(b1.rotation())
    const axis = rotate(r1, a.axis)
    if (a.kind === 'motor' || a.kind === 'hinge') {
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
      if (load.kind === 'torque') {
        body.applyTorqueImpulse(v3(impulse), true)
      } else {
        const point = this.toWorld(pc.body, add(pc.offsetPos, rotate(pc.offsetRot, load.point)))
        body.applyImpulseAtPoint(v3(impulse), v3(point), true)
      }
    }
  }

  private applyWind(dt: number) {
    const { speed, direction, airDensity } = this.test.wind
    if (speed <= 0) return
    const len = Math.hypot(...direction) || 1
    const windV = scale(direction, speed / len)
    for (const pc of this.pieces) {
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
    }
  }

  /* ---------- recording for the timeline ---------- */

  private record() {
    const poses = new Float32Array(this.bodies.length * 7)
    this.bodies.forEach((b, i) => {
      const t = b.translation()
      const r = b.rotation()
      poses.set([t.x, t.y, t.z, r.x, r.y, r.z, r.w], i * 7)
    })
    const actuators = new Float32Array(this.actuators.length * 2)
    this.actuators.forEach((a, i) => actuators.set([a.position, a.speed], i * 2))
    this.frames.push({ t: this.t, poses, actuators })
    this.nextFrame = this.frames.length * this.frameInterval
  }

  dispose() {
    this.world.free()
  }
}
