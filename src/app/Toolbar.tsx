/*
  The narrow icon-only toolbar on the left. Hover a button for its name
  and shortcut; the active tool is highlighted with the accent color.
*/
import { TOOLS } from './tools'
import { useUi } from './store'

export function Toolbar() {
  const tool = useUi((s) => s.tool)
  const setTool = useUi((s) => s.setTool)
  const testing = useUi((s) => s.mode === 'test')
  return (
    <div className="toolbar">
      {TOOLS.map((t) => (
        <button
          key={t.id}
          className={`tool-btn ${tool === t.id ? 'is-active' : ''}`}
          title={`${t.label} (${t.key})`}
          aria-label={t.label}
          disabled={testing}
          onClick={() => setTool(t.id)}
        >
          <t.icon size={16} strokeWidth={1.5} />
        </button>
      ))}
    </div>
  )
}
