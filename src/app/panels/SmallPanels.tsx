/* The console: messages, warnings and errors from SOCK. */
import { useEffect, useRef } from 'react'
import { useUi } from '../store'

export function ConsolePanel() {
  const log = useUi((s) => s.log)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
  }, [log])
  return (
    <div className="panel">
      {log.map((line, i) => (
        <div key={i} className={`console-line ${line.level}`}>
          <span className="time">{line.time}</span>
          {line.text}
        </div>
      ))}
      <div ref={end} />
    </div>
  )
}
