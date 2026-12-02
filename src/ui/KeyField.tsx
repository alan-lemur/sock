/*
  A key-binding field: click it, then press the key you want.
  Esc cancels; Backspace clears the binding.
*/
import { useState } from 'react'

const LABELS: Record<string, string> = { ArrowUp: '↑ Up', ArrowDown: '↓ Down', ArrowLeft: '← Left', ArrowRight: '→ Right', ' ': 'Space' }
const label = (k: string) => (k ? (LABELS[k] ?? (k.length === 1 ? k.toUpperCase() : k)) : 'None')

export function KeyField({ value, onChange }: { value: string; onChange: (key: string) => void }) {
  const [listening, setListening] = useState(false)
  return (
    <button
      className={`field-input key-field ${listening ? 'is-listening' : ''}`}
      onClick={() => setListening(true)}
      onBlur={() => setListening(false)}
      onKeyDown={(e) => {
        if (!listening) return
        e.preventDefault()
        e.stopPropagation()
        if (e.key === 'Escape') return setListening(false)
        if (e.key === 'Backspace' || e.key === 'Delete') onChange('')
        else if (!['Shift', 'Control', 'Alt', 'Meta', ' '].includes(e.key)) onChange(e.key)
        setListening(false)
      }}
    >
      {listening ? 'Press a key…' : label(value)}
    </button>
  )
}
