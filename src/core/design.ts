/*
  The design data model: what a SOCK design IS, independent of how it is
  drawn or simulated. The editor, the 3D view, the save file, and later the
  physics engine and structural solver all read this same data.

  Everything is SI: meters, kilograms, radians, newtons.
*/
import type { Quat, Vec3 } from './math'
import { getMaterial } from './materials'
import { getPartDef, type Params, type PartKind } from './parts'
import { newTestCase, type TestCase } from './testSetup'
import { newId } from './ids'

export { newId }

export interface Part {
  id: string
  name: string
  kind: PartKind
  /** null for parts whose mass comes from a datasheet (motors, pistons...) */
  materialId: string | null
  params: Params
  /** World position of the part's origin (center of its base face), m. */
  position: Vec3
  /** World rotation as a unit quaternion [x, y, z, w]. */
  rotation: Quat
}

export type ConnectionType = 'fixed' | 'hinge' | 'slider'

/** A link between two parts. Snap placement makes 'fixed' ones; the Joint tool makes any type. */
export interface Connection {
  id: string
  type: ConnectionType
  a: string // part id
  b: string // part id
  /** World point where the parts connect, m. */
  anchor: Vec3
  /** Hinge rotation axis or slider direction (unit vector, world). */
  axis: Vec3
  /** Optional rated strength of a fixed connection (e.g. from a bolt or weld chart). Unrated joints are reported but not checked. */
  rating?: { force: number; moment?: number }
}

/** One end of a wire: a pin on a board, or a terminal on a component (see electronics/pins.ts). */
export interface WireEnd {
  partId: string
  pin: string
}

/** An electrical connection between two pins. Ground is assumed to be shared by everything. */
export interface Wire {
  id: string
  a: WireEnd
  b: WireEnd
}

export interface DesignMeta {
  name: string
  description: string
  /** Filled in when sharing online is added; null for local designs. */
  author: string | null
  createdAt: string // ISO date
  modifiedAt: string
}

export interface Design {
  /** Stable unique id, so a shared design can be recognized later. */
  id: string
  meta: DesignMeta
  parts: Part[]
  connections: Connection[]
  /** Electrical wiring between boards and components. */
  wires: Wire[]
  /** Saved test setups (environment, clamps, loads). Always at least one. */
  tests: TestCase[]
}

export function newDesign(name = 'Untitled design'): Design {
  const now = new Date().toISOString()
  return {
    id: newId(),
    meta: { name, description: '', author: null, createdAt: now, modifiedAt: now },
    parts: [],
    connections: [],
    wires: [],
    tests: [newTestCase()],
  }
}

/** "Beam 3" — the next free number for this kind of part. */
export function nextPartName(design: Design, kind: PartKind): string {
  const label = getPartDef(kind).label.split(' /')[0]
  let i = 1
  const names = new Set(design.parts.map((p) => p.name))
  while (names.has(`${label} ${i}`)) i++
  return `${label} ${i}`
}

export function createPart(
  design: Design,
  kind: PartKind,
  opts: { position?: Vec3; rotation?: Quat; params?: Params; materialId?: string | null } = {},
): Part {
  const def = getPartDef(kind)
  const materialId = def.massMode === 'material' ? (opts.materialId ?? def.defaultMaterial ?? 'steel-a36') : null
  if (materialId) getMaterial(materialId) // throws if unknown
  return {
    id: newId(),
    name: nextPartName(design, kind),
    kind,
    materialId,
    params: { ...def.defaults, ...opts.params },
    position: opts.position ?? [0, 0, 0],
    rotation: opts.rotation ?? [0, 0, 0, 1],
  }
}
