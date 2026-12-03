/*
  The Blocks editor (Blockly). Loaded on demand. Every change saves the
  blocks and the code they generate, so the simulation always runs the
  generated code.
*/
import { useEffect, useRef } from 'react'
import * as Blockly from 'blockly'
import { defineArduinoBlocks, generateCode, STARTER_BLOCKS, TOOLBOX } from './arduinoBlocks'
import { useUi } from '../../store'

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

function makeTheme(): Blockly.Theme {
  return Blockly.Theme.defineTheme(`sock-${useUi.getState().theme}-${Date.now()}`, {
    name: 'sock',
    base: Blockly.Themes.Classic,
    componentStyles: {
      workspaceBackgroundColour: css('--bg-input'),
      toolboxBackgroundColour: css('--bg-panel'),
      toolboxForegroundColour: css('--text'),
      flyoutBackgroundColour: css('--bg-panel-2'),
      flyoutForegroundColour: css('--text'),
      flyoutOpacity: 1,
      scrollbarColour: css('--text-faint'),
      insertionMarkerColour: css('--accent'),
      insertionMarkerOpacity: 0.4,
      cursorColour: css('--accent'),
    },
    fontStyle: { family: css('--font-ui'), size: 10 },
  })
}

interface Props {
  /** Saved Blockly workspace (JSON text), or '' for a new one. */
  blocks: string
  /** The board's current code, to tell whether it still matches the blocks. */
  code: string
  onChange: (blocks: string, code: string) => void
}

export default function BlocksEditor({ blocks, code, onChange }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const ws = useRef<Blockly.WorkspaceSvg | null>(null)
  const lastSaved = useRef(blocks)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const theme = useUi((s) => s.theme)

  const load = (text: string) => {
    const w = ws.current!
    Blockly.Events.disable()
    try {
      w.clear()
      Blockly.serialization.workspaces.load(text ? JSON.parse(text) : STARTER_BLOCKS, w)
    } catch {
      Blockly.serialization.workspaces.load(STARTER_BLOCKS, w)
    } finally {
      Blockly.Events.enable()
    }
  }

  useEffect(() => {
    defineArduinoBlocks()
    const w = Blockly.inject(host.current!, {
      toolbox: TOOLBOX,
      theme: makeTheme(),
      renderer: 'thrasos',
      trashcan: true,
      zoom: { controls: true, wheel: true, startScale: 0.85, maxScale: 2, minScale: 0.4 },
      grid: { spacing: 20, length: 1, colour: css('--border-soft'), snap: true },
      move: { scrollbars: true, drag: true, wheel: false },
    })
    ws.current = w
    load(blocks)
    // Make sure the saved code is what these blocks generate (new program, or code edited since).
    const generated = generateCode(w)
    if (!blocks || generated !== code) {
      const text = JSON.stringify(Blockly.serialization.workspaces.save(w))
      lastSaved.current = text
      onChangeRef.current(text, generated)
    }
    let timer = 0
    w.addChangeListener((e) => {
      if (e.isUiEvent || e.type === Blockly.Events.FINISHED_LOADING) return
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        const text = JSON.stringify(Blockly.serialization.workspaces.save(w))
        if (text === lastSaved.current) return
        lastSaved.current = text
        onChangeRef.current(text, generateCode(w))
      }, 150)
    })
    const ro = new ResizeObserver(() => Blockly.svgResize(w))
    ro.observe(host.current!)
    return () => {
      window.clearTimeout(timer)
      ro.disconnect()
      w.dispose()
      ws.current = null
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Outside changes (undo/redo, another board selected).
  useEffect(() => {
    if (!ws.current || blocks === lastSaved.current) return
    lastSaved.current = blocks
    load(blocks)
  }, [blocks])

  useEffect(() => {
    ws.current?.setTheme(makeTheme())
  }, [theme])

  return <div ref={host} className="blocks-editor" />
}
