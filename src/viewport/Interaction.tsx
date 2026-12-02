/*
  Mouse interaction in the 3D view, depending on the active tool:

    Select / Move / Rotate  click a part to select it (Shift-click adds/removes)
    Snap Place              hover a part's face -> preview; click to attach (adds a fixed joint)
    Free Place              hover the ground or any part -> preview; click to place (no joint)
    Joint                   click the face where the joint goes, then click the part to join

  three.js reports what's under the cursor (a "raycast hit") with the point
  and the surface direction (normal), which drives everything here.
*/
import { useMemo, useState } from 'react'
import * as THREE from 'three'
import type { ThreeEvent } from '@react-three/fiber'
import { log, useUi } from '../app/store'
import { createPart } from '../core/design'
import type { Vec3 } from '../core/math'
import { getPartDef } from '../core/parts'
import { addConnection, addPart } from '../editor/actions'
import { addLoad, toggleClamp } from '../editor/testActions'
import { showPanel } from '../app/workspaces'
import { useDesign } from '../editor/designStore'
import { partGeometry } from './partGeometry'
import { ACCENT, PartsLayer } from './PartsLayer'
import { placementPose, type Hit } from './placement'

const CLICK_TOLERANCE_PX = 4

function readHit(e: ThreeEvent<PointerEvent | MouseEvent>): Hit {
  const obj = e.object
  const normal = e.face ? e.face.normal.clone().transformDirection(obj.matrixWorld).normalize() : new THREE.Vector3(0, 1, 0)
  return { partId: (obj.userData.partId as string | undefined) ?? null, point: e.point.clone(), normal }
}

function Ghost({ hit }: { hit: Hit }) {
  const { placeKind, ghostSpin, ghostTip, snapStep } = useUi()
  const design = useDesign((s) => s.design)
  const def = getPartDef(placeKind)
  const pose = placementPose(placeKind, def.defaults, hit, design, { spin: ghostSpin, tip: ghostTip, step: snapStep })
  const geometry = partGeometry(placeKind, def.defaults)
  return (
    <mesh geometry={geometry} position={pose.position} quaternion={pose.rotation} raycast={() => null} renderOrder={5}>
      <meshBasicMaterial color={ACCENT} transparent opacity={0.4} depthWrite={false} />
    </mesh>
  )
}

export function SceneInteraction() {
  const tool = useUi((s) => s.tool)
  const jointFirst = useUi((s) => s.jointFirst)
  const [hover, setHover] = useState<Hit | null>(null)

  const placing = tool === 'snap' || tool === 'free'
  const ghostVisible = hover && ((tool === 'snap' && hover.partId) || tool === 'free')

  const onPointerMove = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation() // only the nearest surface counts
    const hit = readHit(e)
    setHover(hit)
    useUi.getState().setCursor(hit.point.toArray() as Vec3)
  }

  const onPointerOut = () => {
    setHover(null)
    useUi.getState().setCursor(null)
  }

  const onClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation()
    if (e.delta > CLICK_TOLERANCE_PX) return // that was a camera drag, not a click
    const hit = readHit(e)
    const ui = useUi.getState()
    const ds = useDesign.getState()
    const additive = e.nativeEvent.shiftKey

    if (tool === 'select' || tool === 'move' || tool === 'rotate') {
      if (hit.partId) ds.select([hit.partId], additive ? 'toggle' : 'replace')
      else if (!additive) ds.select([])
      return
    }

    if (placing) {
      if (tool === 'snap' && !hit.partId) return
      const def = getPartDef(ui.placeKind)
      const pose = placementPose(ui.placeKind, def.defaults, hit, ds.design, { spin: ui.ghostSpin, tip: ui.ghostTip, step: ui.snapStep })
      const part = createPart(ds.design, ui.placeKind, {
        position: pose.position,
        rotation: pose.rotation,
        materialId: def.massMode === 'material' ? ui.placeMaterial ?? undefined : null,
      })
      if (tool === 'snap' && hit.partId) {
        addPart(part, { type: 'fixed', a: hit.partId, anchor: pose.anchor, axis: hit.normal.toArray() as Vec3 })
        const target = ds.design.parts.find((p) => p.id === hit.partId)
        log(`Attached ${part.name} to ${target?.name}.`)
      } else {
        addPart(part)
        log(`Placed ${part.name}.`)
      }
      return
    }

    if (tool === 'measure') {
      const p = hit.point.toArray() as Vec3
      const prev = ui.measure
      const next = prev.length === 1 ? [prev[0], p] : [p]
      ui.set({ measure: next })
      if (next.length === 2) {
        const d = Math.hypot(next[1][0] - next[0][0], next[1][1] - next[0][1], next[1][2] - next[0][2])
        log(`Measured ${(d * 1000).toFixed(2)} mm.`)
      }
      return
    }

    if (tool === 'clamp') {
      if (!hit.partId) return
      const name = ds.design.parts.find((p) => p.id === hit.partId)?.name
      log(toggleClamp(hit.partId) ? `Clamped ${name} to the test bench.` : `Unclamped ${name}.`)
      return
    }

    if (tool === 'load') {
      if (!hit.partId) return
      const part = ds.design.parts.find((p) => p.id === hit.partId)!
      // Point and push direction in the part's own frame: 100 N pushing into the face.
      const inv = new THREE.Quaternion(...part.rotation).invert()
      const point = hit.point.clone().sub(new THREE.Vector3(...part.position)).applyQuaternion(inv)
      const dir = hit.normal.clone().applyQuaternion(inv).multiplyScalar(-100)
      addLoad(part.id, point.toArray() as Vec3, dir.toArray() as Vec3)
      log(`Added a 100 N load on ${part.name}. Edit it in Test Setup.`)
      showPanel('testSetup')
      return
    }

    if (tool === 'joint') {
      if (!hit.partId) return
      if (!jointFirst) {
        ui.set({ jointFirst: { partId: hit.partId, point: hit.point.toArray() as Vec3, normal: hit.normal.toArray() as Vec3 } })
        return
      }
      if (hit.partId === jointFirst.partId) return
      addConnection({ type: ui.jointType, a: jointFirst.partId, b: hit.partId, anchor: jointFirst.point, axis: jointFirst.normal })
      const name = (id: string) => ds.design.parts.find((p) => p.id === id)?.name
      log(`Added ${ui.jointType} joint: ${name(jointFirst.partId)} ↔ ${name(hit.partId)}.`)
      ui.set({ jointFirst: null })
    }
  }

  const highlighted = useMemo(() => {
    const ids: string[] = []
    if (hover?.partId && tool !== 'free') ids.push(hover.partId)
    if (jointFirst) ids.push(jointFirst.partId)
    return ids
  }, [hover?.partId, jointFirst, tool])

  return (
    <>
      <group onPointerMove={onPointerMove} onPointerOut={onPointerOut} onClick={onClick}>
        <PartsLayer highlightedIds={highlighted} />
        {/* An invisible floor so the cursor can hit the ground. */}
        <mesh rotation-x={-Math.PI / 2} userData={{ ground: true }}>
          <planeGeometry args={[1000, 1000]} />
          <meshBasicMaterial visible={false} />
        </mesh>
      </group>
      {placing && ghostVisible && hover && <Ghost hit={hover} />}
      {jointFirst && (
        <mesh position={jointFirst.point} renderOrder={10}>
          <sphereGeometry args={[0.006, 16, 12]} />
          <meshBasicMaterial color={ACCENT} depthTest={false} />
        </mesh>
      )}
    </>
  )
}
