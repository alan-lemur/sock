/*
  Timeline: run, pause, step and stop the test, change the playback speed,
  and scrub back through the recording.

  Scrubbing replays recorded frames; pressing Play continues the live
  simulation from where it got to (physics can't run backwards).
*/
import { Pause, Play, RotateCcw, Square, StepForward } from 'lucide-react'
import { useDesign } from '../../editor/designStore'
import { activeTest } from '../../editor/testActions'
import { currentSim, restartTest, startTest, stepOnce, stopTest, togglePlay } from '../testRunner'
import { useUi } from '../store'

const SPEEDS = [1, 0.5, 0.25, 0.1]

export function TimelinePanel() {
  const { mode, playing, simTime, simSpeed, realtimeFactor, scrubFrame, frameCount } = useUi()
  const design = useDesign((s) => s.design)
  const test = activeTest(design)
  const sim = currentSim()
  const shownTime = scrubFrame !== null && sim ? sim.frames[Math.min(scrubFrame, sim.frames.length - 1)]?.t ?? 0 : simTime

  return (
    <div className="panel">
      <div className="timeline-bar">
        {mode === 'build' ? (
          <button className="btn btn-primary" onClick={() => void startTest()} title="Run the test (Space)">
            <Play size={13} /> Run “{test.name}”
          </button>
        ) : (
          <>
            <button className="icon-btn" onClick={togglePlay} title={playing ? 'Pause (Space)' : 'Play (Space)'}>
              {playing ? <Pause size={14} /> : <Play size={14} />}
            </button>
            <button className="icon-btn" onClick={stepOnce} title="Step 1/60 s">
              <StepForward size={14} />
            </button>
            <button className="icon-btn" onClick={() => void restartTest()} title="Restart">
              <RotateCcw size={13} />
            </button>
            <button className="icon-btn" onClick={stopTest} title="Stop and return to Build (Esc)">
              <Square size={12} />
            </button>
          </>
        )}
        <span className="num timeline-time">
          {shownTime.toFixed(3)} s / {test.duration.toFixed(2)} s
        </span>
        <label className="opt">
          <span>Speed</span>
          <select className="select" value={simSpeed} onChange={(e) => useUi.getState().set({ simSpeed: Number(e.target.value) })}>
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s === 1 ? 'Real time' : `${s}× (slow motion)`}
              </option>
            ))}
          </select>
        </label>
        {mode === 'test' && playing && (
          <span className={`num dim ${realtimeFactor < simSpeed * 0.9 ? 'lagging' : ''}`} title="How fast the simulation is running compared with real time">
            running at {realtimeFactor.toFixed(2)}×
          </span>
        )}
        <span className="badge badge-variable" style={{ marginLeft: 'auto' }} title="Motion of jointed mechanisms is validated against textbook answers (see src/sim/physics.test.ts). Impacts and wind are rough.">
          Physics: estimate
        </span>
      </div>

      {mode === 'test' && sim && (
        <input
          className="timeline-scrub"
          type="range"
          min={0}
          max={Math.max(frameCount - 1, 0)}
          value={scrubFrame ?? Math.max(frameCount - 1, 0)}
          onChange={(e) => useUi.getState().set({ scrubFrame: Number(e.target.value), playing: false })}
          onKeyDown={(e) => e.preventDefault()}
          title="Drag to replay the recording"
        />
      )}
      {scrubFrame !== null && <p className="note">Replaying the recording. Press Play to continue the live test.</p>}
      {mode === 'test' && sim && sim.warnings.map((w, i) => <div key={i} className="warning">{w}</div>)}
      {mode === 'build' && <p className="note">Space starts the test. Esc returns to Build. The design is never changed by a test.</p>}
    </div>
  )
}
