/*
  Test Setup: the environment and loads for the active test.
  Everything here is saved with the design, and every change is undoable.
  Clamps and loads are added with the Clamp (C) and Load (L) tools.
*/
import { Plus, Trash2 } from 'lucide-react'
import type { Draft } from 'immer'
import { designMassProps, partMassProps } from '../../core/massProps'
import type { Vec3 } from '../../core/math'
import { GRAVITY_PRESETS, STEP_RATES, type Load, type TestCase } from '../../core/testSetup'
import { formatQuantity } from '../../core/units'
import { useDesign } from '../../editor/designStore'
import {
  activeTest,
  addTest,
  addWeight,
  deleteActiveTest,
  editTest,
  removeLoad,
  removeWeight,
  updateLoad,
  updateWeight,
} from '../../editor/testActions'
import { NumberField } from '../../ui/NumberField'
import { useUi } from '../store'

const endMerge = () => useDesign.getState().endMerge()

function setWeight(id: string, patch: Parameters<typeof updateWeight>[1], final: boolean, key: string) {
  updateWeight(id, patch, final ? undefined : `w:${id}:${key}`)
  if (final) endMerge()
}

/** A number field bound to one value of the active test. */
function TestNumber(props: {
  label: string
  value: number
  quantity: Parameters<typeof NumberField>[0]['quantity']
  set: (t: Draft<TestCase>, v: number) => void
  min?: number
  max?: number
  unit?: string
  title?: string
}) {
  const { set, label, ...rest } = props
  return (
    <NumberField
      {...rest}
      label={label}
      onChange={(v, final) => {
        editTest(`Change ${label.toLowerCase()}`, (t) => set(t, v), final ? undefined : `test:${label}`)
        if (final) endMerge()
      }}
    />
  )
}

function LoadEditor({ load }: { load: Load }) {
  const quantity = load.kind === 'force' ? 'force' : 'torque'
  const set = (patch: Partial<Load>, final = true, key = 'x') => {
    updateLoad(load.id, patch, final ? undefined : `load:${load.id}:${key}`)
    if (final) endMerge()
  }
  const magnitude = Math.hypot(...load.vector)
  return (
    <div className="subsection">
      <div className="row">
        <span>Type</span>
        <div className="segmented">
          {(['force', 'torque'] as const).map((k) => (
            <button key={k} className={load.kind === k ? 'is-active' : ''} onClick={() => set({ kind: k })}>
              {k === 'force' ? 'Force' : 'Torque'}
            </button>
          ))}
        </div>
      </div>
      <div className="row">
        <span>{load.kind === 'force' ? 'Force' : 'Torque'} (X, Y, Z)</span>
        <div className="xyz">
          {['X', 'Y', 'Z'].map((axis, i) => (
            <NumberField
              key={axis}
              label={axis}
              value={load.vector[i]}
              quantity={quantity}
              onChange={(v, final) => {
                const vec = [...load.vector] as Vec3
                vec[i] = v
                set({ vector: vec }, final, axis)
              }}
            />
          ))}
        </div>
      </div>
      <div className="row">
        <span>Magnitude</span>
        <span className="readout">{formatQuantity(magnitude, quantity)}</span>
      </div>
      <div className="row">
        <span>Direction</span>
        <div className="segmented" title="Part: turns with the part (like a thruster). World: always the same direction (like a hanging weight).">
          {(['local', 'world'] as const).map((s) => (
            <button key={s} className={load.space === s ? 'is-active' : ''} onClick={() => set({ space: s })}>
              {s === 'local' ? 'Part axes' : 'World axes'}
            </button>
          ))}
        </div>
      </div>
      <div className="row">
        <span>Timing</span>
        <select className="select" value={load.profile} onChange={(e) => set({ profile: e.target.value as Load['profile'] })}>
          <option value="constant">Constant (from the start)</option>
          <option value="step">Switch on at a time</option>
          <option value="ramp">Ramp up from a time</option>
        </select>
      </div>
      {load.profile !== 'constant' && (
        <NumberField label="Start time" value={load.start} quantity="time" min={0} onChange={(v, f) => set({ start: v }, f, 'start')} />
      )}
      {load.profile === 'ramp' && (
        <NumberField label="Ramp time" value={load.rampTime} quantity="time" min={0} onChange={(v, f) => set({ rampTime: v }, f, 'ramp')} />
      )}
    </div>
  )
}

export function TestSetupPanel() {
  const design = useDesign((s) => s.design)
  const selection = useDesign((s) => s.selection)
  useUi((s) => s.activeTestId)
  const selectedLoadId = useUi((s) => s.selectedLoadId)
  const mode = useUi((s) => s.mode)
  const test = activeTest(design)
  const nameOf = (id: string) => design.parts.find((p) => p.id === id)?.name ?? '?'
  const g = Math.hypot(...test.gravity)
  const straightDown = Math.abs(test.gravity[0]) < 1e-9 && Math.abs(test.gravity[2]) < 1e-9 && test.gravity[1] <= 0
  const preset = straightDown ? GRAVITY_PRESETS.find((p) => Math.abs(p.g - g) < 1e-6)?.id ?? 'custom' : 'custom'
  const windAngle = Math.atan2(test.wind.direction[2], test.wind.direction[0])
  const selectedLoad = test.loads.find((l) => l.id === selectedLoadId)

  return (
    <div className="panel">
      <fieldset disabled={mode === 'test'} className="plain-fieldset">
        {mode === 'test' && <div className="warning">Stop the test (Esc) to edit the setup.</div>}

        <div className="section-title">Test</div>
        <div className="row">
          <span>Active test</span>
          <div style={{ display: 'flex', gap: 3 }}>
            <select className="select" value={test.id} onChange={(e) => useUi.getState().set({ activeTestId: e.target.value })}>
              {design.tests.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <button className="icon-btn" title="New test" onClick={addTest}>
              <Plus size={13} />
            </button>
            <button className="icon-btn" title="Delete this test" disabled={design.tests.length < 2} onClick={deleteActiveTest}>
              <Trash2 size={12} />
            </button>
          </div>
        </div>
        <div className="row">
          <span>Name</span>
          <input
            key={test.id + test.name}
            className="text-input"
            defaultValue={test.name}
            onBlur={(e) => e.target.value.trim() && e.target.value !== test.name && editTest('Rename test', (t) => void (t.name = e.target.value.trim()))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
              e.stopPropagation()
            }}
          />
        </div>
        <TestNumber label="Duration" value={test.duration} quantity="time" min={0.1} set={(t, v) => void (t.duration = v)} />
        <div className="row">
          <span>Accuracy</span>
          <select className="select" value={test.stepRate} onChange={(e) => editTest('Change step rate', (t) => void (t.stepRate = Number(e.target.value)))}>
            {STEP_RATES.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </div>

        <div className="section-title">Environment</div>
        <div className="row">
          <span>Gravity</span>
          <select
            className="select"
            value={preset}
            onChange={(e) => {
              const p = GRAVITY_PRESETS.find((x) => x.id === e.target.value)
              if (p) editTest('Change gravity', (t) => void (t.gravity = [0, -p.g, 0]))
            }}
          >
            {GRAVITY_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label} {p.g > 0 ? `(${p.g} m/s²)` : ''}
              </option>
            ))}
            <option value="custom">Custom</option>
          </select>
        </div>
        <TestNumber
          label="Gravity (g)"
          value={g}
          quantity="acceleration"
          min={0}
          set={(t, v) => {
            const len = Math.hypot(...t.gravity)
            t.gravity = len > 0 ? (t.gravity.map((c) => (c / len) * v) as Vec3) : [0, -v, 0]
          }}
        />
        {!straightDown && <p className="note">Gravity is tilted (custom direction).</p>}
        <div className="row">
          <span>Ground</span>
          <label className="check">
            <input type="checkbox" checked={test.ground} onChange={(e) => editTest('Toggle ground', (t) => void (t.ground = e.target.checked))} />
            Floor at Y = 0
          </label>
        </div>
        <TestNumber label="Friction (μ)" title="Coulomb friction coefficient for all contacts" value={test.friction} quantity="ratio" min={0} max={2} set={(t, v) => void (t.friction = v)} />
        <TestNumber label="Bounciness" title="Coefficient of restitution: 0 = no bounce, 1 = perfect bounce" value={test.restitution} quantity="ratio" min={0} max={1} set={(t, v) => void (t.restitution = v)} />
        <TestNumber label="Wind speed" value={test.wind.speed} quantity="speed" unit="m/s" min={0} set={(t, v) => void (t.wind.speed = v)} />
        {test.wind.speed > 0 && (
          <>
            <TestNumber
              label="Wind heading"
              title="Direction the wind blows toward, measured from +X toward +Z"
              value={windAngle}
              quantity="angle"
              set={(t, v) => void (t.wind.direction = [Math.cos(v), 0, Math.sin(v)])}
            />
            <TestNumber label="Air density" value={test.wind.airDensity} quantity="density" min={0} set={(t, v) => void (t.wind.airDensity = v)} />
            <p className="note">
              <span className="badge badge-rough">rough</span> Wind drag uses each part's box outline and Cd = 1.1.
            </p>
          </>
        )}

        <div className="section-title">Drop test</div>
        <TestNumber label="Drop design from" title="Raise the whole design this high and let it fall" value={test.dropHeight} quantity="length" min={0} set={(t, v) => void (t.dropHeight = v)} />
        {test.weights.map((w, i) => (
          <div key={w.id} className="subsection">
            <div className="row">
              <span>Weight {i + 1}</span>
              <span style={{ textAlign: 'right' }}>
                <button className="icon-btn" title="Delete weight" onClick={() => removeWeight(w.id)}>
                  <Trash2 size={12} />
                </button>
              </span>
            </div>
            <NumberField label="Mass" value={w.mass} quantity="mass" min={0.001} onChange={(v, f) => setWeight(w.id, { mass: v }, f, 'm')} />
            <NumberField label="Drop height" value={w.height} quantity="length" min={0} onChange={(v, f) => setWeight(w.id, { height: v }, f, 'h')} />
          </div>
        ))}
        <div className="btn-row">
          <button
            className="btn"
            onClick={() => {
              const sel = design.parts.filter((p) => selection.includes(p.id))
              const com = sel.length ? designMassProps(sel).com! : [0, 0, 0]
              const top = sel.length ? Math.max(...sel.map((p) => partMassProps(p).com[1] * 2 - p.position[1])) : 0
              addWeight([com[0], Math.max(top, 0), com[2]])
            }}
          >
            Add drop weight {selection.length ? 'above selection' : 'at origin'}
          </button>
        </div>

        <div className="section-title">Clamps ({test.clamps.length})</div>
        {test.clamps.length === 0 && <p className="placeholder">Use the Clamp tool (C) to bolt parts to the world.</p>}
        <div className="list">
          {test.clamps.map((id) => (
            <div key={id} className="list-item">
              <span className="grow">{nameOf(id)}</span>
              <button className="icon-btn" title="Remove clamp" onClick={() => editTest('Remove clamp', (t) => void (t.clamps = t.clamps.filter((x) => x !== id)))}>
                <Trash2 size={12} />
              </button>
            </div>
          ))}
        </div>

        <div className="section-title">Loads ({test.loads.length})</div>
        {test.loads.length === 0 && <p className="placeholder">Use the Load tool (L) and click a face to add a force.</p>}
        <div className="list">
          {test.loads.map((l) => (
            <div
              key={l.id}
              className={`list-item ${l.id === selectedLoadId ? 'is-active' : ''}`}
              onClick={() => useUi.getState().set({ selectedLoadId: l.id === selectedLoadId ? null : l.id })}
            >
              <span className="grow">{nameOf(l.partId)}</span>
              <span className="dim num">{formatQuantity(Math.hypot(...l.vector), l.kind === 'force' ? 'force' : 'torque')}</span>
              <button
                className="icon-btn"
                title="Delete load"
                onClick={(e) => {
                  e.stopPropagation()
                  removeLoad(l.id)
                }}
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
        </div>
        {selectedLoad && <LoadEditor load={selectedLoad} />}
      </fieldset>
    </div>
  )
}
