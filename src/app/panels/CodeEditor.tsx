/*
  A code editor (CodeMirror 6) for board programs: line numbers, syntax
  colors, auto-indent, its own undo while typing, and errors marked on
  their line (syntax errors as you type, runtime errors from the last test).
*/
import { useEffect, useRef } from 'react'
import { EditorView, basicSetup } from 'codemirror'
import { Annotation, Compartment, EditorState } from '@codemirror/state'
import { keymap } from '@codemirror/view'
import { indentWithTab } from '@codemirror/commands'
import { javascript } from '@codemirror/lang-javascript'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { setDiagnostics, type Diagnostic } from '@codemirror/lint'
import { tags as t } from '@lezer/highlight'

/** Marks edits that came from outside (so they aren't reported back as typing). */
const External = Annotation.define<boolean>()

export interface CodeProblem {
  line: number | null
  message: string
  severity: 'error' | 'warning'
}

const theme = EditorView.theme({
  '&': { height: '100%', fontSize: '12px', backgroundColor: 'var(--bg-input)', color: 'var(--text)' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.55' },
  '.cm-content': { caretColor: 'var(--text)' },
  '.cm-gutters': { backgroundColor: 'var(--bg-panel)', color: 'var(--text-faint)', border: 'none', borderRight: '1px solid var(--border)' },
  '.cm-activeLine': { backgroundColor: 'color-mix(in srgb, var(--accent) 7%, transparent)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--text-dim)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'var(--accent-soft) !important' },
  '&.cm-focused': { outline: 'none' },
  '.cm-cursor': { borderLeftColor: 'var(--text)' },
  '.cm-matchingBracket': { backgroundColor: 'var(--accent-soft)', outline: 'none' },
  '.cm-tooltip': { backgroundColor: 'var(--bg-panel-2)', border: '1px solid var(--border)', color: 'var(--text)' },
  '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: 'var(--accent)', color: '#fff' },
  '.cm-panels': { backgroundColor: 'var(--bg-panel)', color: 'var(--text)' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--bg-hover)', border: 'none', color: 'var(--text-dim)' },
})

// Muted colors that read well on both the dark and the light theme.
const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword], color: '#c678dd' },
  { tag: [t.number, t.bool, t.null], color: '#d19a66' },
  { tag: [t.string, t.special(t.string)], color: '#98c379' },
  { tag: t.comment, color: 'var(--text-faint)', fontStyle: 'italic' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: '#61afef' },
  { tag: t.definition(t.variableName), color: '#e5c07b' },
  { tag: t.propertyName, color: '#56b6c2' },
  { tag: t.operator, color: 'var(--text-dim)' },
])

interface Props {
  value: string
  readOnly?: boolean
  problems?: CodeProblem[]
  onChange?: (code: string) => void
  onBlur?: () => void
}

export function CodeEditor({ value, readOnly = false, problems = [], onChange, onBlur }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const readOnlyConf = useRef(new Compartment())
  const callbacks = useRef({ onChange, onBlur })
  callbacks.current = { onChange, onBlur }

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          basicSetup,
          keymap.of([indentWithTab]),
          javascript(),
          theme,
          syntaxHighlighting(highlight),
          readOnlyConf.current.of([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged && !u.transactions.some((tr) => tr.annotation(External))) callbacks.current.onChange?.(u.state.doc.toString())
            if (u.focusChanged && !u.view.hasFocus) callbacks.current.onBlur?.()
          }),
        ],
      }),
    })
    view.current = v
    return () => v.destroy()
    // The editor is created once; later changes arrive through the effects below.
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Outside changes (undo from the menu, an example loaded, blocks regenerated).
  useEffect(() => {
    const v = view.current
    if (!v || v.state.doc.toString() === value) return
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value }, annotations: External.of(true) })
  }, [value])

  useEffect(() => {
    view.current?.dispatch({ effects: readOnlyConf.current.reconfigure([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]) })
  }, [readOnly])

  useEffect(() => {
    const v = view.current
    if (!v) return
    const doc = v.state.doc
    const diagnostics: Diagnostic[] = problems.map((p) => {
      const line = doc.line(Math.min(Math.max(p.line ?? 1, 1), doc.lines))
      return { from: line.from, to: line.to, severity: p.severity, message: p.message }
    })
    v.dispatch(setDiagnostics(v.state, diagnostics))
  }, [problems])

  return <div ref={host} className="code-editor" />
}
