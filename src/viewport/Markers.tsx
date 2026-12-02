/*
  Overlays drawn on top of the design: joint symbols and the center-of-mass
  marker. They are drawn through parts (depthTest off) so they stay visible.
*/
import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import type { Connection } from '../core/design'
import { designMassProps } from '../core/massProps'
import { useDesign } from '../editor/designStore'

const JOINT_COLOR = '#e0a030'
const UP = new THREE.Vector3(0, 1, 0)

function JointMarker({ c }: { c: Connection }) {
  const quaternion = useMemo(() => new THREE.Quaternion().setFromUnitVectors(UP, new THREE.Vector3(...c.axis).normalize()), [c.axis])
  const material = <meshBasicMaterial color={JOINT_COLOR} depthTest={false} transparent opacity={0.9} />
  return (
    <group position={c.anchor} quaternion={quaternion} renderOrder={10}>
      {c.type === 'fixed' && (
        <mesh renderOrder={10}>
          <boxGeometry args={[0.008, 0.008, 0.008]} />
          {material}
        </mesh>
      )}
      {c.type === 'hinge' && (
        <mesh renderOrder={10}>
          <cylinderGeometry args={[0.004, 0.004, 0.06, 12]} />
          {material}
        </mesh>
      )}
      {c.type === 'slider' && (
        <>
          <mesh renderOrder={10} position={[0, 0.02, 0]}>
            <cylinderGeometry args={[0.002, 0.002, 0.04, 8]} />
            {material}
          </mesh>
          <mesh renderOrder={10} position={[0, 0.045, 0]}>
            <coneGeometry args={[0.006, 0.012, 12]} />
            {material}
          </mesh>
        </>
      )}
    </group>
  )
}

export function JointMarkers() {
  const connections = useDesign((s) => s.design.connections)
  return (
    <>
      {connections.map((c) => (
        <JointMarker key={c.id} c={c} />
      ))}
    </>
  )
}

/**
 * The standard engineering center-of-mass symbol: a disc with alternating
 * black and white quarters. It always faces the camera and stays the same
 * size on screen (about 16 px) however far you zoom.
 */
export function ComMarker() {
  const design = useDesign((s) => s.design)
  const com = useMemo(() => designMassProps(design).com, [design])
  const group = useRef<THREE.Group>(null)

  useFrame(({ camera, size }) => {
    const g = group.current
    if (!g) return
    g.quaternion.copy(camera.quaternion)
    let worldPerPixel: number
    if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
      const cam = camera as THREE.PerspectiveCamera
      const dist = cam.position.distanceTo(g.position)
      worldPerPixel = (2 * dist * Math.tan((cam.fov * Math.PI) / 360)) / size.height
    } else {
      worldPerPixel = 1 / (camera as THREE.OrthographicCamera).zoom
    }
    g.scale.setScalar(worldPerPixel * 8) // radius 8 px
  })

  if (!com) return null
  const mat = (color: string) => <meshBasicMaterial color={color} depthTest={false} transparent />
  return (
    <group ref={group} position={com} renderOrder={20}>
      <mesh renderOrder={20}>
        <circleGeometry args={[1, 32]} />
        {mat('#111111')}
      </mesh>
      <mesh renderOrder={21}>
        <circleGeometry args={[0.82, 32]} />
        {mat('#f4f4f4')}
      </mesh>
      <mesh renderOrder={22}>
        <circleGeometry args={[0.82, 16, 0, Math.PI / 2]} />
        {mat('#111111')}
      </mesh>
      <mesh renderOrder={22}>
        <circleGeometry args={[0.82, 16, Math.PI, Math.PI / 2]} />
        {mat('#111111')}
      </mesh>
    </group>
  )
}
