/*
  The menu bar along the top. Every item is a command from commands.ts,
  so it shows the same shortcut and does the same thing as the keyboard
  and the command palette. Items for later milestones are shown disabled.
*/
import { useEffect, useState } from 'react'
import { PART_DEFS } from '../core/parts'
import { useDesign } from '../editor/designStore'
import { commandById, shortcutLabel } from './commands'
import { PANELS, WORKSPACES } from './workspaces'

/** '-' = separator, '!Label' = disabled placeholder for a later milestone. */
const MENUS: Record<string, string[]> = {
  File: ['file.new', 'file.open', '-', 'file.save', 'file.saveAs', '-', '!Import STL / STEP (Milestone 6)', '!Export (Milestone 6)'],
  Edit: ['edit.undo', 'edit.redo', '-', 'edit.copy', 'edit.paste', 'edit.duplicate', 'edit.delete', '-', 'edit.selectAll', '-', 'edit.mirrorX', 'edit.mirrorY', 'edit.mirrorZ'],
  View: ['view.projection', 'view.theme', '-', 'view.wires'],
  Insert: ['beam', 'plate', 'block', '-', 'motor', 'wheel', 'gear', '-', 'hinge', 'piston', 'spring', 'servo', '-', 'arduinoUno', 'arduinoNano', 'driver', 'battery', '-', 'led', 'button', 'pot', 'limitSwitch', 'ultrasonic', 'imu']
    .map((k) => (k === '-' ? k : `insert.${k}`))
    .filter((id) => id === '-' || PART_DEFS.some((d) => `insert.${d.kind}` === id)),
  Simulate: ['sim.run', 'sim.step', 'sim.restart', 'sim.stop', '-', 'panel.testSetup', 'panel.controls', 'panel.timeline', '-', 'panel.wiring', 'panel.code', 'panel.serial'],
  Analyze: ['panel.results', 'panel.graphs', '-', 'workspace.analyze'],
  Window: [...WORKSPACES.map((w) => `workspace.${w.id}`), 'workspace.save', '-', ...PANELS.filter((p) => p.id !== 'viewport').map((p) => `panel.${p.id}`)],
  Help: ['view.palette'],
}

export function MenuBar() {
  const [open, setOpen] = useState<string | null>(null)
  useDesign((s) => s.selection) // re-render so enabled states stay current

  useEffect(() => {
    if (!open) return
    const close = () => setOpen(null)
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [open])

  return (
    <div className="menubar" onPointerDown={(e) => e.stopPropagation()}>
      <span className="menubar-logo">SOCK</span>
      {Object.entries(MENUS).map(([name, items]) => (
        <div key={name} className="menu">
          <button
            className={`menu-title ${open === name ? 'is-open' : ''}`}
            onClick={() => setOpen(open === name ? null : name)}
            onPointerEnter={() => open && setOpen(name)}
          >
            {name}
          </button>
          {open === name && (
            <div className="menu-dropdown">
              {items.map((id, i) => {
                if (id === '-') return <div key={i} className="menu-sep" />
                if (id.startsWith('!')) {
                  return (
                    <button key={id} className="menu-item" disabled>
                      <span>{id.slice(1)}</span>
                    </button>
                  )
                }
                const cmd = commandById(id)
                const enabled = cmd.enabled ? cmd.enabled() : true
                return (
                  <button
                    key={id}
                    className="menu-item"
                    disabled={!enabled}
                    onClick={() => {
                      setOpen(null)
                      cmd.run()
                    }}
                  >
                    <span>{cmd.label.replace(/ Tool$/, '')}</span>
                    {cmd.shortcut && <span className="menu-shortcut">{shortcutLabel(cmd.shortcut)}</span>}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      ))}
    </div>
  )
}
