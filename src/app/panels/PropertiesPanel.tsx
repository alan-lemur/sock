/*
  Properties panel: shows and edits whatever is selected.
    - nothing selected: the design's name and totals (mass, center of mass, cost)
    - one part: name, material, dimensions, datasheet specs, position/rotation, mass
    - several parts: count, total mass, and a material picker for all of them
*/
import { useMemo } from 'react'
import * as THREE from 'three'
import type { Part } from '../../core/design'
import type { Quat, Vec3 } from '../../core/math'
import { designMassProps, partMassProps } from '../../core/massProps'
import { MATERIALS, getMaterial } from '../../core/materials'
import { getPartDef, type ParamSpec } from '../../core/parts'
import { formatQuantity } from '../../core/units'
import { renameDesign, renamePart, setMaterial, setPartParam, setPartTransform } from '../../editor/actions'
import { useDesign } from '../../editor/designStore'
import { NumberField } from '../../ui/NumberField'
import { KeyField } from '../../ui/KeyField'
import { isBoardKind } from '../../core/electronicsParts'
import { terminalsOf } from '../../electronics/pins'
import { showPanel } from '../workspaces'

const usd = (v: number) => `$${v.toFixed(2)}`
const endMerge = () => useDesign.getState().endMerge()

function TextField({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  return (
    <input
      key={value}
      className="text-input"
      defaultValue={value}
      onBlur={(e) => e.target.value !== value && onCommit(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        e.stopPropagation()
      }}
    />
  )
}

function MaterialPicker({ value, onChange }: { value: string | null; onChange: (id: string) => void }) {
  return (
    <select className="select" value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
      {value === null && <option value="">Mixed</option>}
      {MATERIALS.map((m) => (
        <option key={m.id} value={m.id}>
          {m.name}
        </option>
      ))}
    </select>
  )
}

function MaterialInfo({ id }: { id: string }) {
  const m = getMaterial(id)
  return (
    <>
      <div className="row">
        <span>Data quality</span>
        <span>
          <span className={`badge badge-${m.confidence}`}>{m.confidence}</span>
        </span>
      </div>
      <p className="note">{m.notes}</p>
    </>
  )
}

function ParamField({ part, spec }: { part: Part; spec: ParamSpec }) {
  const value = part.params[spec.key]
  if (spec.input === 'key') {
    return (
      <div className="row">
        <span>{spec.label}</span>
        <KeyField value={String(value ?? '')} onChange={(k) => setPartParam(part.id, spec.key, k)} />
      </div>
    )
  }
  if (spec.options) {
    return (
      <div className="row">
        <span>{spec.label}</span>
        <select className="select" value={String(value)} onChange={(e) => setPartParam(part.id, spec.key, e.target.value)}>
          {spec.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </div>
    )
  }
  return (
    <NumberField
      label={spec.label}
      title={spec.hint}
      value={Number(value)}
      quantity={spec.quantity}
      integer={spec.quantity === 'count'}
      min={spec.min}
      onChange={(v, final) => {
        setPartParam(part.id, spec.key, v, final ? undefined : `scrub:${part.id}:${spec.key}`)
        if (final) endMerge()
      }}
    />
  )
}

function TransformFields({ part }: { part: Part }) {
  const euler = useMemo(() => new THREE.Euler().setFromQuaternion(new THREE.Quaternion(...part.rotation), 'XYZ'), [part.rotation])
  const merge = `scrub:${part.id}:transform`

  const setPos = (axis: number, v: number, final: boolean) => {
    const p = [...part.position] as Vec3
    p[axis] = v
    setPartTransform(part.id, p, part.rotation, final ? undefined : merge)
    if (final) endMerge()
  }
  const setRot = (axis: number, v: number, final: boolean) => {
    const angles = [euler.x, euler.y, euler.z]
    angles[axis] = v
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(angles[0], angles[1], angles[2], 'XYZ'))
    setPartTransform(part.id, part.position, [q.x, q.y, q.z, q.w] as Quat, final ? undefined : merge)
    if (final) endMerge()
  }

  return (
    <>
      <div className="row">
        <span>Position</span>
        <div className="xyz">
          {['X', 'Y', 'Z'].map((label, i) => (
            <NumberField key={label} label={label} value={part.position[i]} quantity="length" onChange={(v, f) => setPos(i, v, f)} />
          ))}
        </div>
      </div>
      <div className="row">
        <span>Rotation</span>
        <div className="xyz">
          {['X', 'Y', 'Z'].map((label, i) => (
            <NumberField key={label} label={label} value={[euler.x, euler.y, euler.z][i]} quantity="angle" onChange={(v, f) => setRot(i, v, f)} />
          ))}
        </div>
      </div>
    </>
  )
}

function SinglePart({ part }: { part: Part }) {
  const def = getPartDef(part.kind)
  const mp = partMassProps(part)
  const problem = def.validate?.(part.params)
  const visible = def.params.filter((s) => !s.showIf || s.showIf(part.params))
  const size = visible.filter((s) => s.group === 'Size')
  const spec = visible.filter((s) => s.group === 'Spec')
  const control = visible.filter((s) => s.group === 'Control')

  return (
    <>
      <div className="section-title">{def.label}</div>
      <div className="row">
        <span>Name</span>
        <TextField value={part.name} onCommit={(v) => renamePart(part.id, v)} />
      </div>
      {part.materialId && (
        <>
          <div className="row">
            <span>Material</span>
            <MaterialPicker value={part.materialId} onChange={(id) => setMaterial([part.id], id)} />
          </div>
          <MaterialInfo id={part.materialId} />
        </>
      )}

      {size.length > 0 && <div className="section-title">Size</div>}
      {size.map((s) => (
        <ParamField key={s.key} part={part} spec={s} />
      ))}
      {problem && <div className="warning">{problem}</div>}

      {terminalsOf(part.kind).length > 0 && (
        <>
          <div className="section-title">Electronics</div>
          <div className="btn-row">
            {isBoardKind(part.kind) && <button className="btn" onClick={() => showPanel('code')}>Edit program</button>}
            <button className="btn" onClick={() => showPanel('wiring')}>Wiring</button>
          </div>
        </>
      )}

      {spec.length > 0 && (
        <>
          <div className="section-title">Datasheet values</div>
          {spec.map((s) => (
            <ParamField key={s.key} part={part} spec={s} />
          ))}
        </>
      )}

      {control.length > 0 && (
        <>
          <div className="section-title">Test-mode keys</div>
          {control.map((s) => (
            <ParamField key={s.key} part={part} spec={s} />
          ))}
          <p className="note">Hold these while testing. The Controls panel has {part.kind === 'button' ? 'a button' : 'sliders'} too.</p>
        </>
      )}

      <div className="section-title">Placement</div>
      <TransformFields part={part} />

      <div className="section-title">Mass</div>
      <div className="row">
        <span>Mass</span>
        <span className="readout">{formatQuantity(mp.mass, 'mass')}</span>
      </div>
      {mp.volume > 0 && (
        <div className="row">
          <span>Volume</span>
          <span className="readout">{(mp.volume * 1e6).toFixed(1)} cm³</span>
        </div>
      )}
      <div className="row">
        <span>Material cost</span>
        <span className="readout">{mp.cost === null ? '—' : usd(mp.cost)}</span>
      </div>
      <p className="note">
        <span className="badge badge-estimate">{def.massMode === 'material' ? 'computed' : 'datasheet'}</span>{' '}
        {def.massMode === 'material' ? 'Volume × material density.' : 'Typed from the datasheet.'} {def.massNote ?? ''}
      </p>
    </>
  )
}

function DesignSummary() {
  const design = useDesign((s) => s.design)
  const mp = designMassProps(design)
  const datasheetParts = design.parts.filter((p) => !p.materialId).length
  return (
    <>
      <div className="section-title">Design</div>
      <div className="row">
        <span>Name</span>
        <TextField value={design.meta.name} onCommit={renameDesign} />
      </div>
      <div className="row">
        <span>Parts</span>
        <span className="readout">{design.parts.length}</span>
      </div>
      <div className="row">
        <span>Joints</span>
        <span className="readout">{design.connections.length}</span>
      </div>
      <div className="section-title">Totals</div>
      <div className="row">
        <span>Mass</span>
        <span className="readout">{formatQuantity(mp.mass, 'mass')}</span>
      </div>
      <div className="row">
        <span>Center of mass</span>
        <span className="readout">
          {mp.com ? mp.com.map((v) => formatQuantity(v, 'length', 'mm', 0).replace(' mm', '')).join(', ') + ' mm' : '—'}
        </span>
      </div>
      <div className="row">
        <span>Material cost</span>
        <span className="readout">{usd(mp.cost)}</span>
      </div>
      {datasheetParts > 0 && <p className="note">Cost excludes {datasheetParts} purchased part(s) (motors, pistons…).</p>}
      <p className="note">Select a part to edit it. Mass and center of mass are shown with a ◐ marker in the view.</p>
    </>
  )
}

function MultiSelection({ parts }: { parts: Part[] }) {
  const mp = designMassProps(parts)
  const withMaterial = parts.filter((p) => p.materialId)
  const materials = new Set(withMaterial.map((p) => p.materialId))
  return (
    <>
      <div className="section-title">{parts.length} parts selected</div>
      <div className="row">
        <span>Mass</span>
        <span className="readout">{formatQuantity(mp.mass, 'mass')}</span>
      </div>
      <div className="row">
        <span>Material cost</span>
        <span className="readout">{usd(mp.cost)}</span>
      </div>
      {withMaterial.length > 0 && (
        <div className="row">
          <span>Material</span>
          <MaterialPicker
            value={materials.size === 1 ? [...materials][0] : null}
            onChange={(id) => setMaterial(withMaterial.map((p) => p.id), id)}
          />
        </div>
      )}
    </>
  )
}

export function PropertiesPanel() {
  const selection = useDesign((s) => s.selection)
  const parts = useDesign((s) => s.design.parts)
  const selected = parts.filter((p) => selection.includes(p.id))
  return (
    <div className="panel">
      {selected.length === 0 && <DesignSummary />}
      {selected.length === 1 && <SinglePart part={selected[0]} />}
      {selected.length > 1 && <MultiSelection parts={selected} />}
    </div>
  )
}
