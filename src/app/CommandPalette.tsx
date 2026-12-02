/*
  Command palette (Cmd/Ctrl+K): type to search every command by name,
  arrow keys to choose, Enter to run, Esc to close.
*/
import { useMemo, useState } from 'react'
import { COMMANDS, shortcutLabel } from './commands'
import { useUi } from './store'

export function CommandPalette() {
  const open = useUi((s) => s.paletteOpen)
  if (!open) return null
  return <PaletteBody />
}

function PaletteBody() {
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const close = () => useUi.getState().set({ paletteOpen: false })

  const results = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    return COMMANDS.filter((c) => (c.enabled ? c.enabled() : true)).filter((c) => {
      const hay = `${c.category} ${c.label}`.toLowerCase()
      return words.every((w) => hay.includes(w))
    })
  }, [query])

  const run = (i: number) => {
    const cmd = results[i]
    if (!cmd) return
    close()
    cmd.run()
  }

  return (
    <div className="palette-backdrop" onPointerDown={close}>
      <div className="palette" onPointerDown={(e) => e.stopPropagation()}>
        <input
          className="palette-input"
          autoFocus
          placeholder="Type a command…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setIndex(0)
          }}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Escape') close()
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setIndex((i) => Math.min(i + 1, results.length - 1))
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault()
              setIndex((i) => Math.max(i - 1, 0))
            }
            if (e.key === 'Enter') run(index)
          }}
        />
        <div className="palette-list">
          {results.length === 0 && <div className="palette-empty">No matching commands</div>}
          {results.map((c, i) => (
            <div
              key={c.id}
              className={`palette-item ${i === index ? 'is-active' : ''}`}
              onPointerEnter={() => setIndex(i)}
              onClick={() => run(i)}
              ref={(el) => {
                if (i === index) el?.scrollIntoView({ block: 'nearest' })
              }}
            >
              <span className="palette-cat">{c.category}</span>
              <span className="grow">{c.label}</span>
              {c.shortcut && <span className="menu-shortcut">{shortcutLabel(c.shortcut)}</span>}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
