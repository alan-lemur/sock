/*
  The parts library: every kind of part SOCK knows about.

  Each part definition lists its editable parameters (with physical units),
  their defaults, and the math for its volume and size. The 3D shape is
  built separately in viewport/partGeometry.ts so this file stays free of
  three.js code.

  Shared convention for every part:
    - the part's origin is the CENTER OF ITS BASE FACE
    - the part extends along its local +Y axis
  So "attach to a face" just means: put the origin on the face and point
  +Y out of it. Beams therefore stick straight out from whatever they are
  attached to, like in Besiege.

  Mass comes from either:
    - 'material': volume × material density (structural parts), or
    - 'spec': a mass you type in from the product's datasheet (motors,
      pistons...), because those are assemblies, not solid blocks.
*/
import type { Quantity } from './units'

export type PartKind = 'beam' | 'plate' | 'block' | 'motor' | 'wheel' | 'gear' | 'hinge' | 'piston' | 'spring'
export type PartCategory = 'Structure' | 'Power' | 'Motion'
export type ParamValue = number | string
export type Params = Record<string, ParamValue>

export interface ParamSpec {
  key: string
  label: string
  quantity: Quantity
  group: 'Size' | 'Spec' | 'Control'
  /** 'key' = a keyboard key that drives this actuator in Test mode. */
  input?: 'key'
  min?: number
  /** For choice parameters: the allowed values and their labels. */
  options?: { value: string; label: string }[]
  /** Only show this parameter when this returns true. */
  showIf?: (p: Params) => boolean
  hint?: string
}

export interface PartDef {
  kind: PartKind
  label: string
  category: PartCategory
  description: string
  massMode: 'material' | 'spec'
  defaultMaterial?: string
  params: ParamSpec[]
  defaults: Params
  /** Solid volume in m³ (used when massMode is 'material'). */
  volume: (p: Params) => number
  /** Size along local +Y, in meters. The center of mass is assumed at half this height. */
  height: (p: Params) => number
  /** Problems with the current values, e.g. a wall thicker than the tube. */
  validate?: (p: Params) => string | null
  /** Shown next to the mass so users know what is simplified. */
  massNote?: string
}

const n = (p: Params, key: string) => Number(p[key])
const mm = (v: number) => v / 1000
const rpm = (v: number) => (v * 2 * Math.PI) / 60
const deg = (v: number) => (v * Math.PI) / 180

/* ---------------- Beam cross-sections ---------------- */

export type SectionType = 'rect-tube' | 'round-tube' | 'i-beam' | 'solid-rect' | 'solid-round'

const isSection = (...types: SectionType[]) => (p: Params) => types.includes(p.section as SectionType)

/**
 * Cross-section area in m². Corner and root radii are included so areas
 * match steel handbooks (e.g. EN 10219 tubes, IPE beams) within ~1%.
 */
export function sectionArea(p: Params): number {
  const b = n(p, 'width')
  const h = n(p, 'height')
  const t = n(p, 'wall')
  const D = n(p, 'diameter')
  switch (p.section as SectionType) {
    case 'rect-tube': {
      const ro = n(p, 'cornerRadius')
      const ri = Math.max(ro - t, 0)
      return b * h - (b - 2 * t) * (h - 2 * t) - (4 - Math.PI) * (ro * ro - ri * ri)
    }
    case 'round-tube':
      return (Math.PI / 4) * (D * D - (D - 2 * t) ** 2)
    case 'i-beam': {
      const tf = n(p, 'flangeThickness')
      const tw = n(p, 'webThickness')
      const r = n(p, 'rootRadius')
      return 2 * b * tf + (h - 2 * tf) * tw + (4 - Math.PI) * r * r
    }
    case 'solid-rect':
      return b * h
    case 'solid-round':
      return (Math.PI / 4) * D * D
  }
  return 0
}

/**
 * Second moments of area of the cross-section, m⁴ (corner radii ignored here;
 * the frame solver in Milestone 4 will refine these):
 *   Iw = ∫x² dA  (x along the section width, local X)
 *   Ih = ∫z² dA  (z along the section height, local Z) — the "strong axis" for I-beams
 */
export function sectionSecondMoments(p: Params): { Iw: number; Ih: number } {
  const b = n(p, 'width'), h = n(p, 'height'), t = n(p, 'wall'), D = n(p, 'diameter')
  switch (p.section as SectionType) {
    case 'rect-tube': {
      const bi = b - 2 * t, hi = h - 2 * t
      return { Ih: (b * h ** 3 - bi * hi ** 3) / 12, Iw: (h * b ** 3 - hi * bi ** 3) / 12 }
    }
    case 'round-tube': {
      const I = (Math.PI * (D ** 4 - (D - 2 * t) ** 4)) / 64
      return { Iw: I, Ih: I }
    }
    case 'i-beam': {
      const tf = n(p, 'flangeThickness'), tw = n(p, 'webThickness')
      return {
        Ih: (b * h ** 3 - (b - tw) * (h - 2 * tf) ** 3) / 12,
        Iw: (2 * tf * b ** 3 + (h - 2 * tf) * tw ** 3) / 12,
      }
    }
    case 'solid-round': {
      const I = (Math.PI * D ** 4) / 64
      return { Iw: I, Ih: I }
    }
    default:
      return { Ih: (b * h ** 3) / 12, Iw: (h * b ** 3) / 12 }
  }
}

function validateBeam(p: Params): string | null {
  const b = n(p, 'width'), h = n(p, 'height'), t = n(p, 'wall'), D = n(p, 'diameter')
  switch (p.section as SectionType) {
    case 'rect-tube':
      if (2 * t >= Math.min(b, h)) return 'Wall is too thick for this tube size.'
      if (n(p, 'cornerRadius') * 2 > Math.min(b, h)) return 'Corner radius is too large.'
      break
    case 'round-tube':
      if (2 * t >= D) return 'Wall is too thick for this diameter.'
      break
    case 'i-beam':
      if (2 * n(p, 'flangeThickness') >= h) return 'Flanges are thicker than the beam is tall.'
      if (n(p, 'webThickness') >= b) return 'Web is wider than the flanges.'
      break
  }
  return null
}

/* ---------------- Part definitions ---------------- */

export const PART_DEFS: PartDef[] = [
  {
    kind: 'beam',
    label: 'Beam',
    category: 'Structure',
    description: 'A straight member with a real cross-section: tube, I-beam or solid bar.',
    massMode: 'material',
    defaultMaterial: 'steel-a36',
    params: [
      {
        key: 'section', label: 'Section', quantity: 'count', group: 'Size',
        options: [
          { value: 'rect-tube', label: 'Rectangular tube' },
          { value: 'round-tube', label: 'Round tube' },
          { value: 'i-beam', label: 'I-beam' },
          { value: 'solid-rect', label: 'Solid rectangle' },
          { value: 'solid-round', label: 'Solid round' },
        ],
      },
      { key: 'length', label: 'Length', quantity: 'length', group: 'Size', min: mm(1) },
      { key: 'width', label: 'Width (b)', quantity: 'length', group: 'Size', min: mm(0.5), showIf: isSection('rect-tube', 'i-beam', 'solid-rect'), hint: 'Flange width for I-beams' },
      { key: 'height', label: 'Height (h)', quantity: 'length', group: 'Size', min: mm(0.5), showIf: isSection('rect-tube', 'i-beam', 'solid-rect') },
      { key: 'diameter', label: 'Diameter', quantity: 'length', group: 'Size', min: mm(0.5), showIf: isSection('round-tube', 'solid-round'), hint: 'Outside diameter' },
      { key: 'wall', label: 'Wall (t)', quantity: 'length', group: 'Size', min: mm(0.1), showIf: isSection('rect-tube', 'round-tube') },
      { key: 'cornerRadius', label: 'Corner radius', quantity: 'length', group: 'Size', min: 0, showIf: isSection('rect-tube'), hint: 'Outside corner radius. Cold-formed tubes are about 2× wall.' },
      { key: 'flangeThickness', label: 'Flange (tf)', quantity: 'length', group: 'Size', min: mm(0.1), showIf: isSection('i-beam') },
      { key: 'webThickness', label: 'Web (tw)', quantity: 'length', group: 'Size', min: mm(0.1), showIf: isSection('i-beam') },
      { key: 'rootRadius', label: 'Root radius', quantity: 'length', group: 'Size', min: 0, showIf: isSection('i-beam'), hint: 'Fillet where web meets flange' },
    ],
    defaults: {
      section: 'rect-tube', length: mm(500), width: mm(40), height: mm(40), diameter: mm(48.3), wall: mm(3),
      cornerRadius: mm(6), flangeThickness: mm(5.7), webThickness: mm(4.1), rootRadius: mm(7),
    },
    volume: (p) => sectionArea(p) * n(p, 'length'),
    height: (p) => n(p, 'length'),
    validate: validateBeam,
  },
  {
    kind: 'plate',
    label: 'Plate',
    category: 'Structure',
    description: 'A flat rectangular plate.',
    massMode: 'material',
    defaultMaterial: 'al-6061-t6',
    params: [
      { key: 'length', label: 'Length', quantity: 'length', group: 'Size', min: mm(1) },
      { key: 'width', label: 'Width', quantity: 'length', group: 'Size', min: mm(1) },
      { key: 'thickness', label: 'Thickness', quantity: 'length', group: 'Size', min: mm(0.1) },
    ],
    defaults: { length: mm(200), width: mm(200), thickness: mm(5) },
    volume: (p) => n(p, 'length') * n(p, 'width') * n(p, 'thickness'),
    height: (p) => n(p, 'thickness'),
  },
  {
    kind: 'block',
    label: 'Block',
    category: 'Structure',
    description: 'A solid rectangular block.',
    massMode: 'material',
    defaultMaterial: 'pine',
    params: [
      { key: 'length', label: 'Length (X)', quantity: 'length', group: 'Size', min: mm(1) },
      { key: 'height', label: 'Height (Y)', quantity: 'length', group: 'Size', min: mm(1) },
      { key: 'width', label: 'Width (Z)', quantity: 'length', group: 'Size', min: mm(1) },
    ],
    defaults: { length: mm(100), height: mm(100), width: mm(100) },
    volume: (p) => n(p, 'length') * n(p, 'height') * n(p, 'width'),
    height: (p) => n(p, 'height'),
  },
  {
    kind: 'motor',
    label: 'Motor',
    category: 'Power',
    description: 'An electric motor (or gearmotor). Its torque falls in a straight line from stall torque at 0 rpm to zero at no-load speed.',
    massMode: 'spec',
    params: [
      { key: 'bodyDiameter', label: 'Body diameter', quantity: 'length', group: 'Size', min: mm(1) },
      { key: 'bodyLength', label: 'Body length', quantity: 'length', group: 'Size', min: mm(1) },
      { key: 'shaftDiameter', label: 'Shaft diameter', quantity: 'length', group: 'Size', min: mm(0.5) },
      { key: 'shaftLength', label: 'Shaft length', quantity: 'length', group: 'Size', min: mm(0.5) },
      { key: 'stallTorque', label: 'Stall torque', quantity: 'torque', group: 'Spec', min: 0, hint: 'From the datasheet' },
      { key: 'noLoadSpeed', label: 'No-load speed', quantity: 'angularSpeed', group: 'Spec', min: 0 },
      { key: 'mass', label: 'Mass', quantity: 'mass', group: 'Spec', min: 0 },
      { key: 'keyForward', label: 'Forward key', quantity: 'count', group: 'Control', input: 'key' },
      { key: 'keyReverse', label: 'Reverse key', quantity: 'count', group: 'Control', input: 'key' },
    ],
    defaults: { bodyDiameter: mm(42), bodyLength: mm(60), shaftDiameter: mm(6), shaftLength: mm(20), stallTorque: 1.2, noLoadSpeed: rpm(200), mass: 0.45, keyForward: 'ArrowUp', keyReverse: 'ArrowDown' },
    volume: () => 0,
    height: (p) => n(p, 'bodyLength') + n(p, 'shaftLength'),
  },
  {
    kind: 'wheel',
    label: 'Wheel',
    category: 'Power',
    description: 'A solid wheel. Its axle points along +Y, out of the face it is attached to.',
    massMode: 'material',
    defaultMaterial: 'abs',
    params: [
      { key: 'diameter', label: 'Diameter', quantity: 'length', group: 'Size', min: mm(1) },
      { key: 'width', label: 'Width', quantity: 'length', group: 'Size', min: mm(1) },
    ],
    defaults: { diameter: mm(100), width: mm(30) },
    volume: (p) => (Math.PI / 4) * n(p, 'diameter') ** 2 * n(p, 'width'),
    height: (p) => n(p, 'width'),
    massNote: 'Treated as a solid disc. Tires and spokes are not modeled.',
  },
  {
    kind: 'gear',
    label: 'Spur gear',
    category: 'Power',
    description: 'A spur gear sized by module and tooth count (pitch diameter = module × teeth).',
    massMode: 'material',
    defaultMaterial: 'steel-a36',
    params: [
      { key: 'module', label: 'Module', quantity: 'length', group: 'Size', min: mm(0.1), hint: 'Tooth size. Meshing gears need the same module.' },
      { key: 'teeth', label: 'Teeth', quantity: 'count', group: 'Size', min: 6 },
      { key: 'faceWidth', label: 'Face width', quantity: 'length', group: 'Size', min: mm(0.5) },
      { key: 'bore', label: 'Bore', quantity: 'length', group: 'Size', min: 0 },
    ],
    defaults: { module: mm(2), teeth: 30, faceWidth: mm(10), bore: mm(8) },
    volume: (p) => (Math.PI / 4) * ((n(p, 'module') * n(p, 'teeth')) ** 2 - n(p, 'bore') ** 2) * n(p, 'faceWidth'),
    height: (p) => n(p, 'faceWidth'),
    massNote: 'Volume uses the pitch circle as a solid disc (within ~5% of a real spur gear).',
    validate: (p) => (n(p, 'bore') >= n(p, 'module') * (n(p, 'teeth') - 2.5) ? 'Bore is larger than the gear.' : null),
  },
  {
    kind: 'hinge',
    label: 'Hinge',
    category: 'Motion',
    description: 'A pin hinge. It rotates about its local X axis, between the angle limits.',
    massMode: 'spec',
    params: [
      { key: 'size', label: 'Size', quantity: 'length', group: 'Size', min: mm(1) },
      { key: 'thickness', label: 'Base thickness', quantity: 'length', group: 'Size', min: mm(0.5) },
      { key: 'pinDiameter', label: 'Pin diameter', quantity: 'length', group: 'Size', min: mm(0.5) },
      { key: 'minAngle', label: 'Min angle', quantity: 'angle', group: 'Spec' },
      { key: 'maxAngle', label: 'Max angle', quantity: 'angle', group: 'Spec' },
      { key: 'mass', label: 'Mass', quantity: 'mass', group: 'Spec', min: 0 },
    ],
    defaults: { size: mm(50), thickness: mm(6), pinDiameter: mm(10), minAngle: deg(-90), maxAngle: deg(90), mass: 0.12 },
    volume: () => 0,
    height: (p) => n(p, 'thickness') + n(p, 'pinDiameter'),
    validate: (p) => (n(p, 'minAngle') > n(p, 'maxAngle') ? 'Min angle is larger than max angle.' : null),
  },
  {
    kind: 'piston',
    label: 'Piston / actuator',
    category: 'Motion',
    description: 'A linear actuator that extends along +Y by up to its stroke.',
    massMode: 'spec',
    params: [
      { key: 'boreDiameter', label: 'Body diameter', quantity: 'length', group: 'Size', min: mm(1) },
      { key: 'retractedLength', label: 'Retracted length', quantity: 'length', group: 'Size', min: mm(1) },
      { key: 'rodDiameter', label: 'Rod diameter', quantity: 'length', group: 'Size', min: mm(0.5) },
      { key: 'stroke', label: 'Stroke', quantity: 'length', group: 'Spec', min: 0 },
      { key: 'maxForce', label: 'Max force', quantity: 'force', group: 'Spec', min: 0 },
      { key: 'speed', label: 'Speed', quantity: 'speed', group: 'Spec', min: 0 },
      { key: 'mass', label: 'Mass', quantity: 'mass', group: 'Spec', min: 0 },
      { key: 'keyExtend', label: 'Extend key', quantity: 'count', group: 'Control', input: 'key' },
      { key: 'keyRetract', label: 'Retract key', quantity: 'count', group: 'Control', input: 'key' },
    ],
    defaults: { boreDiameter: mm(32), retractedLength: mm(200), rodDiameter: mm(12), stroke: mm(100), maxForce: 500, speed: 0.05, mass: 0.8, keyExtend: 'ArrowRight', keyRetract: 'ArrowLeft' },
    volume: () => 0,
    height: (p) => n(p, 'retractedLength'),
    validate: (p) => (n(p, 'rodDiameter') >= n(p, 'boreDiameter') ? 'Rod is wider than the body.' : null),
  },
  {
    kind: 'spring',
    label: 'Spring / damper',
    category: 'Motion',
    description: 'A spring/damper strut: its two ends slide along +Y, pushed back by F = −k·stretch − c·speed.',
    massMode: 'spec',
    params: [
      { key: 'freeLength', label: 'Free length', quantity: 'length', group: 'Size', min: mm(1) },
      { key: 'coilDiameter', label: 'Coil diameter', quantity: 'length', group: 'Size', min: mm(1) },
      { key: 'wireDiameter', label: 'Wire diameter', quantity: 'length', group: 'Size', min: mm(0.1) },
      { key: 'coils', label: 'Coils', quantity: 'count', group: 'Size', min: 1 },
      { key: 'stiffness', label: 'Stiffness (k)', quantity: 'stiffness', group: 'Spec', min: 0 },
      { key: 'damping', label: 'Damping (c)', quantity: 'damping', group: 'Spec', min: 0 },
      { key: 'mass', label: 'Mass', quantity: 'mass', group: 'Spec', min: 0 },
    ],
    defaults: { freeLength: mm(100), coilDiameter: mm(25), wireDiameter: mm(2.5), coils: 8, stiffness: 2000, damping: 20, mass: 0.05 },
    volume: () => 0,
    height: (p) => n(p, 'freeLength'),
  },
]

const defsByKind = new Map(PART_DEFS.map((d) => [d.kind, d]))

export function getPartDef(kind: string): PartDef {
  const d = defsByKind.get(kind as PartKind)
  if (!d) throw new Error(`Unknown part kind "${kind}"`)
  return d
}

export const isPartKind = (kind: string): kind is PartKind => defsByKind.has(kind as PartKind)
