import { useEffect, useRef, useState } from 'react'
import { useParams, Link } from 'react-router-dom'
import { Members } from '../lib/store'
import { useStore } from '../lib/useStore'
import { getWebinar, webinarPhase, localTimeString, icsFor, register, myRegistration, getJoinCredentials, zoomSetupStatus } from '../lib/webinars'
import { getCase, myAttempts } from '../lib/caselab'

export default function WebinarPage() {
  useStore()
  const { webinarId } = useParams()
  const member = Members.current()
  const [w, setW] = useState(undefined)
  const [reg, setReg] = useState(null)
  const [linkedCases, setLinkedCases] = useState([])
  const [attempts, setAttempts] = useState([])
  const [stage, setStage] = useState('idle')   // idle | joining
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let on = true
    getWebinar(webinarId).then(async (row) => {
      if (!on) return
      setW(row || null)
      if (!row) return
      if (member) { setReg(await myRegistration(row.id)); setAttempts(await myAttempts()) }
      const cs = await Promise.all((row.case_ids || []).map((id) => getCase(id)))
      if (on) setLinkedCases(cs.filter(Boolean))
    })
    return () => { on = false }
  }, [webinarId, member?.email])

  if (w === undefined) return <section className="section"><div className="container"><div className="empty">Loading event…</div></div></section>
  if (!w) return <section className="section"><div className="container"><div className="empty">Event not found. <Link to="/webinars">All webinars</Link></div></div></section>

  const phase = webinarPhase(w)

  const downloadIcs = () => {
    const blob = new Blob([icsFor(w)], { type: 'text/calendar' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob); a.download = 'oncoagora-webinar.ics'; a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  }

  const doRegister = async () => {
    setBusy(true)
    try { await register(w.id); setReg(await myRegistration(w.id)) } catch (e) { alert(e.message) } finally { setBusy(false) }
  }

  return (
    <>
      <div className="page-head">
        <div className="container">
          <Link to="/webinars" style={{ color: '#fff', opacity: 0.85, fontSize: '0.9rem' }}>← All webinars</Link>
          <h1 style={{ marginTop: 6 }}>{w.title}</h1>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
            {phase === 'live' && <span className="badge badge-red">🔴 LIVE</span>}
            {phase === 'cancelled' && <span className="badge badge-red">Cancelled</span>}
            {w.is_demo && <span className="badge badge-gold">DEMO EVENT</span>}
            {reg && <span className="badge badge-green">✓ You are registered</span>}
          </div>
        </div>
      </div>
      <section className="section">
        <div className="container" style={{ maxWidth: 920 }}>
          {stage === 'joining'
            ? <ZoomStage webinar={w} member={member} onExit={() => setStage('idle')} />
            : (
              <>
                <div className="card" style={{ marginBottom: 14 }}>
                  <p style={{ whiteSpace: 'pre-line' }}>{w.description}</p>
                  <table className="data kv" style={{ width: '100%', marginTop: 10 }}>
                    <tbody>
                      <tr><th>Speakers</th><td>{w.speakers || '—'}</td></tr>
                      <tr><th>Moderator</th><td>{w.moderator || '—'}</td></tr>
                      <tr><th>Event time</th><td>{new Date(w.starts_at).toLocaleString('en-GB', { timeZone: w.timezone_label || 'Africa/Cairo', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })} ({w.timezone_label || 'Africa/Cairo'})</td></tr>
                      <tr><th>Your local time</th><td>{localTimeString(w)}</td></tr>
                      <tr><th>Duration</th><td>{w.duration_min} minutes</td></tr>
                    </tbody>
                  </table>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
                    <button className="btn btn-ghost btn-sm" onClick={downloadIcs}>📅 Add to calendar</button>
                    {phase !== 'past' && phase !== 'cancelled' && member && !reg && <button className="btn btn-primary btn-sm" disabled={busy} onClick={doRegister}>Register for this webinar</button>}
                    {phase !== 'past' && !member && <Link to="/membership" className="btn btn-primary btn-sm">Log in to register</Link>}
                    {phase === 'live' && member && <button className="btn btn-gold" onClick={() => setStage('joining')}>🎥 Join webinar inside OncoAgora</button>}
                    {phase === 'live' && !member && <Link to="/membership" className="btn btn-gold">Log in to join</Link>}
                  </div>
                  {phase === 'upcoming' && <p className="form-note" style={{ marginTop: 8 }}>The join button opens here about 15 minutes before the start time.</p>}
                </div>

                {phase === 'past' && (
                  <div className="card" style={{ marginBottom: 14 }}>
                    <h3>📼 Recording & resources</h3>
                    {w.recording_url
                      ? <div className="video-frame" style={{ marginTop: 8 }}><iframe src={w.recording_url} title="Recording" allow="autoplay; fullscreen" allowFullScreen /></div>
                      : <p className="form-note">The recording will be added here after processing.</p>}
                    {(w.resources || []).length > 0 && (
                      <ul style={{ marginTop: 10, paddingLeft: 18 }}>
                        {w.resources.map((r, i) => <li key={i}><a href={r.url} target="_blank" rel="noreferrer">{r.title || r.url}</a></li>)}
                      </ul>
                    )}
                  </div>
                )}

                {(w.resources || []).length > 0 && phase !== 'past' && (
                  <div className="card" style={{ marginBottom: 14 }}>
                    <h3>📖 Preparatory reading</h3>
                    <ul style={{ marginTop: 8, paddingLeft: 18 }}>
                      {w.resources.map((r, i) => <li key={i}><a href={r.url} target="_blank" rel="noreferrer">{r.title || r.url}</a></li>)}
                    </ul>
                  </div>
                )}

                {linkedCases.length > 0 && (
                  <div className="card">
                    <h3>🧪 The learning journey</h3>
                    {linkedCases.map((c) => {
                      const done = attempts.some((a) => a.case_id === c.id && a.status === 'completed')
                      return (
                        <div key={c.id} style={{ borderTop: '1px solid var(--border)', padding: '10px 0', display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                          <div><b>{c.title}</b> {done && <span className="badge badge-green">✓ attempted</span>}<div className="meta">{c.cancer_type} · ~{c.est_minutes} min</div></div>
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            <Link to={`/case-lab/${c.id}`} className="btn btn-primary btn-sm">{done ? 'Revisit your decisions' : 'Prepare with this case'}</Link>
                          </div>
                        </div>
                      )
                    })}
                    <p className="form-note" style={{ marginTop: 8 }}>Attempt the case → join the live discussion → review the recording → retry or explore alternative pathways.</p>
                  </div>
                )}
              </>
            )}
        </div>
      </section>
    </>
  )
}

// ---------------------------------------------------------------------------
// Embedded Zoom stage (Meeting SDK component view).
// States: loading → setup-required | waiting | live | ended | error.
// Mobile browsers get a guided fallback (component view is desktop-oriented).
// ---------------------------------------------------------------------------
function ZoomStage({ webinar, member, onExit }) {
  const rootRef = useRef(null)
  const clientRef = useRef(null)
  const [state, setState] = useState('loading')
  const [detail, setDetail] = useState('')
  const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
  const fallbackUrl = webinar.zoom_webinar_id ? `https://zoom.us/j/${String(webinar.zoom_webinar_id).replace(/\D/g, '')}` : null

  useEffect(() => {
    let cancelled = false
    async function go() {
      try {
        if (!webinar.zoom_webinar_id) { setState('setup-required'); setDetail('This event has no Zoom webinar attached yet.'); return }
        setState('loading'); setDetail('Checking your access…')
        const creds = await getJoinCredentials(webinar.id)
        if (cancelled) return
        if (isMobile) { setState('mobile'); return } // credentials valid; guide to Zoom's mobile experience
        setDetail('Loading the Zoom player…')
        const { default: ZoomMtgEmbedded } = await import('@zoom/meetingsdk/embedded')
        if (cancelled) return
        const client = ZoomMtgEmbedded.createClient()
        clientRef.current = { client, ZoomMtgEmbedded }
        await client.init({ zoomAppRoot: rootRef.current, language: 'en-US', patchJsMedia: true })
        client.on?.('connection-change', (p) => {
          if (p?.state === 'Closed' || p?.state === 'Ended') setState('ended')
        })
        setState('waiting'); setDetail('Joining the webinar…')
        await client.join({
          signature: creds.signature,
          sdkKey: creds.sdkKey,
          meetingNumber: String(creds.meetingNumber),
          password: creds.passcode || '',
          userName: creds.userName || member?.name || 'OncoAgora member',
          userEmail: creds.userEmail || member?.email || '',
          ...(creds.tk ? { tk: creds.tk } : {})
        })
        if (!cancelled) setState('live')
      } catch (e) {
        if (cancelled) return
        if (e.code === 'zoom_not_configured') { setState('setup-required'); setDetail(e.message) }
        else { setState('error'); setDetail(e.reason || e.message || 'Could not join inside the portal.') }
      }
    }
    go()
    return () => {
      cancelled = true
      // Clean up the SDK session and release camera/microphone.
      try { clientRef.current?.client?.leaveMeeting?.() } catch { /* already gone */ }
      try { clientRef.current?.ZoomMtgEmbedded?.destroyClient?.() } catch { /* noop */ }
    }
  }, [webinar.id])

  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <h3 style={{ margin: 0 }}>🎥 {webinar.title}</h3>
        <button className="btn btn-ghost btn-sm" onClick={onExit}>← Leave &amp; back to event page</button>
      </div>

      {state !== 'live' && (
        <div className="alert alert-info" style={{ marginTop: 10 }}>
          {state === 'loading' && <>⏳ {detail}</>}
          {state === 'waiting' && <>⏳ {detail} If the host has not started yet, you will enter automatically when it begins.</>}
          {state === 'ended' && <>🏁 The webinar has ended. The recording will appear on the event page once published.</>}
          {state === 'mobile' && <>📱 On phones and tablets, Zoom's own app gives the best webinar experience. Use the button below — your registration is already checked.</>}
          {state === 'setup-required' && (
            <>⚙️ <b>Zoom setup required.</b> {detail}<br />
              <span className="form-note">The administrator must finish the Zoom configuration (see Admin → Webinars → Zoom status) before embedded joining works.</span></>
          )}
          {state === 'error' && <>⚠️ <b>Could not join inside the portal:</b> {detail}</>}
        </div>
      )}

      <div ref={rootRef} style={{ minHeight: state === 'live' ? 560 : 0, marginTop: 10 }} />

      {(state === 'error' || state === 'mobile') && fallbackUrl && (
        <a className="btn btn-gold" style={{ marginTop: 10 }} href={fallbackUrl} target="_blank" rel="noreferrer">
          Open in Zoom instead →
        </a>
      )}
    </div>
  )
}
