/*
  Wiring: connect each component's terminals to a board pin, a battery or
  a motor. Each dropdown only offers targets that make sense for that
  terminal. The checks at the top flag real-world wiring mistakes as you go.
*/
import { useMemo } from 'react'
import { AlertTriangle, Info } from 'lucide-react'
import type { Part, WireEnd } from '../../core/design'
import { isBoardKind } from '../../core/electronicsParts'
import { setWire } from '../../editor/actions'
import { useDesign } from '../../editor/designStore'
import { Circuit } from '../../electronics/circuit'
import { BATTERY_PLUS, BOARD_PINS, MOTOR_POWER, targetKind, terminalsOf, type Terminal } from '../../electronics/pins'
import { PART_ICONS } from './partIcons'

const encode = (e: WireEnd | null) => (e ? `${e.partId}|${e.pin}` : '')
const decode = (v: string): WireEnd | null => {
  if (!v) return null
  const [partId, pin] = v.split('|')
  return { partId, pin }
}

function TerminalRow({ part, terminal, circuit, parts, usage }: { part: Part; terminal: Terminal; circuit: Circuit; parts: Part[]; usage: Map<string, string[]> }) {
  const current = circuit.endOf(part.id, terminal.id)
  const kind = targetKind(terminal.role)
  const boards = parts.filter((p) => isBoardKind(p.kind))
  const self = `${part.name} ${terminal.label}`

  let options: React.ReactNode
  if (kind === 'gpio') {
    options = boards.map((b) => (
      <optgroup key={b.id} label={b.name}>
        {BOARD_PINS.filter((p) => p.number !== null).map((p) => {
          const used = (usage.get(`${b.id}|${p.id}`) ?? []).filter((u) => u !== self)
          const tags = [p.pwm ? '~ PWM' : '', p.number === 0 || p.number === 1 ? 'Serial' : '', p.number === 18 ? 'SDA' : '', p.number === 19 ? 'SCL' : ''].filter(Boolean)
          return (
            <option key={p.id} value={`${b.id}|${p.id}`}>
              {p.id}
              {tags.length ? `  (${tags.join(', ')})` : ''}
              {used.length ? `  · used by ${used.join(', ')}` : ''}
            </option>
          )
        })}
      </optgroup>
    ))
  } else if (kind === 'power') {
    options = (
      <>
        {parts.filter((p) => p.kind === 'battery').map((b) => (
          <option key={b.id} value={`${b.id}|${BATTERY_PLUS}`}>{b.name} (+)</option>
        ))}
        {terminal.id !== 'VIN' && boards.map((b) => (
          <option key={b.id} value={`${b.id}|5V`}>{b.name} · 5V pin</option>
        ))}
      </>
    )
  } else {
    options = parts.filter((p) => p.kind === 'motor').map((m) => (
      <option key={m.id} value={`${m.id}|${MOTOR_POWER}`}>{m.name}</option>
    ))
  }

  return (
    <div className="row" title={terminal.hint}>
      <span>{terminal.label}</span>
      <select
        className="select"
        value={encode(current)}
        onChange={(e) => setWire({ partId: part.id, pin: terminal.id }, decode(e.target.value), e.target.value ? `Wire ${part.name} ${terminal.label}` : `Disconnect ${part.name} ${terminal.label}`)}
      >
        <option value="">{terminal.id === 'VIN' ? 'USB (5 V)' : '— not connected —'}</option>
        {options}
      </select>
    </div>
  )
}

export function WiringPanel() {
  const design = useDesign((s) => s.design)
  const selection = useDesign((s) => s.selection)
  const circuit = useMemo(() => new Circuit(design), [design])
  const wired = design.parts.filter((p) => terminalsOf(p.kind).length > 0)
  const boards = wired.filter((p) => isBoardKind(p.kind))
  const others = wired.filter((p) => !isBoardKind(p.kind))

  // Which terminals use each board pin, for the "used by" hints.
  const usage = useMemo(() => {
    const m = new Map<string, string[]>()
    for (const p of design.parts) {
      for (const t of terminalsOf(p.kind)) {
        const e = circuit.endOf(p.id, t.id)
        if (e) m.set(`${e.partId}|${e.pin}`, [...(m.get(`${e.partId}|${e.pin}`) ?? []), `${p.name} ${t.label}`])
      }
    }
    return m
  }, [design.parts, circuit])

  if (wired.length === 0) {
    return (
      <div className="panel">
        <p className="placeholder">No electronics yet. Add a board, motor driver, servo or sensor from the Parts Library (Electronics).</p>
      </div>
    )
  }

  const warnings = circuit.checks.filter((c) => c.level === 'warn')
  const infos = circuit.checks.filter((c) => c.level === 'info')
  const select = (id: string) => id && useDesign.getState().select([id])

  const section = (part: Part) => {
    const Icon = PART_ICONS[part.kind]
    const active = selection.includes(part.id)
    return (
      <div key={part.id} className="wiring-part">
        <div className={`list-item ${active ? 'is-active' : ''}`} onClick={() => select(part.id)}>
          <Icon size={13} strokeWidth={1.5} />
          <span className="grow">{part.name}</span>
        </div>
        {terminalsOf(part.kind).map((t) => (
          <TerminalRow key={t.id} part={part} terminal={t} circuit={circuit} parts={design.parts} usage={usage} />
        ))}
      </div>
    )
  }

  return (
    <div className="panel">
      <div className="section-title">Checks</div>
      {warnings.length === 0 && <p className="note">No wiring problems found.</p>}
      {[...warnings, ...infos].map((c, i) => (
        <div key={i} className={`check-line ${c.level}`} onClick={() => select(c.partId)}>
          {c.level === 'warn' ? <AlertTriangle size={12} strokeWidth={1.75} /> : <Info size={12} strokeWidth={1.75} />}
          <span>{c.text}</span>
        </div>
      ))}

      {boards.length === 0 && <p className="warning">Add an Arduino board to control these parts.</p>}
      {boards.length > 0 && <div className="section-title">Boards</div>}
      {boards.map(section)}
      {boards.map((b) => {
        const used = BOARD_PINS.filter((p) => usage.has(`${b.id}|${p.id}`))
        if (!used.length) return null
        return (
          <table key={`${b.id}-pins`} className="table pin-table">
            <tbody>
              {used.map((p) => (
                <tr key={p.id}>
                  <td className="num">{p.id}{p.pwm ? ' ~' : ''}</td>
                  <td>{usage.get(`${b.id}|${p.id}`)!.join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )
      })}

      <div className="section-title">Components</div>
      {others.map(section)}
      <p className="note">Ground is shared by all parts automatically. On a real build, connect every GND together.</p>
    </div>
  )
}
