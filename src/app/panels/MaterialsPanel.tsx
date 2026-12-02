/*
  Materials: the material library with its real property values, how far
  each can be trusted, and where the numbers come from.
*/
import { useState } from 'react'
import { MATERIALS, getMaterial } from '../../core/materials'
import { formatQuantity } from '../../core/units'
import { setMaterial } from '../../editor/actions'
import { useDesign } from '../../editor/designStore'
import { useUi } from '../store'

export function MaterialsPanel() {
  const [active, setActive] = useState(MATERIALS[0].id)
  const selection = useDesign((s) => s.selection)
  const m = getMaterial(active)
  const fmtNum = (v: number, q: 'stress' | 'density', unit?: string, d?: number) => formatQuantity(v, q, unit, d).split(' ')[0]

  return (
    <div className="panel">
      <table className="table">
        <thead>
          <tr>
            <th>Material</th>
            <th title="Density">ρ kg/m³</th>
            <th title="Young's modulus (stiffness)">E GPa</th>
            <th title="Yield strength">σy MPa</th>
            <th title="Raw stock price">$/kg</th>
          </tr>
        </thead>
        <tbody>
          {MATERIALS.map((mat) => (
            <tr key={mat.id} className={mat.id === active ? 'is-active' : ''} onClick={() => setActive(mat.id)}>
              <td>
                <span className="swatch" style={{ background: mat.color, display: 'inline-block', marginRight: 5, verticalAlign: -1 }} />
                {mat.name.split(' (')[0]}
              </td>
              <td>{fmtNum(mat.density, 'density')}</td>
              <td>{fmtNum(mat.youngsModulus, 'stress', 'GPa', 1)}</td>
              <td>{fmtNum(mat.yieldStrength, 'stress', 'MPa', 0)}</td>
              <td>{mat.costPerKg.toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="section-title">{m.name}</div>
      <div className="row">
        <span>Data quality</span>
        <span>
          <span className={`badge badge-${m.confidence}`}>{m.confidence}</span>
        </span>
      </div>
      <div className="row">
        <span>Poisson's ratio</span>
        <span className="readout">{m.poissonRatio.toFixed(2)}</span>
      </div>
      {m.tensileStrength && (
        <div className="row">
          <span>Tensile strength</span>
          <span className="readout">{formatQuantity(m.tensileStrength, 'stress', 'MPa', 0)}</span>
        </div>
      )}
      {m.compressiveStrength && (
        <div className="row">
          <span>Compressive str.</span>
          <span className="readout">{formatQuantity(m.compressiveStrength, 'stress', 'MPa', 0)}</span>
        </div>
      )}
      <p className="note">{m.notes}</p>
      <p className="note">Source: {m.source}</p>
      <div className="btn-row">
        <button className="btn" disabled={selection.length === 0} onClick={() => setMaterial(selection, m.id)}>
          Apply to selection
        </button>
        <button className="btn" onClick={() => useUi.getState().set({ placeMaterial: m.id })}>
          Use for new parts
        </button>
      </div>
    </div>
  )
}
