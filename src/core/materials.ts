/*
  Material library. All values are SI (kg/m³, Pa, USD per kg).

  These are TYPICAL handbook values, good for design estimates. Real stock
  varies by supplier, grade, temperature and (for wood and 3D prints) by
  direction. Each material says how much its numbers can be trusted in
  `notes`, and the app shows those notes next to results.

  `yieldStrength` is the stress where the material stops springing back
  (metals, plastics), or the governing failure stress for materials that
  don't yield (wood, concrete). Where tension and compression differ a lot,
  both are given.
*/

export interface Material {
  id: string
  name: string
  density: number // kg/m³
  youngsModulus: number // Pa (E, stiffness)
  poissonRatio: number
  yieldStrength: number // Pa
  tensileStrength?: number // Pa, when different from yield and it matters
  compressiveStrength?: number // Pa
  costPerKg: number // USD/kg, rough raw-stock price
  color: string // display color in the 3D view
  /** How much to trust these numbers, shown in the UI. */
  confidence: 'reliable' | 'variable' | 'rough'
  notes: string
  source: string
}

export const MATERIALS: Material[] = [
  {
    id: 'steel-a36',
    name: 'Steel (structural, A36)',
    density: 7850,
    youngsModulus: 200e9,
    poissonRatio: 0.26,
    yieldStrength: 250e6,
    tensileStrength: 400e6,
    costPerKg: 1.2,
    color: '#8d949b',
    confidence: 'reliable',
    notes: 'Minimum specified yield. Real A36 is often 10–30% stronger, so results lean safe.',
    source: 'ASTM A36/A36M; AISC Steel Construction Manual',
  },
  {
    id: 'al-6061-t6',
    name: 'Aluminum 6061-T6',
    density: 2700,
    youngsModulus: 68.9e9,
    poissonRatio: 0.33,
    yieldStrength: 276e6,
    tensileStrength: 310e6,
    costPerKg: 4.5,
    color: '#c3c8cd',
    confidence: 'reliable',
    notes: 'Welding near a joint can cut local strength by about half (heat-affected zone).',
    source: 'ASM Aerospace Specification Metals; Aluminum Design Manual',
  },
  {
    id: 'pine',
    name: 'Wood (pine, along grain)',
    density: 420,
    youngsModulus: 8.5e9,
    poissonRatio: 0.35,
    yieldStrength: 33e6,
    compressiveStrength: 33e6,
    costPerKg: 1.3,
    color: '#c9a46c',
    confidence: 'variable',
    notes: 'Eastern white pine, clear, 12% moisture. Across the grain it is ~10× weaker. Knots and moisture vary a lot.',
    source: 'USDA Wood Handbook (FPL-GTR-282), Table 5-3a',
  },
  {
    id: 'pla',
    name: 'PLA (3D printed)',
    density: 1240,
    youngsModulus: 3.5e9,
    poissonRatio: 0.36,
    yieldStrength: 50e6,
    costPerKg: 20,
    color: '#5b8fc7',
    confidence: 'rough',
    notes: 'Filament value. Printed parts are weaker (often 30–60% between layers) and depend on infill and layer direction.',
    source: 'Typical filament datasheets (e.g. Prusament, Ultimaker)',
  },
  {
    id: 'abs',
    name: 'ABS (3D printed / molded)',
    density: 1040,
    youngsModulus: 2.2e9,
    poissonRatio: 0.35,
    yieldStrength: 40e6,
    costPerKg: 20,
    color: '#3f4246',
    confidence: 'rough',
    notes: 'Molded value. Printed ABS is weaker between layers and depends on infill.',
    source: 'Typical datasheets (e.g. MatWeb generic ABS)',
  },
  {
    id: 'concrete',
    name: 'Concrete (normal, 30 MPa)',
    density: 2400,
    youngsModulus: 25.7e9,
    poissonRatio: 0.2,
    yieldStrength: 30e6,
    compressiveStrength: 30e6,
    tensileStrength: 3e6,
    costPerKg: 0.06,
    color: '#a6a39b',
    confidence: 'variable',
    notes: 'Strong in compression, about 10× weaker in tension. Unreinforced concrete should not carry tension.',
    source: "ACI 318 (E = 4700√f'c MPa); typical C30 mix",
  },
]

const byId = new Map(MATERIALS.map((m) => [m.id, m]))

export function getMaterial(id: string): Material {
  const m = byId.get(id)
  if (!m) throw new Error(`Unknown material "${id}"`)
  return m
}

export const isMaterialId = (id: string) => byId.has(id)
export const DEFAULT_MATERIAL = 'steel-a36'
