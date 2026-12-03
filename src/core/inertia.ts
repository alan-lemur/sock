/*
  Rotational inertia ("how hard it is to spin") for each part, needed by
  the physics engine.

  Returns principal moments of inertia [Ixx, Iyy, Izz] in kg·m² about the
  part's center of mass, along the part's own axes. All SOCK parts are
  symmetric about their local axes, so these axes are the principal axes.

  Formulas are the standard textbook ones (e.g. Beer & Johnston, Appendix B):
    box a×b×c:        Ixx = m(b² + c²)/12, ...
    solid cylinder:   I_axis = m r²/2,  I_across = m(3r² + h²)/12
    tube:             I_axis = m(ro² + ri²)/2,  I_across = m(3(ro² + ri²) + h²)/12
    beam (prism):     I_length = ρL(Iw + Ih),  I_across = ρL·I_section + mL²/12
*/
import type { Vec3 } from './math'
import type { Part } from './design'
import { partMassProps } from './massProps'
import { getPartDef, sectionArea, type Params } from './parts'
import { sectionProperties } from './sections'

const n = (p: Params, key: string) => Number(p[key])

export const boxInertia = (m: number, sx: number, sy: number, sz: number): Vec3 => [
  (m * (sy * sy + sz * sz)) / 12,
  (m * (sx * sx + sz * sz)) / 12,
  (m * (sx * sx + sy * sy)) / 12,
]

/** Cylinder or tube with its axis along Y. ri = 0 for solid. */
export function cylinderInertia(m: number, ro: number, h: number, ri = 0): Vec3 {
  const r2 = ro * ro + ri * ri
  const across = (m * (3 * r2 + h * h)) / 12
  return [across, (m * r2) / 2, across]
}

export interface PartInertia {
  mass: number
  /** Center of mass in the part's local frame. */
  comLocal: Vec3
  /** Principal moments about the center of mass, along local X, Y, Z. */
  inertia: Vec3
}

export function partInertia(part: Part): PartInertia {
  const def = getPartDef(part.kind)
  const p = part.params
  const mass = partMassProps(part).mass
  const h = def.height(p)
  const comLocal: Vec3 = [0, h / 2, 0]
  let inertia: Vec3
  switch (part.kind) {
    case 'beam': {
      const L = n(p, 'length')
      const A = sectionArea(p)
      const { Iw, Ih } = sectionProperties(p)
      const rhoL = A > 0 ? mass / A : 0 // mass per unit area of section × length
      inertia = [rhoL * Ih + (mass * L * L) / 12, rhoL * (Iw + Ih), rhoL * Iw + (mass * L * L) / 12]
      break
    }
    case 'plate':
      inertia = boxInertia(mass, n(p, 'length'), n(p, 'thickness'), n(p, 'width'))
      break
    case 'block':
      inertia = boxInertia(mass, n(p, 'length'), n(p, 'height'), n(p, 'width'))
      break
    case 'wheel':
      inertia = cylinderInertia(mass, n(p, 'diameter') / 2, n(p, 'width'))
      break
    case 'gear':
      inertia = cylinderInertia(mass, (n(p, 'module') * n(p, 'teeth')) / 2, n(p, 'faceWidth'), n(p, 'bore') / 2)
      break
    case 'motor':
      inertia = cylinderInertia(mass, n(p, 'bodyDiameter') / 2, h)
      break
    case 'piston':
      inertia = cylinderInertia(mass, n(p, 'boreDiameter') / 2, h)
      break
    case 'spring':
      inertia = cylinderInertia(mass, n(p, 'coilDiameter') / 2, h, n(p, 'coilDiameter') / 2 - n(p, 'wireDiameter'))
      break
    case 'hinge':
      inertia = boxInertia(mass, n(p, 'size'), h, n(p, 'size'))
      break
    default: {
      // Electronics: a solid box of the part's outline (modules are small; this is close enough).
      const [sx, sy, sz] = def.box ? def.box(p) : [h, h, h]
      inertia = boxInertia(mass, sx, sy, sz)
    }
  }
  return { mass, comLocal, inertia }
}
