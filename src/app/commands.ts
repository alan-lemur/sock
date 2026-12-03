/*
  Every action in SOCK is a "command" defined once here. The menu bar,
  keyboard shortcuts and the command palette (Cmd/Ctrl+K) all read this
  list, so they can never disagree.

  Shortcut format: 'mod+z' where mod = Cmd on Mac, Ctrl elsewhere.
*/
import { PART_DEFS } from '../core/parts'
import type { Axis } from '../core/math'
import {
  copySelection,
  deleteSelection,
  duplicateSelection,
  hasClipboard,
  mirrorSelection,
  paste,
} from '../editor/actions'
import { useDesign } from '../editor/designStore'
import { newDesignFile, openDesign, saveDesign } from '../editor/fileIO'
import { log, useUi } from './store'
import { TOOLS } from './tools'
import { PANELS, applyWorkspace, saveCustomWorkspace, showPanel, WORKSPACES } from './workspaces'
import { restartTest, startTest, stepOnce, stopTest, togglePlay } from './testRunner'

export interface Command {
  id: string
  label: string
  category: string
  shortcut?: string
  run: () => void
  enabled?: () => boolean
}

const hasSelection = () => useDesign.getState().selection.length > 0

function mirror(axis: Axis) {
  const { copied, skipped } = mirrorSelection(axis)
  const plane = ['YZ (X = 0)', 'XZ (Y = 0)', 'XY (Z = 0)'][axis]
  if (copied) log(`Mirrored ${copied} part${copied > 1 ? 's' : ''} across the ${plane} plane.`)
  if (skipped) log(`${skipped} part${skipped > 1 ? 's' : ''} on the mirror plane were not copied.`, 'warn')
}

export const COMMANDS: Command[] = [
  // File
  { id: 'file.new', label: 'New Design', category: 'File', run: newDesignFile },
  { id: 'file.open', label: 'Open…', category: 'File', shortcut: 'mod+o', run: openDesign },
  { id: 'file.save', label: 'Save', category: 'File', shortcut: 'mod+s', run: () => saveDesign() },
  { id: 'file.saveAs', label: 'Save As…', category: 'File', shortcut: 'mod+shift+s', run: () => saveDesign(true) },

  // Edit
  { id: 'edit.undo', label: 'Undo', category: 'Edit', shortcut: 'mod+z', run: () => useDesign.getState().undo(), enabled: () => useDesign.getState().past.length > 0 },
  { id: 'edit.redo', label: 'Redo', category: 'Edit', shortcut: 'mod+shift+z', run: () => useDesign.getState().redo(), enabled: () => useDesign.getState().future.length > 0 },
  { id: 'edit.copy', label: 'Copy', category: 'Edit', shortcut: 'mod+c', run: () => void copySelection(), enabled: hasSelection },
  { id: 'edit.paste', label: 'Paste', category: 'Edit', shortcut: 'mod+v', run: () => void paste(), enabled: hasClipboard },
  { id: 'edit.duplicate', label: 'Duplicate', category: 'Edit', shortcut: 'mod+d', run: duplicateSelection, enabled: hasSelection },
  { id: 'edit.delete', label: 'Delete', category: 'Edit', shortcut: 'delete', run: deleteSelection, enabled: hasSelection },
  { id: 'edit.selectAll', label: 'Select All', category: 'Edit', shortcut: 'mod+a', run: () => useDesign.getState().select(useDesign.getState().design.parts.map((p) => p.id)) },
  { id: 'edit.mirrorX', label: 'Mirror Across YZ Plane (X = 0)', category: 'Edit', run: () => mirror(0), enabled: hasSelection },
  { id: 'edit.mirrorY', label: 'Mirror Across XZ Plane (Y = 0)', category: 'Edit', run: () => mirror(1), enabled: hasSelection },
  { id: 'edit.mirrorZ', label: 'Mirror Across XY Plane (Z = 0)', category: 'Edit', run: () => mirror(2), enabled: hasSelection },

  // View
  { id: 'view.projection', label: 'Toggle Perspective / Orthographic', category: 'View', shortcut: '5', run: () => useUi.getState().toggleProjection() },
  { id: 'view.theme', label: 'Toggle Light / Dark Theme', category: 'View', run: () => useUi.getState().toggleTheme() },
  { id: 'view.wires', label: 'Show / Hide Wires', category: 'View', run: () => useUi.getState().set({ showWires: !useUi.getState().showWires }) },
  { id: 'view.palette', label: 'Command Palette', category: 'Help', shortcut: 'mod+k', run: () => useUi.getState().set({ paletteOpen: true }) },

  // Tools
  ...TOOLS.map((t) => ({
    id: `tool.${t.id}`,
    label: `${t.label} Tool`,
    category: 'Tools',
    shortcut: t.key.toLowerCase(),
    run: () => useUi.getState().setTool(t.id),
  })),

  // Insert: pick a part and switch to Snap Place (or Free Place on an empty design)
  ...PART_DEFS.map((d) => ({
    id: `insert.${d.kind}`,
    label: d.label,
    category: 'Insert',
    run: () => {
      const empty = useDesign.getState().design.parts.length === 0
      useUi.getState().set({ placeKind: d.kind, placeMaterial: null, ghostSpin: 0, ghostTip: 0 })
      useUi.getState().setTool(empty ? 'free' : 'snap')
    },
  })),

  // Simulate
  { id: 'sim.run', label: 'Run Test / Play / Pause', category: 'Simulate', shortcut: 'space', run: togglePlay },
  { id: 'sim.start', label: 'Start Test', category: 'Simulate', run: () => void startTest(), enabled: () => useUi.getState().mode === 'build' },
  { id: 'sim.step', label: 'Step 1/60 s', category: 'Simulate', run: stepOnce, enabled: () => useUi.getState().mode === 'test' },
  { id: 'sim.restart', label: 'Restart Test', category: 'Simulate', run: () => void restartTest(), enabled: () => useUi.getState().mode === 'test' },
  { id: 'sim.stop', label: 'Stop Test (back to Build)', category: 'Simulate', run: stopTest, enabled: () => useUi.getState().mode === 'test' },

  // Window
  ...WORKSPACES.map((ws) => ({
    id: `workspace.${ws.id}`,
    label: `Workspace: ${ws.label}`,
    category: 'Window',
    run: () => applyWorkspace(ws.id),
  })),
  { id: 'workspace.save', label: 'Save Current Layout as My Workspace', category: 'Window', run: saveCustomWorkspace },
  ...PANELS.filter((p) => p.id !== 'viewport').map((p) => ({
    id: `panel.${p.id}`,
    label: `Show ${p.title}`,
    category: 'Window',
    run: () => showPanel(p.id),
  })),
]

// Editing is off while a test runs: the design must not change under a running test.
const BUILD_ONLY = new Set(['Edit', 'Tools', 'Insert'])
for (const c of COMMANDS) {
  if (!BUILD_ONLY.has(c.category) && c.id !== 'file.new' && c.id !== 'file.open') continue
  const original = c.enabled
  c.enabled = () => useUi.getState().mode === 'build' && (original ? original() : true)
}

export const commandById = (id: string) => COMMANDS.find((c) => c.id === id)!

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

/** Turn 'mod+shift+z' into '⇧⌘Z' (Mac) or 'Ctrl+Shift+Z'. */
export function shortcutLabel(shortcut?: string): string {
  if (!shortcut) return ''
  const parts = shortcut.split('+')
  const key = parts[parts.length - 1]
  const keyLabel = key === 'delete' ? (isMac ? '⌫' : 'Del') : key === 'space' ? 'Space' : key.toUpperCase()
  if (isMac) {
    return (parts.includes('shift') ? '⇧' : '') + (parts.includes('mod') ? '⌘' : '') + keyLabel
  }
  return [parts.includes('mod') && 'Ctrl', parts.includes('shift') && 'Shift', keyLabel].filter(Boolean).join('+')
}

/** Does this keyboard event match the shortcut string? */
export function matchesShortcut(e: KeyboardEvent, shortcut: string): boolean {
  const parts = shortcut.split('+')
  const key = parts[parts.length - 1]
  const mod = isMac ? e.metaKey : e.ctrlKey
  if (parts.includes('mod') !== mod) return false
  if (parts.includes('shift') !== e.shiftKey) return false
  if (e.altKey) return false
  if (key === 'delete') return e.key === 'Delete' || e.key === 'Backspace'
  if (key === 'space') return e.key === ' '
  return e.key.toLowerCase() === key
}
