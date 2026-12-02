/* One line icon per part kind (Lucide set). */
import { ArrowUpFromLine, Box, CircleDot, Cog, DoorOpen, RectangleVertical, Square, Waves, Zap, type LucideIcon } from 'lucide-react'
import type { PartKind } from '../../core/parts'

export const PART_ICONS: Record<PartKind, LucideIcon> = {
  beam: RectangleVertical,
  plate: Square,
  block: Box,
  motor: Zap,
  wheel: CircleDot,
  gear: Cog,
  hinge: DoorOpen,
  piston: ArrowUpFromLine,
  spring: Waves,
}
