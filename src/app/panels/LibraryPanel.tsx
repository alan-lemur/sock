/*
  Parts Library: pick the part the placement tools will place.
  Clicking a part switches to Snap Place (or Free Place if the design is
  empty, since there is nothing to snap to yet).
*/
import { MATERIALS } from '../../core/materials'
import { PART_DEFS, getPartDef, type PartCategory } from '../../core/parts'
import { useDesign } from '../../editor/designStore'
import { useUi } from '../store'
import { PART_ICONS } from './partIcons'

const CATEGORIES: PartCategory[] = ['Structure', 'Power', 'Motion', 'Electronics']

export function LibraryPanel() {
  const placeKind = useUi((s) => s.placeKind)
  const placeMaterial = useUi((s) => s.placeMaterial)
  const tool = useUi((s) => s.tool)
  const def = getPartDef(placeKind)

  const choose = (kind: typeof placeKind) => {
    const ui = useUi.getState()
    ui.set({ placeKind: kind, placeMaterial: null, ghostSpin: 0, ghostTip: 0 })
    if (ui.tool !== 'snap' && ui.tool !== 'free') {
      ui.setTool(useDesign.getState().design.parts.length === 0 ? 'free' : 'snap')
    }
  }

  return (
    <div className="panel">
      {CATEGORIES.map((cat) => (
        <div key={cat}>
          <div className="section-title">{cat}</div>
          <div className="list">
            {PART_DEFS.filter((d) => d.category === cat).map((d) => {
              const Icon = PART_ICONS[d.kind]
              const active = d.kind === placeKind && (tool === 'snap' || tool === 'free')
              return (
                <button key={d.kind} className={`list-item ${active ? 'is-active' : ''}`} onClick={() => choose(d.kind)} title={d.description}>
                  <Icon size={14} strokeWidth={1.5} />
                  <span className="grow">{d.label}</span>
                  <span className="dim">{d.massMode === 'material' ? 'material' : 'datasheet'}</span>
                </button>
              )
            })}
          </div>
        </div>
      ))}

      <div className="section-title">Next part</div>
      <p className="note">{def.description}</p>
      {def.massMode === 'material' && (
        <div className="row">
          <span>Material</span>
          <select
            className="select"
            value={placeMaterial ?? ''}
            onChange={(e) => useUi.getState().set({ placeMaterial: e.target.value || null })}
          >
            <option value="">Default ({MATERIALS.find((m) => m.id === def.defaultMaterial)?.name})</option>
            {MATERIALS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </div>
      )}
      <p className="note">New parts use default sizes. Edit them in Properties after placing.</p>
    </div>
  )
}
