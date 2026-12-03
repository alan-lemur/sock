/*
  Test-mode view: draws every physics piece where the simulation says it
  is, 60 times a second. Meshes are moved directly (not through React
  re-renders) because that is much faster for animation.

  While you scrub the timeline, poses come from the recording instead.

  In Utilization / Stress color modes, each beam gets a color per vertex,
  interpolated along its length from the structural analysis stations.
  Parts the frame solver treats as rigid are drawn gray ("not checked").
*/
import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame, type ThreeEvent } from '@react-three/fiber'
import { Edges } from '@react-three/drei'
import { advance, currentElectronics, currentRun, currentSim } from '../app/testRunner'
import { colorFor, NOT_CHECKED } from '../analysis/colormap'
import { getMaterial } from '../core/materials'
import { useUi } from '../app/store'
import { add, dot, quatMultiply, rotate, sub, type Quat, type Vec3 } from '../core/math'
import { useDesign } from '../editor/designStore'
import { activeTest } from '../editor/testActions'
import { beamResultsGeometry, pieceGeometry, springCoil } from './partGeometry'
import { ACCENT, partColor } from './PartsLayer'
import { LoadArrow, loadDirLocal } from './TestMarkers'

const tmpColor = new THREE.Color()
const NOT_CHECKED_COLOR = new THREE.Color().setRGB(...NOT_CHECKED, THREE.SRGBColorSpace)

export function SimLayer() {
  const sim = currentSim()
  const design = useDesign((s) => s.design)
  const selection = useDesign((s) => s.selection)
  const theme = useUi((s) => s.theme)
  const partById = useMemo(() => new Map(design.parts.map((p) => [p.id, p])), [design.parts])
  const test = useMemo(() => activeTest(design), [design])

  const colorMode = useUi((s) => s.colorMode)
  const stressMode = colorMode !== 'material'

  // Beams get their own geometry copy with a color per vertex (shaded along their length).
  const beamColoring = useMemo(() => {
    const map = new Map<number, { geometry: THREE.BufferGeometry; along: Float32Array; partId: string; s: number[]; L: number }>()
    const run = currentRun()
    if (!sim || !run || !stressMode) return map
    const stationsOf = new Map<string, { s: number[]; L: number }>()
    for (const asm of run.assemblies.values()) for (const b of asm.beams) stationsOf.set(b.part.id, { s: b.s, L: b.L })
    sim.pieces.forEach((pc, i) => {
      const st = stationsOf.get(pc.partId)
      const part = partById.get(pc.partId)
      if (!st || !part) return
      const geometry = beamResultsGeometry(part.params)
      const pos = geometry.getAttribute('position')
      const along = new Float32Array(pos.count)
      for (let v = 0; v < pos.count; v++) along[v] = pos.getY(v)
      geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3))
      map.set(i, { geometry, along, partId: pc.partId, s: st.s, L: st.L })
    })
    return map
  }, [sim, stressMode, partById])

  // Stress mode scale: the highest yield strength of any beam material.
  const stressScale = useMemo(() => {
    let m = 0
    for (const p of design.parts) if (p.kind === 'beam' && p.materialId) m = Math.max(m, getMaterial(p.materialId).yieldStrength)
    return m || 250e6
  }, [design.parts])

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

  // LEDs glow with their pin's level.
  const leds = useMemo(() => (sim ? sim.pieces.flatMap((pc, i) => (partById.get(pc.partId)?.kind === 'led' ? [{ i, partId: pc.partId }] : [])) : []), [sim, partById])

  useFrame((_, delta) => {
    advance(delta)
    const s = currentSim()
    if (!s) return
    const elec = currentElectronics()
    for (const { i, partId } of leds) {
      const mat = (meshes.current[i] as THREE.Mesh | null)?.material as THREE.MeshStandardMaterial | undefined
      if (!mat) continue
      const level = elec?.leds.get(partId) ?? 0
      mat.emissive.set(String(partById.get(partId)?.params.color ?? '#ff0000'))
      mat.emissiveIntensity = level * 2.5
    }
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
    // Stress colors for this frame.
    const ui = useUi.getState()
    if (ui.colorMode !== 'material' && beamColoring.size) {
      const run = currentRun()
      const analysis = run?.at(scrub ?? s.frames.length - 1)
      for (const [, bc] of beamColoring) {
        const ps = analysis?.parts.get(bc.partId)
        const values = ps ? (ui.colorMode === 'utilization' ? ps.stations : ps.stationStress.map((x) => x / stressScale)) : null
        const col = bc.geometry.getAttribute('color') as THREE.BufferAttribute
        for (let v = 0; v < bc.along.length; v++) {
          let val = 0
          if (values) {
            const y = bc.along[v]
            let k = 0
            while (k < bc.s.length - 2 && bc.s[k + 1] < y) k++
            const t = Math.min(1, Math.max(0, (y - bc.s[k]) / ((bc.s[k + 1] - bc.s[k]) || 1)))
            val = values[k] + (values[k + 1] - values[k]) * t
          }
          const c = colorFor(val)
          // Vertex colors are linear light; the scale is defined in sRGB.
          tmpColor.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace)
          col.setXYZ(v, tmpColor.r, tmpColor.g, tmpColor.b)
        }
        col.needsUpdate = true
      }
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
            geometry={beamColoring.get(i)?.geometry ?? pieceGeometry(part.kind, part.params, pc.role)}
            userData={{ partId: part.id }}
          >
            <meshStandardMaterial
              key={stressMode && beamColoring.has(i) ? 'vc' : 'plain'}
              color={stressMode ? (beamColoring.has(i) ? '#ffffff' : NOT_CHECKED_COLOR) : partColor(part)}
              vertexColors={stressMode && beamColoring.has(i)}
              metalness={stressMode ? 0 : metal ? 0.2 : 0.05}
              roughness={stressMode ? 1 : metal ? 0.5 : 0.75}
              envMapIntensity={stressMode ? 0 : 1}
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
