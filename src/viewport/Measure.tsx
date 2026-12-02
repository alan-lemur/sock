/*
  Measure tool (M): click two points on parts or the floor. The distance
  (and its X/Y/Z components) appears in the options bar; a line is drawn here.
*/
import * as THREE from 'three'
import { useMemo } from 'react'
import { useUi } from '../app/store'
import { ACCENT } from './PartsLayer'

export function MeasureOverlay() {
  const pts = useUi((s) => s.measure)
  const tool = useUi((s) => s.tool)
  const line = useMemo(() => {
    if (pts.length < 2) return null
    return new THREE.BufferGeometry().setFromPoints(pts.map((p) => new THREE.Vector3(...p)))
  }, [pts])
  if (tool !== 'measure' || pts.length === 0) return null
  return (
    <group renderOrder={30}>
      {pts.map((p, i) => (
        <mesh key={i} position={p} renderOrder={30} raycast={() => null}>
          <sphereGeometry args={[0.004, 12, 8]} />
          <meshBasicMaterial color={ACCENT} depthTest={false} />
        </mesh>
      ))}
      {line && (
        <lineSegments geometry={line} renderOrder={30}>
          <lineBasicMaterial color={ACCENT} depthTest={false} />
        </lineSegments>
      )}
    </group>
  )
}
