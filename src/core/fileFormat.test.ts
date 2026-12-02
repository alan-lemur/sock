import { describe, expect, it } from 'vitest'
import { createPart, newDesign } from './design'
import { parseDesign, serializeDesign } from './fileFormat'

function sampleDesign() {
  const d = newDesign('Test cart')
  const beam = createPart(d, 'beam', { position: [0, 0, 0] })
  d.parts.push(beam)
  const motor = createPart(d, 'motor', { position: [0, 0.5, 0] })
  d.parts.push(motor)
  d.connections.push({ id: 'c1', type: 'fixed', a: beam.id, b: motor.id, anchor: [0, 0.5, 0], axis: [0, 1, 0] })
  return d
}

describe('.sock file format', () => {
  it('saves and loads a design without changing it', () => {
    const d = sampleDesign()
    const result = parseDesign(serializeDesign(d))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.design.parts).toEqual(d.parts)
    expect(result.design.connections).toEqual(d.connections)
    expect(result.design.meta.name).toBe('Test cart')
  })

  it('rejects text that is not a design', () => {
    expect(parseDesign('hello').ok).toBe(false)
    expect(parseDesign('{"format":"something-else"}').ok).toBe(false)
  })

  it('rejects files from a newer version with a clear message', () => {
    const file = JSON.parse(serializeDesign(sampleDesign()))
    file.version = 99
    const r = parseDesign(JSON.stringify(file))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/newer SOCK/)
  })

  it('rejects unknown materials and broken connections', () => {
    const file = JSON.parse(serializeDesign(sampleDesign()))
    file.design.parts[0].materialId = 'unobtainium'
    expect(parseDesign(JSON.stringify(file)).ok).toBe(false)

    const file2 = JSON.parse(serializeDesign(sampleDesign()))
    file2.design.connections[0].b = 'missing'
    expect(parseDesign(JSON.stringify(file2)).ok).toBe(false)
  })

  it('upgrades version-1 files by adding a default test', () => {
    const file = JSON.parse(serializeDesign(sampleDesign()))
    file.version = 1
    delete file.design.tests
    const r = parseDesign(JSON.stringify(file))
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.design.tests).toHaveLength(1)
      expect(r.warnings[0]).toMatch(/Upgraded/)
    }
  })

  it('fills in missing parameters with defaults and warns', () => {
    const file = JSON.parse(serializeDesign(sampleDesign()))
    delete file.design.parts[0].params.wall
    const r = parseDesign(JSON.stringify(file))
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.warnings.length).toBe(1)
  })
})
