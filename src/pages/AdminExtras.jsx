import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabaseEnabled } from '../lib/supabase'
import { Members } from '../lib/store'
import { useNavigate } from 'react-router-dom'
import { listAllCases, createCase, caseStats, getPublishedVersion, optionCounts, listFaculty, addFaculty, removeFaculty } from '../lib/caselab'
import { listWebinars, saveWebinar, deleteWebinar, registrationCount, listRegistrations, zoomSetupStatus, localTimeString } from '../lib/webinars'

function Field({ label, children }) { return <div><label>{label}</label>{children}</div> }

// Quick case creation from the admin panel: creates the draft, then jumps
// straight into the Faculty Case Builder editor for that case.
function QuickCreateCase({ onCreated }) {
  const nav = useNavigate()
  const [open, setOpen] = useState(false)
  const blank = { title: '', cancer_type: '', topic: '', difficulty: 'Intermediate', est_minutes: 20, description: '' }
  const [form, setForm] = useState(blank)
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })
  const create = async (e) => {
    e.preventDefault(); setBusy(true)
    try {
      const c = await createCase({ ...form, est_minutes: Number(form.est_minutes) || 20 })
      setForm(blank); onCreated?.()
      nav('/case-builder?open=' + encodeURIComponent(c.id))
    } catch (err) { alert(err.message) } finally { setBusy(false) }
  }
  if (!open) return <button className="btn btn-outline" onClick={() => setOpen(true)}>＋ New case</button>
  return (
    <form className="form card" onSubmit={create} style={{ maxWidth: 560 }}>
      <h3 style={{ margin: 0 }}>New case</h3>
      <Field label="Title"><input value={form.title} onChange={set('title')} required autoFocus /></Field>
      <div className="form-row">
        <Field label="Cancer type"><input value={form.cancer_type} onChange={set('cancer_type')} placeholder="Breast, Lung…" /></Field>
        <Field label="Topic"><input value={form.topic} onChange={set('topic')} /></Field>
      </div>
      <div className="form-row">
        <Field label="Difficulty"><select value={form.difficulty} onChange={set('difficulty')}><option>Beginner</option><option>Intermediate</option><option>Advanced</option></select></Field>
        <Field label="Est. minutes"><input type="number" min="5" value={form.est_minutes} onChange={set('est_minutes')} /></Field>
      </div>
      <Field label="Short description"><textarea rows={2} value={form.description} onChange={set('description')} /></Field>
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create & open in builder'}</button>
        <button className="btn btn-ghost" type="button" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  )
}

// ---------------------------------------------------------------------------
// Admin → Case Lab: overview + faculty/reviewer role management
// ---------------------------------------------------------------------------
export function CasesAdmin() {
  const [cases, setCases] = useState([])
  const [stats, setStats] = useState({})
  const [faculty, setFaculty] = useState([])
  const [members, setMembers] = useState([])

  const refresh = async () => {
    const cs = await listAllCases()
    setCases(cs)
    const entries = await Promise.all(cs.map(async (c) => [c.id, await caseStats(c.id)]))
    setStats(Object.fromEntries(entries))
    if (supabaseEnabled) { setFaculty(await listFaculty()); setMembers(Members.all()) }
  }
  useEffect(() => { refresh() }, [])

  const grant = async (m, canReview) => {
    if (!m.user_id) return alert('This member has no linked account id.')
    try { await addFaculty(m.user_id, canReview); refresh() } catch (e) { alert(e.message) }
  }

  return (
    <>
      <h2 className="section-title" style={{ fontSize: '1.3rem' }}>Case Lab</h2>
      <div className="section-title-bar" />
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
        <Link to="/case-builder" className="btn btn-primary">🛠 Open Faculty Case Builder</Link>
      </div>
      <QuickCreateCase onCreated={refresh} />
      <div className="alert alert-info" style={{ marginTop: 12 }}>Cases are authored, reviewed and published in the Faculty Case Builder. This panel also manages who may author (faculty) and approve (reviewers).</div>

      <h3 style={{ margin: '14px 0 8px' }}>Cases overview</h3>
      <div className="table-wrap">
        <table className="data">
          <thead><tr><th>Case</th><th>Status</th><th>Version</th><th>Starts</th><th>Completions</th><th>Mean confidence</th></tr></thead>
          <tbody>
            {cases.map((c) => (
              <tr key={c.id}><td>{c.title}</td><td>{c.status}</td><td>{c.current_version || '—'}</td>
                <td>{stats[c.id]?.starts ?? '…'}</td><td>{stats[c.id]?.completions ?? '…'}</td><td>{stats[c.id]?.avg_confidence ?? '—'}</td></tr>
            ))}
            {cases.length === 0 && <tr><td colSpan={6}>No cases yet.</td></tr>}
          </tbody>
        </table>
      </div>

      {supabaseEnabled && (
        <>
          <h3 style={{ margin: '20px 0 8px' }}>Faculty &amp; reviewers</h3>
          {faculty.length > 0 && (
            <div className="table-wrap" style={{ marginBottom: 12 }}>
              <table className="data">
                <thead><tr><th>Name</th><th>Email</th><th>Role</th><th></th></tr></thead>
                <tbody>{faculty.map((f) => (
                  <tr key={f.user_id}><td>{f.name || '—'}</td><td>{f.email || f.user_id}</td>
                    <td>{f.can_review ? <span className="badge badge-purple">faculty + reviewer</span> : <span className="badge badge-blue">faculty</span>}</td>
                    <td>
                      <button className="btn btn-ghost btn-sm" onClick={() => grant({ user_id: f.user_id }, !f.can_review)}>{f.can_review ? 'Revoke reviewer' : 'Make reviewer'}</button>{' '}
                      <button className="btn btn-danger btn-sm" onClick={async () => { if (confirm('Remove faculty access?')) { await removeFaculty(f.user_id); refresh() } }}>Remove</button>
                    </td></tr>
                ))}</tbody>
              </table>
            </div>
          )}
          <details>
            <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Grant faculty access to a member…</summary>
            <div className="table-wrap" style={{ marginTop: 8 }}>
              <table className="data">
                <thead><tr><th>Member</th><th>Email</th><th></th></tr></thead>
                <tbody>{members.filter((m) => !faculty.some((f) => f.user_id === m.user_id)).map((m) => (
                  <tr key={m.id}><td>{m.name}</td><td>{m.email}</td>
                    <td><button className="btn btn-blue btn-sm" onClick={() => grant(m, false)}>Make faculty</button>{' '}
                      <button className="btn btn-ghost btn-sm" onClick={() => grant(m, true)}>Faculty + reviewer</button></td></tr>
                ))}</tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </>
  )
}

// ---------------------------------------------------------------------------
// Admin → Webinars
// ---------------------------------------------------------------------------
const BLANK = { title: '', description: '', speakers: '', moderator: '', starts_local: '', duration_min: 60, timezone_label: 'Africa/Cairo', zoom_webinar_id: '', zoom_passcode: '', registration_required: false, status: 'published', recording_url: '', resources_text: '', case_ids: [], is_demo: false }

export function WebinarsAdmin() {
  const [webinars, setWebinars] = useState([])
  const [cases, setCases] = useState([])
  const [counts, setCounts] = useState({})
  const [form, setForm] = useState(null)  // null = list view
  const [zoom, setZoom] = useState(null)
  const [regsFor, setRegsFor] = useState(null)
  const [regs, setRegs] = useState([])

  const refresh = async () => {
    const ws = await listWebinars()
    setWebinars(ws)
    setCases((await listAllCases()).filter((c) => c.status === 'published'))
    const entries = await Promise.all(ws.map(async (w) => [w.id, await registrationCount(w.id)]))
    setCounts(Object.fromEntries(entries))
  }
  useEffect(() => { refresh(); zoomSetupStatus().then(setZoom) }, [])

  const openEdit = (w) => {
    setForm(w ? {
      ...BLANK, ...w,
      starts_local: w.starts_at ? toLocalInput(w.starts_at) : '',
      resources_text: (w.resources || []).map((r) => `${r.title} | ${r.url}`).join('\n'),
      case_ids: w.case_ids || []
    } : { ...BLANK })
  }

  const save = async (e) => {
    e.preventDefault()
    try {
      const { starts_local, resources_text, ...rest } = form
      if (!starts_local) throw new Error('Set the date and time.')
      const row = {
        ...rest,
        starts_at: new Date(starts_local).toISOString(),
        duration_min: Number(form.duration_min) || 60,
        resources: resources_text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
          const [title, url] = l.split('|').map((s) => s.trim())
          return url ? { title, url } : { title: l, url: l }
        })
      }
      await saveWebinar(row)
      setForm(null); refresh()
    } catch (err) { alert(err.message) }
  }

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })

  if (form) {
    return (
      <>
        <h2 className="section-title" style={{ fontSize: '1.3rem' }}>{form.id ? 'Edit webinar' : 'New webinar'}</h2>
        <div className="section-title-bar" />
        <form className="form card" onSubmit={save}>
          <Field label="Title"><input value={form.title} onChange={set('title')} required /></Field>
          <Field label="Description"><textarea rows={3} value={form.description} onChange={set('description')} /></Field>
          <div className="form-row">
            <Field label="Speakers"><input value={form.speakers} onChange={set('speakers')} /></Field>
            <Field label="Moderator"><input value={form.moderator} onChange={set('moderator')} /></Field>
          </div>
          <div className="form-row">
            <Field label="Date & time (your local clock — stored as an absolute instant)"><input type="datetime-local" value={form.starts_local} onChange={set('starts_local')} required /></Field>
            <Field label="Event timezone label (shown to participants)">
              <select value={form.timezone_label} onChange={set('timezone_label')}>
                {['Africa/Cairo', 'Europe/London', 'Europe/Paris', 'Asia/Dubai', 'Asia/Riyadh', 'America/New_York', 'UTC'].map((z) => <option key={z}>{z}</option>)}
              </select>
            </Field>
          </div>
          <div className="form-row">
            <Field label="Duration (minutes)"><input type="number" min="15" value={form.duration_min} onChange={set('duration_min')} /></Field>
            <Field label="Status"><select value={form.status} onChange={set('status')}><option value="draft">Draft (hidden)</option><option value="published">Published</option><option value="cancelled">Cancelled</option></select></Field>
          </div>
          <div className="card" style={{ background: 'var(--bg)' }}>
            <h3 style={{ marginBottom: 6 }}>Zoom connection</h3>
            {zoom && (
              <p className="form-note" style={{ marginBottom: 8 }}>
                Meeting SDK: {zoom.sdkConfigured ? '✅ configured' : '❌ not configured'} · REST API (registrant tokens): {zoom.apiConfigured ? '✅ configured' : '❌ not configured'}
                {!zoom.reachable && ' · join service unreachable (deploys with the site — not available on the local dev server)'}
              </p>
            )}
            <div className="form-row">
              <Field label="Existing Zoom webinar ID (digits)"><input value={form.zoom_webinar_id} onChange={set('zoom_webinar_id')} placeholder="e.g. 83912345678" /></Field>
              <Field label="Passcode (if set in Zoom)"><input value={form.zoom_passcode} onChange={set('zoom_passcode')} /></Field>
            </div>
            <label style={{ fontWeight: 500 }}><input type="checkbox" style={{ width: 'auto' }} checked={form.registration_required} onChange={set('registration_required')} /> Zoom-side registration is required for this webinar</label>
          </div>
          <Field label="Recording URL (after the event — YouTube/Vimeo link)"><input value={form.recording_url} onChange={set('recording_url')} /></Field>
          <Field label="Preparatory reading / resources (one per line: Title | URL)"><textarea rows={3} value={form.resources_text} onChange={set('resources_text')} /></Field>
          <Field label="Linked Case Lab cases">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {cases.map((c) => (
                <label key={c.id} style={{ fontWeight: 400 }}>
                  <input type="checkbox" style={{ width: 'auto' }} checked={form.case_ids.includes(c.id)}
                    onChange={(e) => setForm({ ...form, case_ids: e.target.checked ? [...form.case_ids, c.id] : form.case_ids.filter((x) => x !== c.id) })} /> {c.title}
                </label>
              ))}
              {cases.length === 0 && <span className="form-note">No published cases yet.</span>}
            </div>
          </Field>
          <label style={{ fontWeight: 500 }}><input type="checkbox" style={{ width: 'auto' }} checked={form.is_demo} onChange={set('is_demo')} /> Mark as demo event</label>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-primary" type="submit">Save event</button>
            <button className="btn btn-ghost" type="button" onClick={() => setForm(null)}>Cancel</button>
          </div>
        </form>
      </>
    )
  }

  return (
    <>
      <h2 className="section-title" style={{ fontSize: '1.3rem' }}>Webinars</h2>
      <div className="section-title-bar" />
      {zoom && !zoom.sdkConfigured && (
        <div className="alert alert-error">
          ⚙️ <b>Zoom setup required for embedded joining.</b> In Vercel → Project → Settings → Environment Variables add:
          <ul style={{ margin: '4px 0 0 18px' }}>
            <li><code>ZOOM_SDK_CLIENT_ID</code> + <code>ZOOM_SDK_CLIENT_SECRET</code> — from a <b>Meeting SDK</b> app on marketplace.zoom.us (required)</li>
            <li><code>ZOOM_S2S_ACCOUNT_ID</code> + <code>ZOOM_S2S_CLIENT_ID</code> + <code>ZOOM_S2S_CLIENT_SECRET</code> — from a <b>Server-to-Server OAuth</b> app with webinar scopes (only for webinars requiring Zoom registration)</li>
          </ul>
          The Zoom account also needs a <b>Zoom Webinars license</b>. Until then, event pages work and show a "Zoom setup required" state on join.
        </div>
      )}
      <button className="btn btn-primary btn-sm" style={{ marginBottom: 12 }} onClick={() => openEdit(null)}>+ New event</button>
      <div className="table-wrap">
        <table className="data">
          <thead><tr><th>Event</th><th>When</th><th>Status</th><th>Zoom</th><th>Registrations</th><th></th></tr></thead>
          <tbody>
            {webinars.map((w) => (
              <tr key={w.id}>
                <td>{w.title}{w.is_demo && <span className="badge badge-blue" style={{ marginLeft: 4 }}>demo</span>}</td>
                <td>{localTimeString(w)}</td><td>{w.status}</td>
                <td>{w.zoom_webinar_id ? `#${w.zoom_webinar_id}` : <span className="badge badge-gold">none attached</span>}</td>
                <td>{counts[w.id] ?? '…'} {Number(counts[w.id]) > 0 && <button className="btn btn-ghost btn-sm" onClick={async () => { setRegsFor(w); setRegs(await listRegistrations(w.id)) }}>view</button>}</td>
                <td>
                  <button className="btn btn-ghost btn-sm" onClick={() => openEdit(w)}>Edit</button>{' '}
                  <button className="btn btn-danger btn-sm" onClick={async () => { if (confirm('Delete this event and its registrations?')) { await deleteWebinar(w.id); refresh() } }}>Delete</button>
                </td>
              </tr>
            ))}
            {webinars.length === 0 && <tr><td colSpan={6}>No events yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {regsFor && (
        <div className="card" style={{ marginTop: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}><h3>Registrations — {regsFor.title}</h3><button className="btn btn-ghost btn-sm" onClick={() => setRegsFor(null)}>✕</button></div>
          <div className="table-wrap" style={{ marginTop: 8 }}>
            <table className="data"><thead><tr><th>Name</th><th>Email</th><th>Registered</th></tr></thead>
              <tbody>{regs.map((r) => <tr key={r.id}><td>{r.name}</td><td>{r.email}</td><td>{(r.created_at || '').slice(0, 10)}</td></tr>)}</tbody></table>
          </div>
        </div>
      )}
    </>
  )
}

function toLocalInput(iso) {
  const d = new Date(iso)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

// ---------------------------------------------------------------------------
// Admin → Reports
// ---------------------------------------------------------------------------
export function ReportsAdmin() {
  const [cases, setCases] = useState([])
  const [stats, setStats] = useState({})
  const [sel, setSel] = useState('')
  const [decisions, setDecisions] = useState(null)
  const [webinars, setWebinars] = useState([])
  const [regCounts, setRegCounts] = useState({})

  useEffect(() => {
    (async () => {
      const cs = await listAllCases(); setCases(cs)
      setStats(Object.fromEntries(await Promise.all(cs.map(async (c) => [c.id, await caseStats(c.id)]))))
      const ws = await listWebinars(); setWebinars(ws)
      setRegCounts(Object.fromEntries(await Promise.all(ws.map(async (w) => [w.id, await registrationCount(w.id)]))))
    })()
  }, [])

  useEffect(() => {
    if (!sel) { setDecisions(null); return }
    (async () => {
      const v = await getPublishedVersion(sel)
      if (!v) { setDecisions([]); return }
      const steps = Object.values(v.content.steps).filter((s) => s.kind === 'decision')
      const rows = await Promise.all(steps.map(async (s) => ({ step: s, counts: await optionCounts(v.id, s.id) })))
      setDecisions(rows)
    })()
  }, [sel])

  return (
    <>
      <h2 className="section-title" style={{ fontSize: '1.3rem' }}>Reports</h2>
      <div className="section-title-bar" />

      <h3 style={{ margin: '10px 0 8px' }}>Case Lab</h3>
      <p className="form-note" style={{ marginBottom: 8 }}>Counts include anonymous guest attempts (no identity collected) alongside logged-in members.</p>
      <div className="table-wrap" style={{ marginBottom: 14 }}>
        <table className="data">
          <thead><tr><th>Case</th><th>Starts</th><th>Completions</th><th>Completion rate</th><th>Mean confidence</th></tr></thead>
          <tbody>{cases.map((c) => {
            const s = stats[c.id] || {}
            const rate = s.starts > 0 ? Math.round((s.completions / s.starts) * 100) + '%' : '—'
            return <tr key={c.id}><td>{c.title}</td><td>{s.starts ?? '…'}</td><td>{s.completions ?? '…'}</td><td>{rate}</td><td>{s.avg_confidence ?? '—'}</td></tr>
          })}</tbody>
        </table>
      </div>

      <h3 style={{ margin: '10px 0 8px' }}>Decision-point breakdown</h3>
      <select value={sel} onChange={(e) => setSel(e.target.value)} style={{ padding: 8, borderRadius: 8, border: '1.5px solid var(--border)', marginBottom: 10 }}>
        <option value="">Choose a published case…</option>
        {cases.filter((c) => c.status === 'published').map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
      </select>
      {decisions && decisions.map(({ step, counts }) => {
        const total = counts.reduce((s, r) => s + Number(r.n), 0)
        return (
          <div key={step.id} className="card" style={{ marginBottom: 10 }}>
            <b>{step.title}</b> <span className="meta">{total} answer{total === 1 ? '' : 's'}</span>
            {(step.options || []).map((o) => {
              const n = Number((counts.find((r) => r.option_id === o.id) || {}).n || 0)
              const pct = total ? Math.round((n / total) * 100) : 0
              return <div key={o.id} style={{ margin: '6px 0' }}>
                <div style={{ fontSize: '0.85rem' }}>{o.approved ? '✓ ' : ''}{o.label} — {n} ({pct}%)</div>
                <div className="progress-bar"><div style={{ width: `${pct}%` }} /></div>
              </div>
            })}
          </div>
        )
      })}

      <h3 style={{ margin: '16px 0 8px' }}>Webinars</h3>
      <div className="table-wrap">
        <table className="data">
          <thead><tr><th>Event</th><th>When</th><th>Portal registrations</th></tr></thead>
          <tbody>{webinars.map((w) => <tr key={w.id}><td>{w.title}</td><td>{localTimeString(w)}</td><td>{regCounts[w.id] ?? '…'}</td></tr>)}</tbody>
        </table>
      </div>
      <p className="form-note" style={{ marginTop: 8 }}>Registrations are portal sign-ups. Verified attendance requires Zoom's participant reports (Server-to-Server API) and is not yet integrated — a join-button click is never counted as attendance.</p>
    </>
  )
}
