/*
  A number field that understands units, like Photoshop's:
    - type "25 mm", "2 in" or just "25" (uses the shown unit), then Enter
    - drag left/right on the LABEL to scrub the value
      (hold Shift for 10× faster, Alt for 10× finer)
    - Esc cancels typing
  The value passed in and out is always SI.
*/
import { useRef, useState } from 'react'
import { QUANTITIES, displayUnit, formatQuantity, parseQuantity, toSI, type Quantity } from '../core/units'

interface Props {
  label: string
  value: number
  quantity: Quantity
  /** final = false while scrubbing (merge into one undo step), true when committed. */
  onChange: (si: number, final: boolean) => void
  min?: number
  max?: number
  integer?: boolean
  title?: string
  /** Show in this unit instead of the quantity's usual one (e.g. wind in m/s, not mm/s). */
  unit?: string
}

export function NumberField({ label, value, quantity, onChange, min, max, integer, title, unit: unitOverride }: Props) {
  const [text, setText] = useState<string | null>(null)
  const [invalid, setInvalid] = useState(false)
  const scrub = useRef<{ x: number; start: number; moved: boolean } | null>(null)

  const clamp = (v: number) => {
    if (integer) v = Math.round(v)
    if (min !== undefined) v = Math.max(min, v)
    if (max !== undefined) v = Math.min(max, v)
    return v
  }

  const commit = () => {
    if (text === null) return
    const parsed = parseQuantity(text, quantity, unit)
    setText(null)
    if (parsed === null || !Number.isFinite(parsed)) {
      setInvalid(true)
      window.setTimeout(() => setInvalid(false), 600)
      return
    }
    const v = clamp(parsed)
    if (v !== value) onChange(v, true)
  }

  // Scrub step: one unit of the last shown decimal place, per pixel.
  const unit = unitOverride ?? displayUnit(quantity)
  const decimals = integer ? 0 : QUANTITIES[quantity].decimals
  const baseStep = unit ? toSI(10 ** -decimals, quantity, unit) : 10 ** -decimals

  return (
    <div className="field" title={title}>
      <span
        className="field-label"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          scrub.current = { x: e.clientX, start: value, moved: false }
        }}
        onPointerMove={(e) => {
          if (!scrub.current) return
          const dx = e.clientX - scrub.current.x
          if (Math.abs(dx) < 2 && !scrub.current.moved) return
          scrub.current.moved = true
          const factor = e.shiftKey ? 10 : e.altKey ? 0.1 : 1
          onChange(clamp(scrub.current.start + dx * baseStep * factor), false)
        }}
        onPointerUp={() => {
          if (scrub.current?.moved) onChange(value, true)
          scrub.current = null
        }}
      >
        {label}
      </span>
      <input
        className={`field-input num ${invalid ? 'is-invalid' : ''}`}
        value={text ?? (integer ? String(Math.round(value)) : formatQuantity(value, quantity, unit))}
        onFocus={(e) => {
          setText(e.currentTarget.value)
          e.currentTarget.select()
        }}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') {
            setText(null)
            e.currentTarget.blur()
          }
          e.stopPropagation()
        }}
        spellCheck={false}
      />
    </div>
  )
}
