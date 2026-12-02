import { beforeEach, describe, expect, it } from 'vitest'
import { createPart, newDesign } from '../core/design'
import { addPart, copySelection, deleteSelection, mirrorSelection, paste, setPartParam } from './actions'
import { useDesign } from './designStore'

const s = () => useDesign.getState()

beforeEach(() => s().replaceDesign(newDesign(), null))

describe('undo / redo', () => {
  it('undoes and redoes adding a part', () => {
    addPart(createPart(s().design, 'beam'))
    expect(s().design.parts).toHaveLength(1)
    s().undo()
    expect(s().design.parts).toHaveLength(0)
    s().redo()
    expect(s().design.parts).toHaveLength(1)
  })

  it('merges a scrub into one undo step', () => {
    const beam = createPart(s().design, 'beam')
    addPart(beam)
    for (const len of [0.6, 0.7, 0.8]) setPartParam(beam.id, 'length', len, 'scrub')
    s().endMerge()
    expect(s().past).toHaveLength(2) // add + one merged scrub
    s().undo()
    expect(s().design.parts[0].params.length).toBe(0.5)
  })

  it('a new edit clears the redo list', () => {
    addPart(createPart(s().design, 'beam'))
    s().undo()
    addPart(createPart(s().design, 'plate'))
    expect(s().future).toHaveLength(0)
  })
})

describe('editing actions', () => {
  it('deleting a part removes its joints', () => {
    const a = createPart(s().design, 'block')
    addPart(a)
    const b = createPart(s().design, 'block', { position: [0, 0.1, 0] })
    addPart(b, { type: 'fixed', a: a.id, anchor: [0, 0.1, 0], axis: [0, 1, 0] })
    expect(s().design.connections).toHaveLength(1)
    s().select([a.id])
    deleteSelection()
    expect(s().design.parts).toHaveLength(1)
    expect(s().design.connections).toHaveLength(0)
  })

  it('copy/paste makes new parts with new ids and keeps joints between them', () => {
    const a = createPart(s().design, 'block')
    addPart(a)
    const b = createPart(s().design, 'block', { position: [0, 0.1, 0] })
    addPart(b, { type: 'fixed', a: a.id, anchor: [0, 0.1, 0], axis: [0, 1, 0] })
    s().select([a.id, b.id])
    copySelection()
    paste()
    expect(s().design.parts).toHaveLength(4)
    expect(s().design.connections).toHaveLength(2)
    const pasted = s().design.parts.slice(2)
    expect(pasted[0].id).not.toBe(a.id)
    expect(pasted[0].position[0]).toBeCloseTo(0.05)
  })

  it('mirror copies parts across the plane and skips parts on it', () => {
    const onPlane = createPart(s().design, 'block')
    addPart(onPlane)
    const side = createPart(s().design, 'block', { position: [0.3, 0, 0] })
    addPart(side, { type: 'fixed', a: onPlane.id, anchor: [0.05, 0.05, 0], axis: [1, 0, 0] })
    s().select([onPlane.id, side.id])
    const result = mirrorSelection(0)
    expect(result).toEqual({ copied: 1, skipped: 1 })
    const mirrored = s().design.parts[2]
    expect(mirrored.position[0]).toBeCloseTo(-0.3)
    const joint = s().design.connections[1]
    expect(joint.a).toBe(onPlane.id)
    expect(joint.anchor[0]).toBeCloseTo(-0.05)
  })
})
