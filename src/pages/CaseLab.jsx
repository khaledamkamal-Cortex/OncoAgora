import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Members, currentRoles } from '../lib/store'
import { useStore } from '../lib/useStore'
import { listPublishedCases, myAttempts } from '../lib/caselab'

const DIFFICULTIES = ['Beginner', 'Intermediate', 'Advanced']

export default function CaseLab() {
  useStore()
  const member = Members.current()
  const { isFaculty } = currentRoles()
  const [cases, setCases] = useState(null)
  const [attempts, setAttempts] = useState([])
  const [q, setQ] = useState('')
  const [fCancer, setFCancer] = useState('')
  const [fTopic, setFTopic] = useState('')
  const [fDiff, setFDiff] = useState('')
  const [fTime, setFTime] = useState('')
  const [fState, setFState] = useState('')

  useEffect(() => {
    let on = true
    Promise.all([listPublishedCases(), myAttempts()]).then(([cs, at]) => { if (on) { setCases(cs); setAttempts(at) } })
    return () => { on = false }
  }, [member?.email])

  const progressOf = (c) => {
    const atts = attempts.filter((a) => a.case_id === c.id)
    if (!atts.length) return 'not-started'
    return atts.some((a) => a.status === 'completed') ? 'completed' : 'in-progress'
  }

  const cancers = useMemo(() => [...new Set((cases || []).map((c) => c.cancer_type).filter(Boolean))], [cases])
  const topics = useMemo(() => [...new Set((cases || []).map((c) => c.topic).filter(Boolean))], [cases])

  const shown = (cases || []).filter((c) => {
    if (q && !(`${c.title} ${c.description} ${c.topic}`.toLowerCase().includes(q.toLowerCase()))) return false
    if (fCancer && c.cancer_type !== fCancer) return false
    if (fTopic && c.topic !== fTopic) return false
    if (fDiff && c.difficulty !== fDiff) return false
    if (fTime === 'short' && (c.est_minutes || 0) > 15) return false
    if (fTime === 'medium' && ((c.est_minutes || 0) <= 15 || (c.est_minutes || 0) > 30)) return false
    if (fTime === 'long' && (c.est_minutes || 0) <= 30) return false
    if (fState && progressOf(c) !== fState) return false
    return true
  })

  return (
    <>
      <div className="page-head">
        <div className="container" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h1>Case Lab</h1>
            <p>Interactive branching patient cases — make decisions, get faculty feedback, compare routes.</p>
          </div>
          {isFaculty && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }} className="no-print">
              <Link to="/ai-case-builder" className="btn btn-primary">✨ AI case builder</Link>
              <Link to="/case-builder" className="btn btn-gold">🛠 Faculty case builder</Link>
            </div>
          )}
        </div>
      </div>
      <section className="section">
        <div className="container">
          {!member && <div className="alert alert-info">Cases are open to everyone — no registration needed to play. <Link to="/membership">Log in</Link> to keep your progress across devices and join the discussion.</div>}

          <div className="card" style={{ marginBottom: 20 }}>
            <div className="form" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
              <input placeholder="Search cases…" value={q} onChange={(e) => setQ(e.target.value)} />
              <select value={fCancer} onChange={(e) => setFCancer(e.target.value)}><option value="">All cancer types</option>{cancers.map((c) => <option key={c}>{c}</option>)}</select>
              <select value={fTopic} onChange={(e) => setFTopic(e.target.value)}><option value="">All topics</option>{topics.map((t) => <option key={t}>{t}</option>)}</select>
              <select value={fDiff} onChange={(e) => setFDiff(e.target.value)}><option value="">Any difficulty</option>{DIFFICULTIES.map((d) => <option key={d}>{d}</option>)}</select>
              <select value={fTime} onChange={(e) => setFTime(e.target.value)}><option value="">Any duration</option><option value="short">≤ 15 min</option><option value="medium">15–30 min</option><option value="long">&gt; 30 min</option></select>
              <select value={fState} onChange={(e) => setFState(e.target.value)}><option value="">Any status</option><option value="not-started">Not started</option><option value="in-progress">In progress</option><option value="completed">Completed</option></select>
            </div>
          </div>

          {cases === null ? <div className="empty">Loading cases…</div>
            : shown.length === 0 ? <div className="empty">No cases match these filters.</div>
            : (
            <div className="grid grid-3">
              {shown.map((c) => {
                const st = progressOf(c)
                return (
                  <Link key={c.id} to={`/case-lab/${c.id}`} className="card card-link" style={{ display: 'flex', flexDirection: 'column' }}>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {c.cancer_type && <span className="badge badge-purple">{c.cancer_type}</span>}
                      <span className="badge badge-gold">{c.difficulty}</span>
                      {c.is_demo && <span className="badge badge-blue">DEMO</span>}
                    </div>
                    <h3 style={{ marginTop: 10 }}>{c.title}</h3>
                    <p style={{ flex: 1 }}>{c.description}</p>
                    <div className="meta" style={{ marginTop: 8 }}>{c.author_name} · ~{c.est_minutes} min{c.topic ? ` · ${c.topic}` : ''}</div>
                    <div style={{ marginTop: 8 }}>
                      {st === 'completed' && <span className="badge badge-green">✓ Completed</span>}
                      {st === 'in-progress' && <span className="badge badge-gold">In progress — resume</span>}
                      {st === 'not-started' && <span className="btn btn-primary btn-sm">Start case →</span>}
                    </div>
                  </Link>
                )
              })}
            </div>
          )}
        </div>
      </section>
    </>
  )
}
