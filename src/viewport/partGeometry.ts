/*
  Builds the 3D shape (three.js geometry) for each kind of part from its
  parameters. Every shape follows the SOCK convention: origin at the center
  of the base face, extending along +Y.

  Shapes are cached, so parts with identical parameters share one geometry.
*/
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Params, PartKind } from '../core/parts'

const n = (p: Params, key: string) => Number(p[key])

function roundedRectPath(path: THREE.Path, w: number, h: number, r: number) {
  const x = -w / 2, y = -h / 2
  r = Math.max(0, Math.min(r, w / 2, h / 2))
  path.moveTo(x + r, y)
  path.lineTo(x + w - r, y)
  if (r) path.absarc(x + w - r, y + r, r, -Math.PI / 2, 0, false)
  path.lineTo(x + w, y + h - r)
  if (r) path.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2, false)
  path.lineTo(x + r, y + h)
  if (r) path.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI, false)
  path.lineTo(x, y + r)
  if (r) path.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5, false)
  path.closePath()
}

function circlePath(path: THREE.Path, r: number) {
  path.absarc(0, 0, r, 0, Math.PI * 2, false)
}

/** The beam's cross-section as a 2D shape (x = width, y = height). */
function beamSection(p: Params): THREE.Shape {
  const s = new THREE.Shape()
  const b = n(p, 'width'), h = n(p, 'height'), t = n(p, 'wall'), D = n(p, 'diameter')
  switch (p.section) {
    case 'rect-tube': {
      const ro = n(p, 'cornerRadius')
      roundedRectPath(s, b, h, ro)
      const hole = new THREE.Path()
      roundedRectPath(hole, b - 2 * t, h - 2 * t, Math.max(ro - t, 0))
      s.holes.push(hole)
      break
    }
    case 'round-tube': {
      circlePath(s, D / 2)
      const hole = new THREE.Path()
      circlePath(hole, D / 2 - t)
      s.holes.push(hole)
      break
    }
    case 'i-beam': {
      const tf = n(p, 'flangeThickness'), tw = n(p, 'webThickness')
      const pts: [number, number][] = [
        [-b / 2, -h / 2], [b / 2, -h / 2], [b / 2, -h / 2 + tf], [tw / 2, -h / 2 + tf],
        [tw / 2, h / 2 - tf], [b / 2, h / 2 - tf], [b / 2, h / 2], [-b / 2, h / 2],
        [-b / 2, h / 2 - tf], [-tw / 2, h / 2 - tf], [-tw / 2, -h / 2 + tf], [-b / 2, -h / 2 + tf],
      ]
      s.moveTo(...pts[0])
      pts.slice(1).forEach((pt) => s.lineTo(...pt))
      s.closePath()
      break
    }
    case 'solid-round':
      circlePath(s, D / 2)
      break
    default:
      roundedRectPath(s, b, h, 0)
  }
  return s
}

/** Extrude a 2D shape `depth` along +Y (shape x → X, shape y → -Z). */
function extrudeUp(shape: THREE.Shape, depth: number, curveSegments = 24): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments })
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
