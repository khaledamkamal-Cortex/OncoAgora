import { useEffect, useState } from 'react'
import { useParams, Link } from 'react-router-dom'
import { Members, currentRoles } from '../lib/store'
import { useStore } from '../lib/useStore'
import { infoTypeLabel } from '../lib/casegraph'
import {
  getCase, getPublishedVersion, getVersionById, myAttempts, startAttempt, saveAttempt,
  optionCounts, listComments, addComment, moderateComment, deleteComment
} from '../lib/caselab'
import { listWebinars, localTimeString } from '../lib/webinars'

// ---------------------------------------------------------------------------
// Case player: progressive reveal along the learner's chosen route.
// Modes: intro → playing (attempt saved continuously) → summary; plus an
// "explore" mode after completion that never writes to the saved attempt.
// ---------------------------------------------------------------------------
export default function CasePlayer() {
  useStore()
  const { caseId } = useParams()
  const member = Members.current()
  const [caseRow, setCaseRow] = useState(undefined)
  const [version, setVersion] = useState(null)       // latest published (for new attempts)
  const [attempts, setAttempts] = useState([])
  const [screen, setScreen] = useState('intro')      // intro | playing | summary | explore
  const [attempt, setAttempt] = useState(null)       // active saved attempt
  const [playVersion, setPlayVersion] = useState(null) // version the active attempt is pinned to
  const [explorePath, setExplorePath] = useState(null) // {path:[], current}
  const [comments, setComments] = useState([])
  const [relatedWebinars, setRelatedWebinars] = useState([])

  useEffect(() => {
    let on = true
    Promise.all([getCase(caseId), getPublishedVersion(caseId), myAttempts(), listComments(caseId), listWebinars()])
      .then(([c, v, at, cm, ws]) => {
        if (!on) return
        setCaseRow(c || null); setVersion(v)
        setAttempts(at.filter((a) => a.case_id === caseId))
        setComments(cm)
        setRelatedWebinars((ws || []).filter((w) => (w.case_ids || []).includes(caseId) && w.status === 'published'))
      })
    return () => { on = false }
  }, [caseId, member?.email])

  const refreshComments = () => listComments(caseId).then(setComments)

  if (caseRow === undefined) return <section className="section"><div className="container"><div className="empty">Loading case…</div></div></section>
  if (!caseRow || !version) return <section className="section"><div className="container"><div className="empty">Case not found or not published. <Link to="/case-lab">Back to the Case Lab</Link></div></div></section>

  const inProgress = attempts.find((a) => a.status === 'in_progress')
  const completed = attempts.filter((a) => a.status === 'completed')

  const begin = async (resume) => {
    let a = resume ? inProgress : null
    if (!a) {
      a = await startAttempt(caseRow, version)
      setAttempts((prev) => [a, ...prev])
    }
    const v = a.version_id === version.id ? version : await getVersionById(a.version_id)
    setPlayVersion(v || version)
    setAttempt(a)
    setScreen('playing')
  }

  const reviewAttempt = async (a) => {
    const v = a.version_id === version.id ? version : await getVersionById(a.version_id)
    setPlayVersion(v || version)
    setAttempt(a)
    setScreen('summary')
  }

  const explore = async (a) => {
    const v = a && a.version_id !== version.id ? await getVersionById(a.version_id) : version
    setPlayVersion(v || version)
    setExplorePath({ path: [], current: (v || version).content.startId })
    setScreen('explore')
  }

  return (
    <>
      <div className="page-head">
        <div className="container">
          <Link to="/case-lab" style={{ color: '#fff', opacity: 0.85, fontSize: '0.9rem' }}>← Case Lab</Link>
          <h1 style={{ marginTop: 6 }}>{caseRow.title}</h1>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
            {caseRow.cancer_type && <span className="badge badge-gold">{caseRow.cancer_type}</span>}
            <span className="badge badge-gold">{caseRow.difficulty}</span>
            {caseRow.is_demo && <span className="badge badge-blue">DEMO CASE</span>}
          </div>
        </div>
      </div>
      <section className="section">
        <div className="container" style={{ maxWidth: 860 }}>
          <div className="alert alert-info" style={{ fontSize: '0.85rem' }}>
            Educational simulation with fictional or de-identified material. Simulated outcomes are teaching tools — never predictions for real patients.
          </div>

          {screen === 'intro' && (
            <IntroScreen caseRow={caseRow} member={member} inProgress={inProgress} completed={completed}
              relatedWebinars={relatedWebinars} onStart={() => begin(false)} onResume={() => begin(true)}
              onReview={reviewAttempt} onExplore={() => explore(completed[0])} />
          )}

          {screen === 'playing' && attempt && playVersion && (
            <Runner key={attempt.id} graph={playVersion.content} versionId={playVersion.id}
              initial={{ path: attempt.path || [], current: attempt.current_step || playVersion.content.startId }}
              readonlyExplore={false}
              onPersist={async (path, current, done) => {
                const updated = { ...attempt, path, current_step: current, status: done ? 'completed' : 'in_progress' }
                setAttempt(updated)
                await saveAttempt(updated)
                if (done) { setAttempts((prev) => prev.map((x) => x.id === updated.id ? updated : x)); setScreen('summary') }
              }}
              caseId={caseId} comments={comments} refreshComments={refreshComments} member={member} />
          )}

          {screen === 'explore' && explorePath && playVersion && (
            <>
              <div className="alert alert-success">🧭 <b>Explore mode</b> — try alternative pathways freely. Nothing here changes your saved attempt.</div>
              <Runner key="explore" graph={playVersion.content} versionId={playVersion.id}
                initial={explorePath} readonlyExplore
                onPersist={(path, current, done) => { setExplorePath({ path, current }); if (done) setScreen('summaryExplore') }}
                caseId={caseId} comments={comments} refreshComments={refreshComments} member={member} />
              <div style={{ marginTop: 14 }}><button className="btn btn-ghost btn-sm" onClick={() => setScreen('intro')}>Exit explore mode</button></div>
            </>
          )}

          {screen === 'summaryExplore' && explorePath && playVersion && (
            <Summary graph={playVersion.content} path={explorePath.path} exploring
              onExplore={() => explore(completed[0])} onBack={() => setScreen('intro')} relatedWebinars={relatedWebinars} />
          )}

          {screen === 'summary' && attempt && playVersion && (
            <Summary graph={playVersion.content} path={attempt.path || []}
              onExplore={() => explore(attempt)} onBack={() => setScreen('intro')} relatedWebinars={relatedWebinars} />
          )}
        </div>
      </section>
    </>
  )
}

function IntroScreen({ caseRow, member, inProgress, completed, relatedWebinars, onStart, onResume, onReview, onExplore }) {
  return (
    <div className="card">
      <h3>{caseRow.title}</h3>
      <p>{caseRow.description}</p>
      <div className="meta" style={{ margin: '8px 0' }}>Faculty author: {caseRow.author_name} · ~{caseRow.est_minutes} min · Version {caseRow.current_version}</div>
      {!member && <div className="alert alert-info">You can play this case right away — no registration needed. Your progress is saved in this browser, and your choices count anonymously towards the peer statistics (no identity is collected). <Link to="/membership">Log in or register</Link> to keep your attempts across devices and join the discussion.</div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
        {inProgress && <button className="btn btn-primary" onClick={onResume}>▶ Resume your attempt</button>}
        <button className={`btn ${inProgress ? 'btn-ghost' : 'btn-primary'}`} onClick={onStart}>🆕 Start a new attempt</button>
        {completed.length > 0 && <button className="btn btn-ghost" onClick={() => onReview(completed[0])}>📄 Review my last completed route</button>}
        {completed.length > 0 && <button className="btn btn-gold" onClick={onExplore}>🧭 Explore alternative pathways</button>}
      </div>
      {completed.length > 0 && <p className="form-note" style={{ marginTop: 8 }}>You have completed this case {completed.length} time{completed.length > 1 ? 's' : ''}. New attempts never overwrite earlier ones.</p>}
      {relatedWebinars.length > 0 && (
        <div className="alert alert-info" style={{ marginTop: 12 }}>
          🎥 Live discussion of this case: {relatedWebinars.map((w) => <Link key={w.id} to={`/webinars/${w.id}`} style={{ fontWeight: 600 }}>{w.title}</Link>).reduce((a, b) => [a, ' · ', b])}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Runner: renders the revealed route + the current step.
// ---------------------------------------------------------------------------
function Runner({ graph, versionId, initial, onPersist, readonlyExplore, caseId, comments, refreshComments, member }) {
  const [path, setPath] = useState(initial.path)
  const [current, setCurrent] = useState(initial.current)
  const [pending, setPending] = useState(null) // { step, option, feedbackShown }
  const steps = graph.steps

  const persist = (p, c, done = false) => onPersist(p, c, done)

  const continueInfo = (step) => {
    const p = [...path, { stepId: step.id, at: new Date().toISOString() }]
    if (step.kind === 'ending') { setPath(p); persist(p, step.id, true); return }
    setPath(p); setCurrent(step.next); persist(p, step.next)
  }

  const submitDecision = (step, option, explanation, confidence) => {
    const entry = { stepId: step.id, optionId: option.id, at: new Date().toISOString() }
    if (explanation) entry.explanation = explanation
    if (confidence) entry.confidence = confidence
    const p = [...path, entry]
    setPath(p)
    // Always persist the destination so a refresh resumes AFTER the answered
    // decision (the feedback card is transient UI).
    if ((graph.feedbackMode || 'immediate') === 'immediate') {
      setPending({ step, option })
      persist(p, option.dest)
    } else {
      setCurrent(option.dest); persist(p, option.dest)
    }
  }

  const continueAfterFeedback = () => {
    const dest = pending.option.dest
    setPending(null)
    setCurrent(dest)
  }

  // Steps already walked (for the feed)
  const walked = path.map((e) => ({ entry: e, step: steps[e.stepId] })).filter((x) => x.step)
  const currentStep = pending ? null : steps[current]

  return (
    <div>
      {walked.map(({ entry, step }, i) => (
        <RevealedStep key={i} step={step} entry={entry} graph={graph}
          caseId={caseId} comments={comments} refreshComments={refreshComments} member={member} muted />
      ))}

      {pending && (
        <FeedbackCard step={pending.step} option={pending.option} versionId={versionId} onContinue={continueAfterFeedback} />
      )}

      {!pending && currentStep && (
        currentStep.kind === 'decision'
          ? <DecisionCard key={currentStep.id} step={currentStep} onSubmit={submitDecision} explore={readonlyExplore} />
          : <InfoCard key={currentStep.id} step={currentStep} onContinue={() => continueInfo(currentStep)}
              caseId={caseId} comments={comments} refreshComments={refreshComments} member={member} />
      )}
    </div>
  )
}

function StepShell({ step, children, muted }) {
  return (
    <div className="card" style={{ marginBottom: 14, opacity: muted ? 0.82 : 1 }}>
      <span className="badge badge-blue">{infoTypeLabel(step.infoType)}</span>
      <h3 style={{ marginTop: 8 }}>{step.title}</h3>
      {step.image && <img src={step.image} alt="" style={{ maxWidth: '100%', borderRadius: 8, margin: '8px 0' }} />}
      {step.body && <div style={{ whiteSpace: 'pre-line' }}>{step.body}</div>}
      {children}
      {step.refs && (
        <details style={{ marginTop: 10 }}>
          <summary style={{ cursor: 'pointer', color: 'var(--blue-dark)', fontSize: '0.88rem' }}>📚 References</summary>
          <div className="form-note" style={{ whiteSpace: 'pre-line', marginTop: 4 }}>{step.refs}</div>
        </details>
      )}
    </div>
  )
}

function RevealedStep({ step, entry, graph, caseId, comments, refreshComments, member, muted }) {
  const chosen = step.kind === 'decision' ? (step.options || []).find((o) => o.id === entry.optionId) : null
  return (
    <StepShell step={step} muted={muted}>
      {chosen && (
        <div className="alert alert-info" style={{ marginTop: 10 }}>
          Your choice: <b>{chosen.label}</b>
          {entry.confidence ? <span className="badge badge-gold" style={{ marginLeft: 8 }}>confidence {entry.confidence}/5</span> : null}
        </div>
      )}
      <Discussion caseId={caseId} stepId={step.id} comments={comments} refresh={refreshComments} member={member} />
    </StepShell>
  )
}

function InfoCard({ step, onContinue, caseId, comments, refreshComments, member }) {
  return (
    <StepShell step={step}>
      <div style={{ marginTop: 14 }}>
        {step.kind === 'ending'
          ? <button className="btn btn-gold" onClick={onContinue}>🏁 Finish — see my route summary</button>
          : <button className="btn btn-primary" onClick={onContinue}>Continue →</button>}
      </div>
      <Discussion caseId={caseId} stepId={step.id} comments={comments} refresh={refreshComments} member={member} />
    </StepShell>
  )
}

function DecisionCard({ step, onSubmit, explore }) {
  const [sel, setSel] = useState(null)
  const [explanation, setExplanation] = useState('')
  const [confidence, setConfidence] = useState('')
  const needConf = step.askConfidence && !explore
  const needExp = step.askExplanation && !explore

  return (
    <StepShell step={step}>
      <p style={{ fontWeight: 600, margin: '10px 0 8px' }}>Choose one:</p>
      {(step.options || []).map((o) => (
        <div key={o.id} className={`quiz-option ${sel === o.id ? 'selected' : ''}`} onClick={() => setSel(o.id)}>
          <input type="radio" checked={sel === o.id} readOnly /> <span>{o.label}</span>
        </div>
      ))}
      {needExp && (
        <div style={{ marginTop: 10 }}>
          <label style={{ fontWeight: 600, fontSize: '0.88rem' }}>Briefly, why this choice? (optional)</label>
          <textarea rows={2} value={explanation} onChange={(e) => setExplanation(e.target.value)} style={{ width: '100%', padding: 8, border: '1.5px solid var(--border)', borderRadius: 8 }} />
        </div>
      )}
      {needConf && (
        <div style={{ marginTop: 10 }}>
          <label style={{ fontWeight: 600, fontSize: '0.88rem' }}>How confident are you? </label>
          <select value={confidence} onChange={(e) => setConfidence(e.target.value)} style={{ padding: 6, borderRadius: 8, border: '1.5px solid var(--border)' }}>
            <option value="">—</option>
            {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} {n === 1 ? '(guessing)' : n === 5 ? '(certain)' : ''}</option>)}
          </select>
        </div>
      )}
      <div style={{ marginTop: 12 }}>
        <button className="btn btn-primary" disabled={!sel}
          onClick={() => onSubmit(step, step.options.find((o) => o.id === sel), explanation.trim(), confidence ? Number(confidence) : null)}>
          Commit to this decision
        </button>
      </div>
    </StepShell>
  )
}

function FeedbackCard({ step, option, versionId, onContinue }) {
  const [peers, setPeers] = useState(null)
  useEffect(() => {
    if (step.showPeers) optionCounts(versionId, step.id).then(setPeers)
  }, [step.id, versionId])
  const total = (peers || []).reduce((s, r) => s + Number(r.n), 0)
  return (
    <div className="card" style={{ marginBottom: 14, borderLeft: `4px solid ${option.approved ? 'var(--green)' : 'var(--gold)'}` }}>
      <span className={`badge ${option.approved ? 'badge-green' : 'badge-gold'}`}>{option.approved ? '✓ Faculty-approved approach' : 'Faculty feedback'}</span>
      <p style={{ marginTop: 8 }}><b>You chose:</b> {option.label}</p>
      {option.feedback && <div style={{ whiteSpace: 'pre-line', marginTop: 6 }}>{option.feedback}</div>}
      {step.showPeers && peers && total > 0 && (
        <div style={{ marginTop: 12 }}>
          <div className="meta">How {total} peer answer{total > 1 ? 's' : ''} split (anonymous):</div>
          {(step.options || []).map((o) => {
            const n = Number((peers.find((p) => p.option_id === o.id) || {}).n || 0)
            const pct = total ? Math.round((n / total) * 100) : 0
            return (
              <div key={o.id} style={{ margin: '4px 0' }}>
                <div style={{ fontSize: '0.82rem' }}>{o.label} — {pct}%</div>
                <div className="progress-bar"><div style={{ width: `${pct}%` }} /></div>
              </div>
            )
          })}
        </div>
      )}
      <button className="btn btn-primary" style={{ marginTop: 12 }} onClick={onContinue}>Continue →</button>
    </div>
  )
}

function Summary({ graph, path, onExplore, onBack, relatedWebinars, exploring }) {
  const steps = graph.steps
  const decisions = path.filter((e) => e.optionId)
  return (
    <div>
      <div className="card" style={{ borderTop: '4px solid var(--teal)' }}>
        <h3>🧭 {exploring ? 'Explored route' : 'Your route'} — summary</h3>
        <ol style={{ paddingLeft: 20, marginTop: 10 }}>
          {path.map((e, i) => {
            const s = steps[e.stepId]; if (!s) return null
            const chosen = e.optionId ? (s.options || []).find((o) => o.id === e.optionId) : null
            return (
              <li key={i} style={{ marginBottom: 10 }}>
                <b>{s.title}</b>
                {chosen && (
                  <div style={{ fontSize: '0.9rem' }}>
                    → {chosen.label} {chosen.approved ? <span className="badge badge-green">faculty-approved</span> : <span className="badge badge-gold">see feedback</span>}
                    {e.confidence ? <span className="meta" style={{ marginLeft: 6 }}>confidence {e.confidence}/5</span> : null}
                    {chosen.feedback && <div className="form-note" style={{ whiteSpace: 'pre-line' }}>{chosen.feedback}</div>}
                    {e.explanation && <div className="form-note">Your reasoning: “{e.explanation}”</div>}
                  </div>
                )}
              </li>
            )
          })}
        </ol>
        <div className="meta">{decisions.length} decision{decisions.length === 1 ? '' : 's'} on this route.</div>
      </div>
      {relatedWebinars?.length > 0 && (
        <div className="card" style={{ marginTop: 14 }}>
          <h3>🎥 Continue the journey</h3>
          {relatedWebinars.map((w) => (
            <p key={w.id} style={{ marginTop: 6 }}>
              <Link to={`/webinars/${w.id}`}><b>{w.title}</b></Link> — {localTimeString(w)}
            </p>
          ))}
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
        <button className="btn btn-gold" onClick={onExplore}>🧭 Explore alternative pathways</button>
        <button className="btn btn-ghost" onClick={onBack}>Back to case overview</button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Per-step moderated discussion
// ---------------------------------------------------------------------------
function Discussion({ caseId, stepId, comments, refresh, member }) {
  const { isFaculty } = currentRoles()
  const [open, setOpen] = useState(false)
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const mine = comments.filter((c) => c.step_id === stepId)
  const visible = mine.filter((c) => !c.hidden || isFaculty)
  const sorted = [...visible].sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (a.created_at || '').localeCompare(b.created_at || ''))

  const post = async () => {
    if (!body.trim()) return
    setBusy(true)
    try { await addComment(caseId, stepId, body.trim()); setBody(''); await refresh() }
    catch (e) { alert(e.message) } finally { setBusy(false) }
  }

  return (
    <div style={{ marginTop: 12, borderTop: '1px dashed var(--border)', paddingTop: 8 }}>
      <button className="btn btn-ghost btn-sm" onClick={() => setOpen(!open)}>
        💬 Discussion{mine.length ? ` (${visible.length})` : ''}
      </button>
      {open && (
        <div style={{ marginTop: 8 }}>
          {sorted.map((c) => (
            <div key={c.id} style={{ padding: '8px 10px', borderRadius: 8, marginBottom: 6, background: c.is_faculty ? 'var(--purple-light)' : 'var(--bg)', opacity: c.hidden ? 0.5 : 1 }}>
              <div style={{ fontSize: '0.8rem', fontWeight: 700 }}>
                {c.author_name} {c.is_faculty && <span className="badge badge-purple">FACULTY</span>}
                {c.pinned && <span className="badge badge-gold" style={{ marginLeft: 4 }}>📌 pinned</span>}
                {c.hidden && <span className="badge badge-red" style={{ marginLeft: 4 }}>hidden</span>}
              </div>
              <div style={{ fontSize: '0.9rem', whiteSpace: 'pre-line' }}>{c.body}</div>
              {isFaculty && (
                <div style={{ display: 'flex', gap: 4, marginTop: 4 }}>
                  <button className="btn btn-ghost btn-sm" onClick={async () => { await moderateComment(c.id, { pinned: !c.pinned }); refresh() }}>{c.pinned ? 'Unpin' : 'Pin'}</button>
                  <button className="btn btn-ghost btn-sm" onClick={async () => { await moderateComment(c.id, { hidden: !c.hidden }); refresh() }}>{c.hidden ? 'Unhide' : 'Hide'}</button>
                  <button className="btn btn-danger btn-sm" onClick={async () => { if (confirm('Delete this comment?')) { await deleteComment(c.id); refresh() } }}>Delete</button>
                </div>
              )}
            </div>
          ))}
          {member ? (
            <div style={{ display: 'flex', gap: 6 }}>
              <input value={body} onChange={(e) => setBody(e.target.value)} placeholder="Add to the discussion…" style={{ flex: 1, padding: 8, border: '1.5px solid var(--border)', borderRadius: 8 }} />
              <button className="btn btn-primary btn-sm" disabled={busy || !body.trim()} onClick={post}>Post</button>
            </div>
          ) : <p className="form-note"><Link to="/membership">Log in</Link> to join the discussion.</p>}
        </div>
      )}
    </div>
  )
}
