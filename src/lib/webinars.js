// Webinars data layer: event records live in Supabase (demo mode: localStorage).
// Zoom join credentials are NEVER handled here — the browser asks the server
// (/api/zoom/signature), which verifies the member and signs the SDK JWT.
import { supabase, supabaseEnabled } from './supabase'
import { Members } from './store'

const SB = supabaseEnabled
const KEY = 'oncoagora-webinars-v1'
const rid = (p) => p + '-' + Math.random().toString(36).slice(2, 9)

function demoLoad() {
  try { const raw = localStorage.getItem(KEY); if (raw) return JSON.parse(raw) } catch { /* reseed */ }
  const db = {
    webinars: [{
      id: 'demo-webinar-1',
      title: 'DEMO — Case Lab live discussion: HER2-positive early breast cancer',
      description: 'A demonstration webinar page. Prepare with the demo case, then join the faculty discussion of each decision point. This event is a demo and has no real Zoom meeting attached.',
      speakers: 'OncoAgora Faculty (demo)', moderator: 'Dr. Khaled Kamal',
      starts_at: new Date(Date.now() + 7 * 864e5).toISOString(), duration_min: 60,
      timezone_label: 'Africa/Cairo', zoom_webinar_id: '', zoom_passcode: '',
      registration_required: false, status: 'published', recording_url: '',
      resources: [], case_ids: ['demo-case-1'], is_demo: true, created_at: new Date().toISOString()
    }],
    registrations: []
  }
  localStorage.setItem(KEY, JSON.stringify(db))
  return db
}
function demoSave(db) { localStorage.setItem(KEY, JSON.stringify(db)) }

export function webinarPhase(w, at = Date.now()) {
  const start = new Date(w.starts_at).getTime()
  const end = start + (w.duration_min || 60) * 60000
  if (w.status === 'cancelled') return 'cancelled'
  if (at < start - 15 * 60000) return 'upcoming'
  if (at <= end + 15 * 60000) return 'live'        // joinable window: 15 min before → 15 min after
  return 'past'
}

export function localTimeString(w) {
  const d = new Date(w.starts_at)
  return d.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' })
}

export function icsFor(w) {
  const dt = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
  const start = new Date(w.starts_at).getTime()
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//OncoAgora//Webinars//EN', 'BEGIN:VEVENT',
    `UID:${w.id}@oncoagora.com`, `DTSTAMP:${dt(Date.now())}`, `DTSTART:${dt(start)}`,
    `DTEND:${dt(start + (w.duration_min || 60) * 60000)}`,
    `SUMMARY:${(w.title || '').replace(/[,;]/g, ' ')}`,
    `DESCRIPTION:Join inside the portal: https://oncoagora.com/webinars/${w.id}`,
    'END:VEVENT', 'END:VCALENDAR'].join('\r\n')
}

export async function listWebinars() {
  if (SB) {
    const { data } = await supabase.from('webinars').select('*').order('starts_at', { ascending: false })
    return data || []
  }
  return demoLoad().webinars
}

export async function getWebinar(id) {
  if (SB) {
    const { data } = await supabase.from('webinars').select('*').eq('id', id).maybeSingle()
    return data
  }
  return demoLoad().webinars.find((w) => w.id === id) || null
}

export async function myRegistration(webinarId) {
  const m = Members.current(); if (!m) return null
  if (SB) {
    const { data } = await supabase.from('webinar_registrations').select('*').eq('webinar_id', webinarId).eq('member_id', m.id).maybeSingle()
    return data
  }
  return demoLoad().registrations.find((r) => r.webinar_id === webinarId && r.member_id === m.email) || null
}

export async function register(webinarId) {
  const m = Members.current(); if (!m) throw new Error('Log in to register.')
  if (SB) {
    const { error } = await supabase.from('webinar_registrations').insert({ webinar_id: webinarId, member_id: m.id })
    if (error && !/duplicate/i.test(error.message)) throw new Error(error.message)
    return
  }
  const db = demoLoad()
  if (!db.registrations.some((r) => r.webinar_id === webinarId && r.member_id === m.email)) {
    db.registrations.push({ id: rid('reg'), webinar_id: webinarId, member_id: m.email, created_at: new Date().toISOString() })
    demoSave(db)
  }
}

export async function registrationCount(webinarId) {
  if (SB) {
    const { count } = await supabase.from('webinar_registrations').select('*', { count: 'exact', head: true }).eq('webinar_id', webinarId)
    return count || 0
  }
  return demoLoad().registrations.filter((r) => r.webinar_id === webinarId).length
}

export async function listRegistrations(webinarId) { // admin (RLS enforces)
  if (SB) {
    const { data: regs } = await supabase.from('webinar_registrations').select('*').eq('webinar_id', webinarId)
    if (!regs?.length) return []
    const { data: mem } = await supabase.from('members').select('id,name,email')
    return regs.map((r) => ({ ...r, ...(mem || []).find((m) => m.id === r.member_id) }))
  }
  return demoLoad().registrations.filter((r) => r.webinar_id === webinarId).map((r) => ({ ...r, name: r.member_id, email: r.member_id }))
}

// ----- admin CRUD -----
export async function saveWebinar(row) {
  if (SB) {
    if (row.id) {
      const { id, ...patch } = row
      const { error } = await supabase.from('webinars').update(patch).eq('id', id)
      if (error) throw new Error(error.message)
      return id
    }
    const { data, error } = await supabase.from('webinars').insert(row).select('id').single()
    if (error) throw new Error(error.message)
    return data.id
  }
  const db = demoLoad()
  if (row.id) db.webinars = db.webinars.map((w) => w.id === row.id ? { ...w, ...row } : w)
  else db.webinars.unshift({ ...row, id: rid('web'), created_at: new Date().toISOString() })
  demoSave(db)
  return row.id
}

export async function deleteWebinar(id) {
  if (SB) { await supabase.from('webinars').delete().eq('id', id); return }
  const db = demoLoad()
  db.webinars = db.webinars.filter((w) => w.id !== id)
  demoSave(db)
}

// ----- server bridge (Zoom) -----
// Asks our serverless function for join credentials. The function verifies the
// Supabase session server-side; the browser never sees Zoom secrets.
export async function getJoinCredentials(webinarId) {
  let token = null
  if (SB) {
    const { data } = await supabase.auth.getSession()
    token = data?.session?.access_token || null
  }
  const res = await fetch('/api/zoom/signature', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ webinarId })
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) { const e = new Error(body.error || `Join service error (${res.status})`); e.code = body.code; throw e }
  return body // { signature, sdkKey, meetingNumber, passcode, tk, userName, userEmail }
}

export async function zoomSetupStatus() {
  const res = await fetch('/api/zoom/status').catch(() => null)
  if (!res || !res.ok) return { reachable: false }
  return { reachable: true, ...(await res.json().catch(() => ({}))) }
}
