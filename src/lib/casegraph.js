// Case Lab graph model: pure helpers for branching-case content.
//
// A case graph is JSON:
// {
//   startId: 'step-id',
//   feedbackMode: 'immediate' | 'end',
//   steps: {
//     [id]: {
//       id, title,
//       kind: 'info' | 'decision' | 'ending',
//       infoType,            // presentation|history|investigations|imaging|pathology|biomarkers|explanation|summary
//       body,                // text (blank lines = paragraphs)
//       image,               // optional data-URL image
//       refs,                // references, one per line
//       next,                // info only: id of the next step
//       askExplanation, askConfidence,   // decision only
//       options: [{ id, label, dest, feedback, approved }],  // decision only
//     }
//   }
// }
// A "shared step" is simply a step that several options/nexts point to.

export const INFO_TYPES = [
  ['presentation', '🧑‍⚕️ Patient presentation'],
  ['history', '📋 History & examination'],
  ['investigations', '🔬 Investigation results'],
  ['imaging', '🩻 Imaging'],
  ['pathology', '🧫 Pathology'],
  ['biomarkers', '🧬 Biomarkers'],
  ['explanation', '🎓 Faculty explanation'],
  ['summary', '📝 Summary']
]
export const infoTypeLabel = (t) => (INFO_TYPES.find(([k]) => k === t) || [null, 'ℹ️ Information'])[1]

export function uid(prefix = 's') { return prefix + '-' + Math.random().toString(36).slice(2, 8) }

export function newStep(kind = 'info') {
  const base = { id: uid(), title: '', kind, infoType: 'presentation', body: '', image: null, refs: '' }
  if (kind === 'decision') return { ...base, title: 'Decision', options: [newOption()], askExplanation: false, askConfidence: false }
  if (kind === 'ending') return { ...base, infoType: 'summary', title: 'Ending' }
  return { ...base, next: null }
}
export function newOption() { return { id: uid('o'), label: '', dest: null, feedback: '', approved: false } }

export function emptyGraph() {
  const start = { ...newStep('info'), title: 'Patient presentation' }
  return { startId: start.id, feedbackMode: 'immediate', steps: { [start.id]: start } }
}

// Destinations leaving a step (decision → options; info → next; ending → none).
export function destsOf(step) {
  if (step.kind === 'decision') return (step.options || []).map((o) => o.dest)
  if (step.kind === 'info') return [step.next]
  return []
}

// ---------------------------------------------------------------------------
// Validation — run before publish. Returns an array of { level, msg } errors.
// ---------------------------------------------------------------------------
export function validateGraph(graph) {
  const errors = []
  const steps = graph?.steps || {}
  const ids = Object.keys(steps)
  const err = (msg) => errors.push(msg)

  if (!ids.length) { err('The case has no steps.'); return errors }
  if (!graph.startId || !steps[graph.startId]) err('No starting step is set.')

  for (const s of Object.values(steps)) {
    const name = s.title || s.id
    if (s.kind === 'decision') {
      if (!s.options || !s.options.length) err(`Decision "${name}" has no options.`)
      for (const o of s.options || []) {
        if (!o.label.trim()) err(`An option in "${name}" has no text.`)
        if (!o.dest) err(`Option "${o.label || '(untitled)'}" in "${name}" has no destination.`)
        else if (!steps[o.dest]) err(`Option "${o.label}" in "${name}" points to a step that no longer exists.`)
      }
    } else if (s.kind === 'info') {
      if (!s.next) err(`Step "${name}" has no next step. Give it one, or make it an Ending.`)
      else if (!steps[s.next]) err(`Step "${name}" points to a step that no longer exists.`)
    }
    if (!s.body.trim() && s.kind !== 'decision') err(`Step "${name}" has no content.`)
  }

  // Reachability from the start
  if (graph.startId && steps[graph.startId]) {
    const seen = new Set()
    const stack = [graph.startId]
    while (stack.length) {
      const id = stack.pop()
      if (seen.has(id)) continue
      seen.add(id)
      for (const d of destsOf(steps[id])) if (d && steps[d] && !seen.has(d)) stack.push(d)
    }
    for (const id of ids) if (!seen.has(id)) err(`Step "${steps[id].title || id}" is unreachable from the start.`)

    // Cycle detection (DFS colouring) — cycles are not allowed in v1
    const color = {}
    let cycle = false
    const dfs = (id) => {
      if (cycle || !steps[id]) return
      color[id] = 1
      for (const d of destsOf(steps[id])) {
        if (!d || !steps[d]) continue
        if (color[d] === 1) { cycle = true; return }
        if (!color[d]) dfs(d)
      }
      color[id] = 2
    }
    dfs(graph.startId)
    if (cycle) err('The case contains a loop. Loops are not allowed — every route must move forward to an ending.')

    // Every reachable step must be able to reach an ending
    if (!cycle) {
      const reachesEnd = {}
      const canEnd = (id) => {
        if (id in reachesEnd) return reachesEnd[id]
        const s = steps[id]
        if (!s) return false
        if (s.kind === 'ending') return (reachesEnd[id] = true)
        reachesEnd[id] = false // placeholder (acyclic, so safe)
        const ok = destsOf(s).some((d) => d && steps[d] && canEnd(d))
        return (reachesEnd[id] = ok)
      }
      for (const id of seen) if (!canEnd(id)) err(`From step "${steps[id].title || id}" no ending can be reached.`)
    }
    if (![...seen].some((id) => steps[id].kind === 'ending')) err('The case has no reachable ending.')
  }
  return errors
}

// ---------------------------------------------------------------------------
// Layered auto-layout for the structure map (BFS depth → columns).
// Returns { nodes: [{id, x, y, step}], edges: [{from, to, label}] , cols, rows }
// ---------------------------------------------------------------------------
export function layoutGraph(graph) {
  const steps = graph?.steps || {}
  const depth = {}
  const order = []
  if (graph.startId && steps[graph.startId]) {
    const q = [[graph.startId, 0]]
    while (q.length) {
      const [id, d] = q.shift()
      if (id in depth) { depth[id] = Math.max(depth[id], d); continue }
      depth[id] = d
      order.push(id)
      for (const dest of destsOf(steps[id])) if (dest && steps[dest]) q.push([dest, d + 1])
    }
  }
  // Orphans go to the right
  const maxD = Math.max(0, ...Object.values(depth))
  for (const id of Object.keys(steps)) if (!(id in depth)) { depth[id] = maxD + 1; order.push(id) }

  const byCol = {}
  for (const id of order) { (byCol[depth[id]] = byCol[depth[id]] || []).push(id) }
  const nodes = []
  for (const [col, idsInCol] of Object.entries(byCol)) {
    idsInCol.forEach((id, row) => nodes.push({ id, x: Number(col), y: row, step: steps[id] }))
  }
  const edges = []
  for (const s of Object.values(steps)) {
    if (s.kind === 'decision') for (const o of s.options || []) { if (o.dest && steps[o.dest]) edges.push({ from: s.id, to: o.dest, label: o.label }) }
    else if (s.kind === 'info' && s.next && steps[s.next]) edges.push({ from: s.id, to: s.next, label: '' })
  }
  const cols = Math.max(0, ...nodes.map((n) => n.x)) + 1
  const rows = Math.max(0, ...nodes.map((n) => n.y)) + 1
  return { nodes, edges, cols, rows }
}
