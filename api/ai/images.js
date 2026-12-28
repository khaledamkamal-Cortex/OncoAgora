// GET /api/ai/images?q=...&source=openverse|commons — open-source image
// search for the AI case builder (faculty/admin only).
//
//  • openverse — Openverse (CC-licensed images across Flickr, Wikimedia, …)
//  • commons   — Wikimedia Commons (freely licensed images)
//
// Returns { results: [{ id, thumb, src, title, attribution, link }] }.
// The server only proxies metadata/URLs — images are hotlinked from the source.
import { requireFaculty } from '../_lib/guard.js'

const UA = { 'User-Agent': 'OncoAgoraCaseLab/1.0 (oncology education platform)' }
const strip = (s) => String(s || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()

async function searchOpenverse(q, n) {
  const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page_size=${n}`
  const r = await fetch(url, { headers: { Accept: 'application/json', ...UA } })
  if (!r.ok) throw new Error(`Openverse search failed (${r.status})`)
  const data = await r.json()
  return (data.results || []).map((it, i) => ({
    id: 'ov' + i,
    thumb: it.thumbnail || it.url,
    src: it.url,
    title: strip(it.title || 'Untitled image'),
    attribution: strip([it.creator, it.license ? `CC ${String(it.license).toUpperCase()}${it.license_version ? ' ' + it.license_version : ''}` : '', it.source].filter(Boolean).join(' · ')) + ' — via Openverse',
    link: it.foreign_landing_url || it.url
  }))
}

async function searchCommons(q, n) {
  const url = `https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrnamespace=6&gsrlimit=${n}&prop=imageinfo&iiprop=url%7Cextmetadata&iiurlwidth=400`
  const r = await fetch(url, { headers: { Accept: 'application/json', ...UA } })
  if (!r.ok) throw new Error(`Wikimedia Commons search failed (${r.status})`)
  const data = await r.json()
  if (data.error) throw new Error(`Wikimedia Commons: ${data.error.info || data.error.code} — try again in a moment.`)
  const pages = Object.values(data?.query?.pages || {})
  return pages.filter((p) => p.imageinfo?.[0]?.thumburl).map((p, i) => {
    const info = p.imageinfo[0]
    const em = info.extmetadata || {}
    const license = strip(em.LicenseShortName?.value || '')
    const artist = strip(em.Artist?.value || '')
    return {
      id: 'wc' + i,
      thumb: info.thumburl,
      src: info.url,
      title: strip(p.title).replace(/^File:/, ''),
      attribution: [artist, license].filter(Boolean).join(' · ') + ' — Wikimedia Commons',
      link: info.descriptionurl || ''
    }
  })
}

export default async function handler(req, res) {
  const guard = await requireFaculty(req)
  if (guard.error) return res.status(guard.status).json({ error: guard.error })

  const q = String(req.query?.q || '').trim()
  if (q.length < 3) return res.status(400).json({ error: 'Give a search query.' })
  const n = Math.min(30, Math.max(1, Number(req.query?.n) || 24))
  const source = req.query?.source === 'commons' ? 'commons' : 'openverse'

  try {
    const results = source === 'commons' ? await searchCommons(q, n) : await searchOpenverse(q, n)
    return res.status(200).json({ source, results })
  } catch (e) {
    return res.status(502).json({ error: e.message || 'Image search failed.' })
  }
}
