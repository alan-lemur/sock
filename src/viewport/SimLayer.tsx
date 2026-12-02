/*
  Test-mode view: draws every physics piece where the simulation says it
  is, 60 times a second. Meshes are moved directly (not through React
  re-renders) because that is much faster for animation.

  While you scrub the timeline, poses come from the recording instead.
*/
import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame, type ThreeEvent } from '@react-three/fiber'
import { Edges } from '@react-three/drei'
import { advance, currentSim } from '../app/testRunner'
import { useUi } from '../app/store'
import { add, dot, quatMultiply, rotate, sub, type Quat, type Vec3 } from '../core/math'
import { useDesign } from '../editor/designStore'
import { activeTest } from '../editor/testActions'
import { pieceGeometry, springCoil } from './partGeometry'
import { ACCENT, partColor } from './PartsLayer'
import { LoadArrow, loadDirLocal } from './TestMarkers'

export function SimLayer() {
  const sim = currentSim()
  const design = useDesign((s) => s.design)
  const selection = useDesign((s) => s.selection)
  const theme = useUi((s) => s.theme)
  const partById = useMemo(() => new Map(design.parts.map((p) => [p.id, p])), [design.parts])
  const test = useMemo(() => activeTest(design), [design])

  const meshes = useRef<(THREE.Object3D | null)[]>([])
  const coils = useRef<(THREE.Object3D | null)[]>([])
  const weightMeshes = useRef<(THREE.Object3D | null)[]>([])

  // Springs: coil drawn from the base piece, stretched to the moving piece.
  const springs = useMemo(() => {
    if (!sim) return []
    return sim.actuators
      .filter((a) => a.kind === 'spring')
      .map((a) => ({
        part: a.part,
        base: sim.pieces.findIndex((p) => p.partId === a.partId && p.role === 'base'),
        moving: sim.pieces.findIndex((p) => p.partId === a.partId && p.role === 'moving'),
      }))
  }, [sim])

  useFrame((_, delta) => {
    advance(delta)
    const s = currentSim()
    if (!s) return
    const scrub = useUi.getState().scrubFrame
    const frame = scrub !== null ? s.frames[Math.min(scrub, s.frames.length - 1)] : null
    const bodyPose = (b: number): { position: Vec3; rotation: Quat } => {
      if (!frame) return s.bodyPose(b)
      const p = frame.poses
      return { position: [p[b * 7], p[b * 7 + 1], p[b * 7 + 2]], rotation: [p[b * 7 + 3], p[b * 7 + 4], p[b * 7 + 5], p[b * 7 + 6]] }
    }
    const piecePose = (i: number) => {
      const pc = s.pieces[i]
      const { position, rotation } = bodyPose(pc.body)
      return { position: add(position, rotate(rotation, pc.offsetPos)), rotation: quatMultiply(rotation, pc.offsetRot) }
    }
    s.pieces.forEach((_, i) => {
      const m = meshes.current[i]
      if (!m) return
      const { position, rotation } = piecePose(i)
      m.position.set(...position)
      m.quaternion.set(...rotation)
    })
    s.weights.forEach((w, i) => {
      const m = weightMeshes.current[i]
      if (!m) return
      const { position, rotation } = bodyPose(w.body)
      m.position.set(...position)
      m.quaternion.set(...rotation)
    })
    springs.forEach((sp, i) => {
      const m = coils.current[i]
      if (!m || sp.base < 0 || sp.moving < 0) return
      const a = piecePose(sp.base)
      const b = piecePose(sp.moving)
      const L = Number(sp.part.params.freeLength)
      const stretch = dot(sub(b.position, a.position), rotate(a.rotation, [0, 1, 0]))
      m.position.set(...a.position)
      m.quaternion.set(...a.rotation)
      m.scale.set(1, Math.max(0.05, (L + stretch) / L), 1)
    })
  })

  if (!sim) return null

  const onClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation()
    if (e.delta > 4) return
    const id = e.object.userData.partId as string | undefined
    if (id) useDesign.getState().select([id], e.nativeEvent.shiftKey ? 'toggle' : 'replace')
  }

  return (
    <group onClick={onClick}>
      {sim.pieces.map((pc, i) => {
        const part = partById.get(pc.partId)
        if (!part) return null
        const selected = selection.includes(part.id)
        const loads = pc.role !== 'moving' ? test.loads.filter((l) => l.partId === part.id) : []
        const metal = !part.materialId || part.materialId.startsWith('steel') || part.materialId.startsWith('al')
        return (
          <mesh
            key={i}
            ref={(el) => {
              meshes.current[i] = el
            }}
            geometry={pieceGeometry(part.kind, part.params, pc.role)}
            userData={{ partId: part.id }}
          >
            <meshStandardMaterial
              color={partColor(part)}
              metalness={metal ? 0.2 : 0.05}
              roughness={metal ? 0.5 : 0.75}
              emissive={ACCENT}
              emissiveIntensity={selected ? 0.15 : 0}
            />
            {part.kind !== 'spring' && <Edges threshold={25} color={selected ? ACCENT : theme === 'dark' ? '#1a1a1a' : '#3a3a3a'} />}
            {loads.map((l) => (
              <LoadArrow key={l.id} load={l} dir={l.space === 'local' ? l.vector : loadDirLocal(l, part.rotation)} />
            ))}
          </mesh>
        )
      })}
      {springs.map((sp, i) => (
        <mesh
          key={`coil${i}`}
          ref={(el) => {
            coils.current[i] = el
          }}
          geometry={springCoil(sp.part.params)}
          raycast={() => null}
        >
          <meshStandardMaterial color={partColor(sp.part)} metalness={0.3} roughness={0.5} />
        </mesh>
      ))}
      {sim.weights.map((w, i) => (
        <mesh
          key={w.id}
          ref={(el) => {
            weightMeshes.current[i] = el
          }}
          raycast={() => null}
        >
          <boxGeometry args={[w.size, w.size, w.size]} />
          <meshStandardMaterial color="#8d949b" metalness={0.2} roughness={0.5} />
          <Edges color="#1a1a1a" />
        </mesh>
      ))}
    </group>
  )
}
