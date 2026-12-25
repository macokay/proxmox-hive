import { compareCommunityVersions } from './appUpdates.js'

export function validNotesRequest(input) {
  const { repo, from, to, tagPrefix = '' } = input || {}
  if (typeof repo !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(repo) ||
      repo.split('/')[1] === '.' || repo.split('/')[1] === '..') return null
  const tag = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/.test(value)
  if (!tag(from) || !tag(to) || typeof tagPrefix !== 'string' || !/^[A-Za-z0-9._-]{0,64}$/.test(tagPrefix)) return null
  return { repo, from, to, tagPrefix }
}

export function selectNotes(releases, { from, to, tagPrefix = '' }) {
  const target = releases.find(r => !r.draft && r.tag_name === to)
  if (!target) throw new Error('Target release was not found.')
  const result = []
  let incomplete = false
  for (const r of releases) {
    if (r.draft || !r.tag_name || (r.prerelease && !target.prerelease)) continue
    if (tagPrefix && !r.tag_name.startsWith(tagPrefix)) continue
    const above = compareCommunityVersions(r.tag_name, from, tagPrefix)
    const below = compareCommunityVersions(r.tag_name, to, tagPrefix)
    if (above == null || below == null) { incomplete = true; continue }
    if (above > 0 && below <= 0) result.push(r)
  }
  if (!result.includes(target)) { result.unshift(target); incomplete = true }
  return { releases: result.slice(0, 10), incomplete: incomplete || result.length > 10 }
}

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
      if (/^ {0,3}(?:=+|-+)[ \t]*$/.test(raw[j])) continue
      if (lines[j] && j + 1 < raw.length &&
          /^ {0,3}(?:=+|-+)[ \t]*$/.test(raw[j + 1])) break
      if (!lines[j]) continue
      if (empty.test(lines[j])) break
      return true
    }
  }
  return false
}

const cache = new Map()
async function github(path) {
  const response = await fetch('https://api.github.com' + path, {
    headers: { 'User-Agent': 'Proxmox-Hive', Accept: 'application/vnd.github+json' },
    redirect: 'error', signal: AbortSignal.timeout(15000)
  })
  if (!response.ok) throw new Error(response.status === 403 || response.status === 429
    ? 'GitHub rate limit reached. Try again later.' : 'GitHub returned HTTP ' + response.status)
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > 4 * 1024 * 1024) throw new Error('GitHub response exceeds the size limit.')
    chunks.push(Buffer.from(chunk))
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

export async function getReleaseNotes(input) {
  const request = validNotesRequest(input)
  if (!request) throw new Error('Invalid release notes request.')
  const key = JSON.stringify(request)
  const hit = cache.get(key)
  if (hit && Date.now() - hit.time < 300000) return hit.value
  const base = '/repos/' + request.repo + '/releases'
  const targetTag = request.tagPrefix && !request.to.startsWith(request.tagPrefix) ? request.tagPrefix + request.to : request.to
  const target = await github(base + '/tags/' + encodeURIComponent(targetTag))
  const releases = [target]
  let exhausted = false
  for (let page = 1; page <= 3; page++) {
    const list = await github(base + '?per_page=100&page=' + page)
    if (!Array.isArray(list)) throw new Error('Invalid GitHub releases response.')
    for (const release of list) {
      if (!releases.some(r => r.tag_name === release.tag_name)) releases.push(release)
    }
    if (list.length < 100 || list.some(r => r.tag_name === request.from)) { exhausted = true; break }
  }
  const selection = selectNotes(releases, { ...request, to: targetTag })
  const value = {
    incomplete: selection.incomplete || !exhausted,
    releases: selection.releases.map(r => {
      const body = typeof r.body === 'string' ? r.body : ''
      return { tag: r.tag_name, url: 'https://github.com/' + request.repo + '/releases/tag/' + encodeURIComponent(r.tag_name),
        body: body.slice(0, 60000), truncated: body.length > 60000, breaking: hasBreakingChanges(body) }
    })
  }
  if (cache.size >= 100) cache.delete(cache.keys().next().value)
  cache.set(key, { time: Date.now(), value })
  return value
}
