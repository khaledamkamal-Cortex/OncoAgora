import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { currentRoles, Members } from '../lib/store'
import { useStore } from '../lib/useStore'
import { INFO_TYPES, newStep, newOption, emptyGraph, validateGraph, layoutGraph, uid } from '../lib/casegraph'
import { fileToTemplateDataUrl } from '../lib/certs'
import {
  listAllCases, createCase, updateCaseMeta, deleteCase, getDraft, saveDraft, publishCase, caseStats, getPublishedVersion
} from '../lib/caselab'

const KIND_ICON = { info: 'ℹ️', decision: '🔀', ending: '🏁' }
const STATUS_BADGE = { draft: 'badge-gold', submitted: 'badge-blue', approved: 'badge-purple', published: 'badge-green', archived: 'badge-red' }

export default function CaseBuilder() {
  useStore()
  const { member, isFaculty, canReview, isAdmin } = currentRoles()
  const [cases, setCases] = useState([])
  const [sel, setSel] = useState(null)        // selected case row
  const [params, setParams] = useSearchParams()
  const refresh = () => listAllCases().then(setCases)
  useEffect(() => { if (isFaculty) refresh() }, [isFaculty, member?.email])

  // Arriving with ?open=<caseId> (e.g. from the admin panel) opens that case directly.
  const openId = params.get('open')
  useEffect(() => {
    if (!openId || sel || cases.length === 0) return
    const c = cases.find((x) => String(x.id) === openId)
    if (c) { setSel(c); setParams({}, { replace: true }) }
  }, [openId, cases, sel])

  if (!member && !isFaculty) return <Guard msg="Log in with a faculty account to use the case builder." />
  if (!isFaculty) return <Guard msg="The case builder is available to faculty and administrators. Contact the admin team to request faculty access." />

  return (
    <>
      <div className="page-head">
        <div className="container">
          <Link to="/case-lab" style={{ color: '#fff', opacity: 0.85, fontSize: '0.9rem' }}>← Case Lab</Link>
          <h1 style={{ marginTop: 6 }}>Faculty Case Builder</h1>
          <p>Build branching cases without coding: steps, decisions, routes, endings — with validation before publication.</p>
          <Link to="/ai-case-builder" className="btn btn-gold btn-sm no-print" style={{ marginTop: 8 }}>✨ Draft or revise a case with AI</Link>
        </div>
      </div>
      <section className="section">
        <div className="container">
          {!sel
            ? <CaseList cases={cases} onOpen={setSel} onCreated={(c) => { refresh(); setSel(c) }} canReview={canReview} isAdmin={isAdmin} refresh={refresh} />
            : <Editor caseRow={sel} onBack={() => { setSel(null); refresh() }} onMeta={(patch) => setSel({ ...sel, ...patch })} canReview={canReview} isAdmin={isAdmin} />}
        </div>
      </section>
    </>
  )
}

function Guard({ msg }) {
  return <section className="section"><div className="container"><div className="empty">{msg}<div style={{ marginTop: 10 }}><Link to="/membership" className="btn btn-primary btn-sm">Membership</Link></div></div></div></section>
}

// ---------------------------------------------------------------------------
function CaseList({ cases, onOpen, onCreated, refresh, isAdmin }) {
  const blank = { title: '', cancer_type: '', topic: '', difficulty: 'Intermediate', est_minutes: 20, description: '' }
  const [form, setForm] = useState(blank)
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })
  const create = async (e) => {
    e.preventDefault()
    try { const c = await createCase({ ...form, est_minutes: Number(form.est_minutes) || 20 }); setForm(blank); onCreated(c) }
    catch (err) { alert(err.message) }
  }
  const duplicate = async (c) => {
    try {
      const copy = await createCase({ title: 'Copy of ' + c.title, cancer_type: c.cancer_type, topic: c.topic, difficulty: c.difficulty, est_minutes: c.est_minutes, description: c.description })
      const draft = await getDraft(c.id)
      if (draft) await saveDraft(copy.id, draft)
      refresh(); onOpen(copy)
    } catch (err) { alert(err.message) }
  }
  return (
    <div className="grid" style={{ gridTemplateColumns: '300px 1fr', gap: 20, alignItems: 'start' }}>
      <form className="form card" onSubmit={create}>
        <h3 style={{ margin: 0 }}>New case</h3>
        <div><label>Title</label><input value={form.title} onChange={set('title')} required /></div>
        <div className="form-row">
          <div><label>Cancer type</label><input value={form.cancer_type} onChange={set('cancer_type')} placeholder="Breast, Lung…" /></div>
          <div><label>Topic</label><input value={form.topic} onChange={set('topic')} /></div>
        </div>
        <div className="form-row">
          <div><label>Difficulty</label><select value={form.difficulty} onChange={set('difficulty')}><option>Beginner</option><option>Intermediate</option><option>Advanced</option></select></div>
          <div><label>Est. minutes</label><input type="number" min="5" value={form.est_minutes} onChange={set('est_minutes')} /></div>
        </div>
        <div><label>Short description</label><textarea rows={2} value={form.description} onChange={set('description')} /></div>
        <button className="btn btn-primary btn-sm" type="submit">Create draft case</button>
      </form>
      <div>
        <h3 style={{ marginBottom: 10 }}>Cases ({cases.length})</h3>
        {cases.length === 0 && <div className="empty">No cases yet — create the first one.</div>}
        {cases.map((c) => (
          <div key={c.id} className="card" style={{ marginBottom: 10, display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <div>
              <b>{c.title}</b> <span className={`badge ${STATUS_BADGE[c.status] || ''}`}>{c.status}</span>{c.is_demo && <span className="badge badge-blue" style={{ marginLeft: 4 }}>demo</span>}
              <div className="meta">{c.cancer_type || '—'} · {c.difficulty} · by {c.author_name}{c.current_version ? ` · published v${c.current_version}` : ''}</div>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button className="btn btn-primary btn-sm" onClick={() => onOpen(c)}>Open</button>
              <button className="btn btn-ghost btn-sm" onClick={() => duplicate(c)}>Duplicate</button>
              {isAdmin && <button className="btn btn-danger btn-sm" onClick={async () => { if (confirm(`Delete "${c.title}" and ALL its versions, attempts and discussion? This cannot be undone.`)) { await deleteCase(c.id); refresh() } }}>Delete</button>}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
function Editor({ caseRow, onBack, onMeta, canReview }) {
  const [graph, setGraph] = useState(null)
  const [selId, setSelId] = useState(null)
  const [tab, setTab] = useState('steps')
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [stats, setStats] = useState(null)

  useEffect(() => {
    getDraft(caseRow.id).then((g) => { const gg = g && g.steps ? g : emptyGraph(); setGraph(gg); setSelId(gg.startId) })
    caseStats(caseRow.id).then(setStats)
  }, [caseRow.id])

  const errors = useMemo(() => (graph ? validateGraph(graph) : []), [graph])

  if (!graph) return <div className="empty">Loading draft…</div>

  const mutate = (fn) => { setGraph((g) => { const ng = structuredClone(g); fn(ng); return ng }); setDirty(true) }
  const save = async () => {
    setBusy(true)
    try { await saveDraft(caseRow.id, graph); setDirty(false) } catch (e) { alert(e.message) } finally { setBusy(false) }
  }

  // Replace the working draft with the latest published version — the escape
  // hatch when draft edits broke the structure. Learners are never affected
  // either way; they always play the published snapshot.
  const restorePublished = async () => {
    if (!confirm(`Replace the draft with the content of published v${caseRow.current_version}? All draft edits since that version will be lost.`)) return
    setBusy(true)
    try {
      const v = await getPublishedVersion(caseRow.id)
      if (!v?.content) throw new Error('No published version found for this case.')
      await saveDraft(caseRow.id, v.content)
      setGraph(v.content); setDirty(false); setSelId(v.content.startId)
    } catch (e) { alert(e.message) } finally { setBusy(false) }
  }

  const addStep = (kind) => mutate((g) => { const s = newStep(kind); g.steps[s.id] = s; setSelId(s.id) })
  const removeStep = (id) => mutate((g) => {
    delete g.steps[id]
    for (const s of Object.values(g.steps)) {
      if (s.next === id) s.next = null
      for (const o of s.options || []) if (o.dest === id) o.dest = null
    }
    if (g.startId === id) g.startId = Object.keys(g.steps)[0] || null
    if (selId === id) setSelId(g.startId)
  })
  const duplicateStep = (id) => mutate((g) => {
    const c = structuredClone(g.steps[id]); c.id = uid(); c.title = c.title + ' (copy)'
    if (c.options) c.options = c.options.map((o) => ({ ...o, id: uid('o') }))
    g.steps[c.id] = c; setSelId(c.id)
  })

  const step = graph.steps[selId]
  const stepList = Object.values(graph.steps)

  const workflow = async (action) => {
    setBusy(true)
    try {
      if (dirty) await saveDraft(caseRow.id, graph).then(() => setDirty(false))
      if (action === 'submit') {
        if (!caseRow.fiction_confirmed) throw new Error('Please confirm the clinical material is fictional or de-identified first (checkbox below).')
        if (errors.length) throw new Error('Fix the validation errors before submitting.')
        await updateCaseMeta(caseRow.id, { status: 'submitted' }); onMeta({ status: 'submitted' })
      }
      if (action === 'approve') {
        const me = Members.current()
        await updateCaseMeta(caseRow.id, { status: 'approved', reviewer_name: me?.name || 'Reviewer', last_reviewed: new Date().toISOString().slice(0, 10) })
        onMeta({ status: 'approved', reviewer_name: me?.name })
      }
      if (action === 'publish') {
        await publishCase({ ...caseRow })
        onMeta({ status: 'published', current_version: (caseRow.current_version || 0) + 1 })
      }
      if (action === 'archive') { await updateCaseMeta(caseRow.id, { status: 'archived' }); onMeta({ status: 'archived' }) }
      if (action === 'draft') { await updateCaseMeta(caseRow.id, { status: 'draft' }); onMeta({ status: 'draft' }) }
    } catch (e) { alert(e.message) } finally { setBusy(false) }
  }

  return (
    <div>
      <div className="card" style={{ marginBottom: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <b>{caseRow.title}</b> <span className={`badge ${STATUS_BADGE[caseRow.status]}`}>{caseRow.status}</span>
          {caseRow.current_version > 0 && <span className="badge badge-purple" style={{ marginLeft: 4 }}>published v{caseRow.current_version}</span>}
          {stats && <span className="meta" style={{ marginLeft: 8 }}>{stats.starts} start(s) · {stats.completions} completion(s){stats.avg_confidence ? ` · mean confidence ${stats.avg_confidence}` : ''}</span>}
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button className={`btn btn-sm ${dirty ? 'btn-gold' : 'btn-ghost'}`} disabled={busy || !dirty} onClick={save}>{dirty ? '💾 Save draft' : 'Saved'}</button>
          {caseRow.current_version > 0 && (
            <button className="btn btn-ghost btn-sm" disabled={busy} onClick={restorePublished} title="Discard draft edits and reload the published version">↩ Restore from v{caseRow.current_version}</button>
          )}
          <button className="btn btn-ghost btn-sm" onClick={onBack}>← All cases</button>
        </div>
      </div>

      {errors.length > 0 && (
        <div className="alert alert-error"><b>Validation ({errors.length}):</b><ul style={{ margin: '4px 0 0 18px' }}>{errors.map((e, i) => <li key={i}>{e}</li>)}</ul></div>
      )}
      {errors.length === 0 && <div className="alert alert-success">✓ Structure valid — start set, all destinations connected, no loops, every route reaches an ending.</div>}

      <div className="tabs">
        {['steps', 'map', 'preview', 'workflow'].map((t) => (
          <button key={t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>{{ steps: '🧩 Steps', map: '🗺 Map', preview: '👁 Preview', workflow: '📋 Workflow' }[t]}</button>
        ))}
      </div>

      {tab === 'steps' && (
        <div className="grid" style={{ gridTemplateColumns: '260px 1fr', gap: 16, alignItems: 'start' }}>
          <div className="card" style={{ padding: 10 }}>
            <div style={{ display: 'flex', gap: 4, marginBottom: 8, flexWrap: 'wrap' }}>
              <button className="btn btn-ghost btn-sm" onClick={() => addStep('info')}>+ Info</button>
              <button className="btn btn-ghost btn-sm" onClick={() => addStep('decision')}>+ Decision</button>
              <button className="btn btn-ghost btn-sm" onClick={() => addStep('ending')}>+ Ending</button>
            </div>
            <div style={{ marginBottom: 8 }}>
              <label style={{ fontWeight: 600, fontSize: '0.78rem' }}>Feedback timing</label>
              <select value={graph.feedbackMode || 'immediate'} onChange={(e) => mutate((g) => { g.feedbackMode = e.target.value })} style={{ width: '100%', padding: 6, borderRadius: 8, border: '1.5px solid var(--border)' }}>
                <option value="immediate">After each decision</option>
                <option value="end">At the end of the case</option>
              </select>
            </div>
            {stepList.map((s) => (
              <div key={s.id} onClick={() => setSelId(s.id)}
                style={{ padding: '7px 9px', borderRadius: 8, cursor: 'pointer', marginBottom: 4, background: s.id === selId ? 'var(--purple-light)' : 'transparent', border: '1px solid ' + (s.id === selId ? 'var(--purple)' : 'var(--border)') }}>
                <span>{KIND_ICON[s.kind]}</span> {graph.startId === s.id && <span title="Start">🚩</span>} <span style={{ fontSize: '0.86rem' }}>{s.title || '(untitled)'}</span>
              </div>
            ))}
          </div>
          {step ? <StepEditor key={step.id} graph={graph} step={step} mutate={mutate}
            onDelete={() => { if (confirm('Delete this step? Connections to it will be cleared.')) removeStep(step.id) }}
            onDuplicate={() => duplicateStep(step.id)} /> : <div className="empty">Select a step.</div>}
        </div>
      )}

      {tab === 'map' && <CaseMap graph={graph} onSelect={(id) => { setSelId(id); setTab('steps') }} />}

      {tab === 'preview' && <PreviewPane graph={graph} />}

      {tab === 'workflow' && (
        <WorkflowPane caseRow={caseRow} canReview={canReview} errors={errors} busy={busy}
          onMeta={async (patch) => { await updateCaseMeta(caseRow.id, patch); onMeta(patch) }} run={workflow} />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
function StepEditor({ graph, step, mutate, onDelete, onDuplicate }) {
  const others = Object.values(graph.steps)
  const destSelect = (value, onChange) => (
    <select value={value || ''} onChange={onChange} style={{ padding: 6, borderRadius: 8, border: '1.5px solid var(--border)', maxWidth: 240 }}>
      <option value="">— choose destination —</option>
      {others.filter((s) => s.id !== step.id).map((s) => <option key={s.id} value={s.id}>{KIND_ICON[s.kind]} {s.title || s.id}</option>)}
    </select>
  )
  const edit = (fn) => mutate((g) => fn(g.steps[step.id], g))

  const uploadImage = async (e) => {
    const f = e.target.files?.[0]; if (!f) return
    try { const url = await fileToTemplateDataUrl(f); edit((s) => { s.image = url }) } catch (err) { alert(err.message) }
    e.target.value = ''
  }

  return (
    <div className="card form">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <h3 style={{ margin: 0 }}>{KIND_ICON[step.kind]} Edit step</h3>
        <div style={{ display: 'flex', gap: 6 }}>
          {graph.startId !== step.id && <button type="button" className="btn btn-ghost btn-sm" onClick={() => mutate((g) => { g.startId = step.id })}>🚩 Make start</button>}
          <button type="button" className="btn btn-ghost btn-sm" onClick={onDuplicate}>Duplicate</button>
          <button type="button" className="btn btn-danger btn-sm" onClick={onDelete}>Delete</button>
        </div>
      </div>
      <div className="form-row">
        <div><label>Title</label><input value={step.title} onChange={(e) => edit((s) => { s.title = e.target.value })} /></div>
        <div><label>Step type</label>
          <select value={step.kind} onChange={(e) => edit((s) => {
            s.kind = e.target.value
            if (s.kind === 'decision' && !s.options) { s.options = [newOption()]; delete s.next }
            if (s.kind !== 'decision') delete s.options
            if (s.kind === 'info' && s.next === undefined) s.next = null
            if (s.kind === 'ending') delete s.next
          })}>
            <option value="info">Information</option><option value="decision">Decision question</option><option value="ending">Ending</option>
          </select>
        </div>
      </div>
      <div><label>Content label</label>
        <select value={step.infoType} onChange={(e) => edit((s) => { s.infoType = e.target.value })}>
          {INFO_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>
      <div><label>{step.kind === 'decision' ? 'Question / clinical stem' : 'Content'}</label>
        <textarea rows={5} value={step.body} onChange={(e) => edit((s) => { s.body = e.target.value })} placeholder="Blank lines create paragraphs." /></div>
      <div><label>Image (optional)</label><input type="file" accept="image/*" onChange={uploadImage} />
        {step.image && <div style={{ marginTop: 6 }}><img src={step.image} alt="" style={{ maxWidth: 200, borderRadius: 8 }} /> <button type="button" className="btn btn-danger btn-sm" onClick={() => edit((s) => { s.image = null })}>Remove</button></div>}
      </div>
      <div><label>References (one per line)</label><textarea rows={2} value={step.refs || ''} onChange={(e) => edit((s) => { s.refs = e.target.value })} /></div>

      {step.kind === 'info' && (
        <div><label>Next step</label>{destSelect(step.next, (e) => edit((s) => { s.next = e.target.value || null }))}</div>
      )}

      {step.kind === 'decision' && (
        <div>
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginBottom: 8 }}>
            <label style={{ fontWeight: 500 }}><input type="checkbox" style={{ width: 'auto' }} checked={!!step.askExplanation} onChange={(e) => edit((s) => { s.askExplanation = e.target.checked })} /> Ask for a brief explanation</label>
            <label style={{ fontWeight: 500 }}><input type="checkbox" style={{ width: 'auto' }} checked={!!step.askConfidence} onChange={(e) => edit((s) => { s.askConfidence = e.target.checked })} /> Ask for a confidence rating</label>
            <label style={{ fontWeight: 500 }}><input type="checkbox" style={{ width: 'auto' }} checked={!!step.showPeers} onChange={(e) => edit((s) => { s.showPeers = e.target.checked })} /> Show peer aggregate after answering</label>
          </div>
          <label>Options</label>
          {(step.options || []).map((o, oi) => (
            <div key={o.id} className="card" style={{ background: 'var(--bg)', marginBottom: 8 }}>
              <div className="form-row">
                <div><label>Option text</label><input value={o.label} onChange={(e) => edit((s) => { s.options[oi].label = e.target.value })} /></div>
                <div><label>Leads to</label>{destSelect(o.dest, (e) => edit((s) => { s.options[oi].dest = e.target.value || null }))}</div>
              </div>
              <div><label>Faculty feedback for this option</label>
                <textarea rows={2} value={o.feedback} onChange={(e) => edit((s) => { s.options[oi].feedback = e.target.value })} /></div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 }}>
                <label style={{ fontWeight: 500 }}><input type="checkbox" style={{ width: 'auto' }} checked={!!o.approved} onChange={(e) => edit((s) => { s.options[oi].approved = e.target.checked })} /> Faculty-approved approach</label>
                {(step.options.length > 1) && <button type="button" className="btn btn-danger btn-sm" onClick={() => edit((s) => { s.options.splice(oi, 1) })}>Remove option</button>}
              </div>
            </div>
          ))}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => edit((s) => { s.options.push(newOption()) })}>+ Add option</button>
          <p className="form-note">Several options may be faculty-approved — use the feedback box to explain each approach's trade-offs. Options pointing to the same destination create a shared step.</p>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
function CaseMap({ graph, onSelect }) {
  const { nodes, edges, cols, rows } = layoutGraph(graph)
  const CW = 190, CH = 84, W = Math.max(cols * CW + 40, 400), H = Math.max(rows * CH + 40, 240)
  const pos = Object.fromEntries(nodes.map((n) => [n.id, { x: 20 + n.x * CW, y: 20 + n.y * CH }]))
  const fill = { info: '#e0f5f5', decision: '#fdf1d8', ending: '#eef7dd' }
  const strokeC = { info: '#0ea5a6', decision: '#f59e0b', ending: '#7cb518' }
  return (
    <div className="card" style={{ overflowX: 'auto' }}>
      <p className="form-note">The complete case structure. Click a node to edit it. 🚩 = start · 🔀 = decision · 🏁 = ending.</p>
      <svg width={W} height={H} style={{ minWidth: W }}>
        <defs><marker id="arr" markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto"><path d="M0,0 L7,3 L0,6 z" fill="#64748b" /></marker></defs>
        {edges.map((e, i) => {
          const a = pos[e.from], b = pos[e.to]; if (!a || !b) return null
          const x1 = a.x + 150, y1 = a.y + 28, x2 = b.x, y2 = b.y + 28
          const mx = (x1 + x2) / 2
          return <g key={i}>
            <path d={`M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`} fill="none" stroke="#64748b" strokeWidth="1.5" markerEnd="url(#arr)" />
            {e.label && <text x={mx} y={(y1 + y2) / 2 - 4} fontSize="9" fill="#64748b" textAnchor="middle">{e.label.slice(0, 22)}</text>}
          </g>
        })}
        {nodes.map((n) => {
          const p = pos[n.id]
          return (
            <g key={n.id} onClick={() => onSelect(n.id)} style={{ cursor: 'pointer' }}>
              <rect x={p.x} y={p.y} width="150" height="56" rx="10" fill={fill[n.step.kind]} stroke={strokeC[n.step.kind]} strokeWidth={graph.startId === n.id ? 3 : 1.5} />
              <text x={p.x + 8} y={p.y + 20} fontSize="11" fontWeight="700" fill="#1e2a66">
                {(graph.startId === n.id ? '🚩 ' : '') + KIND_ICON[n.step.kind] + ' ' + (n.step.title || n.id).slice(0, 18)}
              </text>
              <text x={p.x + 8} y={p.y + 38} fontSize="9" fill="#555">{n.step.kind}{n.step.kind === 'decision' ? ` · ${(n.step.options || []).length} options` : ''}</text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

// ---------------------------------------------------------------------------
function PreviewPane({ graph }) {
  const [nonce, setNonce] = useState(0)
  const errors = validateGraph(graph)
  if (errors.length) return <div className="alert alert-error">Fix the validation errors to preview the case as a learner.</div>
  return (
    <div>
      <div className="alert alert-info">👁 Previewing the current draft exactly as a learner will see it. Nothing is saved. <button className="btn btn-ghost btn-sm" style={{ marginLeft: 8 }} onClick={() => setNonce(nonce + 1)}>Restart preview</button></div>
      <PreviewRunner key={nonce} graph={graph} />
    </div>
  )
}

// A tiny self-contained preview runner (no persistence, no discussion).
function PreviewRunner({ graph }) {
  const [path, setPath] = useState([])
  const [current, setCurrent] = useState(graph.startId)
  const [pending, setPending] = useState(null)
  const steps = graph.steps
  const s = steps[current]
  if (!s && !pending) return <div className="alert alert-success">🏁 Preview finished — {path.filter((e) => e.optionId).length} decision(s) on this route.</div>
  return (
    <div>
      {path.map((e, i) => {
        const st = steps[e.stepId]; if (!st) return null
        const chosen = e.optionId ? (st.options || []).find((o) => o.id === e.optionId) : null
        return <div key={i} className="card" style={{ marginBottom: 10, opacity: 0.8 }}>
          <b>{st.title}</b>{chosen && <div className="meta">→ {chosen.label}</div>}
        </div>
      })}
      {pending ? (
        <div className="card" style={{ marginBottom: 10, borderLeft: '4px solid var(--gold)' }}>
          <b>Feedback:</b> <div style={{ whiteSpace: 'pre-line' }}>{pending.option.feedback || '(no feedback text)'}</div>
          <button className="btn btn-primary btn-sm" style={{ marginTop: 8 }} onClick={() => { setCurrent(pending.option.dest); setPending(null) }}>Continue →</button>
        </div>
      ) : s.kind === 'decision' ? (
        <div className="card">
          <b>{s.title}</b>
          <div style={{ whiteSpace: 'pre-line', margin: '6px 0' }}>{s.body}</div>
          {(s.options || []).map((o) => (
            <button key={o.id} className="btn btn-ghost btn-sm" style={{ display: 'block', marginBottom: 6, textAlign: 'left' }}
              onClick={() => {
                setPath([...path, { stepId: s.id, optionId: o.id }])
                if ((graph.feedbackMode || 'immediate') === 'immediate') setPending({ option: o })
                else setCurrent(o.dest)
              }}>{o.label}</button>
          ))}
        </div>
      ) : (
        <div className="card">
          <b>{s.title}</b>
          {s.image && <img src={s.image} alt="" style={{ maxWidth: '100%', borderRadius: 8, margin: '6px 0' }} />}
          <div style={{ whiteSpace: 'pre-line', margin: '6px 0' }}>{s.body}</div>
          <button className="btn btn-primary btn-sm" onClick={() => {
            setPath([...path, { stepId: s.id }])
            setCurrent(s.kind === 'ending' ? null : s.next)
          }}>{s.kind === 'ending' ? 'Finish' : 'Continue →'}</button>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
function WorkflowPane({ caseRow, canReview, errors, busy, onMeta, run }) {
  const st = caseRow.status
  return (
    <div className="card form">
      <h3 style={{ margin: 0 }}>Editorial workflow</h3>
      <p className="form-note">Draft → Submitted for review → Approved → Published → Archived. Publishing creates an immutable version; learner attempts stay tied to the version they started on.</p>
      <table className="data kv" style={{ width: '100%' }}>
        <tbody>
          <tr><th>Status</th><td><span className={`badge ${STATUS_BADGE[st]}`}>{st}</span></td></tr>
          <tr><th>Author</th><td>{caseRow.author_name || '—'}</td></tr>
          <tr><th>Reviewer</th><td>{caseRow.reviewer_name || '—'}</td></tr>
          <tr><th>Last reviewed</th><td>{caseRow.last_reviewed || '—'}</td></tr>
          <tr><th>Published version</th><td>{caseRow.current_version || 'none yet'}</td></tr>
        </tbody>
      </table>
      <label style={{ fontWeight: 500 }}>
        <input type="checkbox" style={{ width: 'auto' }} checked={!!caseRow.fiction_confirmed}
          onChange={(e) => onMeta({ fiction_confirmed: e.target.checked })} />
        {' '}I confirm all clinical material in this case is fictional or appropriately de-identified.
      </label>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {st === 'draft' && <button className="btn btn-primary" disabled={busy || errors.length > 0} onClick={() => run('submit')}>Submit for review</button>}
        {st === 'submitted' && canReview && <button className="btn btn-primary" disabled={busy} onClick={() => run('approve')}>✓ Approve</button>}
        {st === 'submitted' && <button className="btn btn-ghost" disabled={busy} onClick={() => run('draft')}>Back to draft</button>}
        {(st === 'approved' || st === 'published') && canReview && (
          <button className="btn btn-gold" disabled={busy || errors.length > 0} onClick={() => run('publish')}>
            🚀 Publish {caseRow.current_version ? `revision (v${caseRow.current_version + 1})` : '(v1)'}
          </button>
        )}
        {st === 'published' && <button className="btn btn-danger" disabled={busy} onClick={() => { if (confirm('Archive this case? It disappears from the learner library; attempts and versions are preserved.')) run('archive') }}>Archive</button>}
        {st === 'archived' && <button className="btn btn-ghost" disabled={busy} onClick={() => run('draft')}>Reopen as draft</button>}
      </div>
      {errors.length > 0 && <p className="form-note" style={{ color: 'var(--red)' }}>Submission and publication are blocked while validation errors remain.</p>}
    </div>
  )
}
