/*
  Draws every part in the design. Each part's color comes from its
  material; selected parts get the accent color on their edges.
  While the move/rotate gizmo is being dragged, selected parts are drawn
  with the live drag offset, and the design is only updated on release
  (so a whole drag is one undo step).
*/
import { memo, useMemo } from 'react'
import * as THREE from 'three'
import { Edges } from '@react-three/drei'
import { useUi } from '../app/store'
import type { Part } from '../core/design'
import { getMaterial } from '../core/materials'
import { useDesign } from '../editor/designStore'
import { partGeometry } from './partGeometry'

export const ACCENT = '#2f7fe0'

const DATASHEET_COLORS: Record<string, string> = {
  motor: '#4a4d52',
  hinge: '#6b6f75',
  piston: '#b8bcc2',
  spring: '#9aa0a6',
  arduinoUno: '#1d6fa5',
  arduinoNano: '#1d6fa5',
  driver: '#b8322a',
  battery: '#30343b',
  servo: '#2a2c30',
  button: '#3a3d42',
  pot: '#2f6db0',
  limitSwitch: '#2b2b2b',
  ultrasonic: '#2a6bb5',
  imu: '#4a3fa0',
}

export function partColor(part: Pick<Part, 'kind' | 'materialId'> & { params?: Part['params'] }) {
  if (part.kind === 'led' && part.params) return String(part.params.color)
  return part.materialId ? getMaterial(part.materialId).color : (DATASHEET_COLORS[part.kind] ?? '#888')
}

const ONE = new THREE.Vector3(1, 1, 1)

interface PartMeshProps {
  part: Part
  selected: boolean
  highlighted: boolean
}

const PartMesh = memo(function PartMesh({ part, selected, highlighted }: PartMeshProps) {
  const geometry = useMemo(() => partGeometry(part.kind, part.params), [part.kind, part.params])
  const dragDelta = useUi((s) => (selected ? s.dragDelta : null))
  const theme = useUi((s) => s.theme)

  const { position, quaternion } = useMemo(() => {
    const position = new THREE.Vector3(...part.position)
    const quaternion = new THREE.Quaternion(...part.rotation)
    if (dragDelta) {
      const m = new THREE.Matrix4().compose(position, quaternion, ONE)
      m.premultiply(new THREE.Matrix4().fromArray(dragDelta))
      m.decompose(position, quaternion, new THREE.Vector3())
    }
    return { position, quaternion }
  }, [part.position, part.rotation, dragDelta])

  const metal = part.materialId?.startsWith('steel') || part.materialId?.startsWith('al') || !part.materialId
  return (
    <mesh geometry={geometry} position={position} quaternion={quaternion} userData={{ partId: part.id }}>
      <meshStandardMaterial
        color={partColor(part)}
        metalness={metal ? 0.2 : 0.05}
        roughness={metal ? 0.5 : 0.75}
        emissive={selected ? ACCENT : '#ffffff'}
        emissiveIntensity={selected ? 0.15 : highlighted ? 0.1 : 0}
      />
      {part.kind !== 'spring' && (
        <Edges threshold={25} color={selected ? ACCENT : theme === 'dark' ? '#1a1a1a' : '#3a3a3a'} />
      )}
    </mesh>
  )
})

export function PartsLayer({ highlightedIds }: { highlightedIds: string[] }) {
  const parts = useDesign((s) => s.design.parts)
  const selection = useDesign((s) => s.selection)
  return (
    <>
      {parts.map((part) => (
        <PartMesh
          key={part.id}
          part={part}
          selected={selection.includes(part.id)}
          highlighted={highlightedIds.includes(part.id)}
        />
      ))}
    </>
  )
}
