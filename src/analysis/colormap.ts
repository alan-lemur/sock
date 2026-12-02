/*
  The engineering color scale for results: blue (low) → cyan → green →
  yellow → red (at the limit). Anything past the limit is magenta, so a
  failure can't be mistaken for "high but OK".
*/
const STOPS: [number, [number, number, number]][] = [
  [0, [0.17, 0.32, 0.86]], // blue
  [0.25, [0.0, 0.7, 0.85]], // cyan
  [0.5, [0.2, 0.75, 0.3]], // green
  [0.75, [0.95, 0.85, 0.1]], // yellow
  [1.0, [0.86, 0.12, 0.1]], // red
]
export const OVER_LIMIT: [number, number, number] = [0.85, 0.1, 0.85] // magenta
export const NOT_CHECKED: [number, number, number] = [0.55, 0.55, 0.57]

/** Color for a value from 0 to 1 (values above 1 are "over the limit"). */
export function colorFor(v: number): [number, number, number] {
  if (!Number.isFinite(v)) return NOT_CHECKED
  if (v > 1) return OVER_LIMIT
  const x = Math.max(0, v)
  for (let i = 1; i < STOPS.length; i++) {
    const [p1, c1] = STOPS[i]
    const [p0, c0] = STOPS[i - 1]
    if (x <= p1) {
      const t = (x - p0) / (p1 - p0)
      return [c0[0] + (c1[0] - c0[0]) * t, c0[1] + (c1[1] - c0[1]) * t, c0[2] + (c1[2] - c0[2]) * t]
    }
  }
  return STOPS[STOPS.length - 1][1]
}

export const cssColor = (c: [number, number, number]) => `rgb(${c.map((v) => Math.round(v * 255)).join(',')})`

/** CSS gradient for the legend, bottom (0) to top (1). */
export const LEGEND_GRADIENT = `linear-gradient(to top, ${STOPS.map(([p, c]) => `${cssColor(c)} ${p * 100}%`).join(', ')})`
