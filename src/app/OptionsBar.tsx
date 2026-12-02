/*
  The options bar under the menu. Like Photoshop's, it shows the settings
  for the active tool: snap steps, coordinate space, which part to place,
  which joint type to make.
*/
import { getPartDef, PART_DEFS } from '../core/parts'
import { formatQuantity } from '../core/units'
import { useDesign } from '../editor/designStore'
import { useUi } from './store'
import { toolById } from './tools'
import { ModeSwitch } from './ModeSwitch'
import { activeTest } from '../editor/testActions'

const LENGTH_STEPS = [0, 0.001, 0.005, 0.01, 0.025, 0.05, 0.1]
const ANGLE_STEPS = [0, 1, 5, 15, 45, 90]

function SnapStep() {
  const snapStep = useUi((s) => s.snapStep)
  return (
    <label className="opt">
      <span>Snap</span>
      <select className="select" value={snapStep} onChange={(e) => useUi.getState().set({ snapStep: Number(e.target.value) })}>
        {LENGTH_STEPS.map((v) => (
          <option key={v} value={v}>
            {v === 0 ? 'Off' : `${v * 1000} mm`}
          </option>
        ))}
      </select>
    </label>
  )
}

function AngleStep() {
  const angleStep = useUi((s) => s.angleStep)
  return (
    <label className="opt">
      <span>Angle snap</span>
      <select
        className="select"
        value={Math.round((angleStep * 180) / Math.PI)}
        onChange={(e) => useUi.getState().set({ angleStep: (Number(e.target.value) * Math.PI) / 180 })}
      >
        {ANGLE_STEPS.map((v) => (
          <option key={v} value={v}>
            {v === 0 ? 'Off' : `${v}°`}
          </option>
        ))}
      </select>
    </label>
  )
}

function Space() {
  const space = useUi((s) => s.transformSpace)
  return (
    <div className="segmented" title="Move along world axes or the part's own axes">
      {(['world', 'local'] as const).map((s) => (
        <button key={s} className={space === s ? 'is-active' : ''} onClick={() => useUi.getState().set({ transformSpace: s })}>
          {s === 'world' ? 'World' : 'Local'}
        </button>
      ))}
    </div>
  )
}

function PlaceOptions() {
  const { placeKind, ghostSpin, ghostTip } = useUi()
  return (
    <>
      <label className="opt">
        <span>Part</span>
        <select
          className="select"
          value={placeKind}
          onChange={(e) => useUi.getState().set({ placeKind: getPartDef(e.target.value).kind, placeMaterial: null })}
        >
          {PART_DEFS.map((d) => (
            <option key={d.kind} value={d.kind}>
              {d.label}
            </option>
          ))}
        </select>
      </label>
      <SnapStep />
      <span className="opt-readout num">
        Spin {(ghostSpin % 4) * 90}° · Tip {(ghostTip % 4) * 90}°
      </span>
      <span className="optionsbar-hint">R spin · T tip · Esc done</span>
    </>
  )
}

function JointOptions() {
  const jointType = useUi((s) => s.jointType)
  const jointFirst = useUi((s) => s.jointFirst)
  const firstName = useDesign((s) => s.design.parts.find((p) => p.id === jointFirst?.partId)?.name)
  return (
    <>
      <div className="segmented">
        {(['fixed', 'hinge', 'slider'] as const).map((t) => (
          <button key={t} className={jointType === t ? 'is-active' : ''} onClick={() => useUi.getState().set({ jointType: t })}>
            {t[0].toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>
      <span className="optionsbar-hint">
        {jointFirst
          ? `Step 2: click the part to join to ${firstName}. Esc cancels.`
          : 'Step 1: click the face where the joint goes. Hinges turn around that face’s normal; sliders move along it.'}
      </span>
    </>
  )
}

function MeasureReadout({ hint }: { hint: string }) {
  const pts = useUi((s) => s.measure)
  if (pts.length < 2) return <span className="optionsbar-hint">{pts.length === 1 ? 'Click the second point.' : hint}</span>
  const d = [0, 1, 2].map((k) => pts[1][k] - pts[0][k])
  const fmt = (m: number) => formatQuantity(m, 'length', 'mm', 2)
  return (
    <span className="opt-readout num" style={{ color: 'var(--text)' }}>
      Distance {fmt(Math.hypot(d[0], d[1], d[2]))} · ΔX {fmt(d[0])} · ΔY {fmt(d[1])} · ΔZ {fmt(d[2])}
    </span>
  )
}

export function OptionsBar() {
  const tool = toolById(useUi((s) => s.tool))
  const mode = useUi((s) => s.mode)
  const testName = useDesign((s) => activeTest(s.design).name)
  if (mode === 'test') {
    return (
      <div className="optionsbar">
        <span className="optionsbar-name">Testing “{testName}”</span>
        <span className="optionsbar-sep" />
        <span className="optionsbar-hint">Space play/pause · actuator keys drive motors and pistons · Esc back to Build</span>
        <ModeSwitch />
      </div>
    )
  }
  return (
    <div className="optionsbar">
      <tool.icon size={14} strokeWidth={1.5} />
      <span className="optionsbar-name">{tool.label}</span>
      <span className="optionsbar-sep" />
      {tool.id === 'select' && <span className="optionsbar-hint">{tool.hint}</span>}
      {tool.id === 'move' && (
        <>
          <SnapStep />
          <Space />
          <span className="optionsbar-hint">{tool.hint}</span>
        </>
      )}
      {tool.id === 'rotate' && (
        <>
          <AngleStep />
          <Space />
          <span className="optionsbar-hint">{tool.hint}</span>
        </>
      )}
      {(tool.id === 'snap' || tool.id === 'free') && <PlaceOptions />}
      {tool.id === 'joint' && <JointOptions />}
      {(tool.id === 'load' || tool.id === 'clamp') && <span className="optionsbar-hint">{tool.hint}</span>}
      {tool.id === 'measure' && <MeasureReadout hint={tool.hint} />}
      <ModeSwitch />
    </div>
  )
}
