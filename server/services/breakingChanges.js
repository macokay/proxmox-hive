import { getReleaseNotes, validNotesRequest } from './releaseNotes.js'

// Release authors use both headings and inline descriptions. Ignore explicit
// negative statements, including the common "Breaking changes: None".
export function hasBreakingChanges(body = '') {
  if (typeof body !== 'string') return false
  const raw = body.split(/\r?\n/)
  const lines = raw.map(line => line
    .replace(/^\s*(?:#{1,6}\s*|[-*+]\s+|>\s*)/, '')
    .replace(/[*_`]/g, '').trim())
  const term = /\b(?:breaking\s+changes?|backwards?[- ]incompatible(?:\s+changes?)?|incompatible\s+changes?)\b/i
  const empty = /^(?:none|no(?:\s+(?:known\s+)?(?:breaking\s+)?changes?)?|nil|n\/a|not applicable|there are none)[.!\s]*$/i
  const negative = /\b(?:no|without|zero|not\s+any)\s+(?:known\s+)?(?:breaking\s+changes?|incompatible\s+changes?)\b/i
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!term.test(line) || negative.test(line)) continue
    const remainder = line.replace(term, '').replace(/^[\s:：–—⚠️🚨-]+|[\s:：–—-]+$/gu, '')
    if (empty.test(remainder)) continue
    if (remainder) return true
    // An empty heading alone is insufficient.
    for (let j = i + 1; j < lines.length; j++) {
      if (/^\s*#{1,6}\s/.test(raw[j])) break
      if (!lines[j]) continue
      if (empty.test(lines[j])) break
      return true
    }
  }
  return false
}

export async function annotateBreakingChanges(apps, loadNotes = getReleaseNotes) {
  const candidates = []
  for (const app of apps) {
    if (app.status === 'unknown') continue
    const notes = app.releaseNotes
    const request = {
      repo: notes?.repo, from: app.currentDisplayVersion || app.currentVersion,
      to: app.newDisplayVersion || app.newVersion, tagPrefix: notes?.tagPrefix || ''
    }
    if (notes?.type !== 'github' || !validNotesRequest(request)) {
      app.changelogCheckUnavailable = true
      continue
    }
    candidates.push(app)
  }
  let cursor = 0
  let rateLimited = false
  async function worker() {
    while (cursor < candidates.length && !rateLimited) {
      const app = candidates[cursor++]
      const notes = app.releaseNotes
      try {
        const result = await loadNotes({
          repo: notes.repo, from: app.currentDisplayVersion || app.currentVersion,
          to: app.newDisplayVersion || app.newVersion, tagPrefix: notes.tagPrefix || ''
        })
        const releases = (result.releases || []).filter(r => hasBreakingChanges(r.body))
        if (releases.length) app.breakingChanges = releases.map(r => ({ tag: r.tag, url: r.url }))
        if (result.incomplete || (result.releases || []).some(r => r.truncated)) app.changelogIncomplete = true
      } catch (error) {
        app.changelogCheckUnavailable = true
        if (/rate limit|HTTP 429/i.test(error.message || '')) rateLimited = true
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, candidates.length) }, worker))
  if (rateLimited) {
    for (const app of candidates) if (!app.breakingChanges && !app.changelogIncomplete) app.changelogCheckUnavailable = true
  }
}
