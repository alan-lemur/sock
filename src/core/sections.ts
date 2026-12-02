/*
  Beam cross-section properties for the structural solver.

  The section's OUTLINE (with corner and fillet radii drawn as many short
  straight segments) is integrated exactly with the polygon formulas below,
  so area and bending stiffness match steel handbook tables. The same
  outline is used to draw the beam in 3D.

  Section coordinates: s = along the section WIDTH (part X),
                       t = along the section HEIGHT (part −Z).
  Ih = ∫t² dA  (resists bending in the height direction: the strong axis of an I-beam)
  Iw = ∫s² dA  (resists bending in the width direction)
  J  = torsion constant (closed-form formulas, see sectionTorsion)

  Polygon integrals (vertices counter-clockwise, cross_i = s_i·t_{i+1} − s_{i+1}·t_i):
    A  = ½ Σ cross_i
    Ih = 1/12 Σ cross_i (t_i² + t_i t_{i+1} + t_{i+1}²)
    Iw = 1/12 Σ cross_i (s_i² + s_i s_{i+1} + s_{i+1}²)
*/
import type { Params, SectionType } from './parts'

type Pt = [number, number]
export interface Outline {
  outer: Pt[]
  holes: Pt[][]
}

const n = (p: Params, key: string) => Number(p[key])
const ARC_SEGMENTS = 16 // per quarter circle

function arc(cx: number, cy: number, r: number, from: number, to: number): Pt[] {
  const pts: Pt[] = []
  const steps = Math.max(1, Math.ceil((Math.abs(to - from) / (Math.PI / 2)) * ARC_SEGMENTS))
  for (let i = 0; i <= steps; i++) {
    const a = from + ((to - from) * i) / steps
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)])
  }
  return pts
}

function roundedRect(w: number, h: number, r: number): Pt[] {
  r = Math.max(0, Math.min(r, w / 2, h / 2))
  const x = w / 2, y = h / 2
  if (r === 0) return [[-x, -y], [x, -y], [x, y], [-x, y]]
  return [
    ...arc(x - r, -y + r, r, -Math.PI / 2, 0),
    ...arc(x - r, y - r, r, 0, Math.PI / 2),
    ...arc(-x + r, y - r, r, Math.PI / 2, Math.PI),
    ...arc(-x + r, -y + r, r, Math.PI, 1.5 * Math.PI),
  ]
}

const circle = (r: number): Pt[] => arc(0, 0, r, 0, 2 * Math.PI).slice(0, -1)

function iBeam(b: number, h: number, tf: number, tw: number, r: number): Pt[] {
  const H = h / 2, B = b / 2, W = tw / 2
  r = Math.max(0, Math.min(r, B - W, H - tf))
  const pts: Pt[] = [[-B, -H], [B, -H], [B, -H + tf]]
  if (r > 0) pts.push(...arc(W + r, -H + tf + r, r, -Math.PI / 2, -Math.PI))
  else pts.push([W, -H + tf])
  if (r > 0) pts.push(...arc(W + r, H - tf - r, r, Math.PI, Math.PI / 2))
  else pts.push([W, H - tf])
  pts.push([B, H - tf], [B, H], [-B, H], [-B, H - tf])
  if (r > 0) pts.push(...arc(-W - r, H - tf - r, r, Math.PI / 2, 0))
  else pts.push([-W, H - tf])
  if (r > 0) pts.push(...arc(-W - r, -H + tf + r, r, 0, -Math.PI / 2))
  else pts.push([-W, -H + tf])
  pts.push([-B, -H + tf])
  return pts
}

export function sectionOutline(p: Params): Outline {
  const b = n(p, 'width'), h = n(p, 'height'), t = n(p, 'wall'), D = n(p, 'diameter')
  switch (p.section as SectionType) {
    case 'rect-tube': {
      const ro = n(p, 'cornerRadius')
      return { outer: roundedRect(b, h, ro), holes: [roundedRect(b - 2 * t, h - 2 * t, Math.max(ro - t, 0))] }
    }
    case 'round-tube':
      return { outer: circle(D / 2), holes: [circle(D / 2 - t)] }
    case 'i-beam':
      return { outer: iBeam(b, h, n(p, 'flangeThickness'), n(p, 'webThickness'), n(p, 'rootRadius')), holes: [] }
    case 'solid-round':
      return { outer: circle(D / 2), holes: [] }
    default:
      return { outer: roundedRect(b, h, 0), holes: [] }
  }
}

function polygonIntegrals(pts: Pt[]) {
  let A = 0, Ih = 0, Iw = 0
  for (let i = 0; i < pts.length; i++) {
    const [s0, t0] = pts[i]
    const [s1, t1] = pts[(i + 1) % pts.length]
    const c = s0 * t1 - s1 * t0
    A += c / 2
    Ih += (c * (t0 * t0 + t0 * t1 + t1 * t1)) / 12
    Iw += (c * (s0 * s0 + s0 * s1 + s1 * s1)) / 12
  }
  // Make orientation-independent.
  const sign = Math.sign(A) || 1
  return { A: A * sign, Ih: Ih * sign, Iw: Iw * sign }
}

export interface SectionProps {
  A: number // m²
  Ih: number // m⁴, strong axis for I-beams
  Iw: number // m⁴
  J: number // m⁴, torsion constant
  /** Distance from the center to the outermost fiber, in height and width directions. */
  ch: number
  cw: number
  round: boolean
  /** Max shear stress = k·V/A for shear along the height (kh) and width (kw). */
  kh: number
  kw: number
  /** Max torsional shear stress = T · torsionFactor. */
  torsionFactor: number
}

/** Torsion constant J and peak torsional shear per unit torque (closed-form formulas). */
function sectionTorsion(p: Params, A: number): { J: number; torsionFactor: number } {
  const b = n(p, 'width'), h = n(p, 'height'), t = n(p, 'wall'), D = n(p, 'diameter')
  switch (p.section as SectionType) {
    case 'round-tube': {
      const J = (Math.PI * (D ** 4 - (D - 2 * t) ** 4)) / 32
      return { J, torsionFactor: D / 2 / J }
    }
    case 'solid-round': {
      const J = (Math.PI * D ** 4) / 32
      return { J, torsionFactor: D / 2 / J }
    }
    case 'rect-tube': {
      // Bredt's thin-walled closed-section formula on the wall's midline.
      const rm = Math.max(n(p, 'cornerRadius') - t / 2, 0)
      const Am = (b - t) * (h - t) - (4 - Math.PI) * rm * rm
      const pm = 2 * (b - t) + 2 * (h - t) - (8 - 2 * Math.PI) * rm
      return { J: (4 * Am * Am * t) / pm, torsionFactor: 1 / (2 * Am * t) }
    }
    case 'i-beam': {
      // Roark's Formulas for Stress and Strain, Table 10.7 (I-section with fillets).
      const tf = n(p, 'flangeThickness'), tw = n(p, 'webThickness'), r = n(p, 'rootRadius')
      const K1 = b * tf ** 3 * (1 / 3 - 0.21 * (tf / b) * (1 - tf ** 4 / (12 * b ** 4)))
      const K2 = ((h - 2 * tf) * tw ** 3) / 3
      const alpha = (tw / tf) * (0.15 + (0.1 * r) / tf)
      const Dfil = ((tf + r) ** 2 + tw * (r + tw / 4)) / (2 * r + tf)
      const J = 2 * K1 + K2 + 2 * alpha * Dfil ** 4
      return { J, torsionFactor: Math.max(tf, tw) / J }
    }
    default: {
      // Solid rectangle (Roark Table 10.7, case 4), a ≥ b are half-sizes.
      const a = Math.max(b, h) / 2, c = Math.min(b, h) / 2
      const J = a * c ** 3 * (16 / 3 - 3.36 * (c / a) * (1 - c ** 4 / (12 * a ** 4)))
      const r = c / a
      const tau = ((3 / (8 * a * c * c)) * (1 + 0.6095 * r + 0.8865 * r * r - 1.8023 * r ** 3 + 0.91 * r ** 4))
      return { J, torsionFactor: tau }
    }
  }
  void A
}

export function sectionProperties(p: Params): SectionProps {
  const { outer, holes } = sectionOutline(p)
  const o = polygonIntegrals(outer)
  let { A, Ih, Iw } = o
  for (const hole of holes) {
    const hp = polygonIntegrals(hole)
    A -= hp.A
    Ih -= hp.Ih
    Iw -= hp.Iw
  }
  const b = n(p, 'width'), h = n(p, 'height'), t = n(p, 'wall'), D = n(p, 'diameter')
  const section = p.section as SectionType
  const round = section === 'round-tube' || section === 'solid-round'
  if (round) {
    // Circles: use the exact formulas (a polygon would be ~0.3% low).
    const d = section === 'round-tube' ? D - 2 * t : 0
    A = (Math.PI / 4) * (D * D - d * d)
    Ih = Iw = (Math.PI / 64) * (D ** 4 - d ** 4)
  }
  const { J, torsionFactor } = sectionTorsion(p, A)
  let kh = 1.5, kw = 1.5
  if (section === 'solid-round') kh = kw = 4 / 3
  if (section === 'round-tube') kh = kw = 2
  if (section === 'rect-tube') {
    kh = A / (2 * t * (h - 2 * t))
    kw = A / (2 * t * (b - 2 * t))
  }
  if (section === 'i-beam') {
    const tf = n(p, 'flangeThickness'), tw = n(p, 'webThickness')
    kh = A / (tw * (h - 2 * tf))
    kw = (1.5 * A) / (2 * tf * b)
  }
  return {
    A, Ih, Iw, J,
    ch: round ? D / 2 : h / 2,
    cw: round ? D / 2 : b / 2,
    round, kh, kw, torsionFactor,
  }
}
