/*
  Code: write the program a board runs, as typed code or as blocks.

  Programs use the Arduino functions (pinMode, digitalWrite, delay,
  Serial, Servo...) in JavaScript syntax. Syntax errors are marked as you
  type; errors from the last test are marked on the line where they
  happened. Edits take effect the next time a test starts.
*/
import { lazy, Suspense, useMemo, useState } from 'react'
import { parse } from 'acorn'
import { isBoardKind } from '../../core/electronicsParts'
import { setProgram } from '../../editor/actions'
import { useDesign } from '../../editor/designStore'
import { EXAMPLES } from '../../electronics/examples'
import { currentElectronics } from '../testRunner'
import { useUi } from '../store'
import { CodeEditor, type CodeProblem } from './CodeEditor'
import { PART_ICONS } from './partIcons'

const BlocksEditor = lazy(() => import('./blocks/BlocksEditor'))

function syntaxProblem(code: string): CodeProblem | null {
  try {
    parse(code, { ecmaVersion: 2022, sourceType: 'script' })
    return null
  } catch (e) {
    const err = e as SyntaxError & { loc?: { line: number } }
    return { line: err.loc?.line ?? 1, message: err.message.replace(/\s*\(\d+:\d+\)$/, ''), severity: 'error' }
  }
}

export function CodePanel() {
  const parts = useDesign((s) => s.design.parts)
  const selection = useDesign((s) => s.selection)
  const mode = useUi((s) => s.mode)
  useUi((s) => s.simTime) // refresh board status during a test
  const boards = parts.filter((p) => isBoardKind(p.kind))
  const [chosen, setChosen] = useState<string | null>(null)
  const [confirmBlocks, setConfirmBlocks] = useState(false)

  const selectedBoard = boards.find((b) => selection.includes(b.id))
  const board = selectedBoard ?? boards.find((b) => b.id === chosen) ?? boards[0]
  const code = board ? String(board.params.code ?? '') : ''
  const blocks = board ? String(board.params.blocks ?? '') : ''
  const codeMode = board?.params.codeMode === 'blocks' ? 'blocks' : 'code'

  const syntax = useMemo(() => syntaxProblem(code), [code])
  const state = board ? currentElectronics()?.boardState(board.id) : undefined
  const runtime = state?.status === 'error' && state.error && state.source === code ? state.error : null
  const problems: CodeProblem[] = syntax ? [syntax] : runtime ? [{ line: runtime.line, message: runtime.message, severity: 'error' }] : []

  if (!board) {
    return (
      <div className="panel">
        <p className="placeholder">Add an Arduino board from the Parts Library (Electronics) to write its program.</p>
      </div>
    )
  }

  const Icon = PART_ICONS[board.kind]
  const status = mode === 'test' && state
    ? state.status === 'running' ? 'running' : state.status === 'off' ? 'reset (no power)' : state.status === 'error' ? 'stopped by an error' : 'finished'
    : null

  return (
    <div className="code-panel">
      <div className="code-bar">
        <Icon size={13} strokeWidth={1.5} />
        {boards.length > 1 ? (
          <select className="select" value={board.id} onChange={(e) => setChosen(e.target.value)} title="Which board's program">
            {boards.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        ) : (
          <span className="code-board">{board.name}</span>
        )}
        <div className="segmented">
          <button className={codeMode === 'code' ? 'is-active' : ''} onClick={() => setProgram(board.id, { codeMode: 'code' })}>Code</button>
          <button className={codeMode === 'blocks' ? 'is-active' : ''} onClick={() => codeMode === 'code' && setConfirmBlocks(true)}>Blocks</button>
        </div>
        {codeMode === 'code' && (
          <select
            className="select"
            value=""
            title="Replace the program with an example"
            onChange={(e) => {
              const ex = EXAMPLES.find((x) => x.name === e.target.value)
              if (ex) setProgram(board.id, { code: ex.code })
            }}
          >
            <option value="">Examples…</option>
            {EXAMPLES.map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
          </select>
        )}
        <span className="grow" />
        {status && <span className={`code-status ${state?.status}`}>{status}</span>}
      </div>

      {confirmBlocks && (
        <div className="warning code-confirm">
          Switching to Blocks replaces this code with the block program{blocks ? '' : ' (a new one starts with Blink)'}. Typed code can't be turned into blocks.
          <div className="btn-row">
            <button className="btn btn-primary" onClick={() => { setProgram(board.id, { codeMode: 'blocks' }); setConfirmBlocks(false) }}>Switch to Blocks</button>
            <button className="btn" onClick={() => setConfirmBlocks(false)}>Cancel</button>
          </div>
        </div>
      )}

      {problems.map((p, i) => (
        <div key={i} className="code-problem">
          {p.line ? `Line ${p.line}: ` : ''}{p.message}
        </div>
      ))}

      {codeMode === 'code' ? (
        <div className="code-body">
          <CodeEditor
            key={board.id}
            value={code}
            problems={problems}
            onChange={(c) => setProgram(board.id, { code: c }, `code:${board.id}`)}
            onBlur={() => useDesign.getState().endMerge()}
          />
        </div>
      ) : (
        <div className="code-body split">
          <Suspense fallback={<p className="placeholder">Loading blocks…</p>}>
            <BlocksEditor key={board.id} blocks={blocks} code={code} onChange={(b, c) => setProgram(board.id, { blocks: b, code: c })} />
          </Suspense>
          <div className="code-generated">
            <div className="code-generated-title">
              Generated code
              <button className="btn" onClick={() => setProgram(board.id, { codeMode: 'code' })} title="Keep editing this program as typed code">Edit as code</button>
            </div>
            <CodeEditor key={`${board.id}-gen`} value={code} readOnly problems={problems} />
          </div>
        </div>
      )}
      {mode === 'test' && <p className="note code-note">Changes take effect the next time you start a test.</p>}
    </div>
  )
}
