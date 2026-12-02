/*
  Controls: drive motors and pistons, and watch every moving joint live.
  Sliders set a steady command (−100% … +100%); a part's keys override its
  slider while held. Double-click a slider to reset it to 0.
*/
import { getPartDef } from '../../core/parts'
import { formatQuantity } from '../../core/units'
import { useDesign } from '../../editor/designStore'
import { currentSim } from '../testRunner'
import { useUi } from '../store'
import { PART_ICONS } from './partIcons'

const KEY_LABELS: Record<string, string> = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', ' ': 'Space' }
export const keyLabel = (k: unknown) => (typeof k === 'string' && k ? (KEY_LABELS[k] ?? k.toUpperCase()) : '—')

export function ControlsPanel() {
  const parts = useDesign((s) => s.design.parts)
  const controls = useUi((s) => s.controls)
  const mode = useUi((s) => s.mode)
  useUi((s) => s.simTime) // refresh live readouts ~10×/s
  const sim = mode === 'test' ? currentSim() : null
  const moving = parts.filter((p) => ['motor', 'piston', 'hinge', 'spring'].includes(p.kind))

  if (moving.length === 0) {
    return (
      <div className="panel">
        <p className="placeholder">No motors, pistons, hinges or springs in this design yet.</p>
      </div>
    )
  }

  return (
    <div className="panel">
      {moving.map((part) => {
        const Icon = PART_ICONS[part.kind]
        const a = sim?.actuators.find((x) => x.partId === part.id)
        const drivable = part.kind === 'motor' || part.kind === 'piston'
        const value = controls[part.id] ?? 0
        const keys =
          part.kind === 'motor'
            ? `${keyLabel(part.params.keyForward)} / ${keyLabel(part.params.keyReverse)}`
            : `${keyLabel(part.params.keyExtend)} / ${keyLabel(part.params.keyRetract)}`
        let readout = ''
        if (a) {
          if (part.kind === 'motor') readout = `${formatQuantity(a.speed, 'angularSpeed')} · ${formatQuantity(a.position, 'angle')}`
          if (part.kind === 'hinge') readout = formatQuantity(a.position, 'angle')
          if (part.kind === 'piston') readout = `${formatQuantity(a.position, 'length')} of ${formatQuantity(Number(part.params.stroke), 'length')}`
          if (part.kind === 'spring') {
            const force = -(Number(part.params.stiffness) * a.position + Number(part.params.damping) * a.speed)
            readout = `${formatQuantity(a.position, 'length')} · ${formatQuantity(force, 'force')}`
          }
        } else if (sim) {
          readout = 'locked'
        }
        return (
          <div key={part.id} className="control">
            <div className="control-head">
              <Icon size={13} strokeWidth={1.5} />
              <span className="grow">{part.name}</span>
              <span className="dim">{getPartDef(part.kind).label.split(' /')[0]}</span>
            </div>
            {drivable && (
              <div className="control-row">
                <input
                  type="range"
                  min={-100}
                  max={100}
                  step={1}
                  value={Math.round(value * 100)}
                  onChange={(e) => useUi.getState().set({ controls: { ...controls, [part.id]: Number(e.target.value) / 100 } })}
                  onDoubleClick={() => useUi.getState().set({ controls: { ...controls, [part.id]: 0 } })}
                  onKeyDown={(e) => e.preventDefault()}
                />
                <span className="num control-value">{Math.round(value * 100)}%</span>
                <span className="dim" title="Keys while testing">{keys}</span>
              </div>
            )}
            {sim && <div className="num control-readout">{readout}</div>}
          </div>
        )
      })}
      {!sim && <p className="note">Readouts appear while a test runs. Keys override the sliders while held.</p>}
    </div>
  )
}
