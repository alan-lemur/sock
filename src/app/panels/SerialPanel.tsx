/*
  Serial Monitor: what the boards print with Serial.print / println during
  a test, with the simulation time of each line. Type a line and press
  Enter to send it to the board (Serial.read / Serial.available).
*/
import { useEffect, useRef, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { currentElectronics } from '../testRunner'
import { useUi } from '../store'

const SHOWN = 600

export function SerialPanel() {
  useUi((s) => s.simTime) // new lines arrive ~10× per second
  const mode = useUi((s) => s.mode)
  const sys = currentElectronics()
  // "Clear" hides lines up to a point in this test's log; a new test starts fresh.
  const [cleared, setCleared] = useState<{ sys: unknown; at: number }>({ sys: null, at: 0 })
  const clearedAt = cleared.sys === sys ? cleared.at : 0
  const [times, setTimes] = useState(true)
  const [text, setText] = useState('')
  const end = useRef<HTMLDivElement>(null)
  const lines = sys ? sys.serial.slice(Math.max(clearedAt, sys.serial.length - SHOWN)) : []
  const multi = (sys?.boards.length ?? 0) > 1
  const count = lines.length

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
  }, [count, sys?.serialRevision])

  const send = () => {
    const board = sys?.boards[0]
    if (!board || !text) return
    sys!.sendSerial(board.part.id, text + '\n')
    setText('')
  }

  return (
    <div className="serial-panel">
      <div className="code-bar">
        <label className="check">
          <input type="checkbox" checked={times} onChange={(e) => setTimes(e.target.checked)} /> Time
        </label>
        <span className="grow" />
        <button className="icon-btn" title="Clear" onClick={() => setCleared({ sys, at: sys?.serial.length ?? 0 })}>
          <Trash2 size={12} strokeWidth={1.5} />
        </button>
      </div>
      <div className="serial-log">
        {!sys && <p className="placeholder">Start a test to see what your boards print.</p>}
        {sys && sys.boards.length === 0 && <p className="placeholder">This design has no board.</p>}
        {lines.map((l, i) => (
          <div key={i} className="console-line">
            {times && <span className="time">{l.t.toFixed(3)} s</span>}
            {multi && <span className="time">{l.board}</span>}
            {l.text}
          </div>
        ))}
        <div ref={end} />
      </div>
      <input
        className="text-input serial-input"
        placeholder={mode === 'test' ? 'Send to the board (Enter)' : 'Run a test to send to the board'}
        disabled={mode !== 'test' || !sys?.boards.length}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter') send()
        }}
      />
    </div>
  )
}
