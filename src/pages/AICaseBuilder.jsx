import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { currentRoles } from '../lib/store'
import { useStore } from '../lib/useStore'
import { fileToTemplateDataUrl } from '../lib/certs'
import { listAllCases, createCase, getDraft, saveDraft } from '../lib/caselab'
import { aiStatus, aiGenerateCase, aiReviseCase, aiSearchImages, applyImages } from '../lib/ai'
import { infoTypeLabel } from '../lib/casegraph'

const KIND_ICON = { info: 'ℹ️', decision: '🔀', ending: '🏁' }

// BFS play order for the outline preview.
function orderSteps(graph) {
  const steps = graph?.steps || {}
  const seen = new Set()
  const out = []
  const q = [graph?.startId]
  while (q.length) {
    const id = q.shift()
    if (!id || seen.has(id) || !steps[id]) continue
    seen.add(id)
    out.push(steps[id])
    const s = steps[id]
    if (s.kind === 'decision') (s.options || []).forEach((o) => q.push(o.dest))
    else if (s.next) q.push(s.next)
  }
  Object.values(steps).forEach((s) => { if (!seen.has(s.id)) out.push(s) })
  return out
}

function parseDataUrl(dataUrl) {
  const m = /^data:(image\/[\w.+-]+);base64,(.+)$/.exec(dataUrl)
  return m ? { media_type: m[1], data: m[2] } : null
}

// ---------------------------------------------------------------------------
// Image manager: upload + open-source search; produces the image list that is
// sent to the AI and later substituted into the generated steps.
// ---------------------------------------------------------------------------
function ImageManager({ images, setImages }) {
  const [q, setQ] = useState('')
  const [source, setSource] = useState('openverse')
  const [hits, setHits] = useState(null)
  const [picked, setPicked] = useState({})
  const [busy, setBusy] = useState(false)

  const upload = async (e) => {
    const files = [...(e.target.files || [])]
    e.target.value = ''
    if (images.length + files.length > 6) return alert('Up to 6 images per case (keeps the request small enough).')
    for (const f of files) {
      try {
        const dataUrl = await fileToTemplateDataUrl(f)
        const parsed = parseDataUrl(dataUrl)
        if (!parsed) throw new Error('Unsupported image format.')
        const id = 'img' + (Date.now() % 100000) + Math.floor(Math.random() * 100)
        setImages((list) => [...list, { id, caption: '', src: dataUrl, ...parsed, uploaded: true }])
      } catch (err) { alert(err.message) }
    }
  }

  const search = async (e) => {
    e?.preventDefault()
    if (q.trim().length < 3) return
    setBusy(true); setHits(null); setPicked({})
    try { setHits((await aiSearchImages(q.trim(), source)).results) }
    catch (err) { alert(err.message); setHits([]) }
    finally { setBusy(false) }
  }

  const addPicked = () => {
    const chosen = (hits || []).filter((h) => picked[h.id])
    if (images.length + chosen.length > 6) return alert('Up to 6 images per case.')
    setImages((list) => [...list, ...chosen.map((h) => ({
      id: 'img' + (Date.now() % 100000) + Math.floor(Math.random() * 100),
      caption: '', src: h.src, title: h.title, attribution: h.attribution, link: h.link
    }))])
    setHits(null); setPicked({}); setQ('')
  }

  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <b>Case images</b> <span className="meta">optional — upload your own (de-identified) or search open sources; the AI places them at the right steps</span>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 8, alignItems: 'center' }}>
        <label className="btn btn-ghost btn-sm" style={{ cursor: 'pointer' }}>
          ⬆ Upload images<input type="file" accept="image/*" multiple style={{ display: 'none' }} onChange={upload} />
        </label>
        <form onSubmit={search} style={{ display: 'flex', gap: 6, flex: 1, minWidth: 260 }}>
          <input placeholder="Search open sources… e.g. HER2 breast cancer mammogram" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 1 }} />
          <select value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="openverse">Openverse (CC images)</option>
            <option value="commons">Wikimedia Commons</option>
          </select>
          <button className="btn btn-blue btn-sm" type="submit" disabled={busy}>{busy ? '…' : '🔍 Search'}</button>
        </form>
      </div>

      {hits && (
        <div style={{ marginTop: 10 }}>
          {hits.length === 0 ? <div className="empty">No open-source images found for this query.</div> : (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 8 }}>
                {hits.map((h) => (
                  <div key={h.id} onClick={() => setPicked({ ...picked, [h.id]: !picked[h.id] })}
                    style={{ cursor: 'pointer', border: picked[h.id] ? '3px solid var(--purple)' : '1px solid var(--border)', borderRadius: 8, overflow: 'hidden', position: 'relative' }}>
                    <img src={h.thumb} alt="" loading="lazy" style={{ width: '100%', height: 90, objectFit: 'cover', display: 'block' }} />
                    <div style={{ fontSize: '0.68rem', padding: '3px 5px', lineHeight: 1.25, maxHeight: 48, overflow: 'hidden' }}>{h.title}</div>
                    {picked[h.id] && <span style={{ position: 'absolute', top: 4, right: 4 }} className="badge badge-purple">✓</span>}
                  </div>
                ))}
              </div>
              <button className="btn btn-primary btn-sm" style={{ marginTop: 8 }} type="button" onClick={addPicked}
                disabled={!Object.values(picked).some(Boolean)}>Add selected images</button>
            </>
          )}
        </div>
      )}

      {images.length > 0 && (
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 10 }}>
          {images.map((im) => (
            <div key={im.id} style={{ width: 150 }}>
              <img src={im.src} alt="" style={{ width: '100%', height: 100, objectFit: 'cover', borderRadius: 8, border: '1px solid var(--border)' }} />
              <input placeholder="Caption (helps the AI)" value={im.caption}
                onChange={(e) => setImages((list) => list.map((x) => x.id === im.id ? { ...x, caption: e.target.value } : x))}
                style={{ width: '100%', fontSize: '0.75rem', marginTop: 4 }} />
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="meta" style={{ fontSize: '0.68rem' }}>{im.uploaded ? 'uploaded' : 'open source'}</span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setImages((list) => list.filter((x) => x.id !== im.id))}>✕</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// Compact preview of a generated graph.
function Outline({ graph, images }) {
  const steps = useMemo(() => orderSteps(graph), [graph])
  const byId = Object.fromEntries((images || []).map((im) => [im.id, im]))
  return (
    <div style={{ maxHeight: 420, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 10, padding: 12 }}>
      {steps.map((s) => (
        <div key={s.id} style={{ marginBottom: 10, paddingBottom: 8, borderBottom: '1px dashed var(--border)' }}>
          <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>
            {KIND_ICON[s.kind]} {s.title} <span className="meta" style={{ fontWeight: 400 }}>{s.kind === 'info' ? infoTypeLabel(s.infoType) : s.kind}</span>
            {s.imageRef && byId[s.imageRef] && <span className="badge badge-blue" style={{ marginLeft: 6 }}>🖼 image</span>}
          </div>
          <div style={{ fontSize: '0.8rem', color: '#555', whiteSpace: 'pre-wrap' }}>{(s.body || '').slice(0, 220)}{(s.body || '').length > 220 ? '…' : ''}</div>
          {s.kind === 'decision' && (s.options || []).map((o) => (
            <div key={o.id} style={{ fontSize: '0.8rem', marginLeft: 14 }}>{o.approved ? '✅' : '▫️'} {o.label}</div>
          ))}
        </div>
      ))}
    </div>
  )
}

function ResultPanel({ result, images, busy, onRefine, onAccept, acceptLabel }) {
  const [note, setNote] = useState('')
  if (!result) return null
  const stepCount = Object.keys(result.graph?.steps || {}).length
  const decisions = Object.values(result.graph?.steps || {}).filter((s) => s.kind === 'decision').length
  return (
    <div className="card" style={{ marginTop: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <div>
          <b>{result.meta?.title || 'Generated case'}</b>
          <div className="meta">{stepCount} steps · {decisions} decision points{result.meta ? ` · ${result.meta.difficulty} · ~${result.meta.est_minutes} min` : ''}</div>
        </div>
        <button className="btn btn-primary" onClick={onAccept} disabled={busy}>{acceptLabel}</button>
      </div>
      {result.warnings?.length > 0 && (
        <div className="alert alert-error" style={{ marginTop: 8 }}>
          ⚠ The validator still flags {result.warnings.length} issue{result.warnings.length === 1 ? '' : 's'} (fix in the builder before publishing):
          <ul style={{ margin: '4px 0 0 18px' }}>{result.warnings.slice(0, 6).map((w, i) => <li key={i}>{w}</li>)}</ul>
        </div>
      )}
      {result.meta?.description && <p style={{ fontSize: '0.88rem', margin: '8px 0' }}>{result.meta.description}</p>}
      <div style={{ marginTop: 8 }}><Outline graph={result.graph} images={images} /></div>
      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
        <input placeholder="Refine with a note… e.g. add a germline testing branch, make option feedback shorter" value={note} onChange={(e) => setNote(e.target.value)} style={{ flex: 1 }} />
        <button className="btn btn-gold" disabled={busy || note.trim().length < 5} onClick={() => { onRefine(note.trim()); setNote('') }}>
          {busy ? 'Working…' : '✨ Refine'}
        </button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
export default function AICaseBuilder() {
  useStore()
  const nav = useNavigate()
  const { member, isFaculty } = currentRoles()
  const [status, setStatus] = useState(null)
  const [tab, setTab] = useState('new')
  const [images, setImages] = useState([])
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)

  // New-case form
  const [brief, setBrief] = useState('')
  const [prefs, setPrefs] = useState({ cancer_type: '', topic: '', difficulty: 'Intermediate', est_minutes: 15, audience: 'Practising oncologists' })

  // Improve-existing form
  const [cases, setCases] = useState([])
  const [selId, setSelId] = useState('')
  const [instruction, setInstruction] = useState('')

  useEffect(() => { aiStatus().then(setStatus) }, [])
  useEffect(() => { if (isFaculty) listAllCases().then(setCases) }, [isFaculty, member?.email])

  if (!isFaculty) {
    return <section className="section"><div className="container"><div className="empty">The AI case builder is available to faculty and administrators. <Link to="/membership">Log in</Link> with a faculty account.</div></div></section>
  }

  const sendImages = () => images.map(({ id, caption, media_type, data, title, attribution }) => ({ id, caption, media_type, data, title: title || attribution }))

  const generate = async () => {
    setBusy(true); setResult(null)
    try {
      const r = await aiGenerateCase({ brief, meta: prefs, images: sendImages() })
      setResult(r)
    } catch (e) { alert(e.message) } finally { setBusy(false) }
  }

  const refine = async (note) => {
    if (!result) return
    setBusy(true)
    try {
      const r = await aiReviseCase({ graph: result.graph, instruction: note, meta: result.meta, images: sendImages() })
      setResult({ ...r, meta: r.meta || result.meta })
    } catch (e) { alert(e.message) } finally { setBusy(false) }
  }

  const revise = async () => {
    setBusy(true); setResult(null)
    try {
      const draft = await getDraft(selId)
      if (!draft) throw new Error('This case has no draft content yet.')
      const caseRow = cases.find((c) => c.id === selId)
      const r = await aiReviseCase({ graph: draft, instruction, meta: caseRow ? { title: caseRow.title } : undefined, images: sendImages() })
      setResult(r)
    } catch (e) { alert(e.message) } finally { setBusy(false) }
  }

  const acceptNew = async () => {
    try {
      const m = result.meta || {}
      const c = await createCase({
        title: m.title || 'AI-generated case', description: m.description || '',
        cancer_type: m.cancer_type || prefs.cancer_type, topic: m.topic || prefs.topic,
        difficulty: m.difficulty || prefs.difficulty, est_minutes: m.est_minutes || Number(prefs.est_minutes) || 15
      })
      await saveDraft(c.id, applyImages(result.graph, images))
      nav('/case-builder?open=' + encodeURIComponent(c.id))
    } catch (e) { alert(e.message) }
  }

  const acceptRevision = async () => {
    try {
      await saveDraft(selId, applyImages(result.graph, images))
      nav('/case-builder?open=' + encodeURIComponent(selId))
    } catch (e) { alert(e.message) }
  }

  const set = (k) => (e) => setPrefs({ ...prefs, [k]: e.target.value })

  return (
    <>
      <div className="page-head">
        <div className="container">
          <Link to="/case-builder" style={{ color: '#fff', opacity: 0.85, fontSize: '0.9rem' }}>← Faculty Case Builder</Link>
          <h1 style={{ marginTop: 6 }}>✨ AI Case Builder</h1>
          <p>Describe the case you want — with your images or open-source figures — and get a complete branching case to review and edit.</p>
        </div>
      </div>
      <section className="section">
        <div className="container">
          {status && !status.reachable && <div className="alert alert-error">The AI service deploys with the live site — it is not available on this local dev server.</div>}
          {status?.reachable && status.configured === false && (
            <div className="alert alert-error">⚙️ <b>AI builder setup required.</b> In Vercel → Project → Settings → Environment Variables add <code>ANTHROPIC_API_KEY</code> (from an Anthropic Console account at platform.claude.com), then redeploy.</div>
          )}

          <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
            <button className={`btn btn-sm ${tab === 'new' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => { setTab('new'); setResult(null) }}>✨ New case</button>
            <button className={`btn btn-sm ${tab === 'edit' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => { setTab('edit'); setResult(null) }}>🛠 Improve an existing case</button>
          </div>

          <ImageManager images={images} setImages={setImages} />

          {tab === 'new' ? (
            <div className="card form">
              <div className="form-row">
                <div><label>Cancer type</label><input value={prefs.cancer_type} onChange={set('cancer_type')} placeholder="Breast, Lung, GI…" /></div>
                <div><label>Topic</label><input value={prefs.topic} onChange={set('topic')} placeholder="e.g. Adjuvant therapy" /></div>
              </div>
              <div className="form-row">
                <div><label>Difficulty</label><select value={prefs.difficulty} onChange={set('difficulty')}><option>Beginner</option><option>Intermediate</option><option>Advanced</option></select></div>
                <div><label>Target duration (minutes)</label><input type="number" min="5" max="45" value={prefs.est_minutes} onChange={set('est_minutes')} /></div>
                <div><label>Audience</label><input value={prefs.audience} onChange={set('audience')} /></div>
              </div>
              <div>
                <label>Case brief — the more clinical detail, the better the case</label>
                <textarea rows={7} value={brief} onChange={(e) => setBrief(e.target.value)}
                  placeholder={'Describe the patient, the decisions you want learners to face, the teaching goals and the traps.\n\nExample: A 55-year-old with resectable gastric adenocarcinoma. I want learners to choose between perioperative FLOT and upfront surgery, handle the MSI-high result that comes back mid-pathway, and decide on adjuvant therapy. Trap: giving FLOT without checking MSI. End with 3 endings.'} />
              </div>
              <button className="btn btn-primary" disabled={busy || brief.trim().length < 20} onClick={generate}>
                {busy ? '🧠 Designing the case… this takes a minute or two' : '✨ Generate case'}
              </button>
            </div>
          ) : (
            <div className="card form">
              <div><label>Case to improve</label>
                <select value={selId} onChange={(e) => { setSelId(e.target.value); setResult(null) }}>
                  <option value="">Choose a case…</option>
                  {cases.map((c) => <option key={c.id} value={c.id}>{c.title} ({c.status})</option>)}
                </select>
              </div>
              <div>
                <label>What should change?</label>
                <textarea rows={5} value={instruction} onChange={(e) => setInstruction(e.target.value)}
                  placeholder={'e.g. Add a branch for patients who decline chemotherapy that still works through endocrine therapy and CDK4/6 inhibitor choice. Update the references to ESMO 2026. Attach the uploaded CT image to the imaging step.'} />
              </div>
              <p className="form-note">The AI edits the <b>draft</b>. The published version stays untouched until you review the result in the builder and publish.</p>
              <button className="btn btn-primary" disabled={busy || !selId || instruction.trim().length < 10} onClick={revise}>
                {busy ? '🧠 Revising… this takes a minute or two' : '✨ Revise case'}
              </button>
            </div>
          )}

          <ResultPanel result={result} images={images} busy={busy} onRefine={refine}
            onAccept={tab === 'new' ? acceptNew : acceptRevision}
            acceptLabel={tab === 'new' ? '✔ Create case & open in builder' : '✔ Save to draft & open in builder'} />
        </div>
      </section>
    </>
  )
}
