/*
  Editing test setups (clamps, loads, drop weights, environment).
  These change the design FILE (tests are saved with it) and are undoable,
  but they never change the parts themselves.
*/
import type { Draft } from 'immer'
import type { Design } from '../core/design'
import { newId } from '../core/ids'
import type { Vec3 } from '../core/math'
import { newTestCase, type DropWeight, type Load, type TestCase } from '../core/testSetup'
import { useUi } from '../app/store'
import { useDesign } from './designStore'

export function activeTest(design: Design): TestCase {
  const id = useUi.getState().activeTestId
  return design.tests.find((t) => t.id === id) ?? design.tests[0]
}

/** Change the active test setup (one undo step). */
export function editTest(label: string, recipe: (t: Draft<TestCase>) => void, mergeKey?: string) {
  const id = activeTest(useDesign.getState().design).id
  useDesign.getState().edit(label, (d) => {
    const t = d.tests.find((x) => x.id === id)
    if (t) recipe(t)
  }, { mergeKey })
}

export function toggleClamp(partId: string): boolean {
  const clamped = activeTest(useDesign.getState().design).clamps.includes(partId)
  editTest(clamped ? 'Remove clamp' : 'Add clamp', (t) => {
    t.clamps = clamped ? t.clamps.filter((id) => id !== partId) : [...t.clamps, partId]
  })
  return !clamped
}

export function addLoad(partId: string, point: Vec3, vector: Vec3): string {
  const load: Load = { id: newId(), partId, point, kind: 'force', vector, space: 'local', profile: 'constant', start: 0, rampTime: 1 }
  editTest('Add load', (t) => {
    t.loads.push(load)
  })
  useUi.getState().set({ selectedLoadId: load.id })
  return load.id
}

export function updateLoad(id: string, patch: Partial<Load>, mergeKey?: string) {
  editTest('Change load', (t) => {
    const l = t.loads.find((x) => x.id === id)
    if (l) Object.assign(l, patch)
  }, mergeKey)
}

export function removeLoad(id: string) {
  editTest('Delete load', (t) => {
    t.loads = t.loads.filter((l) => l.id !== id)
  })
}

export function addWeight(target: Vec3) {
  const w: DropWeight = { id: newId(), mass: 5, target, height: 0.5 }
  editTest('Add drop weight', (t) => {
    t.weights.push(w)
  })
}

export function updateWeight(id: string, patch: Partial<DropWeight>, mergeKey?: string) {
  editTest('Change drop weight', (t) => {
    const w = t.weights.find((x) => x.id === id)
    if (w) Object.assign(w, patch)
  }, mergeKey)
}

export function removeWeight(id: string) {
  editTest('Delete drop weight', (t) => {
    t.weights = t.weights.filter((w) => w.id !== id)
  })
}

export function addTest() {
  const design = useDesign.getState().design
  const test = newTestCase(`Test ${design.tests.length + 1}`)
  useDesign.getState().edit('Add test', (d) => {
    d.tests.push(test)
  })
  useUi.getState().set({ activeTestId: test.id })
}

export function deleteActiveTest() {
  const design = useDesign.getState().design
  if (design.tests.length <= 1) return
  const id = activeTest(design).id
  useDesign.getState().edit('Delete test', (d) => {
    d.tests = d.tests.filter((t) => t.id !== id)
  })
  useUi.getState().set({ activeTestId: null })
}
