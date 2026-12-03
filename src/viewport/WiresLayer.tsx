/*
  Electrical wires drawn as cables between parts (Build mode).
  Colors follow common practice: red = power, orange = motor leads,
  yellow = signals. Toggle with View → Show / Hide Wires.
*/
import { useMemo } from 'react'
import { QuadraticBezierLine } from '@react-three/drei'
import type { Part } from '../core/design'
import { add, rotate, type Vec3 } from '../core/math'
import { getPartDef } from '../core/parts'
import { useDesign } from '../editor/designStore'
import { terminalsOf } from '../electronics/pins'
import { useUi } from '../app/store'

const COLORS = { power: '#e0524f', motor: '#e8913a', signal: '#e5c07b' }

/** Where a wire attaches: the top of the part, nudged sideways per terminal so wires don't overlap. */
function anchor(part: Part, slot: number): Vec3 {
  const h = getPartDef(part.kind).height(part.params)
  const offset = (slot % 5) * 0.004 - 0.008
  return add(part.position, rotate(part.rotation, [offset, h, 0]))
}

export function WiresLayer() {
  const design = useDesign((s) => s.design)
  const show = useUi((s) => s.showWires)
  const wires = useMemo(() => {
    const byId = new Map(design.parts.map((p) => [p.id, p]))
    return design.wires.flatMap((w, i) => {
      const a = byId.get(w.a.partId)
      const b = byId.get(w.b.partId)
      if (!a || !b) return []
      const terminal = terminalsOf(a.kind).find((t) => t.id === w.a.pin) ?? terminalsOf(b.kind).find((t) => t.id === w.b.pin)
      const color = terminal?.role === 'power-in' ? COLORS.power : terminal?.role === 'motor-out' ? COLORS.motor : COLORS.signal
      const start = anchor(a, terminalsOf(a.kind).findIndex((t) => t.id === w.a.pin))
      const end = anchor(b, i)
      const dist = Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2])
      const mid: Vec3 = [(start[0] + end[0]) / 2, Math.max(start[1], end[1]) + 0.02 + dist * 0.2, (start[2] + end[2]) / 2]
      return [{ id: w.id, start, end, mid, color }]
    })
  }, [design.parts, design.wires])
  if (!show) return null
  return (
    <group>
      {wires.map((w) => (
        <QuadraticBezierLine key={w.id} start={w.start} end={w.end} mid={w.mid} color={w.color} lineWidth={2} raycast={() => null} />
      ))}
    </group>
  )
}
