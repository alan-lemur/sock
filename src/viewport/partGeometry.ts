/*
  Builds the 3D shape (three.js geometry) for each kind of part from its
  parameters. Every shape follows the SOCK convention: origin at the center
  of the base face, extending along +Y.

  Shapes are cached, so parts with identical parameters share one geometry.
*/
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Params, PartKind } from '../core/parts'
import { sectionOutline } from '../core/sections'
import { FIXED_SIZES, SERVO } from '../core/electronicsParts'

const n = (p: Params, key: string) => Number(p[key])

function circlePath(path: THREE.Path, r: number) {
  path.absarc(0, 0, r, 0, Math.PI * 2, false)
}

/** The beam's cross-section as a 2D shape, from the same outline the solver integrates. */
function beamSection(p: Params): THREE.Shape {
  const { outer, holes } = sectionOutline(p)
  const s = new THREE.Shape(outer.map(([x, y]) => new THREE.Vector2(x, y)))
  for (const h of holes) s.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x, y))))
  return s
}

/** Extrude a 2D shape `depth` along +Y (shape x → X, shape y → -Z). */
function extrudeUp(shape: THREE.Shape, depth: number, curveSegments = 24, steps = 1): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments, steps })
  g.rotateX(-Math.PI / 2)
  return g
}

function gearShape(p: Params): THREE.Shape {
  const m = n(p, 'module'), z = Math.max(6, Math.round(n(p, 'teeth')))
  const ra = (m * (z + 2)) / 2 // tip radius
  const rf = Math.max((m * (z - 2.5)) / 2, m) // root radius
  const s = new THREE.Shape()
  const step = (Math.PI * 2) / z
  for (let i = 0; i < z; i++) {
    const a = i * step
    const pts: [number, number][] = [
      [rf, a], [ra, a + step * 0.18], [ra, a + step * 0.42], [rf, a + step * 0.6],
    ]
    pts.forEach(([r, ang], k) => {
      const x = r * Math.cos(ang), y = r * Math.sin(ang)
      if (i === 0 && k === 0) s.moveTo(x, y)
      else s.lineTo(x, y)
    })
    const next = (i + 1) * step
    s.lineTo(rf * Math.cos(next), rf * Math.sin(next))
  }
  s.closePath()
  const bore = n(p, 'bore')
  if (bore > 0 && bore / 2 < rf) {
    const hole = new THREE.Path()
    circlePath(hole, bore / 2)
    s.holes.push(hole)
  }
  return s
}

class Helix extends THREE.Curve<THREE.Vector3> {
  radius: number
  height: number
  turns: number
  constructor(radius: number, height: number, turns: number) {
    super()
    this.radius = radius
    this.height = height
    this.turns = turns
  }
  getPoint(t: number, target = new THREE.Vector3()) {
    const a = t * this.turns * Math.PI * 2
    return target.set(this.radius * Math.cos(a), t * this.height, this.radius * Math.sin(a))
  }
}

const cylinderUp = (r: number, h: number, y0: number, segments = 32) =>
  new THREE.CylinderGeometry(r, r, h, segments).translate(0, y0 + h / 2, 0)

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const flat = parts.map((g) => {
    const ng = g.index ? g.toNonIndexed() : g
    ng.deleteAttribute('uv')
    return ng
  })
  return mergeGeometries(flat) ?? flat[0]
}

const boxAt = (sx: number, sy: number, sz: number, x: number, y0: number, z: number) =>
  new THREE.BoxGeometry(sx, sy, sz).translate(x, y0 + sy / 2, z)

/** Simplified shapes of electronics modules (recognizable, not exact). */
function electronics(kind: PartKind, p: Params): THREE.BufferGeometry {
  const mm = 0.001
  const [X, Y, Z] = FIXED_SIZES[kind] ?? [n(p, 'length'), n(p, 'height'), n(p, 'width')]
  const pcb = 1.6 * mm
  switch (kind) {
    case 'arduinoUno':
    case 'arduinoNano': {
      const nano = kind === 'arduinoNano'
      return merge([
        boxAt(X, pcb, Z, 0, 0, 0),
        // USB connector, chip, and the two header strips along the long edges.
        boxAt(nano ? 9 * mm : 16 * mm, nano ? 4 * mm : 11 * mm, nano ? 8 * mm : 12 * mm, -X / 2 + (nano ? 4 : 6) * mm, pcb, nano ? 0 : -Z / 2 + 14 * mm),
        boxAt(nano ? 7 * mm : 35 * mm, nano ? 1.2 * mm : 4 * mm, nano ? 7 * mm : 8 * mm, nano ? 0 : 8 * mm, pcb, nano ? 0 : 6 * mm),
        boxAt(X * 0.75, Y - pcb, 2.5 * mm, X * 0.08, pcb, Z / 2 - 2 * mm),
        boxAt(X * 0.75, Y - pcb, 2.5 * mm, X * 0.08, pcb, -Z / 2 + 2 * mm),
      ])
    }
    case 'driver':
      return merge([
        boxAt(X, pcb, Z, 0, 0, 0),
        boxAt(23 * mm, Y - pcb, 16 * mm, 0, pcb, -Z / 2 + 10 * mm), // heatsink
        boxAt(8 * mm, 10 * mm, 30 * mm, -X / 2 + 5 * mm, pcb, 0), // screw terminals
        boxAt(8 * mm, 10 * mm, 30 * mm, X / 2 - 5 * mm, pcb, 0),
      ])
    case 'battery':
      return new THREE.BoxGeometry(X, Y, Z).translate(0, Y / 2, 0)
    case 'led':
      return merge([
        cylinderUp(2.5 * mm, 6 * mm, 0, 20),
        new THREE.SphereGeometry(2.5 * mm, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 6 * mm, 0),
        cylinderUp(2.9 * mm, 1 * mm, 0, 20),
      ])
    case 'button':
      return merge([boxAt(X, 3.5 * mm, Z, 0, 0, 0), cylinderUp(3 * mm, Y - 3.5 * mm, 3.5 * mm, 20)])
    case 'pot':
      return merge([boxAt(X, 7 * mm, Z, 0, 0, 0), cylinderUp(3.5 * mm, 5 * mm, 7 * mm, 20), cylinderUp(3 * mm, 10 * mm, 12 * mm, 20)])
    case 'limitSwitch': {
      const lever = new THREE.BoxGeometry(X * 0.9, 0.6 * mm, 4 * mm).rotateZ(-0.12).translate(0, Y - 1.5 * mm, 0)
      return merge([boxAt(X, Y - 3 * mm, Z, 0, 0, 0), lever])
    }
    case 'ultrasonic':
      return merge([
        boxAt(X, pcb, Z, 0, 0, 0),
        cylinderUp(8 * mm, Y - pcb, pcb, 24).translate(-13 * mm, 0, 0),
        cylinderUp(8 * mm, Y - pcb, pcb, 24).translate(13 * mm, 0, 0),
      ])
    case 'imu':
      return merge([boxAt(X, pcb, Z, 0, 0, 0), boxAt(4 * mm, Y - pcb, 4 * mm, 0, pcb, 0)])
    default:
      return new THREE.BoxGeometry(X, Y, Z).translate(0, Y / 2, 0)
  }
}

function servoPiece(role: 'base' | 'moving'): THREE.BufferGeometry {
  const [bx, by, bz] = SERVO.body
  if (role === 'base') {
    return merge([
      boxAt(bx, by, bz, 0, 0, 0),
      boxAt(bx + 14 * 0.001, 2.5 * 0.001, bz, 0, by * 0.72, 0), // mounting tabs
      cylinderUp(6 * 0.001, 0.0001, by, 20).translate(SERVO.shaftOffset, 0, 0),
    ])
  }
  const R = SERVO.hornDiameter / 2
  return merge([
    cylinderUp(4 * 0.001, SERVO.hornThickness, by, 16).translate(SERVO.shaftOffset, 0, 0),
    boxAt(R * 2.6, SERVO.hornThickness * 0.6, 6 * 0.001, SERVO.shaftOffset, by + SERVO.hornThickness * 0.4, 0),
  ])
}

function build(kind: PartKind, p: Params): THREE.BufferGeometry {
  switch (kind) {
    case 'beam':
      return extrudeUp(beamSection(p), n(p, 'length'))
    case 'plate':
      return new THREE.BoxGeometry(n(p, 'length'), n(p, 'thickness'), n(p, 'width')).translate(0, n(p, 'thickness') / 2, 0)
    case 'block':
      return new THREE.BoxGeometry(n(p, 'length'), n(p, 'height'), n(p, 'width')).translate(0, n(p, 'height') / 2, 0)
    case 'motor': {
      const L = n(p, 'bodyLength')
      return merge([
        cylinderUp(n(p, 'bodyDiameter') / 2, L, 0),
        cylinderUp(n(p, 'bodyDiameter') * 0.2, L * 0.04, L, 24),
        cylinderUp(n(p, 'shaftDiameter') / 2, n(p, 'shaftLength'), L, 16),
      ])
    }
    case 'wheel':
      return cylinderUp(n(p, 'diameter') / 2, n(p, 'width'), 0, 48)
    case 'gear':
      return extrudeUp(gearShape(p), n(p, 'faceWidth'), 6)
    case 'hinge': {
      const size = n(p, 'size'), t = n(p, 'thickness'), r = n(p, 'pinDiameter') / 2
      return merge([
        new THREE.BoxGeometry(size, t, size).translate(0, t / 2, 0),
        new THREE.CylinderGeometry(r, r, size, 24).rotateZ(Math.PI / 2).translate(0, t + r, 0),
      ])
    }
    case 'piston': {
      const L = n(p, 'retractedLength')
      const barrel = L * 0.8
      return merge([
        cylinderUp(n(p, 'boreDiameter') / 2, barrel, 0),
        cylinderUp(n(p, 'rodDiameter') / 2, L - barrel, barrel, 20),
      ])
    }
    case 'spring': {
      const L = n(p, 'freeLength'), R = n(p, 'coilDiameter') / 2, wire = n(p, 'wireDiameter') / 2
      const coils = Math.max(1, Math.round(n(p, 'coils')))
      const helix = new Helix(R, L - 2 * wire, coils)
      const tube = new THREE.TubeGeometry(helix, coils * 32, wire, 8, false).translate(0, wire, 0)
      return merge([tube, cylinderUp(R + wire, wire, 0, 24), cylinderUp(R + wire, wire, L - wire, 24)])
    }
    case 'servo':
      return merge([servoPiece('base'), servoPiece('moving')])
    default:
      return electronics(kind, p)
  }
}

const cache = new Map<string, THREE.BufferGeometry>()

export function partGeometry(kind: PartKind, params: Params): THREE.BufferGeometry {
  const key = kind + JSON.stringify(params)
  let g = cache.get(key)
  if (!g) {
    g = build(kind, params)
    g.computeBoundingBox()
    cache.set(key, g)
    if (cache.size > 300) cache.delete(cache.keys().next().value!)
  }
  return g
}

/*
  In Test mode, motion parts are drawn as two pieces that move separately.
  These build each piece's shape (same local frame as the whole part).
  The spring's coil is drawn separately (springCoil) and stretched between its ends.
*/
function buildPiece(kind: PartKind, p: Params, role: 'base' | 'moving'): THREE.BufferGeometry {
  switch (kind) {
    case 'motor': {
      const L = n(p, 'bodyLength')
      return role === 'base'
        ? merge([cylinderUp(n(p, 'bodyDiameter') / 2, L, 0), cylinderUp(n(p, 'bodyDiameter') * 0.2, L * 0.04, L, 24)])
        : merge([cylinderUp(n(p, 'shaftDiameter') / 2, n(p, 'shaftLength'), L, 16), new THREE.BoxGeometry(n(p, 'shaftDiameter') * 0.4, n(p, 'shaftLength') * 0.98, n(p, 'shaftDiameter') * 1.02).translate(0, L + n(p, 'shaftLength') / 2, 0)])
    }
    case 'hinge': {
      const size = n(p, 'size'), t = n(p, 'thickness'), r = n(p, 'pinDiameter') / 2
      return role === 'base'
        ? new THREE.BoxGeometry(size, t, size).translate(0, t / 2, 0)
        : merge([
            new THREE.CylinderGeometry(r, r, size, 24).rotateZ(Math.PI / 2).translate(0, t + r, 0),
            new THREE.BoxGeometry(size * 0.98, r * 0.5, r * 2.02).translate(0, t + r, 0),
          ])
    }
    case 'piston': {
      const L = n(p, 'retractedLength')
      const barrel = L * 0.8
      if (role === 'base') return cylinderUp(n(p, 'boreDiameter') / 2, barrel, 0)
      // The rod is long enough to stay inside the barrel at full stroke.
      const bottom = Math.max(0.02 * L, L - (L - barrel) - n(p, 'stroke'))
      return cylinderUp(n(p, 'rodDiameter') / 2, L - bottom, bottom, 20)
    }
    case 'spring': {
      const L = n(p, 'freeLength'), R = n(p, 'coilDiameter') / 2, wire = n(p, 'wireDiameter') / 2
      return role === 'base' ? cylinderUp(R + wire, wire, 0, 24) : cylinderUp(R + wire, wire, L - wire, 24)
    }
    case 'servo':
      return servoPiece(role)
    default:
      return build(kind, p)
  }
}

export function pieceGeometry(kind: PartKind, params: Params, role: 'whole' | 'base' | 'moving'): THREE.BufferGeometry {
  if (role === 'whole') return partGeometry(kind, params)
  const key = `${kind}:${role}${JSON.stringify(params)}`
  let g = cache.get(key)
  if (!g) {
    g = buildPiece(kind, params, role)
    g.computeBoundingBox()
    cache.set(key, g)
  }
  return g
}

/** The spring coil alone, from y = 0 to y = freeLength (scaled in Y as the spring stretches). */
export function springCoil(params: Params): THREE.BufferGeometry {
  const key = `coil${JSON.stringify(params)}`
  let g = cache.get(key)
  if (!g) {
    const L = n(params, 'freeLength'), R = n(params, 'coilDiameter') / 2, wire = n(params, 'wireDiameter') / 2
    const coils = Math.max(1, Math.round(n(params, 'coils')))
    g = new THREE.TubeGeometry(new Helix(R, L - 2 * wire, coils), coils * 32, wire, 8, false).translate(0, wire, 0)
    cache.set(key, g)
  }
  return g
}

/**
 * A beam with many rings of vertices along its length, so results colors
 * can change smoothly along it (a plain extrusion only has vertices at the ends).
 */
export function beamResultsGeometry(params: Params): THREE.BufferGeometry {
  const g = extrudeUp(beamSection(params), n(params, 'length'), 12, 64)
  g.computeBoundingBox()
  return g
}
