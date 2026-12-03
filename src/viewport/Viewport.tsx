/*
  The 3D viewport.

  Conventions (used everywhere in SOCK):
    - 1 scene unit = 1 meter (SI)
    - Y points up, like Fusion 360 and SolidWorks

  <Canvas> from react-three-fiber creates the WebGL renderer and lets us
  describe the 3D scene with JSX tags. Helpers from drei give us the
  camera controls, grid, view cube and axis gizmo.
*/
import { Canvas } from '@react-three/fiber'
import {
  GizmoHelper,
  GizmoViewcube,
  GizmoViewport,
  Grid,
  OrbitControls,
  OrthographicCamera,
  PerspectiveCamera,
} from '@react-three/drei'
import { useUi } from '../app/store'
import { useDesign } from '../editor/designStore'
import { SceneInteraction } from './Interaction'
import { ComMarker, JointMarkers } from './Markers'
import { SimLayer } from './SimLayer'
import { TestMarkers } from './TestMarkers'
import { TransformGizmo } from './TransformGizmo'
import { ColorModeSwitch, ResultsLegend } from './ResultsLegend'
import { MeasureOverlay } from './Measure'
import { WiresLayer } from './WiresLayer'

const CAMERA_START: [number, number, number] = [0.45, 0.35, 0.55]

function Cameras() {
  const projection = useUi((s) => s.projection)
  return projection === 'perspective' ? (
    <PerspectiveCamera makeDefault position={CAMERA_START} fov={40} near={0.001} far={1000} />
  ) : (
    // zoom = screen pixels per meter
    <OrthographicCamera makeDefault position={CAMERA_START} zoom={900} near={-1000} far={1000} />
  )
}

function Ground() {
  const theme = useUi((s) => s.theme)
  const dark = theme === 'dark'
  return (
    <>
      {/* Visual grid: 100 mm cells, 1 m sections. */}
      <Grid
        infiniteGrid
        cellSize={0.1}
        sectionSize={1}
        cellThickness={0.8}
        sectionThickness={1.3}
        cellColor={dark ? '#575757' : '#aeb0b3'}
        sectionColor={dark ? '#6a6a6a' : '#86888b'}
        fadeDistance={30}
        fadeStrength={1.5}
      />
    </>
  )
}

export function Viewport() {
  const projection = useUi((s) => s.projection)
  const mode = useUi((s) => s.mode)
  const toggleProjection = useUi((s) => s.toggleProjection)
  return (
    <>
      <Canvas
        gl={{ antialias: true, alpha: true }}
        dpr={[1, 2]}
        onPointerMissed={() => {
          // Clicking empty space clears the selection.
          if (['select', 'move', 'rotate'].includes(useUi.getState().tool)) useDesign.getState().select([])
        }}
      >
        <Cameras />
        {/* key forces the controls to re-attach when the camera type changes */}
        <OrbitControls key={projection} makeDefault target={[0, 0.05, 0]} />

        <hemisphereLight args={['#ffffff', '#666666', 1.2]} />
        <directionalLight position={[3, 5, 2]} intensity={1.6} />
        <directionalLight position={[-3, 2, -2]} intensity={0.7} />
        <ambientLight intensity={0.35} />

        <Ground />
        {mode === 'build' ? (
          <>
            <SceneInteraction />
            <JointMarkers />
            <ComMarker />
            <TestMarkers />
            <MeasureOverlay />
            <TransformGizmo />
            <WiresLayer />
          </>
        ) : (
          <SimLayer />
        )}

        {/* View cube (top right): click a face to look from that side. */}
        <GizmoHelper alignment="top-right" margin={[70, 70]}>
          <GizmoViewcube color="#5a5a5a" textColor="#e6e6e6" strokeColor="#2a2a2a" hoverColor="#2f7fe0" opacity={0.95} />
        </GizmoHelper>
        {/* Axis gizmo (bottom left): X red, Y green, Z blue. */}
        {/* renderPriority 2 draws it after the view cube, so the two don't overwrite each other. */}
        <GizmoHelper alignment="bottom-left" margin={[50, 50]} renderPriority={2}>
          <GizmoViewport axisColors={['#e0524f', '#62b54a', '#3d82e0']} labelColor="#111" disabled />
        </GizmoHelper>
      </Canvas>

      <div className="viewport-overlay">
        {mode === 'test' && <span className="viewport-badge">TEST</span>}
        {mode === 'test' && <ColorModeSwitch />}
        <button className="viewport-btn" onClick={toggleProjection} title="Toggle projection (5)">
          {projection === 'perspective' ? 'Perspective' : 'Orthographic'}
        </button>
      </div>
      {mode === 'test' && <ResultsLegend />}
    </>
  )
}
