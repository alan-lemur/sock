/*
  The whole window layout, top to bottom:
    menu bar / options bar / [toolbar | dockable panels incl. 3D viewport] / status bar
*/
import { useEffect } from 'react'
import { isDirty, useDesign } from '../editor/designStore'
import { CommandPalette } from './CommandPalette'
import { Dock } from './Dock'
import { MenuBar } from './MenuBar'
import { OptionsBar } from './OptionsBar'
import { StatusBar } from './StatusBar'
import { Toolbar } from './Toolbar'
import { useShortcuts } from './useShortcuts'
import '../ui/widgets.css'
import './shell.css'

function useWindowTitle() {
  const name = useDesign((s) => s.design.meta.name)
  const dirty = useDesign(isDirty)
  useEffect(() => {
    document.title = `${dirty ? '• ' : ''}${name} — SOCK`
  }, [name, dirty])
}

export function AppShell() {
  useShortcuts()
  useWindowTitle()
  return (
    <div className="shell">
      <MenuBar />
      <OptionsBar />
      <Toolbar />
      <Dock />
      <StatusBar />
      <CommandPalette />
    </div>
  )
}
