/*
  Turning parts into physics "pieces".

  Most parts are one rigid piece. Motion parts are TWO pieces joined by the
  thing that makes them move:

    Motor   body  ──(spins about local Y)──  shaft / output face
    Hinge   base  ──(turns about local X)──  pin
    Piston  barrel ─(slides along local Y)── rod end
    Spring  end   ─(slides along local Y)── other end, pushed by the spring

  A neighbor attached to a motion part joins the base piece or the moving
  piece depending on WHERE its joint sits on the part (see sideOf).

  Each piece also gets simple collision shapes (a tube collides like a box)
  but EXACT mass and inertia from core/inertia.ts.
  Everything here is in the part's local frame (origin = base center, +Y up).
*/
import type { Part } from '../core/design'
import { boxInertia, cylinderInertia, partInertia } from '../core/inertia'
import type { Quat, Vec3 } from '../core/math'
import { getPartDef, type Params } from '../core/parts'
import { SERVO } from '../core/electronicsParts'

const n = (p: Params, key: string) => Number(p[key])
const ID: Quat = [0, 0, 0, 1]
const ALONG_X: Quat = [0, 0, Math.SQRT1_2, Math.SQRT1_2] // turns a Y-axis cylinder to lie along X
const MIN_MASS = 1e-3 // kg; keeps tiny pieces numerically stable
const MIN_INERTIA = 1e-8 // kg·m²

export type Shape =
  | { type: 'box'; half: Vec3; position: Vec3; rotation: Quat }
  | { type: 'cylinder'; halfHeight: number; radius: number; round?: number; position: Vec3; rotation: Quat }

export type PieceRole = 'whole' | 'base' | 'moving'

export interface Piece {
  partId: string
  role: PieceRole
  shapes: Shape[]
  mass: number
  comLocal: Vec3
  inertia: Vec3 // principal, along the part's axes
}

export type ActuatorKind = 'motor' | 'hinge' | 'piston' | 'spring' | 'servo'

export interface ActuatorDef {
  partId: string
  kind: ActuatorKind
  /** Joint location and axis in the part's local frame. */
  anchor: Vec3
  axis: Vec3
  /** Hinge angle limits (rad) or slide limits (m), relative to the starting position. */
  limits?: [number, number]
}

const box = (half: Vec3, position: Vec3, rotation: Quat = ID): Shape => ({ type: 'box', half, position, rotation })
const cyl = (radius: number, height: number, y0: number, round = 0): Shape => ({
  type: 'cylinder', halfHeight: height / 2, radius, round, position: [0, y0 + height / 2, 0], rotation: ID,
})

function piece(partId: string, role: PieceRole, shapes: Shape[], mass: number, comLocal: Vec3, inertia: Vec3): Piece {
  return {
    partId, role, shapes,
    mass: Math.max(mass, MIN_MASS),
    comLocal,
    inertia: inertia.map((v) => Math.max(v, MIN_INERTIA)) as Vec3,
  }
}

/** Which piece of `part` a joint at `anchorLocal` (part-local point) belongs to. */
export function sideOf(part: Part, anchorLocal: Vec3): PieceRole {
  const p = part.params
  const y = anchorLocal[1]
  const eps = 1e-4
  switch (part.kind) {
    case 'motor':
      return y >= n(p, 'bodyLength') - eps ? 'moving' : 'base'
    case 'hinge':
      return y > n(p, 'thickness') + eps ? 'moving' : 'base'
    case 'piston':
      return y > 0.8 * n(p, 'retractedLength') + eps ? 'moving' : 'base'
    case 'spring':
      return y > n(p, 'freeLength') / 2 ? 'moving' : 'base'
    case 'servo':
      return y >= SERVO.body[1] - eps ? 'moving' : 'base'
    default:
      return 'whole'
  }
}

export function decompose(part: Part): { pieces: Piece[]; actuator?: ActuatorDef } {
  const p = part.params
  const id = part.id
  const { mass, comLocal, inertia } = partInertia(part)

  switch (part.kind) {
    case 'motor': {
      const L = n(p, 'bodyLength'), s = n(p, 'shaftLength'), R = n(p, 'bodyDiameter') / 2, r = n(p, 'shaftDiameter') / 2
      const mb = mass * 0.85, ms = mass * 0.15
      return {
        pieces: [
          piece(id, 'base', [cyl(R, L, 0)], mb, [0, L / 2, 0], cylinderInertia(mb, R, L)),
          piece(id, 'moving', [cyl(r, s, L)], ms, [0, L + s / 2, 0], cylinderInertia(ms, r, s)),
        ],
        actuator: { partId: id, kind: 'motor', anchor: [0, L, 0], axis: [0, 1, 0] },
      }
    }
    case 'hinge': {
      const S = n(p, 'size'), t = n(p, 'thickness'), r = n(p, 'pinDiameter') / 2
      const half = mass / 2
      const pinInertia = cylinderInertia(half, r, S)
      return {
        pieces: [
          piece(id, 'base', [box([S / 2, t / 2, S / 2], [0, t / 2, 0])], half, [0, t / 2, 0], boxInertia(half, S, t, S)),
          piece(id, 'moving', [{ type: 'cylinder', halfHeight: S / 2, radius: r, position: [0, t + r, 0], rotation: ALONG_X }], half, [0, t + r, 0], [pinInertia[1], pinInertia[0], pinInertia[2]]),
        ],
        actuator: { partId: id, kind: 'hinge', anchor: [0, t + r, 0], axis: [1, 0, 0], limits: [n(p, 'minAngle'), n(p, 'maxAngle')] },
      }
    }
    case 'piston': {
      const L = n(p, 'retractedLength'), R = n(p, 'boreDiameter') / 2, r = n(p, 'rodDiameter') / 2
      const barrel = 0.8 * L
      const mb = mass * 0.75, mr = mass * 0.25
      return {
        pieces: [
          piece(id, 'base', [cyl(R, barrel, 0)], mb, [0, barrel / 2, 0], cylinderInertia(mb, R, barrel)),
          piece(id, 'moving', [cyl(r, L - barrel, barrel)], mr, [0, (barrel + L) / 2, 0], cylinderInertia(mr, r, L - barrel)),
        ],
        actuator: { partId: id, kind: 'piston', anchor: [0, barrel, 0], axis: [0, 1, 0], limits: [0, n(p, 'stroke')] },
      }
    }
    case 'spring': {
      const L = n(p, 'freeLength'), R = n(p, 'coilDiameter') / 2 + n(p, 'wireDiameter') / 2, w = n(p, 'wireDiameter')
      const half = mass / 2
      return {
        pieces: [
          piece(id, 'base', [cyl(R, w, 0)], half, [0, w / 2, 0], cylinderInertia(half, R, w)),
          piece(id, 'moving', [cyl(R, w, L - w)], half, [0, L - w / 2, 0], cylinderInertia(half, R, w)),
        ],
        actuator: { partId: id, kind: 'spring', anchor: [0, L / 2, 0], axis: [0, 1, 0], limits: [-(L - 3 * w), L] },
      }
    }
    case 'beam': {
      const L = n(p, 'length')
      const round = p.section === 'round-tube' || p.section === 'solid-round'
      const shape = round
        ? cyl(n(p, 'diameter') / 2, L, 0)
        : box([n(p, 'width') / 2, L / 2, n(p, 'height') / 2], [0, L / 2, 0])
      return { pieces: [piece(id, 'whole', [shape], mass, comLocal, inertia)] }
    }
    case 'plate': {
      const t = n(p, 'thickness')
      return { pieces: [piece(id, 'whole', [box([n(p, 'length') / 2, t / 2, n(p, 'width') / 2], [0, t / 2, 0])], mass, comLocal, inertia)] }
    }
    case 'block': {
      const h = n(p, 'height')
      return { pieces: [piece(id, 'whole', [box([n(p, 'length') / 2, h / 2, n(p, 'width') / 2], [0, h / 2, 0])], mass, comLocal, inertia)] }
    }
    case 'wheel': {
      const R = n(p, 'diameter') / 2, w = n(p, 'width')
      const round = Math.min(w / 2, R) * 0.15
      return { pieces: [piece(id, 'whole', [cyl(R, w, 0, round)], mass, comLocal, inertia)] }
    }
    case 'gear': {
      const tip = (n(p, 'module') * (n(p, 'teeth') + 2)) / 2
      return { pieces: [piece(id, 'whole', [cyl(tip, n(p, 'faceWidth'), 0)], mass, comLocal, inertia)] }
    }
    case 'servo': {
      const [bx, by, bz] = SERVO.body
      const R = SERVO.hornDiameter / 2, t = SERVO.hornThickness, x = SERVO.shaftOffset
      const mb = mass * 0.9, mh = mass * 0.1
      const horn = cyl(R, t, by)
      horn.position = [x, by + t / 2, 0]
      return {
        pieces: [
          piece(id, 'base', [box([bx / 2, by / 2, bz / 2], [0, by / 2, 0])], mb, [0, by / 2, 0], boxInertia(mb, bx, by, bz)),
          piece(id, 'moving', [horn], mh, [x, by + t / 2, 0], cylinderInertia(mh, R, t)),
        ],
        actuator: { partId: id, kind: 'servo', anchor: [x, by, 0], axis: [0, 1, 0], limits: [-n(p, 'range') / 2, n(p, 'range') / 2] },
      }
    }
    default: {
      // Electronics modules: one box of their outline.
      const [sx, sy, sz] = getPartDef(part.kind).box!(p)
      return { pieces: [piece(id, 'whole', [box([sx / 2, sy / 2, sz / 2], [0, sy / 2, 0])], mass, comLocal, inertia)] }
    }
  }
}

/** Half-size of a piece's shapes along the part's axes (for wind area). */
export function pieceHalfExtents(pc: Piece): Vec3 {
  const h: Vec3 = [0, 0, 0]
  for (const s of pc.shapes) {
    const e: Vec3 = s.type === 'box' ? s.half : s.rotation === ALONG_X ? [s.halfHeight, s.radius, s.radius] : [s.radius, s.halfHeight, s.radius]
    for (let i = 0; i < 3; i++) h[i] = Math.max(h[i], Math.abs(s.position[i] - pc.comLocal[i]) + e[i])
  }
  return h
}
