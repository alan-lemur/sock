/*
  Mass properties: volume, mass, cost and center of mass, per part and for
  the whole design.

  Each part's center of mass is taken at the middle of its height along its
  local +Y axis. That is exact for symmetric parts (beams, plates, blocks,
  wheels, gears) and an estimate for assemblies like motors and pistons.
*/
import type { Design, Part } from './design'
import { add, rotate, scale, type Vec3 } from './math'
import { getMaterial } from './materials'
import { getPartDef } from './parts'

export interface PartMassProps {
  volume: number // m³ (0 for datasheet-mass parts)
  mass: number // kg
  cost: number | null // USD, null when unknown (datasheet parts)
  com: Vec3 // world center of mass, m
}

export function partMassProps(part: Part): PartMassProps {
  const def = getPartDef(part.kind)
  const localCom: Vec3 = [0, def.height(part.params) / 2, 0]
  const com = add(part.position, rotate(part.rotation, localCom))
  if (def.massMode === 'spec' || !part.materialId) {
    return { volume: 0, mass: Number(part.params.mass) || 0, cost: null, com }
  }
  const material = getMaterial(part.materialId)
  const volume = Math.max(def.volume(part.params), 0)
  const mass = volume * material.density
  return { volume, mass, cost: mass * material.costPerKg, com }
}

export interface DesignMassProps {
  mass: number
  /** Material cost of parts with a known material; datasheet parts are excluded. */
  cost: number
  com: Vec3 | null
  partCount: number
}

export function designMassProps(parts: Part[] | Design): DesignMassProps {
  const list = Array.isArray(parts) ? parts : parts.parts
  let mass = 0
  let cost = 0
  let moment: Vec3 = [0, 0, 0]
  for (const part of list) {
    const mp = partMassProps(part)
    mass += mp.mass
    cost += mp.cost ?? 0
    moment = add(moment, scale(mp.com, mp.mass))
  }
  return { mass, cost, com: mass > 0 ? scale(moment, 1 / mass) : null, partCount: list.length }
}
