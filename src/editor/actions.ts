/*
  Editing actions: add, delete, copy/paste, duplicate, mirror, change a
  part. Each one is a single undo step. They are plain functions so menus,
  shortcuts, the command palette and tests can all call them.
*/
import { newId, type Connection, type Part, type Wire, type WireEnd } from '../core/design'
import { mirrorPose, mat3MulVec, reflection, type Axis, type Quat, type Vec3 } from '../core/math'
import { getPartDef, type ParamValue } from '../core/parts'
import { useDesign } from './designStore'

const store = () => useDesign.getState()

export function addPart(part: Part, connection?: Omit<Connection, 'id' | 'b'>) {
  store().edit(`Add ${part.name}`, (d) => {
    d.parts.push(part)
    if (connection) d.connections.push({ ...connection, id: newId(), b: part.id })
  })
  store().select([part.id])
}

export function addConnection(c: Omit<Connection, 'id'>) {
  store().edit(`Add ${c.type} joint`, (d) => {
    d.connections.push({ ...c, id: newId() })
  })
}

export function deleteConnection(id: string) {
  store().edit('Delete joint', (d) => {
    d.connections = d.connections.filter((c) => c.id !== id)
  })
}

export function deleteSelection() {
  const ids = new Set(store().selection)
  if (ids.size === 0) return
  store().edit(`Delete ${ids.size} part${ids.size > 1 ? 's' : ''}`, (d) => {
    d.parts = d.parts.filter((p) => !ids.has(p.id))
    d.connections = d.connections.filter((c) => !ids.has(c.a) && !ids.has(c.b))
    d.wires = d.wires.filter((w) => !ids.has(w.a.partId) && !ids.has(w.b.partId))
    // Test setups can't point at parts that no longer exist.
    for (const t of d.tests) {
      t.clamps = t.clamps.filter((id) => !ids.has(id))
      t.loads = t.loads.filter((l) => !ids.has(l.partId))
    }
  })
}

export function setPartParam(id: string, key: string, value: ParamValue, mergeKey?: string) {
  store().edit(`Change ${key}`, (d) => {
    const part = d.parts.find((p) => p.id === id)
    if (part) part.params[key] = value
  }, { mergeKey })
}

export function setPartTransform(id: string, position: Vec3, rotation: Quat, mergeKey?: string) {
  store().edit('Move part', (d) => {
    const part = d.parts.find((p) => p.id === id)
    if (part) {
      part.position = position
      part.rotation = rotation
    }
  }, { mergeKey })
}

/** Move/rotate several parts at once (one undo step). */
export function setTransforms(changes: { id: string; position: Vec3; rotation: Quat }[], label = 'Move parts') {
  store().edit(label, (d) => {
    for (const c of changes) {
      const part = d.parts.find((p) => p.id === c.id)
      if (part) {
        part.position = c.position
        part.rotation = c.rotation
      }
    }
  })
}

export function renamePart(id: string, name: string) {
  store().edit('Rename part', (d) => {
    const part = d.parts.find((p) => p.id === id)
    if (part && name.trim()) part.name = name.trim()
  })
}

/** Set the material of every selected part that uses one. */
export function setMaterial(ids: string[], materialId: string) {
  store().edit('Change material', (d) => {
    for (const part of d.parts) {
      if (ids.includes(part.id) && getPartDef(part.kind).massMode === 'material') part.materialId = materialId
    }
  })
}

export function renameDesign(name: string) {
  store().edit('Rename design', (d) => {
    d.meta.name = name
  })
}

/* ---------------- Copy / paste / duplicate ---------------- */

let clipboard: { parts: Part[]; connections: Connection[]; wires: Wire[] } | null = null

export function copySelection(): number {
  const { design, selection } = store()
  const ids = new Set(selection)
  if (ids.size === 0) return 0
  clipboard = {
    parts: structuredClone(design.parts.filter((p) => ids.has(p.id))),
    connections: structuredClone(design.connections.filter((c) => ids.has(c.a) && ids.has(c.b))),
    wires: structuredClone(design.wires.filter((w) => ids.has(w.a.partId) && ids.has(w.b.partId))),
  }
  return ids.size
}

export const hasClipboard = () => clipboard !== null

/** Paste copies offset 50 mm along X, keeping joints between copied parts. */
export function paste(offset: Vec3 = [0.05, 0, 0]): number {
  if (!clipboard) return 0
  const { parts, connections, wires } = clipboard
  const idMap = new Map(parts.map((p) => [p.id, newId()]))
  const names = new Set(store().design.parts.map((p) => p.name))
  const uniqueName = (name: string) => {
    let candidate = `${name} copy`
    for (let i = 2; names.has(candidate); i++) candidate = `${name} copy ${i}`
    names.add(candidate)
    return candidate
  }
  const newParts: Part[] = parts.map((p) => ({
    ...structuredClone(p),
    id: idMap.get(p.id)!,
    name: uniqueName(p.name),
    position: [p.position[0] + offset[0], p.position[1] + offset[1], p.position[2] + offset[2]],
  }))
  const newConnections: Connection[] = connections.map((c) => ({
    ...structuredClone(c),
    id: newId(),
    a: idMap.get(c.a)!,
    b: idMap.get(c.b)!,
    anchor: [c.anchor[0] + offset[0], c.anchor[1] + offset[1], c.anchor[2] + offset[2]],
  }))
  const newWires: Wire[] = wires.map((w) => ({
    id: newId(),
    a: { partId: idMap.get(w.a.partId)!, pin: w.a.pin },
    b: { partId: idMap.get(w.b.partId)!, pin: w.b.pin },
  }))
  store().edit(`Paste ${newParts.length} part${newParts.length > 1 ? 's' : ''}`, (d) => {
    d.parts.push(...newParts)
    d.connections.push(...newConnections)
    d.wires.push(...newWires)
  })
  store().select(newParts.map((p) => p.id))
  return newParts.length
}

export function duplicateSelection() {
  if (copySelection() > 0) paste()
}

/* ---------------- Mirror ---------------- */

const AXIS_NAMES = ['X', 'Y', 'Z']

/**
 * Make mirrored copies of the selected parts across the world plane where
 * `axis` = 0 (for X: the YZ plane through the origin). Build one side of a
 * symmetric design, then mirror it. Parts sitting on the plane are not
 * copied (they would overlap themselves); joints to them are kept.
 */
export function mirrorSelection(axis: Axis): { copied: number; skipped: number } {
  const { design, selection } = store()
  const ids = new Set(selection)
  const selected = design.parts.filter((p) => ids.has(p.id))
  const onPlane = (p: Part) => Math.abs(p.position[axis]) < 1e-9
  const toCopy = selected.filter((p) => !onPlane(p))
  const skipped = selected.length - toCopy.length
  if (toCopy.length === 0) return { copied: 0, skipped }

  const idMap = new Map<string, string>(toCopy.map((p) => [p.id, newId()]))
  // Joints to on-plane parts connect the copy to the same part.
  for (const p of selected) if (onPlane(p)) idMap.set(p.id, p.id)
  const M = reflection(axis)

  const newParts: Part[] = toCopy.map((p) => {
    const pose = mirrorPose(p.position, p.rotation, axis)
    return { ...structuredClone(p), id: idMap.get(p.id)!, name: `${p.name} (mirror)`, ...pose }
  })
  const newConnections: Connection[] = design.connections
    .filter((c) => idMap.has(c.a) && idMap.has(c.b) && (idMap.get(c.a) !== c.a || idMap.get(c.b) !== c.b))
    .map((c) => ({
      ...structuredClone(c),
      id: newId(),
      a: idMap.get(c.a)!,
      b: idMap.get(c.b)!,
      anchor: mat3MulVec(M, c.anchor),
      axis: mat3MulVec(M, c.axis),
    }))

  const newWires: Wire[] = design.wires
    .filter((w) => idMap.has(w.a.partId) && idMap.has(w.b.partId) && (idMap.get(w.a.partId) !== w.a.partId || idMap.get(w.b.partId) !== w.b.partId))
    .map((w) => ({ id: newId(), a: { partId: idMap.get(w.a.partId)!, pin: w.a.pin }, b: { partId: idMap.get(w.b.partId)!, pin: w.b.pin } }))
  store().edit(`Mirror across ${AXIS_NAMES[axis]}`, (d) => {
    d.parts.push(...newParts)
    d.connections.push(...newConnections)
    d.wires.push(...newWires)
  })
  store().select(newParts.map((p) => p.id))
  return { copied: newParts.length, skipped }
}

/** Set (or clear) the rated strength of a fixed connection, e.g. from a bolt or weld chart. */
export function setConnectionRating(id: string, rating: { force: number; moment?: number } | undefined) {
  store().edit(rating ? 'Rate connection' : 'Clear connection rating', (d) => {
    const c = d.connections.find((x) => x.id === id)
    if (!c) return
    if (rating) c.rating = rating
    else delete c.rating
  })
}

/* ---------------- Wiring ---------------- */

const sameEnd = (x: WireEnd, y: WireEnd) => x.partId === y.partId && x.pin === y.pin

/**
 * Connect a component terminal to a target (a board pin, battery, motor...).
 * A component terminal holds one wire, so this replaces any wire already on it.
 * Pass target = null to disconnect the terminal.
 */
export function setWire(terminal: WireEnd, target: WireEnd | null, label?: string) {
  store().edit(label ?? (target ? 'Connect wire' : 'Disconnect wire'), (d) => {
    d.wires = d.wires.filter((w) => !sameEnd(w.a, terminal) && !sameEnd(w.b, terminal))
    if (target) d.wires.push({ id: newId(), a: { ...terminal }, b: { ...target } })
  })
}

/** Change one board's program (code or blocks). Typing merges into one undo step per burst. */
export function setProgram(boardId: string, changes: { code?: string; blocks?: string; codeMode?: 'code' | 'blocks' }, mergeKey?: string) {
  store().edit('Edit program', (d) => {
    const part = d.parts.find((p) => p.id === boardId)
    if (!part) return
    for (const [k, v] of Object.entries(changes)) if (v !== undefined) part.params[k] = v
  }, { mergeKey })
}
