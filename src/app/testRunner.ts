/*
  Runs a test in the app: Build → Test → Build.

  Starting a test takes a SNAPSHOT of the design and the active test setup
  and builds a Simulation from it. The design itself is never touched, so
  stopping the test returns you to exactly what you built.

  Each screen frame, advance() runs as many fixed physics steps as fit in
  the time that passed (times the slow-motion factor). If the computer
  can't keep up, the test runs slower than real time rather than less
  accurately; the Timeline shows the real-time factor.
*/
import { Simulation } from '../sim/Simulation'
import { ElectronicsSystem } from '../electronics/system'
import { hasTerminals } from '../electronics/pins'
import { AnalysisRun } from '../analysis/run'
import { useDesign } from '../editor/designStore'
import { activeTest } from '../editor/testActions'
import { log, useUi } from './store'

let sim: Simulation | null = null
let electronics: ElectronicsSystem | null = null
/** Structural analysis of the current (or last) test. Kept after Stop so Results can be read in Build mode. */
let run: AnalysisRun | null = null
let runTestName = ''
let starting = false
let lastResultsPublish = 0
const keysDown = new Set<string>()
let lastUiUpdate = 0

/** The current or most recent test's simulation (it is kept after Stop for results). */
export const currentSim = () => sim
export const currentRun = () => run
/** The electronics of the current (or last) test, if the design has any. */
export const currentElectronics = () => electronics
export const currentRunTestName = () => runTestName

const keyName = (k: string) => (k.length === 1 ? k.toLowerCase() : k)

function onKeyDown(e: KeyboardEvent) {
  const target = e.target as HTMLElement
  if (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
  keysDown.add(keyName(e.key))
  if (e.key.startsWith('Arrow')) e.preventDefault() // don't scroll panels while driving
}
function onKeyUp(e: KeyboardEvent) {
  keysDown.delete(keyName(e.key))
}
function onBlur() {
  keysDown.clear()
}

export async function startTest() {
  if (useUi.getState().mode === 'test' || starting) return
  starting = true
  try {
    const design = structuredClone(useDesign.getState().design)
    if (design.parts.length === 0) {
      log('Add some parts before running a test.', 'warn')
      return
    }
    const test = activeTest(design)
    sim?.dispose()
    sim = null
    run = null
    electronics = null
    sim = await Simulation.create(design, test)
    if (design.parts.some((p) => hasTerminals(p.kind))) {
      electronics = new ElectronicsSystem(sim, design, log)
      sim.controller = electronics
      const boards = electronics.boards.length
      if (boards) log(`${boards} board${boards > 1 ? 's' : ''} powered on. Program output appears in the Serial Monitor.`)
    }
    run = new AnalysisRun(sim, design, test)
    runTestName = test.name
    run.errors.forEach((e) => log(`Structural analysis: ${e}`, 'warn'))
    log(`Test "${test.name}" started: ${design.parts.length} parts → ${sim.bodies.length} rigid bodies, ${sim.actuators.length} moving joints, ${test.stepRate} steps/s.`)
    sim.warnings.forEach((w) => log(w, 'warn'))
    sim.notes.forEach((n) => log(n))
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    useUi.getState().set({ mode: 'test', playing: true, simTime: 0, scrubFrame: null, frameCount: sim.frames.length, realtimeFactor: 1, tool: 'select', jointFirst: null })
  } catch (err) {
    log(`Could not start the test: ${(err as Error).message}`, 'error')
    sim?.dispose()
    sim = null
  } finally {
    starting = false
  }
}

export function stopTest() {
  if (!sim || useUi.getState().mode !== 'test') return
  // Keep the simulation and its analysis for the Results panel; finish analyzing what was recorded.
  run?.processPending(300)
  keysDown.clear()
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('keyup', onKeyUp)
  window.removeEventListener('blur', onBlur)
  useUi.getState().set({ mode: 'build', playing: false, scrubFrame: null })
  log('Back to Build. The design is unchanged.')
}

export async function restartTest() {
  stopTest()
  await startTest()
}

export function togglePlay() {
  const ui = useUi.getState()
  if (ui.mode === 'build') return void startTest()
  ui.set({ playing: !ui.playing, scrubFrame: null })
}

/** Run exactly one physics frame (1/60 s) while paused. */
export function stepOnce() {
  if (!sim || useUi.getState().mode !== 'test') return
  useUi.getState().set({ playing: false, scrubFrame: null })
  applyCommands(sim)
  sim.runUntil(sim.t + 1 / 60)
  publish(sim, performance.now(), true)
}

/** Each actuator's command: its slider, overridden by its keys while held. Parts wired to a board are left to it. */
function applyCommands(s: Simulation) {
  const controls = useUi.getState().controls
  if (electronics) {
    for (const p of useDesign.getState().design.parts) {
      if (p.kind === 'button') {
        const key = String(p.params.key ?? '')
        electronics.inputs.set(p.id, (controls[p.id] ?? 0) > 0 || (key && keysDown.has(keyName(key))) ? 1 : 0)
      }
      if (p.kind === 'pot' && controls[p.id] !== undefined) electronics.inputs.set(p.id, controls[p.id])
      if (p.kind === 'servo') electronics.inputs.set(p.id, controls[p.id] ?? 0)
    }
  }
  for (const a of s.actuators) {
    if (a.kind !== 'motor' && a.kind !== 'piston') continue
    if (electronics?.drives(a.partId)) continue
    const fwd = String(a.part.params[a.kind === 'motor' ? 'keyForward' : 'keyExtend'] ?? '')
    const rev = String(a.part.params[a.kind === 'motor' ? 'keyReverse' : 'keyRetract'] ?? '')
    let cmd = controls[a.partId] ?? 0
    if (fwd && keysDown.has(keyName(fwd))) cmd = 1
    if (rev && keysDown.has(keyName(rev))) cmd = -1
    a.command = cmd
  }
}

function publish(s: Simulation, now: number, force = false) {
  if (!force && now - lastUiUpdate < 100) return
  lastUiUpdate = now
  useUi.getState().set({ simTime: s.t, frameCount: s.frames.length })
}

const MAX_STEP_TIME_MS = 12 // leave time for drawing at 60 fps

/** Called once per screen frame by the 3D view. */
export function advance(frameSeconds: number) {
  const ui = useUi.getState()
  if (!sim || ui.mode !== 'test') return
  if (!ui.playing || ui.scrubFrame !== null) {
    analyzeSome(10)
    return
  }
  const test = activeTest(useDesign.getState().design)
  const wanted = Math.min(frameSeconds, 1 / 20) * ui.simSpeed
  const target = Math.min(sim.t + wanted, test.duration)
  applyCommands(sim)
  const t0 = performance.now()
  const simStart = sim.t
  while (sim.t < target - 1e-12 && performance.now() - t0 < MAX_STEP_TIME_MS) sim.step()
  // Real-time factor: simulated seconds per real second (honest even when frames are slow or capped).
  const achieved = frameSeconds > 0 ? (sim.t - simStart) / frameSeconds : ui.simSpeed
  const now = performance.now()
  if (now - lastUiUpdate >= 100) ui.set({ realtimeFactor: achieved })
  publish(sim, now)
  if (sim.t >= test.duration - 1e-9) {
    ui.set({ playing: false })
    publish(sim, now, true)
    log(`Test finished at ${sim.t.toFixed(2)} s.`)
  }
  analyzeSome(4)
}

/** Run the structural analysis on recorded frames, within a time budget, and tell panels about new results. */
function analyzeSome(budgetMs: number) {
  if (!run || !sim) return
  const before = run.analyzedUpTo
  const eventsBefore = run.events.length
  run.processPending(budgetMs)
  for (const e of run.events.slice(eventsBefore)) {
    log(`FAILURE at t = ${e.t.toFixed(3)} s: ${e.name} (${e.mode}, ${(e.utilization * 100).toFixed(0)}% of its limit). ${e.reasons[0] ?? ''}`, 'error')
  }
  const now = performance.now()
  if (run.analyzedUpTo !== before && (now - lastResultsPublish > 250 || run.analyzedUpTo >= sim.frames.length)) {
    lastResultsPublish = now
    useUi.getState().set({ resultsVersion: useUi.getState().resultsVersion + 1 })
  }
}
