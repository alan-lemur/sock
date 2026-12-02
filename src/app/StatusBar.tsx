/*
  The status bar at the very bottom: units, cursor coordinates, selection
  info, file state and simulation state. Values are stored in SI and shown
  in display units.
*/
import { designMassProps } from '../core/massProps'
import { formatQuantity, fromMeters } from '../core/units'
import { isDirty, useDesign } from '../editor/designStore'
import { useUi } from './store'

const fmt = (m: number) => {
  const mm = fromMeters(m, 'mm')
  // Avoid showing "-0.0" for tiny negative values.
  return (Math.abs(mm) < 0.05 ? 0 : mm).toFixed(1).padStart(8, ' ')
}

export function StatusBar() {
  const cursor = useUi((s) => s.cursor)
  const projection = useUi((s) => s.projection)
  const selection = useDesign((s) => s.selection)
  const parts = useDesign((s) => s.design.parts)
  const dirty = useDesign(isDirty)
  const fileName = useDesign((s) => s.fileName)
  const mode = useUi((s) => s.mode)
  const playing = useUi((s) => s.playing)
  const simTime = useUi((s) => s.simTime)
  const selected = parts.filter((p) => selection.includes(p.id))
  const selMass = designMassProps(selected).mass

  return (
    <div className="statusbar">
      <span>Units: SI (mm)</span>
      <span className="num coords">
        {cursor ? `X ${fmt(cursor[0])}  Y ${fmt(cursor[1])}  Z ${fmt(cursor[2])}` : 'X        —  Y        —  Z        —'}
      </span>
      <span className="num">
        {selected.length === 0
          ? `${parts.length} part${parts.length === 1 ? '' : 's'}`
          : `${selected.length} selected · ${formatQuantity(selMass, 'mass')}`}
      </span>
      <span>{projection === 'perspective' ? 'Perspective' : 'Orthographic'}</span>
      <span className="statusbar-right">
        {fileName ?? 'Not saved'}
        {dirty ? ' · edited' : ''} · {mode === 'build' ? 'Mode: Build · Simulation idle' : `Mode: Test · t = ${simTime.toFixed(2)} s · ${playing ? 'running' : 'paused'}`}
      </span>
    </div>
  )
}
