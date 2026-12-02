/*
  The results legend and color-mode switch, shown over the 3D view in Test mode.
    Utilization = stress ÷ the material's limit (100% = at the limit).
    Stress      = von Mises equivalent stress, in MPa.
*/
import { useMemo } from 'react'
import { LEGEND_GRADIENT, NOT_CHECKED, OVER_LIMIT, cssColor } from '../analysis/colormap'
import { useUi } from '../app/store'
import { getMaterial } from '../core/materials'
import { useDesign } from '../editor/designStore'

export function ColorModeSwitch() {
  const mode = useUi((s) => s.colorMode)
  return (
    <div className="segmented viewport-seg" title="How parts are colored">
      {(['material', 'utilization', 'stress'] as const).map((m) => (
        <button key={m} className={mode === m ? 'is-active' : ''} onClick={() => useUi.getState().set({ colorMode: m })}>
          {m === 'material' ? 'Material' : m === 'utilization' ? 'Utilization' : 'Stress'}
        </button>
      ))}
    </div>
  )
}

export function ResultsLegend() {
  const mode = useUi((s) => s.colorMode)
  const parts = useDesign((s) => s.design.parts)
  const maxYield = useMemo(() => {
    let m = 0
    for (const p of parts) if (p.kind === 'beam' && p.materialId) m = Math.max(m, getMaterial(p.materialId).yieldStrength)
    return m || 250e6
  }, [parts])
  if (mode === 'material') return null
  const ticks = [1, 0.75, 0.5, 0.25, 0]
  return (
    <div className="legend">
      <div className="legend-title">{mode === 'utilization' ? 'Utilization (stress ÷ limit)' : 'von Mises stress'}</div>
      <div className="legend-body">
        <div className="legend-bar" style={{ background: LEGEND_GRADIENT }} />
        <div className="legend-ticks num">
          {ticks.map((t) => (
            <span key={t}>{mode === 'utilization' ? `${t * 100}%` : `${((t * maxYield) / 1e6).toFixed(0)} MPa`}</span>
          ))}
        </div>
      </div>
      <div className="legend-key">
        <span className="swatch" style={{ background: cssColor(OVER_LIMIT) }} /> {mode === 'utilization' ? 'over 100%' : `over ${(maxYield / 1e6).toFixed(0)} MPa`}
      </div>
      <div className="legend-key">
        <span className="swatch" style={{ background: cssColor(NOT_CHECKED) }} /> not checked (rigid)
      </div>
    </div>
  )
}
