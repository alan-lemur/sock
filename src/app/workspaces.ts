/*
  Panel layouts ("workspaces"), like Photoshop's.

  The panels live in a dockview layout: you can drag tabs to rearrange
  them, split them, or stack them. A workspace is a named arrangement:
  Build, Test and Analyze are built in, and "My Workspace" is whatever you
  saved. The current layout is also remembered between visits.
*/
import type { DockviewApi } from 'dockview-react'
import { log } from './store'

export interface PanelInfo {
  id: string
  title: string
}

export const PANELS: PanelInfo[] = [
  { id: 'viewport', title: 'Viewport' },
  { id: 'properties', title: 'Properties' },
  { id: 'layers', title: 'Layers' },
  { id: 'library', title: 'Parts Library' },
  { id: 'materials', title: 'Materials' },
  { id: 'testSetup', title: 'Test Setup' },
  { id: 'controls', title: 'Controls' },
  { id: 'results', title: 'Results' },
  { id: 'wiring', title: 'Wiring' },
  { id: 'code', title: 'Code' },
  { id: 'serial', title: 'Serial Monitor' },
  { id: 'console', title: 'Console' },
  { id: 'timeline', title: 'Timeline' },
  { id: 'graphs', title: 'Graphs' },
]

const title = (id: string) => PANELS.find((p) => p.id === id)!.title

let api: DockviewApi | null = null
const LAYOUT_KEY = 'sock.layout.v4' // bump when panels are added, so old layouts reset
const CUSTOM_KEY = 'sock.workspace.custom'

type Placement = { id: string; ref?: string; dir?: 'right' | 'left' | 'below' | 'above' | 'within'; size?: number; inactive?: boolean }

/** Each workspace is a list of panels and where each goes relative to an earlier one. */
const LAYOUTS: Record<string, Placement[]> = {
  build: [
    { id: 'viewport' },
    { id: 'properties', ref: 'viewport', dir: 'right', size: 290 },
    { id: 'layers', ref: 'properties', dir: 'within', inactive: true },
    { id: 'library', ref: 'properties', dir: 'below' },
    { id: 'materials', ref: 'library', dir: 'within', inactive: true },
    { id: 'testSetup', ref: 'library', dir: 'within', inactive: true },
    { id: 'wiring', ref: 'library', dir: 'within', inactive: true },
    { id: 'timeline', ref: 'viewport', dir: 'below', size: 150 },
    { id: 'console', ref: 'timeline', dir: 'within', inactive: true },
  ],
  electronics: [
    { id: 'viewport' },
    { id: 'code', ref: 'viewport', dir: 'right', size: 460 },
    { id: 'wiring', ref: 'viewport', dir: 'left', size: 290 },
    { id: 'library', ref: 'wiring', dir: 'within', inactive: true },
    { id: 'properties', ref: 'wiring', dir: 'below', size: 260 },
    { id: 'controls', ref: 'code', dir: 'below', size: 220 },
    { id: 'serial', ref: 'viewport', dir: 'below', size: 170 },
    { id: 'console', ref: 'serial', dir: 'within', inactive: true },
    { id: 'timeline', ref: 'serial', dir: 'within', inactive: true },
  ],
  test: [
    { id: 'viewport' },
    { id: 'controls', ref: 'viewport', dir: 'right', size: 310 },
    { id: 'properties', ref: 'controls', dir: 'within', inactive: true },
    { id: 'results', ref: 'controls', dir: 'below' },
    { id: 'testSetup', ref: 'results', dir: 'within', inactive: true },
    { id: 'timeline', ref: 'viewport', dir: 'below', size: 190 },
    { id: 'graphs', ref: 'timeline', dir: 'within', inactive: true },
    { id: 'serial', ref: 'timeline', dir: 'within', inactive: true },
    { id: 'console', ref: 'timeline', dir: 'within', inactive: true },
  ],
  analyze: [
    { id: 'viewport' },
    { id: 'results', ref: 'viewport', dir: 'right', size: 360 },
    { id: 'properties', ref: 'results', dir: 'within', inactive: true },
    { id: 'graphs', ref: 'viewport', dir: 'below', size: 260 },
    { id: 'timeline', ref: 'graphs', dir: 'within', inactive: true },
    { id: 'console', ref: 'graphs', dir: 'within', inactive: true },
  ],
}

export const WORKSPACES = [
  { id: 'build', label: 'Build' },
  { id: 'electronics', label: 'Electronics' },
  { id: 'test', label: 'Test' },
  { id: 'analyze', label: 'Analyze' },
  { id: 'custom', label: 'My Workspace' },
]

function addPanel(p: Placement) {
  if (!api || api.getPanel(p.id)) return
  const sizing = p.dir === 'right' || p.dir === 'left' ? { initialWidth: p.size } : { initialHeight: p.size }
  api.addPanel({
    id: p.id,
    component: p.id,
    title: title(p.id),
    tabComponent: p.id === 'viewport' ? 'noClose' : undefined,
    renderer: p.id === 'viewport' ? 'always' : undefined,
    inactive: p.inactive,
    ...(p.ref ? { position: { referencePanel: p.ref, direction: p.dir ?? 'within' } } : {}),
    ...(p.size ? sizing : {}),
  })
}

export function applyWorkspace(id: string) {
  if (!api) return
  if (id === 'custom') {
    const saved = readStorage(CUSTOM_KEY)
    if (!saved) {
      log('No saved workspace yet. Arrange panels, then use Window → Save Current Layout.', 'warn')
      return
    }
    try {
      api.fromJSON(JSON.parse(saved))
      return
    } catch {
      log('Your saved workspace could not be loaded.', 'error')
    }
  }
  api.clear()
  for (const p of LAYOUTS[id] ?? LAYOUTS.build) addPanel(p)
}

export function saveCustomWorkspace() {
  if (!api) return
  writeStorage(CUSTOM_KEY, JSON.stringify(api.toJSON()))
  log('Saved the current layout as "My Workspace".')
}

/** Bring a panel to front, or re-open it if it was closed. */
export function showPanel(id: string) {
  if (!api) return
  const existing = api.getPanel(id)
  if (existing) {
    existing.api.setActive()
    return
  }
  const anchor = ['properties', 'library', 'controls', 'results'].map((x) => api!.getPanel(x)).find(Boolean)
  addPanel(anchor ? { id, ref: anchor.id, dir: 'within' } : { id, ref: 'viewport', dir: 'right', size: 290 })
}

export function initWorkspaces(dockApi: DockviewApi) {
  api = dockApi
  const saved = readStorage(LAYOUT_KEY)
  let restored = false
  if (saved) {
    try {
      api.fromJSON(JSON.parse(saved))
      restored = !!api.getPanel('viewport')
    } catch {
      restored = false
    }
  }
  if (!restored) applyWorkspace('build')
  api.onDidLayoutChange(() => writeStorage(LAYOUT_KEY, JSON.stringify(api!.toJSON())))
}

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeStorage(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // ignore: layout memory is a convenience
  }
}
