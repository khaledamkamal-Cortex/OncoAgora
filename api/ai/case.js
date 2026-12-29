// POST /api/ai/case — AI case builder backend (faculty/admin only).
//
//   { mode: 'generate', brief, meta?, images?: [{id, caption, media_type?, data?, title?}] }
//   { mode: 'revise',   graph, instruction, images?: [...] }
//
// Returns { graph, meta?, warnings: [] } — graph in the app's map form
// ({startId, feedbackMode, steps: {id: step}}), already validated; any
// residual validation issues come back as warnings so the faculty editor
// can fix them by hand. Uploaded images are passed to the model as vision
// input; the response references them by imageRef and the CLIENT substitutes
// the actual data URL (keeps responses small). GET reports configuration.
//
// Provider: Google Gemini (REST generateContent, enforced JSON schema).
// Secrets: GEMINI_API_KEY lives only in server env vars.
import { requireFaculty } from '../_lib/guard.js'
import { validateGraph } from '../../src/lib/casegraph.js'

const MODEL = process.env.GEMINI_MODEL || 'gemini-3.8-flash'
const API = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`

const INFO_TYPES = ['presentation', 'history', 'investigations', 'imaging', 'pathology', 'biomarkers', 'explanation', 'summary']

// Gemini responseSchema (OpenAPI subset: nullable instead of type arrays).
const OPTION_SCHEMA = {
  type: 'OBJECT',
  properties: {
    id: { type: 'STRING', description: 'short unique id, e.g. o1' },
    label: { type: 'STRING' },
    dest: { type: 'STRING', description: 'id of the destination step' },
    feedback: { type: 'STRING', description: '2–4 sentences: why this choice is right or wrong, with the trial/guideline evidence' },
    approved: { type: 'BOOLEAN', description: 'true when this is a guideline-concordant (faculty-approved) choice' }
  },
  required: ['id', 'label', 'dest', 'feedback', 'approved']
}

const STEP_SCHEMA = {
  type: 'OBJECT',
  properties: {
    id: { type: 'STRING', description: 'short unique id, e.g. s1, d1, e1' },
    kind: { type: 'STRING', enum: ['info', 'decision', 'ending'] },
    title: { type: 'STRING' },
    infoType: { type: 'STRING', enum: INFO_TYPES },
    body: { type: 'STRING', description: 'step text; blank lines separate paragraphs; required for info and ending steps, short scene-setting for decisions' },
    refs: { type: 'STRING', description: 'references, one per line; empty string if none' },
    next: { type: 'STRING', nullable: true, description: 'info steps only: id of the next step; null for decisions and endings' },
    options: { type: 'ARRAY', items: OPTION_SCHEMA, description: 'decision steps only: 2–4 options; empty array otherwise' },
    askExplanation: { type: 'BOOLEAN', description: 'decision: ask the learner to justify in free text' },
    askConfidence: { type: 'BOOLEAN', description: 'decision: ask for a 1–5 confidence rating' },
    showPeers: { type: 'BOOLEAN', description: 'decision: show anonymous peer choice percentages after answering' },
    imageRef: { type: 'STRING', nullable: true, description: 'id of one of the provided images to show on this step, or null' }
  },
  required: ['id', 'kind', 'title', 'infoType', 'body', 'refs', 'next', 'options', 'askExplanation', 'askConfidence', 'showPeers', 'imageRef']
}

const OUTPUT_SCHEMA = {
  type: 'OBJECT',
  properties: {
    meta: {
      type: 'OBJECT',
      properties: {
        title: { type: 'STRING' },
        description: { type: 'STRING', description: '1–2 sentence card description' },
        cancer_type: { type: 'STRING' },
        topic: { type: 'STRING' },
        difficulty: { type: 'STRING', enum: ['Beginner', 'Intermediate', 'Advanced'] },
        est_minutes: { type: 'INTEGER' }
      },
      required: ['title', 'description', 'cancer_type', 'topic', 'difficulty', 'est_minutes']
    },
    feedbackMode: { type: 'STRING', enum: ['immediate', 'end'] },
    startId: { type: 'STRING' },
    steps: { type: 'ARRAY', items: STEP_SCHEMA }
  },
  required: ['meta', 'feedbackMode', 'startId', 'steps']
}

const SYSTEM = `You are a senior academic oncologist designing interactive branching patient cases for OncoAgora Case Lab, an oncology education platform. Faculty give you a brief; you return a complete case graph as JSON.

STRUCTURE RULES (the app validates these mechanically — violations are rejected):
- The graph is a DAG: no loops; every step must be reachable from startId; every route must end at an 'ending' step.
- 'info' steps: non-empty body, and next = the id of an existing step.
- 'decision' steps: 2–4 options; every option needs a non-empty label, dest = an existing step id, and feedback; next = null.
- 'ending' steps: non-empty body; next = null; no options.
- Every step id used in next/dest must exist in steps. No orphan steps.

CLINICAL & EDUCATIONAL QUALITY:
- Fictional patient (realistic name, age, Egyptian/MENA context unless the brief says otherwise). Never real patient data.
- Ground every decision in current evidence: name the pivotal trials and guidelines (NCCN/ESMO/ASCO/St Gallen as relevant) in option feedback and step refs. refs format: one per line, "First author / Trial name. Journal Year" or "Guideline name vVersion".
- Mark approved=true on every guideline-concordant option (at least one per decision; more than one when genuinely acceptable).
- Wrong options must NOT dead-end immediately: branch them to a short consequence/corrective info step that teaches why, then rejoin the pathway or reach a distinct ending. Include at least one classic trap the brief's topic is known for.
- Build 2–4 distinct endings (e.g. guideline-concordant care, undertreatment, overtreatment) whose bodies give 4–6 numbered take-home points.
- Decision quality: set askExplanation=true and askConfidence=true on the 1–3 pivotal decisions, askConfidence=true on the rest; showPeers=true on all decisions.
- Pace for the requested duration: roughly 12–26 steps total, info bodies 60–150 words, written for practising oncologists unless the brief targets another audience.
- Images: only reference provided image ids in imageRef, at the clinically apt step (e.g. imaging step shows the scan). Never invent an imageRef. Most steps have imageRef null.

Return ONLY the JSON object in the requested schema.`

// array form (model-friendly) ⇄ map form (app)
function toMap(out) {
  const steps = {}
  for (const s of out.steps || []) {
    const step = {
      id: s.id, kind: s.kind, title: s.title, infoType: s.infoType,
      body: s.body || '', image: null, refs: s.refs || ''
    }
    if (s.imageRef) step.imageRef = s.imageRef
    if (s.kind === 'decision') {
      step.options = (s.options || []).map((o) => ({ id: o.id, label: o.label, dest: o.dest, feedback: o.feedback || '', approved: !!o.approved }))
      step.askExplanation = !!s.askExplanation
      step.askConfidence = !!s.askConfidence
      step.showPeers = s.showPeers !== false
    } else if (s.kind === 'info') {
      step.next = s.next || null
    }
    steps[s.id] = step
  }
  return { startId: out.startId, feedbackMode: out.feedbackMode === 'end' ? 'end' : 'immediate', steps }
}

function toArray(graph) {
  return {
    feedbackMode: graph.feedbackMode || 'immediate',
    startId: graph.startId,
    steps: Object.values(graph.steps || {}).map((s) => ({
      id: s.id, kind: s.kind, title: s.title || '', infoType: s.infoType || 'presentation',
      body: s.body || '', refs: s.refs || '',
      next: s.kind === 'info' ? (s.next || null) : null,
      options: s.kind === 'decision' ? (s.options || []) : [],
      askExplanation: !!s.askExplanation, askConfidence: !!s.askConfidence, showPeers: !!s.showPeers,
      imageRef: s.imageRef || null
    }))
  }
}

function imageParts(images) {
  const parts = []
  for (const img of images || []) {
    const label = `Image "${img.id}"${img.caption ? ` — ${img.caption}` : ''}${img.title ? ` (${img.title})` : ''}`
    if (img.data && img.media_type) {
      parts.push({ text: label + ' (shown below — look at it and use what it actually shows):' })
      parts.push({ inline_data: { mime_type: img.media_type, data: img.data } })
    } else {
      parts.push({ text: label + ' (open-access figure from a published source; place it where it fits).' })
    }
  }
  if (parts.length) parts.unshift({ text: 'Available images (reference by id in imageRef):' })
  return parts
}

async function callGemini(contents) {
  const res = await fetch(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM }] },
      contents,
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: OUTPUT_SCHEMA,
        maxOutputTokens: 65536
      }
    })
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    const msg = data?.error?.message || `Gemini request failed (${res.status})`
    const e = new Error(res.status === 429 ? 'The AI service hit its rate limit — wait a minute and try again.' : msg)
    e.status = res.status
    throw e
  }
  if (data?.promptFeedback?.blockReason) {
    throw new Error('The model declined this request — rephrase the brief and try again.')
  }
  const cand = data?.candidates?.[0]
  if (!cand) throw new Error('The model returned no result — try again.')
  if (cand.finishReason === 'MAX_TOKENS') throw new Error('The case came out too long to finish — ask for a shorter case or fewer steps.')
  if (cand.finishReason && cand.finishReason !== 'STOP') {
    throw new Error(`Generation stopped early (${cand.finishReason}) — try again or rephrase the brief.`)
  }
  const text = (cand.content?.parts || []).map((p) => p.text || '').join('')
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('The model returned malformed output — try again.')
  }
}

export default async function handler(req, res) {
  if (req.method === 'GET') {
    return res.status(200).json({ configured: !!process.env.GEMINI_API_KEY })
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!process.env.GEMINI_API_KEY) {
    return res.status(503).json({ code: 'ai_not_configured', error: 'AI builder is not configured yet. Set GEMINI_API_KEY in the hosting environment.' })
  }
  const guard = await requireFaculty(req)
  if (guard.error) return res.status(guard.status).json({ error: guard.error })

  const { mode, brief, meta, images, graph, instruction } = req.body || {}

  try {
    let parts
    if (mode === 'revise') {
      if (!graph?.steps || !instruction) return res.status(400).json({ error: 'Revision needs the current case and an instruction.' })
      parts = [
        { text: 'Here is the current case graph (same schema as your output, array form):\n\n' + JSON.stringify(toArray(graph)) },
        ...imageParts(images),
        { text: `Revise the case per this faculty instruction, keeping everything not affected by it unchanged (same ids where steps are kept):\n\n${instruction}\n\nReturn the COMPLETE revised graph.` }
      ]
      if (meta?.title) parts.push({ text: `Case meta for context: ${JSON.stringify(meta)} — return meta updated only if the instruction affects it.` })
    } else {
      if (!brief || String(brief).trim().length < 20) return res.status(400).json({ error: 'Write a brief (at least a few sentences) describing the case you want.' })
      parts = [
        ...imageParts(images),
        { text: `FACULTY BRIEF:\n${brief}\n\n${meta ? `Preferences (use unless the brief contradicts them): ${JSON.stringify(meta)}\n\n` : ''}Design the complete branching case now.` }
      ]
    }

    const contents = [{ role: 'user', parts }]
    let out = await callGemini(contents)
    let g = toMap(out)
    let errors = validateGraph(g)

    // One self-repair round: send the validator's complaints back.
    if (errors.length) {
      contents.push({ role: 'model', parts: [{ text: JSON.stringify(out) }] })
      contents.push({ role: 'user', parts: [{ text: 'The app validator rejected this graph:\n• ' + errors.join('\n• ') + '\n\nReturn the COMPLETE corrected graph (full schema, all steps).' }] })
      out = await callGemini(contents)
      g = toMap(out)
      errors = validateGraph(g)
    }

    return res.status(200).json({ graph: g, meta: out.meta, warnings: errors })
  } catch (e) {
    const status = e.status === 429 ? 429 : 500
    return res.status(status).json({ error: e.message || 'Generation failed.' })
  }
}
