/*
  Global keyboard shortcuts. Most come from the command list (commands.ts).
  A few depend on the current tool:
    Esc  stop placing / cancel a joint / clear the selection
    R/T  spin / tip the placement preview by 90°
  Shortcuts are ignored while typing in a text field (except Save and the palette).
*/
import { useEffect } from 'react'
import { useDesign } from '../editor/designStore'
import { COMMANDS, matchesShortcut } from './commands'
import { useUi } from './store'
import { stopTest } from './testRunner'

const ALWAYS = new Set(['file.save', 'file.saveAs', 'view.palette'])

export function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ui = useUi.getState()
      if (ui.paletteOpen) return
      const target = e.target as HTMLElement
      const typing = target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)

      if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const placing = ui.tool === 'snap' || ui.tool === 'free'
        if (e.key === 'Escape') {
          if (ui.mode === 'test') stopTest()
          else if (ui.jointFirst) ui.set({ jointFirst: null })
          else if (ui.measure.length) ui.set({ measure: [] })
          else if (placing || ui.tool === 'joint') ui.setTool('select')
          else useDesign.getState().select([])
          return
        }
        if (ui.mode === 'test' && e.key !== ' ' && e.key !== '5') return // in Test mode, other keys drive actuators
        if (placing && e.key.toLowerCase() === 'r') {
          ui.set({ ghostSpin: (ui.ghostSpin + 1) % 4 })
          return
        }
        if (placing && e.key.toLowerCase() === 't') {
          ui.set({ ghostTip: (ui.ghostTip + 1) % 4 })
          return
        }
      }

      for (const cmd of COMMANDS) {
        if (!cmd.shortcut || !matchesShortcut(e, cmd.shortcut)) continue
        if (typing && !ALWAYS.has(cmd.id)) return
        e.preventDefault()
        if (!cmd.enabled || cmd.enabled()) cmd.run()
        return
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
