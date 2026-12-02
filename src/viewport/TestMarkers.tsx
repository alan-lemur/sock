/*
  Drawing test setup items: load arrows, clamp outlines and drop weights.
    - Force: a single arrow pushing into the point where it acts.
    - Torque: a double-headed arrow along the turning axis (engineering convention).
    - Clamp: a purple outline around the clamped part.
    - Drop weight: a see-through steel cube at its release height, with a line to its target.
*/
import { useMemo } from 'react'
import * as THREE from 'three'
import { useUi } from '../app/store'
import type { Part } from '../core/design'
import { rotate, type Quat, type Vec3 } from '../core/math'
import type { Load } from '../core/testSetup'
import { useDesign } from '../editor/designStore'
import { activeTest } from '../editor/testActions'
import { partGeometry } from './partGeometry'
import { ACCENT } from './PartsLayer'

export const LOAD_COLOR = '#e0524f'
export const CLAMP_COLOR = '#9b7fd0'
const UP = new THREE.Vector3(0, 1, 0)
const ARROW_LENGTH = 0.1 // m

/** An arrow whose tip sits at the origin, pointing along `dir` (local frame). */
export function LoadArrow({ load, dir, selected }: { load: Pick<Load, 'kind' | 'point'>; dir: Vec3; selected?: boolean }) {
  const q = useMemo(() => {
    const v = new THREE.Vector3(...dir)
    if (v.lengthSq() === 0) v.set(0, -1, 0)
    return new THREE.Quaternion().setFromUnitVectors(UP, v.normalize())
  }, [dir])
  const color = selected ? ACCENT : LOAD_COLOR
  const mat = <meshBasicMaterial color={color} depthTest={false} transparent />
  const head = ARROW_LENGTH * 0.25
  const r = ARROW_LENGTH * 0.03
  return (
    <group position={load.point} quaternion={q} renderOrder={15}>
      <mesh position={[0, -head / 2, 0]} renderOrder={15}>
        <coneGeometry args={[r * 2.5, head, 16]} />
        {mat}
      </mesh>
      <mesh position={[0, -head - (ARROW_LENGTH - head) / 2, 0]} renderOrder={15}>
        <cylinderGeometry args={[r, r, ARROW_LENGTH - head, 8]} />
        {mat}
      </mesh>
      {load.kind === 'torque' && (
        <mesh position={[0, -head * 1.7, 0]} renderOrder={15}>
          <coneGeometry args={[r * 2.5, head, 16]} />
          {mat}
        </mesh>
      )}
    </group>
  )
}

/** A load's direction in its part's frame (world-space loads are turned into the part's frame). */
export function loadDirLocal(load: Load, partRotation: Quat): Vec3 {
  if (load.space === 'local') return load.vector
  const [x, y, z, w] = partRotation
  return rotate([-x, -y, -z, w], load.vector)
}

function ClampOutline({ part }: { part: Part }) {
  const geo = useMemo(() => {
    const box = partGeometry(part.kind, part.params).boundingBox!.clone().expandByScalar(0.004)
    const size = box.getSize(new THREE.Vector3())
    const center = box.getCenter(new THREE.Vector3())
    return new THREE.EdgesGeometry(new THREE.BoxGeometry(size.x, size.y, size.z).translate(center.x, center.y, center.z))
  }, [part.kind, part.params])
  return (
    <lineSegments geometry={geo} renderOrder={12}>
      <lineBasicMaterial color={CLAMP_COLOR} depthTest={false} transparent />
    </lineSegments>
  )
}

/** Build-mode view of the active test setup. */
export function TestMarkers() {
  const design = useDesign((s) => s.design)
  const activeTestId = useUi((s) => s.activeTestId)
  const selectedLoadId = useUi((s) => s.selectedLoadId)
  const test = useMemo(() => activeTest(design), [design, activeTestId]) // eslint-disable-line react-hooks/exhaustive-deps
  const partById = useMemo(() => new Map(design.parts.map((p) => [p.id, p])), [design.parts])

  return (
    <>
      {test.clamps.map((id) => {
        const part = partById.get(id)
        return part ? (
          <group key={`c${id}`} position={part.position} quaternion={part.rotation}>
            <ClampOutline part={part} />
          </group>
        ) : null
      })}
      {test.loads.map((load) => {
        const part = partById.get(load.partId)
        return part ? (
          <group key={load.id} position={part.position} quaternion={part.rotation}>
            <LoadArrow load={load} dir={loadDirLocal(load, part.rotation)} selected={load.id === selectedLoadId} />
          </group>
        ) : null
      })}
      {test.weights.map((w) => {
        const size = Math.cbrt(w.mass / 7850)
        const top: Vec3 = [w.target[0], w.target[1] + w.height + size / 2, w.target[2]]
        return (
          <group key={w.id}>
            <mesh position={top} raycast={() => null}>
              <boxGeometry args={[size, size, size]} />
              <meshStandardMaterial color="#8d949b" transparent opacity={0.45} />
            </mesh>
            <line>
              <bufferGeometry>
                <bufferAttribute attach="attributes-position" args={[new Float32Array([...w.target, ...top]), 3]} />
              </bufferGeometry>
              <lineBasicMaterial color={LOAD_COLOR} />
            </line>
          </group>
        )
      })}
    </>
  )
}
