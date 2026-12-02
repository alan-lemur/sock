/*
  The list of editor tools shown in the left toolbar.
  Each tool has an icon, a single-key shortcut, and a short hint that the
  options bar shows while the tool is active. The tools don't do anything
  yet; their behavior arrives in Milestones 1-2.
*/
import {
  Anchor,
  ArrowDownToLine,
  Link,
  Magnet,
  MousePointer2,
  Move,
  Rotate3d,
  Ruler,
  SquarePlus,
  type LucideIcon,
} from 'lucide-react'

export type ToolId =
  | 'select'
  | 'move'
  | 'rotate'
  | 'snap'
  | 'free'
  | 'joint'
  | 'load'
  | 'clamp'
  | 'measure'

export interface ToolDef {
  id: ToolId
  label: string
  key: string
  icon: LucideIcon
  hint: string
}

export const TOOLS: ToolDef[] = [
  { id: 'select', label: 'Select', key: 'Q', icon: MousePointer2, hint: 'Click a part to select it. Shift-click to add to the selection.' },
  { id: 'move', label: 'Move', key: 'W', icon: Move, hint: 'Drag the arrows to move the selection.' },
  { id: 'rotate', label: 'Rotate', key: 'E', icon: Rotate3d, hint: 'Drag the rings to rotate the selection.' },
  { id: 'snap', label: 'Snap Place', key: 'B', icon: Magnet, hint: 'Click a face of a part to attach the chosen part to it.' },
  { id: 'free', label: 'Free Place', key: 'N', icon: SquarePlus, hint: 'Click anywhere to place the chosen part.' },
  { id: 'joint', label: 'Joint', key: 'J', icon: Link, hint: 'Pick two parts to connect them with a joint.' },
  { id: 'load', label: 'Load / Force', key: 'L', icon: ArrowDownToLine, hint: 'Click a face to add a 100 N force pushing into it. Edit it in Test Setup.' },
  { id: 'clamp', label: 'Clamp', key: 'C', icon: Anchor, hint: 'Click a part to bolt it to the world, like a test bench vise. Click again to release.' },
  { id: 'measure', label: 'Measure', key: 'M', icon: Ruler, hint: 'Click two points on parts or the floor to measure between them. Esc clears.' },
]

export const toolById = (id: ToolId) => TOOLS.find((t) => t.id === id)!
