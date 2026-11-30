// POST /api/zoom/signature  { webinarId }
//
// Returns Meeting SDK join credentials for the authenticated member:
//   { signature, sdkKey, meetingNumber, passcode, tk?, userName, userEmail }
//
// Security model:
//  • Zoom secrets live ONLY in server env vars (Vercel project settings):
//      ZOOM_SDK_CLIENT_ID / ZOOM_SDK_CLIENT_SECRET      (Meeting SDK app — signs the SDK JWT)
//      ZOOM_S2S_ACCOUNT_ID / ZOOM_S2S_CLIENT_ID / ZOOM_S2S_CLIENT_SECRET
//                                                        (Server-to-Server OAuth app — REST API,
//                                                         only needed for registrant tokens)
//  • The caller is authenticated against Supabase (their access token is verified
//    with the auth server); the webinar number and role come from OUR database,
//    never from the browser. Role is always 0 (attendee) — host privileges are
//    never issued from this endpoint.
//  • Nothing secret and no join tokens are logged.
import crypto from 'node:crypto'

const SUPABASE_URL = process.env.VITE_SUPABASE_URL
const ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

function signSdkJwt(clientId, clientSecret, meetingNumber) {
  const iat = Math.floor(Date.now() / 1000) - 30
  const exp = iat + 2 * 60 * 60 // 2 h (Zoom: min iat+1800s, max 48h)
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const payload = b64url(JSON.stringify({ appKey: clientId, sdkKey: clientId, mn: String(meetingNumber), role: 0, iat, exp, tokenExp: exp }))
  const sig = b64url(crypto.createHmac('sha256', clientSecret).update(`${header}.${payload}`).digest())
  return `${header}.${payload}.${sig}`
}

async function sbFetch(path, token) {
  const res = await fetch(`${SUPABASE_URL}${path}`, {
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${token || ANON_KEY}` }
  })
  if (!res.ok) return null
  return res.json()
}

async function zoomS2SToken() {
  const { ZOOM_S2S_ACCOUNT_ID, ZOOM_S2S_CLIENT_ID, ZOOM_S2S_CLIENT_SECRET } = process.env
  const basic = Buffer.from(`${ZOOM_S2S_CLIENT_ID}:${ZOOM_S2S_CLIENT_SECRET}`).toString('base64')
  const res = await fetch(`https://zoom.us/oauth/token?grant_type=account_credentials&account_id=${ZOOM_S2S_ACCOUNT_ID}`, {
    method: 'POST', headers: { Authorization: `Basic ${basic}` }
  })
  if (!res.ok) throw new Error('Zoom OAuth failed')
  return (await res.json()).access_token
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const { ZOOM_SDK_CLIENT_ID, ZOOM_SDK_CLIENT_SECRET } = process.env
  if (!ZOOM_SDK_CLIENT_ID || !ZOOM_SDK_CLIENT_SECRET) {
    return res.status(503).json({
      code: 'zoom_not_configured',
      error: 'Zoom is not configured yet. The site owner must create a Zoom Meeting SDK app and set ZOOM_SDK_CLIENT_ID and ZOOM_SDK_CLIENT_SECRET in the hosting environment.'
    })
  }
  if (!SUPABASE_URL || !ANON_KEY) return res.status(500).json({ error: 'Server missing Supabase configuration.' })

  // 1. Authenticate the member (Supabase access token from the browser).
  const auth = req.headers.authorization || ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null
  if (!token) return res.status(401).json({ error: 'Log in to join webinars.' })
  const user = await sbFetch('/auth/v1/user', token)
  if (!user?.id) return res.status(401).json({ error: 'Your session has expired — log in again.' })

  // 2. Load the webinar from OUR records (id and role never come from the client).
  const webinarId = (req.body && req.body.webinarId) || ''
  if (!/^[0-9a-f-]{36}$/i.test(webinarId)) return res.status(400).json({ error: 'Invalid event reference.' })
  const rows = await sbFetch(`/rest/v1/webinars?id=eq.${webinarId}&select=*`, token)
  const webinar = rows?.[0]
  if (!webinar || webinar.status !== 'published') return res.status(404).json({ error: 'Event not found.' })
  const meetingNumber = String(webinar.zoom_webinar_id || '').replace(/\D/g, '')
  if (!meetingNumber) return res.status(503).json({ code: 'zoom_not_configured', error: 'No Zoom webinar is attached to this event yet.' })

  // 3. Member profile (RLS: the token can only read its own row).
  const members = await sbFetch(`/rest/v1/members?user_id=eq.${user.id}&select=id,name,email`, token)
  const member = members?.[0]
  if (!member) return res.status(403).json({ error: 'Complete your membership profile first.' })

  // 4. Portal registration check + optional Zoom registrant token.
  let tk
  if (webinar.registration_required) {
    const regs = await sbFetch(`/rest/v1/webinar_registrations?webinar_id=eq.${webinarId}&member_id=eq.${member.id}&select=id`, token)
    if (!regs?.length) return res.status(403).json({ error: 'Please register for this webinar first.' })
    const s2sReady = process.env.ZOOM_S2S_ACCOUNT_ID && process.env.ZOOM_S2S_CLIENT_ID && process.env.ZOOM_S2S_CLIENT_SECRET
    if (s2sReady) {
      try {
        const zToken = await zoomS2SToken()
        const zr = await fetch(`https://api.zoom.us/v2/webinars/${meetingNumber}/registrants`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${zToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: member.email, first_name: member.name || 'OncoAgora', last_name: 'Member' })
        })
        if (zr.ok) {
          const data = await zr.json()
          const url = new URL(data.join_url || 'https://zoom.us')
          tk = url.searchParams.get('tk') || undefined
        }
      } catch {
        // Fall through without tk — the client shows Zoom's own prompt/fallback.
      }
    } else {
      return res.status(503).json({
        code: 'zoom_not_configured',
        error: 'This webinar requires Zoom-side registration, which needs the Server-to-Server OAuth credentials (ZOOM_S2S_ACCOUNT_ID / ZOOM_S2S_CLIENT_ID / ZOOM_S2S_CLIENT_SECRET) to be configured.'
      })
    }
  }

  // 5. Sign and return (attendee only).
  const signature = signSdkJwt(ZOOM_SDK_CLIENT_ID, ZOOM_SDK_CLIENT_SECRET, meetingNumber)
  return res.status(200).json({
    signature,
    sdkKey: ZOOM_SDK_CLIENT_ID,
    meetingNumber,
    passcode: webinar.zoom_passcode || '',
    ...(tk ? { tk } : {}),
    userName: member.name || 'OncoAgora member',
    userEmail: member.email
  })
}
