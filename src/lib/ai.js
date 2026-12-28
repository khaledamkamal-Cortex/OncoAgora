// AI case builder client. Talks to /api/ai/* (deployed with the site).
// All calls carry the caller's Supabase access token; the server re-checks
// faculty/admin status before doing anything.
import { supabase, supabaseEnabled } from './supabase'

async function authHeader() {
  if (!supabaseEnabled) return {}
  const { data } = await supabase.auth.getSession()
  const token = data?.session?.access_token
  return token ? { Authorization: `Bearer ${token}` } : {}
}

async function jsonOrThrow(res) {
  let body = null
  try { body = await res.json() } catch { /* non-JSON error page */ }
  if (!res.ok) throw new Error(body?.error || `Request failed (${res.status})`)
  return body
}

export async function aiStatus() {
  try {
    const res = await fetch('/api/ai/case', { headers: { Accept: 'application/json' } })
    if (!res.ok || !(res.headers.get('content-type') || '').includes('json')) return { reachable: false }
    return { reachable: true, ...(await res.json()) }
  } catch {
    return { reachable: false }
  }
}

// images: [{id, caption, media_type?, data? (bare base64, no data: prefix), title?}]
export async function aiGenerateCase({ brief, meta, images }) {
  const res = await fetch('/api/ai/case', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
    body: JSON.stringify({ mode: 'generate', brief, meta, images })
  })
  return jsonOrThrow(res)
}

export async function aiReviseCase({ graph, instruction, meta, images }) {
  const res = await fetch('/api/ai/case', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
    body: JSON.stringify({ mode: 'revise', graph, instruction, meta, images })
  })
  return jsonOrThrow(res)
}

export async function aiSearchImages(q, source = 'openverse') {
  const res = await fetch(`/api/ai/images?q=${encodeURIComponent(q)}&source=${source}`, {
    headers: await authHeader()
  })
  return jsonOrThrow(res)
}

// Substitute imageRef placeholders with the actual image sources the faculty
// picked (uploaded data URLs or open-source URLs), and attach credits.
export function applyImages(graph, imageList) {
  const byId = Object.fromEntries((imageList || []).map((im) => [im.id, im]))
  const steps = {}
  for (const [id, s] of Object.entries(graph.steps || {})) {
    const step = { ...s }
    if (step.imageRef && byId[step.imageRef]) {
      const im = byId[step.imageRef]
      step.image = im.src
      if (im.attribution) {
        step.refs = [step.refs, `Image: ${im.attribution}`].filter((x) => x && x.trim()).join('\n')
      }
    }
    delete step.imageRef
    steps[id] = step
  }
  return { ...graph, steps }
}
