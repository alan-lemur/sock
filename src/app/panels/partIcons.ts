/* One line icon per part kind (Lucide set). */
import {
  ArrowUpFromLine, BatteryMedium, Box, CircleDot, CircuitBoard, Cog, Compass, Cpu, Disc3, DoorOpen, Gauge, Lightbulb,
  Microchip, Radar, RectangleVertical, Square, SquareDot, ToggleRight, Waves, Zap, type LucideIcon,
} from 'lucide-react'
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
  arduinoUno: Cpu,
  arduinoNano: Microchip,
  driver: CircuitBoard,
  battery: BatteryMedium,
  servo: Disc3,
  led: Lightbulb,
  button: SquareDot,
  pot: Gauge,
  limitSwitch: ToggleRight,
  ultrasonic: Radar,
  imu: Compass,
}
