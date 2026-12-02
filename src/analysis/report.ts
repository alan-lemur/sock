/*
  The safety factor report: a standalone HTML document (no outside files
  needed) that can be saved, emailed, or printed to PDF.
*/
import type { Design } from '../core/design'
import { getMaterial } from '../core/materials'
import { getPartDef } from '../core/parts'
import { formatQuantity } from '../core/units'
import { FRAME_SOLVER_INFO } from '../solver/types'
import type { AnalysisRun } from './run'

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const pct = (u: number) => (Number.isFinite(u) ? `${(u * 100).toFixed(1)}%` : '—')
const sf = (u: number) => (u > 0 && Number.isFinite(u) ? (1 / u).toFixed(2) : '∞')
const MODE_TEXT: Record<string, string> = {
  yield: 'Yield (von Mises)',
  tension: 'Tension (brittle)',
  compression: 'Compression',
  buckling: 'Buckling (Euler)',
  connection: 'Connection rating',
}

export interface ReportInput {
  run: AnalysisRun
  design: Design
  testName: string
  duration: number
}

export function buildReportHtml({ run, design, testName, duration }: ReportInput): string {
  const peaks = [...run.peaks.values()].sort((a, b) => b.utilization - a.utilization)
  const worst = peaks[0]
  const failed = run.events.length > 0
  const checked = new Set(peaks.map((p) => p.partId))
  const notChecked = design.parts.filter((p) => !checked.has(p.id))
  const materials = [...new Set(design.parts.map((p) => p.materialId).filter(Boolean) as string[])].map(getMaterial)
  const now = new Date()

  const rows = (cells: string[][]) => cells.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(design.meta.name)} — Safety factor report</title>
<style>
  :root { --ink:#1b1d21; --dim:#5d636d; --line:#d7dae0; --bad:#b3261e; --ok:#1e6b3a; --accent:#1f6fd1; }
  * { box-sizing:border-box }
  body { margin:0; padding:32px 40px; font:13px/1.5 -apple-system, "Segoe UI", Inter, system-ui, sans-serif; color:var(--ink); background:#fff; }
  h1 { font-size:20px; margin:0 0 4px } h2 { font-size:14px; margin:28px 0 8px; padding-bottom:4px; border-bottom:1px solid var(--line) }
  .meta { color:var(--dim) } .num { font-family: "SF Mono", ui-monospace, Menlo, monospace; font-variant-numeric: tabular-nums; }
  table { width:100%; border-collapse:collapse; font-size:12px } th, td { padding:5px 8px; border-bottom:1px solid var(--line); text-align:left; vertical-align:top }
  th { color:var(--dim); font-weight:600 } td.n, th.n { text-align:right; font-family: "SF Mono", ui-monospace, Menlo, monospace; font-variant-numeric: tabular-nums }
  .verdict { margin:18px 0; padding:12px 14px; border-left:4px solid ${failed ? 'var(--bad)' : 'var(--ok)'}; background:${failed ? '#fbeeed' : '#eef6f0'} }
  .verdict b { font-size:15px } .bad { color:var(--bad); font-weight:600 }
  .tag { display:inline-block; padding:0 6px; border:1px solid currentColor; border-radius:3px; font-size:11px }
  .validated { color:var(--ok) } .estimate { color:#9a6b00 } .rough { color:#b5551b } .not-checked { color:var(--dim) }
  ul { margin:4px 0; padding-left:18px } .small { font-size:11px; color:var(--dim) }
  @media print { body { padding:0 } h2 { break-after:avoid } tr { break-inside:avoid } }
</style></head><body>
<h1>Safety factor report — ${esc(design.meta.name)}</h1>
<div class="meta">Test “${esc(testName)}” · ${duration.toFixed(2)} s analyzed · ${run.analyzedUpTo} frames · generated ${esc(now.toLocaleString())} by SOCK</div>

<div class="verdict">
  ${failed
    ? `<b class="bad">FAILED</b> — ${run.events.length} failure event(s). First: <b>${esc(run.events[0].name)}</b> at t = ${run.events[0].t.toFixed(3)} s (${esc(MODE_TEXT[run.events[0].mode])}).`
    : worst
      ? `<b>PASSED</b> — lowest safety factor <b class="num">${sf(worst.utilization)}</b> in <b>${esc(worst.name)}</b> (${esc(MODE_TEXT[worst.mode])}) at t = ${worst.t.toFixed(3)} s.`
      : '<b>No beams were checked.</b> Only beams are analyzed by the frame solver.'}
</div>

<h2>Parts checked by the frame solver <span class="tag validated">validated method</span></h2>
<table><thead><tr><th>Part</th><th>Material</th><th class="n">Peak stress</th><th class="n">Utilization</th><th class="n">Safety factor</th><th>Governing check</th><th class="n">At time</th></tr></thead>
<tbody>${rows(peaks.map((p) => [
    esc(p.name), esc(p.material), `<span class="num">${(p.vonMises / 1e6).toFixed(1)} MPa</span>`,
    `<span class="${p.utilization >= 1 ? 'bad' : ''}">${pct(p.utilization)}</span>`, sf(p.utilization), esc(MODE_TEXT[p.mode]), `${p.t.toFixed(3)} s`,
  ]).map((r) => r.map((c, i) => (i >= 2 && i !== 5 ? `<span class="num">${c}</span>` : c))))}</tbody></table>
${notChecked.length ? `<p class="small">Not checked (treated as rigid by the frame solver; needs 3D FEA or a datasheet rating): ${notChecked.map((p) => esc(`${p.name} (${getPartDef(p.kind).label})`)).join(', ')}.</p>` : ''}

${run.events.length ? `<h2>Failure events</h2>
<table><thead><tr><th class="n">Time</th><th>Part</th><th>Check</th><th class="n">Utilization</th><th>Largest loads at that moment</th></tr></thead>
<tbody>${rows(run.events.map((e) => [`${e.t.toFixed(3)} s`, esc(e.name), esc(MODE_TEXT[e.mode]), pct(e.utilization), `<ul>${e.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>`]))}</tbody></table>` : ''}

${run.connectionPeaks.size ? `<h2>Fixed connections (welds, bolts) <span class="tag estimate">estimate</span></h2>
<table><thead><tr><th>Connection</th><th class="n">Peak force</th><th class="n">Moment</th><th class="n">Utilization of rating</th><th class="n">At time</th></tr></thead>
<tbody>${rows([...run.connectionPeaks.values()].map((c) => [esc(c.name), formatQuantity(c.value, 'force'), formatQuantity(c.value2 ?? 0, 'torque'), Number.isFinite(c.utilization ?? NaN) ? pct(c.utilization!) : 'not rated', `${c.t.toFixed(3)} s`]))}</tbody></table>
<p class="small">Forces passing through each connection. Add a rating (Layers panel) to have SOCK check it.</p>` : ''}

${run.jointPeaks.length ? `<h2>Moving joints: peak reaction forces <span class="tag estimate">estimate</span></h2>
<table><thead><tr><th>Joint</th><th class="n">Peak force</th><th class="n">Moment</th><th class="n">At time</th></tr></thead>
<tbody>${rows(run.jointPeaks.map((j) => [esc(j.name), formatQuantity(j.value, 'force'), formatQuantity(j.value2 ?? 0, 'torque'), `${j.t.toFixed(3)} s`]))}</tbody></table>` : ''}

${run.actuatorPeaks.length ? `<h2>Actuators vs. their ratings <span class="tag validated">datasheet</span></h2>
<table><thead><tr><th>Actuator</th><th class="n">Peak effort</th><th class="n">% of rating</th><th class="n">At time</th></tr></thead>
<tbody>${rows(run.actuatorPeaks.map((a) => [esc(a.name), formatQuantity(a.value, a.quantity ?? 'force'), pct(a.utilization ?? NaN), `${a.t.toFixed(3)} s`]))}</tbody></table>` : ''}

<h2>Checks on the analysis itself</h2>
<ul>
  <li>Equilibrium of each moving assembly: worst leftover force ${pct(run.maxImbalance)} of its weight-scale load (should be ≈ 0%).</li>
  <li>Joint/contact force solve: worst unbalanced force ${pct(run.maxResidual)} of each body's load scale.</li>
  ${run.errors.map((e) => `<li class="bad">${esc(e)}</li>`).join('')}
</ul>

<h2>Method and limits</h2>
<p><b>${esc(FRAME_SOLVER_INFO.name)}.</b> Motion comes from a rigid-body physics simulation (Rapier, validated against textbook motion cases). At each recorded instant SOCK takes every force on each welded/bolted assembly — gravity, inertia from its acceleration, applied loads, motor/piston/spring forces, joint reactions, and contacts — and solves it as a 3D frame. Stresses combine axial, bending, torsion and shear conservatively (von Mises).</p>
<ul>${FRAME_SOLVER_INFO.limits.map((l) => `<li>${esc(l)}</li>`).join('')}
<li>Joint reactions and friction come from the bodies' equations of motion; where a body is held in more places than statics can decide, the split between supports is an estimate.</li>
<li>Impacts are only as accurate as the physics contact model (rough).</li></ul>

<h2>Materials used</h2>
<table><thead><tr><th>Material</th><th class="n">Yield / limit</th><th class="n">E</th><th>Data quality</th><th>Source</th></tr></thead>
<tbody>${rows(materials.map((m) => [esc(m.name), formatQuantity(m.yieldStrength, 'stress', 'MPa', 0), formatQuantity(m.youngsModulus, 'stress', 'GPa', 1), `<span class="tag ${m.confidence === 'reliable' ? 'validated' : m.confidence === 'variable' ? 'estimate' : 'rough'}">${m.confidence}</span>`, `${esc(m.source)}<div class="small">${esc(m.notes)}</div>`]))}</tbody></table>
<p class="small">SOCK results support design decisions; they do not replace review by a qualified engineer for safety-critical structures.</p>
</body></html>`
}

export function downloadReport(input: ReportInput) {
  const html = buildReportHtml(input)
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }))
  const name = `${input.design.meta.name.replace(/[^\w\- ]+/g, '').trim() || 'design'} - safety report.html`
  Object.assign(document.createElement('a'), { href: url, download: name }).click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Open the report in a new window and bring up the print dialog (choose "Save as PDF"). */
export function printReport(input: ReportInput) {
  const w = window.open('', '_blank')
  if (!w) return false
  w.document.write(buildReportHtml(input))
  w.document.close()
  w.addEventListener('load', () => w.print())
  setTimeout(() => w.print(), 400)
  return true
}
