import { Fragment, useEffect, useMemo, useState } from 'react'
import { Members } from '../lib/store'
import { listCaseAttempts, listCaseVersions } from '../lib/caselab'

// ---------------------------------------------------------------------------
// Admin → Reports → Deep attempt analysis for one case.
// Every attempt (member or anonymous guest) is reconstructed step by step
// against the exact version it was played on: choices, guideline concordance,
// confidence, explanations, time on each step, routes and drop-off.
// Exports: attempts CSV (one row per attempt), steps CSV (one row per step),
// and a full JSON dump.
// ---------------------------------------------------------------------------

const fmtDur = (s) => {
  if (s == null) return '—'
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`
}
const fmtTs = (iso) => iso ? iso.replace('T', ' ').slice(0, 16) : '—'

const csvEsc = (x) => {
  const s = String(x ?? '')
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}
const toCsv = (header, rows) => [header, ...rows].map((r) => r.map(csvEsc).join(',')).join('\r\n')
function download(filename, text, mime) {
  const blob = new Blob([text], { type: (mime || 'text/csv') + ';charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}
const slugify = (t) => (t || 'case').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50)

// Breadth-first step order from the graph start, so funnels read in play order.
function stepOrder(content) {
  if (!content?.steps) return []
  const seen = new Set()
  const out = []
  const queue = [content.startId]
  while (queue.length) {
    const id = queue.shift()
    if (!id || seen.has(id)) continue
    seen.add(id)
    const s = content.steps[id]
    if (!s) continue
    out.push(s)
    if (s.kind === 'decision') (s.options || []).forEach((o) => queue.push(o.dest))
    else if (s.next) queue.push(s.next)
  }
  // Any orphaned steps last, so nothing is silently dropped.
  Object.values(content.steps).forEach((s) => { if (!seen.has(s.id)) out.push(s) })
  return out
}

// Rebuild one attempt against the version it was actually played on.
function analyzeAttempt(a, vmap, who) {
  const v = vmap[a.version_id]
  const steps = v?.content?.steps || {}
  const path = Array.isArray(a.path) ? a.path : []
  const trail = path.map((e, i) => {
    const step = steps[e.stepId]
    const opt = e.optionId ? (step?.options || []).find((o) => o.id === e.optionId) : null
    const prevAt = i === 0 ? a.started_at : path[i - 1].at
    const secs = (e.at && prevAt) ? Math.max(0, Math.round((new Date(e.at) - new Date(prevAt)) / 1000)) : null
    return {
      order: i + 1,
      stepId: e.stepId,
      title: step?.title || e.stepId,
      kind: step?.kind || 'unknown',
      optionId: e.optionId || '',
      option: opt ? opt.label : (e.optionId || ''),
      approved: e.optionId ? !!(opt && opt.approved) : null,
      confidence: e.confidence ?? null,
      explanation: e.explanation || '',
      at: e.at || '',
      secs
    }
  })
  const decisions = trail.filter((t) => t.optionId)
  const approved = decisions.filter((t) => t.approved).length
  const confs = decisions.map((t) => t.confidence).filter((x) => x != null)
  const ending = [...trail].reverse().find((t) => t.kind === 'ending')
  const duration = (a.completed_at && a.started_at)
    ? Math.max(0, Math.round((new Date(a.completed_at) - new Date(a.started_at)) / 1000))
    : (trail.length && trail[trail.length - 1].at && a.started_at)
      ? Math.max(0, Math.round((new Date(trail[trail.length - 1].at) - new Date(a.started_at)) / 1000))
      : null
  return {
    raw: a,
    participant: who(a),
    type: a.member_id ? 'member' : 'guest',
    versionNo: v?.version_no ?? '?',
    status: a.status,
    started: a.started_at,
    completed: a.completed_at,
    duration,
    trail,
    decisions,
    approved,
    concordance: decisions.length ? Math.round((approved / decisions.length) * 100) : null,
    meanConfidence: confs.length ? (confs.reduce((s, x) => s + x, 0) / confs.length).toFixed(1) : null,
    ending: ending ? ending.title : null,
    stoppedAt: a.status !== 'completed' ? (steps[a.current_step]?.title || a.current_step) : null,
    routeKey: decisions.map((d) => `${d.title} → ${d.option}`).join('  ›  ')
  }
}

function Tile({ label, value, sub }) {
  return (
    <div className="card" style={{ padding: '10px 14px', minWidth: 130, flex: '1 1 130px' }}>
      <div style={{ fontSize: '1.4rem', fontWeight: 700 }}>{value}</div>
      <div style={{ fontSize: '0.8rem', fontWeight: 600 }}>{label}</div>
      {sub && <div className="meta" style={{ fontSize: '0.75rem' }}>{sub}</div>}
    </div>
  )
}

function Bar({ pct }) {
  return <div className="progress-bar"><div style={{ width: `${pct}%` }} /></div>
}

export default function CaseDeepAnalysis({ caseRow }) {
  const [attempts, setAttempts] = useState(null)
  const [versions, setVersions] = useState([])
  const [open, setOpen] = useState({}) // attempt id -> expanded

  useEffect(() => {
    let on = true
    setAttempts(null)
    Promise.all([listCaseAttempts(caseRow.id), listCaseVersions(caseRow.id)]).then(([at, vs]) => {
      if (on) { setAttempts(at); setVersions(vs) }
    })
    return () => { on = false }
  }, [caseRow.id])

  const members = useMemo(() => {
    try { return Members.all() || [] } catch { return [] }
  }, [])
  const who = (a) => {
    if (!a.member_id) return 'Anonymous guest'
    const m = members.find((x) => x.id === a.member_id)
    return m ? (m.name || m.email) : 'Member ' + String(a.member_id).slice(0, 8)
  }

  const vmap = useMemo(() => Object.fromEntries(versions.map((v) => [v.id, v])), [versions])
  const latest = versions[versions.length - 1]
  const rows = useMemo(() => (attempts || []).map((a) => analyzeAttempt(a, vmap, who)), [attempts, vmap, members])

  if (attempts === null) return <div className="empty">Loading attempt data…</div>

  const starts = rows.length
  const done = rows.filter((r) => r.status === 'completed')
  const guests = rows.filter((r) => r.type === 'guest').length
  const durations = done.map((r) => r.duration).filter((x) => x != null).sort((a, b) => a - b)
  const medianDur = durations.length ? durations[Math.floor(durations.length / 2)] : null
  const allDecisions = rows.flatMap((r) => r.decisions)
  const allConf = allDecisions.map((d) => d.confidence).filter((x) => x != null)
  const concordAll = allDecisions.length ? Math.round((allDecisions.filter((d) => d.approved).length / allDecisions.length) * 100) : null

  // Funnel on the latest published version: how many attempts touched each step.
  const order = latest ? stepOrder(latest.content) : []
  const funnel = order.map((s) => {
    const n = rows.filter((r) => r.trail.some((t) => t.stepId === s.id) || r.raw.current_step === s.id).length
    const stuck = rows.filter((r) => r.status !== 'completed' && r.raw.current_step === s.id).length
    return { step: s, n, stuck, pct: starts ? Math.round((n / starts) * 100) : 0 }
  })

  // Decision breakdown across ALL versions (keyed by step id + option label).
  const decisionSteps = latest ? order.filter((s) => s.kind === 'decision') : []
  const decisionData = decisionSteps.map((s) => {
    const answers = rows.flatMap((r) => r.trail.filter((t) => t.stepId === s.id && t.optionId).map((t) => ({ ...t, participant: r.participant, type: r.type })))
    const confs = answers.map((a) => a.confidence).filter((x) => x != null)
    const byOption = (s.options || []).map((o) => {
      const n = answers.filter((a) => a.optionId === o.id).length
      return { ...o, n, pct: answers.length ? Math.round((n / answers.length) * 100) : 0 }
    })
    const explanations = answers.filter((a) => a.explanation)
    return { step: s, answers, byOption, meanConf: confs.length ? (confs.reduce((x, y) => x + y, 0) / confs.length).toFixed(1) : null, explanations }
  })

  // Route analysis: distinct complete decision sequences.
  const routeCounts = {}
  done.forEach((r) => { if (r.routeKey) routeCounts[r.routeKey] = (routeCounts[r.routeKey] || 0) + 1 })
  const routes = Object.entries(routeCounts).sort((a, b) => b[1] - a[1])
  const endings = {}
  done.forEach((r) => { if (r.ending) endings[r.ending] = (endings[r.ending] || 0) + 1 })

  // ---- Exports ------------------------------------------------------------
  const slug = slugify(caseRow.title)
  const stamp = new Date().toISOString().slice(0, 10)
  const exportAttempts = () => download(`oncoagora-${slug}-attempts-${stamp}.csv`, toCsv(
    ['attempt_id', 'participant', 'type', 'version', 'status', 'started_at', 'completed_at', 'duration_seconds', 'steps_visited', 'decisions_answered', 'guideline_concordant', 'concordance_pct', 'mean_confidence', 'ending', 'stopped_at'],
    rows.map((r) => [r.raw.id, r.participant, r.type, r.versionNo, r.status, r.started || '', r.completed || '', r.duration ?? '', r.trail.length, r.decisions.length, r.approved, r.concordance ?? '', r.meanConfidence ?? '', r.ending || '', r.stoppedAt || ''])
  ))
  const exportSteps = () => download(`oncoagora-${slug}-steps-${stamp}.csv`, toCsv(
    ['attempt_id', 'participant', 'type', 'version', 'step_order', 'step_id', 'step_title', 'step_kind', 'option_id', 'option_label', 'guideline_approved', 'confidence', 'explanation', 'answered_at', 'seconds_on_step'],
    rows.flatMap((r) => r.trail.map((t) => [r.raw.id, r.participant, r.type, r.versionNo, t.order, t.stepId, t.title, t.kind, t.optionId, t.option, t.approved == null ? '' : t.approved, t.confidence ?? '', t.explanation, t.at, t.secs ?? '']))
  ))
  // Printable report in a new window: the browser's print dialog saves it as
  // a PDF with the whole analysis — tiles, funnel, decisions, routes and every
  // attempt's full step-by-step trail already expanded.
  const esc = (x) => String(x ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const exportPdf = () => {
    const P = '#2c3e8c', GOLD = '#f59e0b', GREEN = '#15803d'
    const bar = (pct, color = P) => `<div style="background:#e8ebf3;border-radius:4px;height:8px;overflow:hidden;margin:2px 0 8px"><div style="width:${pct}%;height:8px;background:${color}"></div></div>`
    const tile = (v, l, s) => `<td style="border:1px solid #dde2ee;border-radius:8px;padding:8px 12px;vertical-align:top"><div style="font-size:20px;font-weight:700">${esc(v)}</div><div style="font-size:11px;font-weight:600">${esc(l)}</div><div style="font-size:10px;color:#667">${esc(s || '')}</div></td>`
    const meanAllConf = allConf.length ? (allConf.reduce((s, x) => s + x, 0) / allConf.length).toFixed(1) : '—'
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(caseRow.title)} — attempt analysis</title>
<style>
  body{font-family:'Segoe UI',Arial,sans-serif;color:#22223b;margin:28px;font-size:12px;line-height:1.5}
  h1{color:${P};font-size:19px;margin:0 0 2px} h2{color:${P};font-size:14px;border-bottom:2px solid ${P};padding-bottom:3px;margin:20px 0 8px}
  table{border-collapse:collapse;width:100%;font-size:11px} th,td{border:1px solid #dde2ee;padding:4px 7px;text-align:left;vertical-align:top}
  th{background:#eef1f8;color:${P}} .meta{color:#667;font-size:10px} .ok{color:${GREEN};font-weight:600}
  .trail{margin:4px 0 14px} .trail th{background:#f6f8fb}
  *{-webkit-print-color-adjust:exact;print-color-adjust:exact}
  @media print{ body{margin:12mm} h2{page-break-after:avoid} .attempt{page-break-inside:avoid} }
</style></head><body>
<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;border-bottom:3px solid ${P};padding-bottom:10px;margin-bottom:12px">
  <img class="brand" src="${window.location.origin}/logo-full.png" alt="OncoAgora — oncology educational platform" style="height:42px">
  <div class="meta" style="text-align:right">Case Lab · Deep attempt analysis<br>Exported ${new Date().toLocaleString()}</div>
</div>
<h1>${esc(caseRow.title)}</h1>
<div class="meta">${starts} attempts (${guests} anonymous guest, ${starts - guests} member) · guest attempts carry no identity</div>

<h2>Overview</h2>
<table style="border-collapse:separate;border-spacing:6px;width:100%"><tr>
${tile(starts, 'Attempts', `${guests} guest · ${starts - guests} member`)}
${tile(done.length, 'Completed', starts ? Math.round((done.length / starts) * 100) + '% completion' : '')}
${tile(fmtDur(medianDur), 'Median time', 'completed attempts')}
${tile(allDecisions.length, 'Decisions logged', concordAll != null ? concordAll + '% guideline-concordant' : '')}
${tile(meanAllConf, 'Mean confidence', allConf.length ? allConf.length + ' ratings (1–5)' : '')}
</tr></table>

${latest ? `<h2>Step funnel <span class="meta">(share of attempts that reached each step, v${latest.version_no} pathway order)</span></h2>
${funnel.map(({ step, n, stuck, pct }) => `<div style="display:flex;justify-content:space-between;font-size:11px"><span>${step.kind === 'decision' ? '🔀 ' : step.kind === 'ending' ? '🏁 ' : ''}${esc(step.title)}</span><span class="meta">${n} (${pct}%)${stuck ? ` · ${stuck} currently here` : ''}</span></div>${bar(pct)}`).join('')}` : ''}

<h2>Decision points</h2>
${decisionData.map(({ step, answers, byOption, meanConf, explanations }) => `
<div class="attempt"><b>${esc(step.title)}</b> <span class="meta">${answers.length} answers${meanConf ? ` · mean confidence ${meanConf}/5` : ''}</span>
${byOption.map((o) => `<div style="font-size:11px">${o.approved ? '<span class="ok">✓</span> ' : ''}${esc(o.label)} — ${o.n} (${o.pct}%)</div>${bar(o.pct, o.approved ? GREEN : GOLD)}`).join('')}
${explanations.length ? `<div style="font-size:11px;margin-top:2px"><b>Written reasoning</b><ul style="margin:3px 0 0 16px">${explanations.map((e) => `<li><i>“${esc(e.explanation)}”</i> <span class="meta">— ${esc(e.participant)}, chose “${esc(e.option)}”${e.confidence ? `, confidence ${e.confidence}/5` : ''}</span></li>`).join('')}</ul></div>` : ''}
</div>`).join('')}

${routes.length ? `<h2>Routes taken <span class="meta">(completed attempts)</span></h2>
<table><tr><th>Decision sequence</th><th style="width:30px">n</th></tr>
${routes.map(([k, n]) => `<tr><td>${esc(k)}</td><td>${n}</td></tr>`).join('')}</table>
${Object.keys(endings).length ? `<div class="meta" style="margin-top:4px">Endings reached: ${Object.entries(endings).map(([k, n]) => `${esc(k)} (${n})`).join(' · ')}</div>` : ''}` : ''}

<h2>All attempts — full step-by-step trails</h2>
${rows.map((r, i) => `
<div class="attempt"><b>Attempt ${i + 1} — ${esc(r.participant)}</b> <span class="meta">${r.type} · ${r.status}${r.status === 'completed' ? '' : r.stoppedAt ? ` (stopped at: ${esc(r.stoppedAt)})` : ''} · started ${fmtTs(r.started)} · ${fmtDur(r.duration)} · concordance ${r.concordance != null ? r.approved + '/' + r.decisions.length + ' (' + r.concordance + '%)' : '—'}${r.meanConfidence ? ` · mean confidence ${r.meanConfidence}` : ''}${r.ending ? ` · ${esc(r.ending)}` : ''}</span>
<table class="trail"><tr><th style="width:18px">#</th><th>Step</th><th style="width:50px">Kind</th><th>Choice</th><th style="width:34px">Conf.</th><th>Reasoning</th><th style="width:60px">Time on step</th></tr>
${r.trail.map((t) => `<tr><td>${t.order}</td><td>${esc(t.title)}</td><td>${t.kind}</td><td>${t.optionId ? (t.approved ? '<span class="ok">✓</span> ' : '') + esc(t.option) : '—'}</td><td>${t.confidence ?? '—'}</td><td>${esc(t.explanation) || '—'}</td><td>${fmtDur(t.secs)}</td></tr>`).join('')}
${r.trail.length === 0 ? '<tr><td colspan="7">No steps recorded yet.</td></tr>' : ''}
</table></div>`).join('')}

<div style="display:flex;justify-content:space-between;align-items:center;border-top:2px solid ${P};margin-top:16px;padding-top:8px">
  <img src="${window.location.origin}/logo-full.png" alt="OncoAgora" style="height:22px">
  <div class="meta">oncoagora.com · ${esc(caseRow.title)} · ${new Date().toISOString().slice(0, 10)}</div>
</div>
</body></html>`
    // Hidden iframe → browser print dialog → "Save as PDF". No popup, so no
    // popup blocker can interfere.
    document.getElementById('oncoagora-print-frame')?.remove()
    const frame = document.createElement('iframe')
    frame.id = 'oncoagora-print-frame'
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
    document.body.appendChild(frame)
    const doc = frame.contentDocument
    doc.open(); doc.write(html); doc.close()
    // Print only after the logo has rendered (fallback timer if it can't load).
    let printed = false
    const go = () => { if (printed) return; printed = true; try { frame.contentWindow.focus(); frame.contentWindow.print() } catch { /* ignore */ } }
    const logo = doc.querySelector('img.brand')
    if (logo && !logo.complete) {
      logo.onload = () => setTimeout(go, 100)
      logo.onerror = () => go()
      setTimeout(go, 2000)
    } else setTimeout(go, 300)
  }

  const exportJson = () => download(`oncoagora-${slug}-full-${stamp}.json`, JSON.stringify({
    case: { id: caseRow.id, title: caseRow.title, exported_at: new Date().toISOString() },
    versions: versions.map((v) => ({ id: v.id, version_no: v.version_no, published_at: v.published_at })),
    attempts: rows.map((r) => ({
      id: r.raw.id, participant: r.participant, type: r.type, version: r.versionNo, status: r.status,
      started_at: r.started, completed_at: r.completed, duration_seconds: r.duration,
      concordance_pct: r.concordance, mean_confidence: r.meanConfidence, ending: r.ending, stopped_at: r.stoppedAt,
      steps: r.trail
    }))
  }, null, 2), 'application/json')

  return (
    <div style={{ marginTop: 18 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <h3 style={{ margin: 0 }}>Deep attempt analysis — {caseRow.title}</h3>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }} className="no-print">
          <button className="btn btn-primary btn-sm" onClick={exportPdf}>🖨 PDF report</button>
          <button className="btn btn-ghost btn-sm" onClick={exportAttempts}>⬇ Attempts CSV</button>
          <button className="btn btn-ghost btn-sm" onClick={exportSteps}>⬇ Step-by-step CSV</button>
          <button className="btn btn-ghost btn-sm" onClick={exportJson}>⬇ Full JSON</button>
        </div>
      </div>
      <p className="form-note" style={{ margin: '4px 0 10px' }}>Every attempt, reconstructed step by step against the exact version it was played on. Guest attempts are anonymous — no identity is collected.</p>

      {starts === 0 ? <div className="empty">No attempts recorded yet for this case.</div> : (
        <>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
            <Tile label="Attempts" value={starts} sub={`${guests} guest · ${starts - guests} member`} />
            <Tile label="Completed" value={done.length} sub={starts ? Math.round((done.length / starts) * 100) + '% completion' : ''} />
            <Tile label="Median time" value={fmtDur(medianDur)} sub="completed attempts" />
            <Tile label="Decisions logged" value={allDecisions.length} sub={concordAll != null ? `${concordAll}% guideline-concordant` : ''} />
            <Tile label="Mean confidence" value={allConf.length ? (allConf.reduce((s, x) => s + x, 0) / allConf.length).toFixed(1) : '—'} sub={allConf.length ? `${allConf.length} ratings (1–5)` : ''} />
          </div>

          {latest && (
            <div className="card" style={{ marginBottom: 14 }}>
              <b>Step funnel</b> <span className="meta">share of attempts that reached each step (v{latest.version_no} pathway order)</span>
              <div style={{ marginTop: 8 }}>
                {funnel.map(({ step, n, stuck, pct }) => (
                  <div key={step.id} style={{ margin: '5px 0' }}>
                    <div style={{ fontSize: '0.82rem', display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <span>{step.kind === 'decision' ? '🔀 ' : step.kind === 'ending' ? '🏁 ' : ''}{step.title}</span>
                      <span className="meta">{n} ({pct}%){stuck > 0 ? ` · ${stuck} currently here` : ''}</span>
                    </div>
                    <Bar pct={pct} />
                  </div>
                ))}
              </div>
            </div>
          )}

          {decisionData.map(({ step, answers, byOption, meanConf, explanations }) => (
            <div key={step.id} className="card" style={{ marginBottom: 10 }}>
              <b>{step.title}</b> <span className="meta">{answers.length} answer{answers.length === 1 ? '' : 's'}{meanConf ? ` · mean confidence ${meanConf}/5` : ''}</span>
              {byOption.map((o) => (
                <div key={o.id} style={{ margin: '6px 0' }}>
                  <div style={{ fontSize: '0.85rem' }}>{o.approved ? '✓ ' : ''}{o.label} — {o.n} ({o.pct}%)</div>
                  <Bar pct={o.pct} />
                </div>
              ))}
              {explanations.length > 0 && (
                <details style={{ marginTop: 6 }}>
                  <summary style={{ cursor: 'pointer', fontSize: '0.85rem', fontWeight: 600 }}>💬 {explanations.length} written reasoning{explanations.length === 1 ? '' : 's'}</summary>
                  <ul style={{ margin: '6px 0 0 18px', fontSize: '0.85rem' }}>
                    {explanations.map((e, i) => <li key={i} style={{ marginBottom: 4 }}><i>“{e.explanation}”</i> <span className="meta">— {e.participant}, chose “{e.option}”{e.confidence ? `, confidence ${e.confidence}/5` : ''}</span></li>)}
                  </ul>
                </details>
              )}
            </div>
          ))}

          {routes.length > 0 && (
            <div className="card" style={{ marginBottom: 14 }}>
              <b>Routes taken</b> <span className="meta">distinct decision sequences among completed attempts</span>
              <div className="table-wrap" style={{ marginTop: 8 }}>
                <table className="data">
                  <thead><tr><th>Route</th><th style={{ whiteSpace: 'nowrap' }}>n</th></tr></thead>
                  <tbody>{routes.map(([k, n]) => <tr key={k}><td style={{ fontSize: '0.82rem' }}>{k}</td><td>{n}</td></tr>)}</tbody>
                </table>
              </div>
              {Object.keys(endings).length > 0 && (
                <p className="form-note" style={{ marginTop: 8 }}>Endings reached: {Object.entries(endings).map(([k, n]) => `${k} (${n})`).join(' · ')}</p>
              )}
            </div>
          )}

          <div className="card">
            <b>All attempts</b> <span className="meta">click a row to see its full step-by-step trail</span>
            <div className="table-wrap" style={{ marginTop: 8 }}>
              <table className="data">
                <thead><tr><th>Participant</th><th>Status</th><th>Started</th><th>Time</th><th>Decisions</th><th>Concordance</th><th>Confidence</th><th>Outcome</th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <Fragment key={r.raw.id}>
                      <tr onClick={() => setOpen({ ...open, [r.raw.id]: !open[r.raw.id] })} style={{ cursor: 'pointer' }}>
                        <td>{r.type === 'guest' ? <span className="badge badge-blue">guest</span> : <span className="badge badge-purple">member</span>} {r.participant}</td>
                        <td>{r.status === 'completed' ? <span className="badge badge-green">completed</span> : <span className="badge badge-gold">in progress</span>}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>{fmtTs(r.started)}</td>
                        <td>{fmtDur(r.duration)}</td>
                        <td>{r.decisions.length}</td>
                        <td>{r.concordance != null ? `${r.approved}/${r.decisions.length} (${r.concordance}%)` : '—'}</td>
                        <td>{r.meanConfidence ?? '—'}</td>
                        <td style={{ fontSize: '0.82rem' }}>{r.ending || (r.stoppedAt ? `stopped at: ${r.stoppedAt}` : '—')}</td>
                      </tr>
                      {open[r.raw.id] && (
                        <tr>
                          <td colSpan={8} style={{ background: 'var(--bg)' }}>
                            <table className="data" style={{ fontSize: '0.8rem' }}>
                              <thead><tr><th>#</th><th>Step</th><th>Kind</th><th>Choice</th><th>Conf.</th><th>Reasoning</th><th>Time on step</th><th>At</th></tr></thead>
                              <tbody>
                                {r.trail.map((t) => (
                                  <tr key={t.order}>
                                    <td>{t.order}</td><td>{t.title}</td><td>{t.kind}</td>
                                    <td>{t.optionId ? <>{t.approved ? '✓ ' : ''}{t.option}</> : '—'}</td>
                                    <td>{t.confidence ?? '—'}</td>
                                    <td style={{ maxWidth: 260 }}>{t.explanation || '—'}</td>
                                    <td>{fmtDur(t.secs)}</td><td style={{ whiteSpace: 'nowrap' }}>{fmtTs(t.at)}</td>
                                  </tr>
                                ))}
                                {r.trail.length === 0 && <tr><td colSpan={8}>No steps recorded yet.</td></tr>}
                              </tbody>
                            </table>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
