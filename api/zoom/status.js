// GET /api/zoom/status — configuration state only (never values).
// ?probe=1 additionally tests the Server-to-Server OAuth connection
// (requires a logged-in member; reports ok/failed, no details).
export default async function handler(req, res) {
  const sdkConfigured = !!(process.env.ZOOM_SDK_CLIENT_ID && process.env.ZOOM_SDK_CLIENT_SECRET)
  const apiConfigured = !!(process.env.ZOOM_S2S_ACCOUNT_ID && process.env.ZOOM_S2S_CLIENT_ID && process.env.ZOOM_S2S_CLIENT_SECRET)
  const out = { sdkConfigured, apiConfigured }

  if (req.query?.probe === '1' && apiConfigured) {
    const auth = req.headers.authorization || ''
    if (!auth.startsWith('Bearer ')) return res.status(401).json({ error: 'Log in first.' })
    try {
      const basic = Buffer.from(`${process.env.ZOOM_S2S_CLIENT_ID}:${process.env.ZOOM_S2S_CLIENT_SECRET}`).toString('base64')
      const r = await fetch(`https://zoom.us/oauth/token?grant_type=account_credentials&account_id=${process.env.ZOOM_S2S_ACCOUNT_ID}`, {
        method: 'POST', headers: { Authorization: `Basic ${basic}` }
      })
      out.apiProbe = r.ok ? 'ok' : `failed (${r.status})`
    } catch {
      out.apiProbe = 'failed (network)'
    }
  }
  res.status(200).json(out)
}
