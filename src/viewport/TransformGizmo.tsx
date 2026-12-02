/*
  The move/rotate gizmo (arrows and rings) for the Move and Rotate tools.

  The gizmo is attached to an invisible "pivot" placed on the primary
  selected part. While you drag, we measure how much the pivot has moved
  (the "delta") and draw every selected part with that offset. When you
  release, the delta is applied to the design in one undo step.
*/
import { useLayoutEffect, useRef } from 'react'
import * as THREE from 'three'
import { TransformControls } from '@react-three/drei'
import { useUi } from '../app/store'
import type { Quat, Vec3 } from '../core/math'
import { setTransforms } from '../editor/actions'
import { useDesign } from '../editor/designStore'

const ONE = new THREE.Vector3(1, 1, 1)

export function TransformGizmo() {
  const tool = useUi((s) => s.tool)
  const space = useUi((s) => s.transformSpace)
  const snapStep = useUi((s) => s.snapStep)
  const angleStep = useUi((s) => s.angleStep)
  const selection = useDesign((s) => s.selection)
  const primaryId = selection[selection.length - 1]
  const primary = useDesign((s) => s.design.parts.find((p) => p.id === primaryId))

  const pivot = useRef<THREE.Group>(null!)
  const start = useRef<THREE.Matrix4 | null>(null)

  // Keep the pivot on the primary part (except mid-drag).
  useLayoutEffect(() => {
    if (!primary || start.current || !pivot.current) return
    pivot.current.position.set(...primary.position)
    pivot.current.quaternion.set(...primary.rotation)
    pivot.current.updateMatrixWorld()
  }, [primary])

  const active = (tool === 'move' || tool === 'rotate') && primary

  const onMouseDown = () => {
    pivot.current.updateMatrixWorld()
    start.current = pivot.current.matrixWorld.clone()
  }

  const delta = () => {
    pivot.current.updateMatrixWorld()
    return pivot.current.matrixWorld.clone().multiply(start.current!.clone().invert())
  }

  const onObjectChange = () => {
    if (!start.current) return
    useUi.getState().set({ dragDelta: delta().toArray() })
  }

  const onMouseUp = () => {
    if (!start.current) return
    const d = delta()
    start.current = null
    useUi.getState().set({ dragDelta: null })
    // A click on the gizmo without moving it: nothing to record.
    if (d.equals(new THREE.Matrix4())) return
    const clean = (v: number) => (Math.abs(v) < 1e-12 ? 0 : v)
    const { design, selection } = useDesign.getState()
    const changes = design.parts
      .filter((p) => selection.includes(p.id))
      .map((p) => {
        const m = new THREE.Matrix4().compose(new THREE.Vector3(...p.position), new THREE.Quaternion(...p.rotation), ONE).premultiply(d)
        const pos = new THREE.Vector3()
        const q = new THREE.Quaternion()
        m.decompose(pos, q, new THREE.Vector3())
        return { id: p.id, position: pos.toArray().map(clean) as Vec3, rotation: [q.x, q.y, q.z, q.w].map(clean) as Quat }
      })
    setTransforms(changes, tool === 'rotate' ? 'Rotate parts' : 'Move parts')
  }

  return (
    <>
      <group ref={pivot} />
      {active && (
        <TransformControls
          object={pivot}
          mode={tool === 'rotate' ? 'rotate' : 'translate'}
          space={space}
          size={0.8}
          translationSnap={snapStep > 0 ? snapStep : null}
          rotationSnap={angleStep > 0 ? angleStep : null}
          onMouseDown={onMouseDown}
          onMouseUp={onMouseUp}
          onObjectChange={onObjectChange}
        />
      )}
    </>
  )
}
