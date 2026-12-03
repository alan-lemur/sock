/*
  The dockable panel area (viewport + all panels), using dockview.
  Drag a tab to move a panel: drop it on an edge to split, or on a tab
  strip to stack it. The viewport tab can't be closed.
*/
import { DockviewDefaultTab, DockviewReact, themeDark, type IDockviewPanelHeaderProps, type IDockviewPanelProps } from 'dockview-react'
import 'dockview-react/dist/styles/dockview.css'
import type { FunctionComponent } from 'react'
import { Viewport } from '../viewport/Viewport'
import { LayersPanel } from './panels/LayersPanel'
import { LibraryPanel } from './panels/LibraryPanel'
import { MaterialsPanel } from './panels/MaterialsPanel'
import { PropertiesPanel } from './panels/PropertiesPanel'
import { ConsolePanel } from './panels/SmallPanels'
import { CodePanel } from './panels/CodePanel'
import { SerialPanel } from './panels/SerialPanel'
import { WiringPanel } from './panels/WiringPanel'
import { ResultsPanel } from './panels/ResultsPanel'
import { GraphsPanel } from './panels/GraphsPanel'
import { ControlsPanel } from './panels/ControlsPanel'
import { TestSetupPanel } from './panels/TestSetupPanel'
import { TimelinePanel } from './panels/TimelinePanel'
import { initWorkspaces } from './workspaces'

function ViewportPanel() {
  return (
    <div className="viewport-area">
      <Viewport />
    </div>
  )
}

const components: Record<string, FunctionComponent<IDockviewPanelProps>> = {
  viewport: ViewportPanel,
  properties: PropertiesPanel,
  layers: LayersPanel,
  library: LibraryPanel,
  materials: MaterialsPanel,
  results: ResultsPanel,
  wiring: WiringPanel,
  code: CodePanel,
  serial: SerialPanel,
  console: ConsolePanel,
  timeline: TimelinePanel,
  graphs: GraphsPanel,
  testSetup: TestSetupPanel,
  controls: ControlsPanel,
}

const tabComponents = {
  noClose: (props: IDockviewPanelHeaderProps) => <DockviewDefaultTab {...props} hideClose />,
}

export function Dock() {
  return (
    <div className="dock-area sock-dock">
      <DockviewReact
        components={components}
        tabComponents={tabComponents}
        theme={themeDark}
        onReady={(e) => initWorkspaces(e.api)}
      />
    </div>
  )
}
