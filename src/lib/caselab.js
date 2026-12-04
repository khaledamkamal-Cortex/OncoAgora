// Case Lab data layer. Live mode talks to Supabase (RLS enforces permissions);
// demo mode keeps everything in localStorage, seeded with the demo case.
import { supabase, supabaseEnabled } from './supabase'
import { Members, currentRoles } from './store'
import { demoCaseMeta, demoCaseGraph } from './demoCase'
import { validateGraph } from './casegraph'

const SB = supabaseEnabled
const KEY = 'oncoagora-caselab-v1'

// ---------------------------------------------------------------------------
// Demo-mode storage
// ---------------------------------------------------------------------------
function demoLoad() {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return JSON.parse(raw)
  } catch { /* reseed */ }
  const caseId = 'demo-case-1'
  const versionId = 'demo-case-1-v1'
  const db = {
    cases: [{ id: caseId, ...demoCaseMeta, status: 'published', current_version: 1, created_by: 'demo', created_at: '2026-11-01' }],
    drafts: { [caseId]: demoCaseGraph },
    versions: [{ id: versionId, case_id: caseId, version_no: 1, content: demoCaseGraph, published_at: '2026-11-01' }],
    attempts: [],
    comments: []
  }
  localStorage.setItem(KEY, JSON.stringify(db))
  return db
}
function demoSave(db) { localStorage.setItem(KEY, JSON.stringify(db)) }
const rid = (p) => p + '-' + Math.random().toString(36).slice(2, 9)
const now = () => new Date().toISOString()

function me() { return Members.current() } // null when logged out

// ---------------------------------------------------------------------------
// Learner API
// ---------------------------------------------------------------------------
export async function listPublishedCases() {
  if (SB) {
    const { data } = await supabase.from('cases').select('*').eq('status', 'published').order('created_at', { ascending: false })
    return data || []
  }
  return demoLoad().cases.filter((c) => c.status === 'published')
}

export async function listAllCases() { // faculty/admin library (RLS limits for others)
  if (SB) {
    const { data } = await supabase.from('cases').select('*').order('created_at', { ascending: false })
    return data || []
  }
  return demoLoad().cases
}

export async function getCase(caseId) {
  if (SB) {
    const { data } = await supabase.from('cases').select('*').eq('id', caseId).maybeSingle()
    return data
  }
  return demoLoad().cases.find((c) => c.id === caseId) || null
}

// Latest published version of a case (what learners play).
export async function getPublishedVersion(caseId) {
  if (SB) {
    const { data } = await supabase.from('case_versions').select('*').eq('case_id', caseId).order('version_no', { ascending: false }).limit(1)
    return data?.[0] || null
  }
  const vs = demoLoad().versions.filter((v) => v.case_id === caseId)
  return vs.sort((a, b) => b.version_no - a.version_no)[0] || null
}

export async function getVersionById(versionId) {
  if (SB) {
    const { data } = await supabase.from('case_versions').select('*').eq('id', versionId).maybeSingle()
    return data
  }
  return demoLoad().versions.find((v) => v.id === versionId) || null
}

// ---- Guest attempts: visitors without an account can play published cases.
// localStorage is the source of truth for resume; each attempt is also
// mirrored to the database as an identity-free row (member_id null) so peer
// aggregates and admin reports include guests. No identity is collected.
const GUEST_KEY = 'oncoagora-guest-attempts-v1'
function guestLoad() { try { return JSON.parse(localStorage.getItem(GUEST_KEY)) || [] } catch { return [] } }
function guestSave(list) { try { localStorage.setItem(GUEST_KEY, JSON.stringify(list)) } catch { /* private mode */ } }

export async function myAttempts() {
  const m = me()
  if (!m) return guestLoad().sort((a, b) => (b.started_at || '').localeCompare(a.started_at || ''))
  if (SB) {
    const { data } = await supabase.from('case_attempts').select('*').eq('member_id', m.id).order('started_at', { ascending: false })
    return data || []
  }
  return demoLoad().attempts.filter((a) => a.member_id === m.email).sort((a, b) => (b.started_at || '').localeCompare(a.started_at || ''))
}

export async function startAttempt(caseRow, version) {
  const m = me()
  if (!m) {
    const attempt = { id: rid('gatt'), guest: true, case_id: caseRow.id, version_id: version.id, member_id: null, status: 'in_progress', path: [], current_step: version.content.startId, started_at: now() }
    if (SB && crypto?.randomUUID) {
      // Mirror the attempt anonymously so peer aggregates and reports include
      // guests: an identity-free row holding only choices/confidence, updatable
      // solely with this browser's random key. Local copy stays the source of
      // truth for resume; a failed insert just means a local-only attempt.
      attempt.db_id = crypto.randomUUID()
      attempt.guest_key = crypto.randomUUID()
      const { error } = await supabase.from('case_attempts').insert({ id: attempt.db_id, case_id: caseRow.id, version_id: version.id, member_id: null, guest_key: attempt.guest_key, status: 'in_progress', path: [], current_step: version.content.startId })
      if (error) { console.warn('[caselab] guest mirror:', error.message); delete attempt.db_id; delete attempt.guest_key }
    }
    guestSave([attempt, ...guestLoad()])
    return attempt
  }
  const row = { case_id: caseRow.id, version_id: version.id, member_id: SB ? m.id : m.email, status: 'in_progress', path: [], current_step: version.content.startId }
  if (SB) {
    const { data, error } = await supabase.from('case_attempts').insert(row).select('*').single()
    if (error) throw new Error(error.message)
    return data
  }
  const db = demoLoad()
  const attempt = { id: rid('att'), ...row, started_at: now() }
  db.attempts.push(attempt); demoSave(db)
  return attempt
}

export async function saveAttempt(attempt) {
  const patch = { path: attempt.path, current_step: attempt.current_step, status: attempt.status, completed_at: attempt.status === 'completed' ? (attempt.completed_at || now()) : null }
  if (attempt.guest) {
    guestSave(guestLoad().map((a) => a.id === attempt.id ? { ...a, ...patch } : a))
    if (SB && attempt.db_id && attempt.guest_key) {
      supabase.rpc('guest_save_attempt', { p_id: attempt.db_id, p_key: attempt.guest_key, p_path: patch.path, p_current: patch.current_step, p_status: patch.status })
        .then(({ error }) => { if (error) console.warn('[caselab] guest mirror:', error.message) })
    }
    return
  }
  if (SB) {
    const { error } = await supabase.from('case_attempts').update(patch).eq('id', attempt.id)
    if (error) console.error('[caselab]', error.message)
    return
  }
  const db = demoLoad()
  db.attempts = db.attempts.map((a) => a.id === attempt.id ? { ...a, ...patch } : a)
  demoSave(db)
}

// Aggregate peer choices for one decision (counts only — never identities).
export async function optionCounts(versionId, stepId) {
  if (SB) {
    const { data } = await supabase.rpc('case_option_counts', { p_version: versionId, p_step: stepId })
    return data || []
  }
  const counts = {}
  for (const a of demoLoad().attempts) {
    if (a.version_id !== versionId) continue
    for (const p of a.path || []) if (p.stepId === stepId && p.optionId) counts[p.optionId] = (counts[p.optionId] || 0) + 1
  }
  return Object.entries(counts).map(([option_id, n]) => ({ option_id, n }))
}

// ---------------------------------------------------------------------------
// Discussion
// ---------------------------------------------------------------------------
export async function listComments(caseId) {
  if (SB) {
    const { data } = await supabase.from('case_comments').select('*').eq('case_id', caseId).order('created_at')
    return data || []
  }
  return demoLoad().comments.filter((c) => c.case_id === caseId)
}

export async function addComment(caseId, stepId, body) {
  const m = me(); if (!m) throw new Error('Log in to join the discussion.')
  const row = { case_id: caseId, step_id: stepId, member_id: SB ? m.id : m.email, author_name: m.name, body, is_faculty: !!m.isFaculty }
  if (SB) {
    const { error } = await supabase.from('case_comments').insert(row)
    if (error) throw new Error(error.message)
    return
  }
  const db = demoLoad()
  db.comments.push({ id: rid('cm'), ...row, pinned: false, hidden: false, created_at: now() })
  demoSave(db)
}

export async function moderateComment(id, patch) { // {pinned} / {hidden}
  if (SB) { await supabase.from('case_comments').update(patch).eq('id', id); return }
  const db = demoLoad()
  db.comments = db.comments.map((c) => c.id === id ? { ...c, ...patch } : c)
  demoSave(db)
}

export async function deleteComment(id) {
  if (SB) { await supabase.from('case_comments').delete().eq('id', id); return }
  const db = demoLoad()
  db.comments = db.comments.filter((c) => c.id !== id)
  demoSave(db)
}

// ---------------------------------------------------------------------------
// Authoring (faculty / reviewers / admins — RLS enforces)
// ---------------------------------------------------------------------------
export async function createCase(meta) {
  // Authoring is role-based: a faculty member or admin may create cases even
  // without a learner (member) profile — e.g. the demo-mode admin.
  const m = me()
  const { isFaculty } = currentRoles()
  if (!m && !isFaculty) throw new Error('Log in first.')
  const authorName = meta.author_name || m?.name || 'Faculty'
  if (SB) {
    const { data: userRes } = await supabase.auth.getUser()
    const row = { ...meta, author_name: authorName, created_by: userRes?.user?.id, status: 'draft' }
    const { data, error } = await supabase.from('cases').insert(row).select('*').single()
    if (error) throw new Error(error.message)
    const { emptyGraph } = await import('./casegraph')
    await supabase.from('case_drafts').insert({ case_id: data.id, content: emptyGraph() })
    return data
  }
  const db = demoLoad()
  const { emptyGraph } = await import('./casegraph')
  const row = { id: rid('case'), ...meta, author_name: authorName, created_by: m?.email || 'admin', status: 'draft', current_version: 0, created_at: now() }
  db.cases.unshift(row); db.drafts[row.id] = emptyGraph(); demoSave(db)
  return row
}

export async function updateCaseMeta(id, patch) {
  if (SB) {
    const { error } = await supabase.from('cases').update(patch).eq('id', id)
    if (error) throw new Error(error.message)
    return
  }
  const db = demoLoad()
  db.cases = db.cases.map((c) => c.id === id ? { ...c, ...patch } : c)
  demoSave(db)
}

export async function deleteCase(id) {
  if (SB) { const { error } = await supabase.from('cases').delete().eq('id', id); if (error) throw new Error(error.message); return }
  const db = demoLoad()
  db.cases = db.cases.filter((c) => c.id !== id); delete db.drafts[id]
  db.versions = db.versions.filter((v) => v.case_id !== id)
  demoSave(db)
}

export async function getDraft(caseId) {
  if (SB) {
    const { data } = await supabase.from('case_drafts').select('content').eq('case_id', caseId).maybeSingle()
    return data?.content || null
  }
  return demoLoad().drafts[caseId] || null
}

export async function saveDraft(caseId, content) {
  if (SB) {
    const { error } = await supabase.from('case_drafts').upsert({ case_id: caseId, content, updated_at: now() })
    if (error) throw new Error(error.message)
    return
  }
  const db = demoLoad()
  db.drafts[caseId] = content
  demoSave(db)
}

// Publishing creates an immutable version snapshot; attempts stay pinned to
// the version they started on.
export async function publishCase(caseRow) {
  const content = await getDraft(caseRow.id)
  if (!content) throw new Error('This case has no content yet.')
  const errors = validateGraph(content)
  if (errors.length) throw new Error('Fix validation errors before publishing:\n• ' + errors.slice(0, 5).join('\n• '))
  const versionNo = (caseRow.current_version || 0) + 1
  if (SB) {
    const { data: userRes } = await supabase.auth.getUser()
    const { error } = await supabase.from('case_versions').insert({ case_id: caseRow.id, version_no: versionNo, content, published_by: userRes?.user?.id })
    if (error) throw new Error(error.message)
    await updateCaseMeta(caseRow.id, { status: 'published', current_version: versionNo, last_reviewed: new Date().toISOString().slice(0, 10) })
    return
  }
  const db = demoLoad()
  db.versions.push({ id: rid('ver'), case_id: caseRow.id, version_no: versionNo, content, published_at: now() })
  db.cases = db.cases.map((c) => c.id === caseRow.id ? { ...c, status: 'published', current_version: versionNo } : c)
  demoSave(db)
}

export async function caseStats(caseId) {
  if (SB) {
    const { data } = await supabase.rpc('case_stats', { p_case: caseId })
    return data?.[0] || { starts: 0, completions: 0, avg_confidence: null }
  }
  const atts = demoLoad().attempts.filter((a) => a.case_id === caseId)
  const conf = atts.flatMap((a) => (a.path || []).map((p) => p.confidence).filter((x) => x != null))
  return { starts: atts.length, completions: atts.filter((a) => a.status === 'completed').length, avg_confidence: conf.length ? (conf.reduce((s, x) => s + x, 0) / conf.length).toFixed(1) : null }
}

// ---------------------------------------------------------------------------
// Admin analytics (RLS: admins see every attempt — member and anonymous guest;
// everyone else only their own rows)
// ---------------------------------------------------------------------------
export async function listCaseAttempts(caseId) {
  if (SB) {
    const { data } = await supabase.from('case_attempts').select('*').eq('case_id', caseId).order('started_at', { ascending: false })
    return data || []
  }
  return demoLoad().attempts.filter((a) => a.case_id === caseId).sort((a, b) => (b.started_at || '').localeCompare(a.started_at || ''))
}

export async function listCaseVersions(caseId) {
  if (SB) {
    const { data } = await supabase.from('case_versions').select('*').eq('case_id', caseId).order('version_no')
    return data || []
  }
  return demoLoad().versions.filter((v) => v.case_id === caseId).sort((a, b) => a.version_no - b.version_no)
}

// ---------------------------------------------------------------------------
// Faculty role management (admin only; RLS enforces)
// ---------------------------------------------------------------------------
export async function listFaculty() {
  if (!SB) return []
  const { data: fac } = await supabase.from('faculty').select('*')
  if (!fac?.length) return []
  const { data: mem } = await supabase.from('members').select('user_id,name,email')
  return fac.map((f) => ({ ...f, ...(mem || []).find((m) => m.user_id === f.user_id) }))
}
export async function addFaculty(userId, canReview) {
  const { error } = await supabase.from('faculty').upsert({ user_id: userId, can_review: canReview })
  if (error) throw new Error(error.message)
}
export async function removeFaculty(userId) {
  await supabase.from('faculty').delete().eq('user_id', userId)
}
