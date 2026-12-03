/*
  The UI store: app-wide UI state that is NOT part of the design and is not
  undoable: active tool, theme, camera projection, tool settings, cursor
  position, the console log, and live drag previews.

  Components read from it with useUi(s => s.something) and only re-render
  when that one value changes.
*/
import { create } from 'zustand'
import type { ConnectionType } from '../core/design'
import type { PartKind } from '../core/parts'
import type { ToolId } from './tools'

export type Theme = 'dark' | 'light'
export type Projection = 'perspective' | 'orthographic'

export interface JointPick {
  partId: string
  point: [number, number, number]
  normal: [number, number, number]
}

export interface LogLine {
  time: string
  level: 'info' | 'warn' | 'error'
  text: string
}

interface UiState {
  tool: ToolId
  theme: Theme
  projection: Projection
  /** Cursor position on the ground plane, in meters (SI). null = not over the ground. */
  cursor: [number, number, number] | null
  log: LogLine[]

  /** The part the placement tools will place, and its material (null = the part's default). */
  placeKind: PartKind
  placeMaterial: string | null
  /** Snap step for placement and moving, m (0 = off). */
  snapStep: number
  /** Rotation snap step, radians (0 = off). */
  angleStep: number
  transformSpace: 'world' | 'local'
  /** Quarter turns applied to the placement preview: R spins, T tips. */
  ghostSpin: number
  ghostTip: number
  jointType: ConnectionType
  jointFirst: JointPick | null
  /** While dragging the move/rotate gizmo: the change so far, as a 4×4 matrix. */
  dragDelta: number[] | null
  paletteOpen: boolean
  /** Draw electrical wires in the 3D view. */
  showWires: boolean

  /* ---- Test mode ---- */
  mode: 'build' | 'test'
  /** Which saved test setup is being edited / run. null = the first one. */
  activeTestId: string | null
  selectedLoadId: string | null
  playing: boolean
  /** Simulation time (s), updated about 10× per second for display. */
  simTime: number
  /** Slow-motion factor (1 = real time). */
  simSpeed: number
  /** How fast the sim actually ran vs. real time, for display. */
  realtimeFactor: number
  /** When set, the view shows this recorded frame instead of the live sim. */
  scrubFrame: number | null
  frameCount: number
  /** Control sliders (−1…1) per actuator part id. */
  controls: Record<string, number>
  /** How parts are colored in Test mode. */
  colorMode: 'material' | 'utilization' | 'stress'
  /** Increases when new structural results are available (panels re-read them). */
  resultsVersion: number
  /** Measure tool: picked points. */
  measure: [number, number, number][]

  setTool: (tool: ToolId) => void
  toggleTheme: () => void
  toggleProjection: () => void
  setCursor: (p: [number, number, number] | null) => void
  addLog: (text: string, level?: LogLine['level']) => void
  set: (patch: Partial<UiState>) => void
}

export const useUi = create<UiState>((set) => ({
  tool: 'select',
  theme: 'dark',
  projection: 'perspective',
  cursor: null,
  log: [],

  placeKind: 'beam',
  placeMaterial: null,
  snapStep: 0.01,
  angleStep: Math.PI / 12,
  transformSpace: 'world',
  ghostSpin: 0,
  ghostTip: 0,
  jointType: 'hinge',
  jointFirst: null,
  dragDelta: null,
  paletteOpen: false,
  showWires: true,

  mode: 'build',
  activeTestId: null,
  selectedLoadId: null,
  playing: false,
  simTime: 0,
  simSpeed: 1,
  realtimeFactor: 1,
  scrubFrame: null,
  frameCount: 0,
  controls: {},
  colorMode: 'utilization',
  resultsVersion: 0,
  measure: [],

  setTool: (tool) => set({ tool, jointFirst: null }),
  toggleTheme: () =>
    set((s) => {
      const theme = s.theme === 'dark' ? 'light' : 'dark'
      document.documentElement.dataset.theme = theme
      return { theme }
    }),
  toggleProjection: () =>
    set((s) => ({ projection: s.projection === 'perspective' ? 'orthographic' : 'perspective' })),
  setCursor: (cursor) => set({ cursor }),
  addLog: (text, level = 'info') =>
    set((s) => ({ log: [...s.log.slice(-499), { time: new Date().toLocaleTimeString(), level, text }] })),
  set: (patch) => set(patch),
}))

export const log = (text: string, level?: LogLine['level']) => useUi.getState().addLog(text, level)
