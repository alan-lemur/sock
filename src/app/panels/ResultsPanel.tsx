/*
  Results: the structural verdict of the last test.
    - lowest safety factor and where
    - failure events (click one to jump there in the timeline)
    - every beam's peak utilization, safety factor and governing check
    - forces through connections and joints, and actuators vs. their ratings
    - export the safety factor report (HTML, or PDF via print)
*/
import { FileDown, Printer } from 'lucide-react'
import { formatQuantity } from '../../core/units'
import { useDesign } from '../../editor/designStore'
import { FRAME_SOLVER_INFO } from '../../solver/types'
import { downloadReport, printReport } from '../../analysis/report'
import { currentRun, currentRunTestName, currentSim } from '../testRunner'
import { log, useUi } from '../store'

const pct = (u: number) => (Number.isFinite(u) ? `${(u * 100).toFixed(0)}%` : '—')
const sf = (u: number) => (u > 0 ? (1 / u).toFixed(2) : '∞')
const MODE: Record<string, string> = { yield: 'yield', tension: 'tension', compression: 'compression', buckling: 'buckling', connection: 'rating' }

function jumpTo(frame: number, partId?: string) {
  if (partId) useDesign.getState().select([partId])
  if (useUi.getState().mode === 'test') useUi.getState().set({ scrubFrame: frame, playing: false })
}

export function ResultsPanel() {
  useUi((s) => s.resultsVersion)
  const mode = useUi((s) => s.mode)
  const design = useDesign((s) => s.design)
  const run = currentRun()
  const sim = currentSim()

  if (!run || !sim) {
    return (
      <div className="panel">
        <p className="placeholder">Run a test (Space) to see stresses, safety factors and failures.</p>
        <p className="note">Beams are checked by the {FRAME_SOLVER_INFO.name.toLowerCase()}, validated against textbook answers.</p>
      </div>
    )
  }

  const peaks = [...run.peaks.values()].sort((a, b) => b.utilization - a.utilization)
  const worst = peaks[0]
  const failed = run.events.length > 0
  const input = { run, design, testName: currentRunTestName(), duration: sim.t }
  const progress = sim.frames.length > 1 ? Math.min(1, run.analyzedUpTo / sim.frames.length) : 1

  return (
    <div className="panel">
      <div className={`verdict ${failed ? 'bad' : 'ok'}`}>
        {failed ? (
          <>
            <b>FAILED</b> — {run.events[0].name} at {run.events[0].t.toFixed(3)} s ({MODE[run.events[0].mode]})
          </>
        ) : worst ? (
          <>
            <b>OK</b> — lowest safety factor <span className="num">{sf(worst.utilization)}</span> in {worst.name}
          </>
        ) : (
          <>No beams to check in this design.</>
        )}
      </div>
      <div className="note">
        Test “{currentRunTestName()}” · {sim.t.toFixed(2)} s · analyzed {(progress * 100).toFixed(0)}%{mode === 'build' ? ' · last run' : ''}
      </div>
      <div className="btn-row">
        <button className="btn" onClick={() => downloadReport(input)} title="Save the safety factor report as an HTML file">
          <FileDown size={12} /> Export report
        </button>
        <button className="btn" onClick={() => !printReport(input) && log('The browser blocked the report window. Allow pop-ups for this page.', 'warn')} title="Print, or choose “Save as PDF”">
          <Printer size={12} /> Print / PDF
        </button>
      </div>

      {run.events.length > 0 && (
        <>
          <div className="section-title">Failure events</div>
          {run.events.map((e, i) => (
            <div key={i} className="event" onClick={() => jumpTo(e.frame, e.partId)} title="Jump to this moment">
              <div>
                <span className="num">{e.t.toFixed(3)} s</span> <b>{e.name}</b> — {MODE[e.mode]} at {pct(e.utilization)}
              </div>
              <ul>
                {e.reasons.map((r, k) => (
                  <li key={k}>{r}</li>
                ))}
              </ul>
            </div>
          ))}
        </>
      )}

      <div className="section-title">
        Beams <span className="badge badge-reliable">validated method</span>
      </div>
      {peaks.length === 0 && <p className="placeholder">No beams in this design. Plates, blocks and purchased parts are treated as rigid.</p>}
      <table className="table">
        <thead>
          <tr>
            <th>Part</th>
            <th>Peak</th>
            <th>SF</th>
            <th>Check</th>
            <th>Time</th>
          </tr>
        </thead>
        <tbody>
          {peaks.map((p) => (
            <tr key={p.partId} onClick={() => jumpTo(p.frame, p.partId)} title={`${(p.vonMises / 1e6).toFixed(1)} MPa von Mises · ${p.material}`}>
              <td>{p.name}</td>
              <td className={p.utilization >= 1 ? 'bad' : ''}>{pct(p.utilization)}</td>
              <td>{sf(p.utilization)}</td>
              <td>{MODE[p.mode]}</td>
              <td>{p.t.toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {run.connectionPeaks.size > 0 && (
        <>
          <div className="section-title">
            Connections <span className="badge badge-variable">estimate</span>
          </div>
          <table className="table">
            <thead>
              <tr>
                <th>Connection</th>
                <th>Force</th>
                <th>Moment</th>
                <th>Rating</th>
              </tr>
            </thead>
            <tbody>
              {[...run.connectionPeaks.values()].map((c, i) => (
                <tr key={i} onClick={() => jumpTo(c.frame)}>
                  <td>{c.name}</td>
                  <td>{formatQuantity(c.value, 'force')}</td>
                  <td>{formatQuantity(c.value2 ?? 0, 'torque')}</td>
                  <td>{Number.isFinite(c.utilization ?? NaN) ? pct(c.utilization!) : 'none'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {run.jointPeaks.length > 0 && (
        <>
          <div className="section-title">
            Joint reactions <span className="badge badge-variable">estimate</span>
          </div>
          <table className="table">
            <tbody>
              {run.jointPeaks.map((j, i) => (
                <tr key={i} onClick={() => jumpTo(j.frame)}>
                  <td>{j.name}</td>
                  <td>{formatQuantity(j.value, 'force')}</td>
                  <td>{formatQuantity(j.value2 ?? 0, 'torque')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {run.actuatorPeaks.some((a) => Number.isFinite(a.utilization ?? NaN)) && (
        <>
          <div className="section-title">Actuators vs. rating</div>
          <table className="table">
            <tbody>
              {run.actuatorPeaks.map((a, i) =>
                Number.isFinite(a.utilization ?? NaN) ? (
                  <tr key={i}>
                    <td>{a.name}</td>
                    <td>{pct(a.utilization!)}</td>
                    <td>{a.t.toFixed(2)} s</td>
                  </tr>
                ) : null,
              )}
            </tbody>
          </table>
        </>
      )}

      <div className="section-title">Analysis checks</div>
      <p className="note">
        Equilibrium leftover: {pct(run.maxImbalance)} (should be ≈ 0). Joint/contact solve leftover: {pct(run.maxResidual)}.
      </p>
      {run.errors.map((e, i) => (
        <div key={i} className="warning">{e}</div>
      ))}
      <p className="note">Plates, blocks, wheels, gears and purchased parts are treated as rigid and not stress-checked.</p>
    </div>
  )
}
