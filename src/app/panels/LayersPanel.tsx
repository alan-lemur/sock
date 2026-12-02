/*
  Layers: every part and joint in the design as a list.
  Click to select (Shift/Cmd-click to add), double-click a part to rename it.
*/
import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { deleteConnection, renamePart } from '../../editor/actions'
import { useDesign } from '../../editor/designStore'
import { partColor } from '../../viewport/PartsLayer'
import { PART_ICONS } from './partIcons'

export function LayersPanel() {
  const design = useDesign((s) => s.design)
  const selection = useDesign((s) => s.selection)
  const [renaming, setRenaming] = useState<string | null>(null)
  const nameOf = (id: string) => design.parts.find((p) => p.id === id)?.name ?? '?'

  return (
    <div className="panel">
      <div className="section-title">Parts ({design.parts.length})</div>
      {design.parts.length === 0 && <p className="placeholder">No parts yet. Pick one from the Parts Library.</p>}
      <div className="list">
        {design.parts.map((p) => {
          const Icon = PART_ICONS[p.kind]
          return (
            <div
              key={p.id}
              className={`list-item ${selection.includes(p.id) ? 'is-active' : ''}`}
              onClick={(e) => useDesign.getState().select([p.id], e.shiftKey || e.metaKey || e.ctrlKey ? 'toggle' : 'replace')}
              onDoubleClick={() => setRenaming(p.id)}
            >
              <Icon size={13} strokeWidth={1.5} />
              {renaming === p.id ? (
                <input
                  className="text-input"
                  autoFocus
                  defaultValue={p.name}
                  onBlur={(e) => {
                    renamePart(p.id, e.target.value)
                    setRenaming(null)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur()
                    if (e.key === 'Escape') setRenaming(null)
                    e.stopPropagation()
                  }}
                />
              ) : (
                <span className="grow">{p.name}</span>
              )}
              <span className="swatch" style={{ background: partColor(p) }} />
            </div>
          )
        })}
      </div>

      <div className="section-title">Joints ({design.connections.length})</div>
      {design.connections.length === 0 && <p className="placeholder">Snap-placed parts get fixed joints. Use the Joint tool (J) for hinges and sliders.</p>}
      <div className="list">
        {design.connections.map((c) => (
          <div key={c.id} className="list-item" onClick={() => useDesign.getState().select([c.a, c.b])}>
            <span className="dim" style={{ width: 40 }}>{c.type}</span>
            <span className="grow">
              {nameOf(c.a)} ↔ {nameOf(c.b)}
            </span>
            <button className="icon-btn" title="Delete joint" onClick={(e) => {
                e.stopPropagation()
                deleteConnection(c.id)
              }}>
              <Trash2 size={12} strokeWidth={1.5} />
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}
