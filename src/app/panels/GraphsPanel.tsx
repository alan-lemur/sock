/*
  Graphs: plot any recorded quantity against time (uPlot charts).
  Pick a signal; for part signals, select the part first (click it, or in Layers).
  The vertical line follows the timeline; click the graph to jump there.
*/
import { useEffect, useMemo, useRef, useState } from 'react'
import uPlot from 'uplot'
import 'uplot/dist/uPlot.min.css'
import { MOTION_STRIDE } from '../../sim/Simulation'
import { useDesign } from '../../editor/designStore'
import { currentElectronics, currentRun, currentSim } from '../testRunner'
import { useUi } from '../store'

interface Signal {
  id: string
  label: string
  unit: string
  get: () => { t: number[]; y: (number | null)[] }
}

function useSignals(): Signal[] {
  useUi((s) => s.resultsVersion)
  const selection = useDesign((s) => s.selection)
  const parts = useDesign((s) => s.design.parts)
  const sim = currentSim()
  const run = currentRun()
  return useMemo(() => {
    if (!sim) return []
    const frames = sim.frames
    const times = () => frames.map((f) => f.t)
    const list: Signal[] = []
    if (run) {
      list.push({
        id: 'max-util', label: 'Highest utilization (all beams)', unit: '%',
        get: () => ({ t: times(), y: frames.map((_, i) => (run.results[i] ? run.results[i]!.maxUtilization * 100 : null)) }),
      })
    }
    const partId = selection[selection.length - 1]
    const part = parts.find((p) => p.id === partId)
    if (part) {
      const pi = sim.pieceIndex(part.id)
      const pc = pi !== undefined ? sim.pieces[pi] : undefined
      if (pc) {
        const b = pc.body
        list.push({ id: 'height', label: `${part.name}: height (Y)`, unit: 'mm', get: () => ({ t: times(), y: frames.map((f) => f.poses[b * 7 + 1] * 1000) }) })
        list.push({
          id: 'speed', label: `${part.name}: speed`, unit: 'm/s',
          get: () => ({
            t: times(),
            y: frames.map((f, i) => {
              if (i === 0) return 0
              const p = frames[i - 1]
              const dt = f.t - p.t || 1
              return Math.hypot(f.poses[b * 7] - p.poses[b * 7], f.poses[b * 7 + 1] - p.poses[b * 7 + 1], f.poses[b * 7 + 2] - p.poses[b * 7 + 2]) / dt
            }),
          }),
        })
        list.push({
          id: 'accel', label: `${part.name}: acceleration`, unit: 'm/s²',
          get: () => ({ t: times(), y: frames.map((f) => (f.forces ? Math.hypot(f.forces.motion[b * MOTION_STRIDE + 3], f.forces.motion[b * MOTION_STRIDE + 4], f.forces.motion[b * MOTION_STRIDE + 5]) : null)) }),
        })
      }
      if (run && part.kind === 'beam') {
        list.push({ id: 'util', label: `${part.name}: utilization`, unit: '%', get: () => ({ t: times(), y: frames.map((_, i) => { const ps = run.results[i]?.parts.get(part.id); return ps ? ps.utilization * 100 : null }) }) })
        list.push({ id: 'vm', label: `${part.name}: peak stress (von Mises)`, unit: 'MPa', get: () => ({ t: times(), y: frames.map((_, i) => { const ps = run.results[i]?.parts.get(part.id); return ps ? ps.vonMises / 1e6 : null }) }) })
        list.push({ id: 'axial', label: `${part.name}: axial force (tension +)`, unit: 'N', get: () => ({ t: times(), y: frames.map((_, i) => run.results[i]?.parts.get(part.id)?.axial ?? null) }) })
      }
    }
    currentElectronics()?.channels.forEach((c, ci) => {
      list.push({ id: `elec-${ci}`, label: c.label, unit: c.unit, get: () => ({ t: times(), y: frames.map((f) => (f.extra ? f.extra[ci] : null)) }) })
    })
    sim.actuators.forEach((a, ai) => {
      const motor = a.kind === 'motor' || a.kind === 'hinge' || a.kind === 'servo'
      list.push({
        id: `act-pos-${ai}`, label: `${a.name}: ${motor ? 'angle' : 'extension'}`, unit: motor ? '°' : 'mm',
        get: () => ({ t: times(), y: frames.map((f) => f.actuators[ai * 3] * (motor ? 180 / Math.PI : 1000)) }),
      })
      list.push({
        id: `act-spd-${ai}`, label: `${a.name}: ${motor ? 'speed' : 'speed'}`, unit: motor ? 'rpm' : 'mm/s',
        get: () => ({ t: times(), y: frames.map((f) => f.actuators[ai * 3 + 1] * (motor ? 60 / (2 * Math.PI) : 1000)) }),
      })
      if (a.kind !== 'hinge')
        list.push({
          id: `act-eff-${ai}`, label: `${a.name}: ${motor ? 'torque' : 'force'}`, unit: motor ? 'N·m' : 'N',
          get: () => ({ t: times(), y: frames.map((f) => f.actuators[ai * 3 + 2]) }),
        })
    })
    if (run)
      sim.joints.forEach((j, ji) => {
        list.push({ id: `joint-${ji}`, label: `${j.name}: reaction force`, unit: 'N', get: () => ({ t: times(), y: frames.map((_, i) => run.results[i]?.joints[ji]?.force ?? null) }) })
      })
    return list
  }, [sim, run, selection, parts]) // eslint-disable-line react-hooks/exhaustive-deps
}

function cssVar(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888'
}

export function GraphsPanel() {
  const signals = useSignals()
  const version = useUi((s) => s.resultsVersion)
  const simTime = useUi((s) => s.simTime)
  const scrubFrame = useUi((s) => s.scrubFrame)
  const theme = useUi((s) => s.theme)
  const [chosen, setChosen] = useState('max-util')
  const box = useRef<HTMLDivElement>(null)
  const plot = useRef<uPlot | null>(null)
  const cursorT = useRef(0)

  const signal = signals.find((s) => s.id === chosen) ?? signals[0]
  const sim = currentSim()
  const cursorTime = scrubFrame !== null && sim ? (sim.frames[scrubFrame]?.t ?? 0) : simTime
  useEffect(() => {
    cursorT.current = cursorTime
    plot.current?.redraw(false)
  }, [cursorTime])

  // (Re)create the chart when the signal or theme changes.
  useEffect(() => {
    const el = box.current
    if (!el || !signal) return
    const { t, y } = signal.get()
    const text = cssVar('--text-dim')
    const grid = cssVar('--border-soft')
    const accent = cssVar('--accent')
    const u = new uPlot(
      {
        width: Math.max(el.clientWidth, 200),
        height: Math.max(el.clientHeight - 4, 100),
        scales: { x: { time: false } },
        legend: { show: false },
        cursor: { drag: { x: false, y: false } },
        axes: [
          { stroke: text, grid: { stroke: grid, width: 1 }, ticks: { stroke: grid }, label: 'time (s)', labelSize: 14, font: '10px Inter, system-ui', labelFont: '10px Inter, system-ui' },
          { stroke: text, grid: { stroke: grid, width: 1 }, ticks: { stroke: grid }, label: signal.unit, labelSize: 14, font: '10px Inter, system-ui', labelFont: '10px Inter, system-ui', size: 54 },
        ],
        series: [{}, { label: signal.label, stroke: accent, width: 1.5, spanGaps: false }],
        hooks: {
          draw: [
            (self) => {
              const x = self.valToPos(cursorT.current, 'x', true)
              const ctx = self.ctx
              ctx.save()
              ctx.strokeStyle = text
              ctx.setLineDash([4, 3])
              ctx.beginPath()
              ctx.moveTo(x, self.bbox.top)
              ctx.lineTo(x, self.bbox.top + self.bbox.height)
              ctx.stroke()
              ctx.restore()
            },
          ],
        },
      },
      [t, y as number[]],
      el,
    )
    plot.current = u
    // Click to jump the timeline to that time.
    const onClick = (e: MouseEvent) => {
      const s = currentSim()
      if (!s || useUi.getState().mode !== 'test') return
      const rect = u.over.getBoundingClientRect()
      const time = u.posToVal(e.clientX - rect.left, 'x')
      const frame = Math.max(0, Math.min(s.frames.length - 1, Math.round(time * 60)))
      useUi.getState().set({ scrubFrame: frame, playing: false })
    }
    u.over.addEventListener('click', onClick)
    const ro = new ResizeObserver(() => u.setSize({ width: Math.max(el.clientWidth, 200), height: Math.max(el.clientHeight - 4, 100) }))
    ro.observe(el)
    return () => {
      ro.disconnect()
      u.destroy()
      plot.current = null
    }
  }, [signal?.id, signal?.label, theme]) // eslint-disable-line react-hooks/exhaustive-deps

  // New data as the test runs.
  useEffect(() => {
    if (!plot.current || !signal) return
    const { t, y } = signal.get()
    plot.current.setData([t, y as number[]])
  }, [version, simTime, signal])

  if (!signal) {
    return (
      <div className="panel">
        <p className="placeholder">Run a test to plot results over time.</p>
      </div>
    )
  }
  return (
    <div className="panel graph-panel">
      <div className="graph-bar">
        <select className="select" value={signal.id} onChange={(e) => setChosen(e.target.value)}>
          {signals.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label} ({s.unit})
            </option>
          ))}
        </select>
        <span className="dim">Select a part to plot its values. Click the graph to jump there.</span>
      </div>
      <div className="graph-box" ref={box} />
    </div>
  )
}
