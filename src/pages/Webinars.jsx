import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Members } from '../lib/store'
import { useStore } from '../lib/useStore'
import { listWebinars, webinarPhase, localTimeString, myRegistration } from '../lib/webinars'

const PHASE_BADGE = { live: ['badge-red', '🔴 LIVE'], upcoming: ['badge-green', 'Upcoming'], past: ['badge-blue', 'Past'], cancelled: ['badge-red', 'Cancelled'] }

export default function Webinars() {
  useStore()
  const member = Members.current()
  const [webinars, setWebinars] = useState(null)
  const [regs, setRegs] = useState({})

  useEffect(() => {
    let on = true
    listWebinars().then(async (ws) => {
      if (!on) return
      const visible = ws.filter((w) => w.status !== 'draft')
      setWebinars(visible)
      if (member) {
        const entries = await Promise.all(visible.map(async (w) => [w.id, await myRegistration(w.id)]))
        if (on) setRegs(Object.fromEntries(entries))
      }
    })
    return () => { on = false }
  }, [member?.email])

  const groups = { live: [], upcoming: [], past: [], cancelled: [] }
  for (const w of webinars || []) groups[webinarPhase(w)]?.push(w)
  groups.upcoming.sort((a, b) => a.starts_at.localeCompare(b.starts_at))

  const Card = ({ w }) => {
    const phase = webinarPhase(w)
    const [cls, label] = PHASE_BADGE[phase]
    return (
      <Link to={`/webinars/${w.id}`} className="card card-link" style={{ display: 'flex', flexDirection: 'column' }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <span className={`badge ${cls}`}>{label}</span>
          {w.is_demo && <span className="badge badge-blue">DEMO</span>}
          {regs[w.id] && <span className="badge badge-green">✓ Registered</span>}
        </div>
        <h3 style={{ marginTop: 10 }}>{w.title}</h3>
        <p style={{ flex: 1 }}>{w.description}</p>
        <div className="meta" style={{ marginTop: 8 }}>
          {w.speakers}{w.moderator ? ` · Moderator: ${w.moderator}` : ''}<br />
          🕐 {localTimeString(w)} <span style={{ opacity: 0.7 }}>(your local time)</span>
        </div>
        <span className={`btn btn-sm ${phase === 'live' ? 'btn-gold' : 'btn-primary'}`} style={{ marginTop: 10, alignSelf: 'flex-start' }}>
          {phase === 'live' ? 'Join now →' : phase === 'past' ? 'Recording & resources →' : 'Details & registration →'}
        </span>
      </Link>
    )
  }

  return (
    <>
      <div className="page-head">
        <div className="container">
          <h1>Live Webinars</h1>
          <p>Faculty-led sessions you attend right inside OncoAgora — prepare with a Case Lab case, join the live discussion, review the recording.</p>
        </div>
      </div>
      <section className="section">
        <div className="container">
          {webinars === null ? <div className="empty">Loading events…</div> : webinars.length === 0 ? <div className="empty">No webinars scheduled yet — check back soon.</div> : (
            <>
              {groups.live.length > 0 && (<><h2 className="section-title" style={{ fontSize: '1.3rem' }}>🔴 Live now</h2><div className="section-title-bar" /><div className="grid grid-2" style={{ marginBottom: 28 }}>{groups.live.map((w) => <Card key={w.id} w={w} />)}</div></>)}
              {groups.upcoming.length > 0 && (<><h2 className="section-title" style={{ fontSize: '1.3rem' }}>Upcoming</h2><div className="section-title-bar" /><div className="grid grid-2" style={{ marginBottom: 28 }}>{groups.upcoming.map((w) => <Card key={w.id} w={w} />)}</div></>)}
              {groups.past.length > 0 && (<><h2 className="section-title" style={{ fontSize: '1.3rem' }}>Past events</h2><div className="section-title-bar" /><div className="grid grid-2">{groups.past.map((w) => <Card key={w.id} w={w} />)}</div></>)}
            </>
          )}
        </div>
      </section>
    </>
  )
}
