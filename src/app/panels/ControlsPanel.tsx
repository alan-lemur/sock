/*
  Controls: drive motors and pistons, operate buttons and knobs, and watch
  every moving joint, board, battery and sensor live.

  Sliders set a steady command (−100% … +100%); a part's keys override its
  slider while held. Double-click a slider to reset it. Motors on a motor
  driver and servos wired to a board are run by the board's program, so
  they have no slider.
*/
import { useMemo } from 'react'
import type { Part } from '../../core/design'
import { isBoardKind } from '../../core/electronicsParts'
import { getPartDef } from '../../core/parts'
import { formatQuantity } from '../../core/units'
import { useDesign } from '../../editor/designStore'
import { Circuit } from '../../electronics/circuit'
import { OUTPUT } from '../../electronics/arduino'
import { pinName, PIN_COUNT } from '../../electronics/pins'
import { currentElectronics, currentSim } from '../testRunner'
import { useUi } from '../store'
import { PART_ICONS } from './partIcons'

const KEY_LABELS: Record<string, string> = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', ' ': 'Space' }
export const keyLabel = (k: unknown) => (typeof k === 'string' && k ? (KEY_LABELS[k] ?? k.toUpperCase()) : '—')

const setControl = (id: string, v: number) => {
  const controls = useUi.getState().controls
  useUi.getState().set({ controls: { ...controls, [id]: v } })
}

function Head({ part, extra }: { part: Part; extra?: string }) {
  const Icon = PART_ICONS[part.kind]
  return (
    <div className="control-head" onClick={() => useDesign.getState().select([part.id])}>
      <Icon size={13} strokeWidth={1.5} />
      <span className="grow">{part.name}</span>
      <span className="dim">{extra ?? getPartDef(part.kind).label.split(' /')[0].split(' (')[0]}</span>
    </div>
  )
}

function Slider({ id, min = -100, max = 100, value, unit = '%', reset = 0 }: { id: string; min?: number; max?: number; value: number; unit?: string; reset?: number }) {
  return (
    <>
      <input
        type="range"
        min={min}
        max={max}
        step={1}
        value={Math.round(value * 100)}
        onChange={(e) => setControl(id, Number(e.target.value) / 100)}
        onDoubleClick={() => setControl(id, reset)}
        onKeyDown={(e) => e.preventDefault()}
      />
      <span className="num control-value">{Math.round(value * 100)}{unit}</span>
    </>
  )
}

export function ControlsPanel() {
  const design = useDesign((s) => s.design)
  const parts = design.parts
  const controls = useUi((s) => s.controls)
  const mode = useUi((s) => s.mode)
  useUi((s) => s.simTime) // refresh live readouts ~10×/s
  const sim = mode === 'test' ? currentSim() : null
  const elec = mode === 'test' ? currentElectronics() : null
  const circuit = useMemo(() => new Circuit(design), [design])

  const moving = parts.filter((p) => ['motor', 'piston', 'hinge', 'spring', 'servo'].includes(p.kind))
  const inputs = parts.filter((p) => p.kind === 'button' || p.kind === 'pot')
  const boards = parts.filter((p) => isBoardKind(p.kind))
  const batteries = parts.filter((p) => p.kind === 'battery')
  const sensors = parts.filter((p) => ['ultrasonic', 'limitSwitch', 'imu', 'led'].includes(p.kind))

  if (moving.length + inputs.length + boards.length + batteries.length + sensors.length === 0) {
    return (
      <div className="panel">
        <p className="placeholder">No motors, pistons, servos, hinges, springs or electronics in this design yet.</p>
      </div>
    )
  }

  const nameOf = (id: string) => parts.find((p) => p.id === id)?.name ?? '?'

  return (
    <div className="panel">
      {moving.length > 0 && <div className="section-title">Motion</div>}
      {moving.map((part) => {
        const a = sim?.actuators.find((x) => x.partId === part.id)
        const driver = part.kind === 'motor' ? circuit.driverOfMotor(part.id) : null
        const servoPin = part.kind === 'servo' ? circuit.gpio(part.id, 'SIG') : null
        const automatic = !!driver || !!servoPin
        const drivable = (part.kind === 'motor' || part.kind === 'piston') && !automatic
        const value = controls[part.id] ?? 0
        const keys =
          part.kind === 'motor'
            ? `${keyLabel(part.params.keyForward)} / ${keyLabel(part.params.keyReverse)}`
            : `${keyLabel(part.params.keyExtend)} / ${keyLabel(part.params.keyRetract)}`
        let readout = ''
        if (a) {
          if (part.kind === 'motor') {
            readout = `${formatQuantity(a.speed, 'angularSpeed')} · ${formatQuantity(a.position, 'angle')}`
            const amps = driver ? elec?.motorCurrent.get(`${driver.driver}:${driver.output}`) : undefined
            if (amps !== undefined) readout += ` · ${formatQuantity(amps, 'current')}`
          }
          if (part.kind === 'hinge') readout = formatQuantity(a.position, 'angle')
          if (part.kind === 'servo') {
            const deg = (a.position / Number(part.params.range)) * 180 + 90
            readout = a.target === null ? `limp · ${deg.toFixed(0)}°` : `${deg.toFixed(0)}° → ${((a.target / Number(part.params.range)) * 180 + 90).toFixed(0)}° · ${formatQuantity(Math.abs(a.effort), 'torque')}`
          }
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
            <Head part={part} />
            {driver && <div className="dim">Driven by {nameOf(driver.driver)} channel {driver.output === 'OUTA' ? 'A' : 'B'}</div>}
            {servoPin && <div className="dim">Driven by {nameOf(servoPin.board)} pin {pinName(servoPin.pin)}</div>}
            {drivable && (
              <div className="control-row">
                <Slider id={part.id} value={value} />
                <span className="dim" title="Keys while testing">{keys}</span>
              </div>
            )}
            {part.kind === 'servo' && !servoPin && (
              <div className="control-row" title="Servo angle (not wired to a board)">
                <Slider id={part.id} value={value} min={-100} max={100} unit="" />
                <span className="dim">{Math.round(90 + value * 90)}°</span>
              </div>
            )}
            {sim && <div className="num control-readout">{readout}</div>}
          </div>
        )
      })}

      {inputs.length > 0 && <div className="section-title">Inputs</div>}
      {inputs.map((part) => (
        <div key={part.id} className="control">
          <Head part={part} />
          {part.kind === 'button' ? (
            <div className="control-row">
              <button
                className={`press-btn ${(controls[part.id] ?? 0) > 0 ? 'is-down' : ''}`}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId)
                  setControl(part.id, 1)
                }}
                onPointerUp={() => setControl(part.id, 0)}
                onPointerCancel={() => setControl(part.id, 0)}
              >
                Hold to press
              </button>
              <span className="dim" title="Key while testing">{keyLabel(part.params.key)}</span>
            </div>
          ) : (
            <div className="control-row" title="Knob position">
              <Slider id={part.id} min={0} max={100} value={controls[part.id] ?? Number(part.params.start)} reset={Number(part.params.start)} />
              {elec && <span className="dim num">{Math.round((controls[part.id] ?? Number(part.params.start)) * 1023)}</span>}
            </div>
          )}
        </div>
      ))}

      {boards.length > 0 && <div className="section-title">Boards</div>}
      {boards.map((part) => {
        const b = elec?.boardState(part.id)
        const status = !b ? null : b.status === 'running' ? 'running' : b.status === 'off' ? 'off (no power)' : b.status === 'error' ? 'stopped: error' : 'finished'
        return (
          <div key={part.id} className="control">
            <Head part={part} extra={status ?? undefined} />
            {b && (
              <>
                <div className="pin-grid">
                  {Array.from({ length: PIN_COUNT }, (_, pin) => {
                    const out = b.modes[pin] === OUTPUT
                    const v = b.out[pin]
                    const cls = out ? (v >= 0.999 ? 'on' : v > 0 ? 'pwm' : 'out') : ''
                    return (
                      <div
                        key={pin}
                        className={`pin-cell ${cls}`}
                        style={cls === 'pwm' ? { background: `color-mix(in srgb, #2f8f4e ${Math.round(v * 100)}%, var(--bg-input))` } : undefined}
                        title={`${pinName(pin)}: ${out ? (v > 0 && v < 1 ? `PWM ${Math.round(v * 255)}/255` : v ? 'HIGH' : 'LOW') : b.modes[pin] === 2 ? 'input (pull-up)' : 'input'}`}
                      >
                        {pinName(pin)}
                      </div>
                    )
                  })}
                </div>
                <div className="num control-readout">5 V rail {b.rail.toFixed(2)} V · {formatQuantity(b.railCurrent, 'current')}{b.error ? ` · line ${b.error.line ?? '?'}: ${b.error.message}` : ''}</div>
              </>
            )}
          </div>
        )
      })}

      {batteries.length > 0 && <div className="section-title">Power</div>}
      {batteries.map((part) => {
        const s = elec?.batteryState(part.id)
        const pct = s ? s.soc * 100 : Number(part.params.charge) * 100
        return (
          <div key={part.id} className="control">
            <Head part={part} />
            <div className={`meter ${pct <= 0 ? 'empty' : pct < 20 ? 'low' : ''}`}>
              <div style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
            </div>
            <div className="num control-readout">
              {s ? `${s.voltage.toFixed(2)} V · ${formatQuantity(s.current, 'current')} · ` : ''}
              {pct.toFixed(pct < 10 ? 2 : 1)}% charge
            </div>
          </div>
        )
      })}

      {sensors.length > 0 && <div className="section-title">Sensors and lights</div>}
      {sensors.map((part) => (
        <div key={part.id} className="control">
          <Head part={part} />
          {elec && (
            <div className="num control-readout">
              {part.kind === 'led' ? `${Math.round((elec.leds.get(part.id) ?? 0) * 100)}% brightness` : elec.sensorReading(part)}
            </div>
          )}
        </div>
      ))}

      {!sim && <p className="note">Readouts appear while a test runs. Keys override the sliders while held.</p>}
    </div>
  )
}
