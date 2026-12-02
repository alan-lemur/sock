/*
  The Build / Test switch at the right of the options bar.
  Build: edit the design. Test: run the active test setup on a copy of it.
*/
import { Hammer, FlaskConical } from 'lucide-react'
import { startTest, stopTest } from './testRunner'
import { useUi } from './store'

export function ModeSwitch() {
  const mode = useUi((s) => s.mode)
  return (
    <div className="segmented mode-switch">
      <button className={mode === 'build' ? 'is-active' : ''} onClick={stopTest} title="Edit the design (Esc)">
        <Hammer size={12} /> Build
      </button>
      <button className={mode === 'test' ? 'is-active test' : ''} onClick={() => void startTest()} title="Run the active test (Space)">
        <FlaskConical size={12} /> Test
      </button>
    </div>
  )
}
