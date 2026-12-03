/*
  The .sock file format: plain JSON text, so it is easy to read, diff in
  git, and later upload for online sharing.

  {
    "format": "sock-design",
    "version": 1,            <- bumped when the format changes; old files get migrated
    "units": "SI",           <- every number in the file is SI
    "app": { "name": "SOCK", "version": "0.2.0" },
    "design": { id, meta, parts, connections }
  }

  When a file is opened it is checked thoroughly (with the zod library), so
  a damaged or hand-edited file gives a clear message instead of a crash.
*/
import { z } from 'zod'
import type { Design } from './design'
import { isMaterialId } from './materials'
import { newTestCase } from './testSetup'
import { getPartDef, isPartKind } from './parts'

export const FILE_FORMAT = 'sock-design'
export const FILE_VERSION = 3
export const FILE_EXTENSION = '.sock'
export const APP_VERSION = '0.4.0'

const vec3 = z.tuple([z.number(), z.number(), z.number()])
const quat = z.tuple([z.number(), z.number(), z.number(), z.number()])

const partSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  kind: z.string().refine(isPartKind, { message: 'unknown part kind' }),
  materialId: z.string().nullable(),
  params: z.record(z.string(), z.union([z.number(), z.string()])),
  position: vec3,
  rotation: quat,
})

const connectionSchema = z.object({
  id: z.string().min(1),
  type: z.enum(['fixed', 'hinge', 'slider']),
  a: z.string(),
  b: z.string(),
  anchor: vec3,
  axis: vec3,
  rating: z.object({ force: z.number().positive(), moment: z.number().positive().optional() }).optional(),
})

const wireEnd = z.object({ partId: z.string(), pin: z.string() })
const wireSchema = z.object({ id: z.string().min(1), a: wireEnd, b: wireEnd })

const loadSchema = z.object({
  id: z.string().min(1),
  partId: z.string(),
  point: vec3,
  kind: z.enum(['force', 'torque']),
  vector: vec3,
  space: z.enum(['local', 'world']),
  profile: z.enum(['constant', 'step', 'ramp']),
  start: z.number().min(0),
  rampTime: z.number().min(0),
})

const testSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  duration: z.number().positive(),
  gravity: vec3,
  ground: z.boolean(),
  friction: z.number().min(0),
  restitution: z.number().min(0).max(1),
  wind: z.object({ speed: z.number().min(0), direction: vec3, airDensity: z.number().min(0) }),
  dropHeight: z.number().min(0),
  clamps: z.array(z.string()),
  loads: z.array(loadSchema),
  weights: z.array(z.object({ id: z.string().min(1), mass: z.number().positive(), target: vec3, height: z.number().min(0) })),
  stepRate: z.number().int().min(60).max(20000),
})

const designSchema = z.object({
  id: z.string().min(1),
  meta: z.object({
    name: z.string(),
    description: z.string(),
    author: z.string().nullable(),
    createdAt: z.string(),
    modifiedAt: z.string(),
  }),
  parts: z.array(partSchema),
  connections: z.array(connectionSchema),
  wires: z.array(wireSchema),
  tests: z.array(testSchema).min(1),
})

const fileSchema = z.object({
  format: z.literal(FILE_FORMAT),
  version: z.number().int(),
  units: z.literal('SI'),
  app: z.object({ name: z.string(), version: z.string() }).optional(),
  design: designSchema,
})

export function serializeDesign(design: Design): string {
  const file = {
    format: FILE_FORMAT,
    version: FILE_VERSION,
    units: 'SI',
    app: { name: 'SOCK', version: APP_VERSION },
    design: { ...design, meta: { ...design.meta, modifiedAt: new Date().toISOString() } },
  }
  return JSON.stringify(file, null, 2)
}

export type ParseResult = { ok: true; design: Design; warnings: string[] } | { ok: false; error: string }

/** Upgrade older files to the current version. Each future format change adds a step here. */
function migrate(raw: Record<string, unknown>): Record<string, unknown> {
  const file = structuredClone(raw) as { version: number; design?: Record<string, unknown> }
  // v1 → v2: test setups were added. Give old designs one default test.
  if (file.version === 1 && file.design) {
    file.design.tests = [newTestCase()]
    file.version = 2
  }
  // v2 → v3: electrical wiring was added.
  if (file.version === 2 && file.design) {
    file.design.wires = []
    file.version = 3
  }
  return file
}

export function parseDesign(text: string): ParseResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, error: 'This file is not valid JSON, so it is not a SOCK design.' }
  }
  if (typeof raw !== 'object' || raw === null || (raw as { format?: unknown }).format !== FILE_FORMAT) {
    return { ok: false, error: 'This file is not a SOCK design.' }
  }
  const version = (raw as { version?: unknown }).version
  if (typeof version === 'number' && version > FILE_VERSION) {
    return { ok: false, error: `This design was saved by a newer SOCK (file version ${version}). Please update SOCK.` }
  }

  const result = fileSchema.safeParse(migrate(raw as Record<string, unknown>))
  if (!result.success) {
    const issue = result.error.issues[0]
    return { ok: false, error: `The file is damaged: ${issue.path.join('.') || 'file'}: ${issue.message}.` }
  }

  const design = result.data.design as Design
  const warnings: string[] = []
  const upgraded = typeof version === 'number' && version < FILE_VERSION
  if (upgraded) warnings.push(`Upgraded this design from file version ${version} to ${FILE_VERSION}.`)

  // Checks the schema can't express: references and known materials.
  const ids = new Set<string>()
  for (const part of design.parts) {
    if (ids.has(part.id)) return { ok: false, error: `The file is damaged: two parts share the id ${part.id}.` }
    ids.add(part.id)
    const def = getPartDef(part.kind)
    if (def.massMode === 'material') {
      if (!part.materialId || !isMaterialId(part.materialId)) {
        return { ok: false, error: `Part "${part.name}" uses an unknown material "${part.materialId}".` }
      }
    }
    // Fill in parameters that newer versions added, so old files keep working.
    for (const [key, value] of Object.entries(def.defaults)) {
      if (!(key in part.params)) {
        part.params[key] = value
        if (!upgraded) warnings.push(`"${part.name}": missing ${key}, using the default.`)
      }
    }
  }
  for (const c of design.connections) {
    if (!ids.has(c.a) || !ids.has(c.b)) {
      return { ok: false, error: `The file is damaged: a ${c.type} connection points to a part that doesn't exist.` }
    }
  }
  const before = design.wires.length
  design.wires = design.wires.filter((w) => ids.has(w.a.partId) && ids.has(w.b.partId))
  if (design.wires.length < before) warnings.push(`Removed ${before - design.wires.length} wire(s) that pointed to missing parts.`)
  // Test setups may point at parts that were deleted: drop those quietly.
  for (const t of design.tests) {
    t.clamps = t.clamps.filter((id) => ids.has(id))
    t.loads = t.loads.filter((l) => ids.has(l.partId))
  }
  return { ok: true, design, warnings }
}
