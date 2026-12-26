import { getReleaseNotes, validNotesRequest, hasBreakingChanges } from './releaseNotes.js'

export { hasBreakingChanges }

// A release never changes after it is published, so each version is looked up
// once. This keeps repeated and manual checks inside GitHub's unauthenticated
// limit of 60 requests an hour. Failures are not cached.
const CACHE_TTL = 6 * 60 * 60 * 1000
const CACHE_MAX = 200
const defaultCache = new Map()

export async function annotateBreakingChanges(apps, { load = getReleaseNotes, cache = defaultCache } = {}) {
  const candidates = []
  for (const app of apps) {
    const notes = app.releaseNotes
    if (app.status === 'unknown' || notes?.type !== 'github') continue
    const request = validNotesRequest({
      repo: notes.repo, from: app.currentDisplayVersion || app.currentVersion,
      to: app.newDisplayVersion || app.newVersion, tagPrefix: notes.tagPrefix || ''
    })
    if (request) candidates.push({ app, request })
  }

  async function lookup(request) {
    const key = JSON.stringify(request)
    const hit = cache.get(key)
    if (hit && (hit.promise || Date.now() - hit.time < CACHE_TTL)) return hit.promise || hit.value
    const pending = (async () => {
      try {
        const result = await load(request)
        const releases = result.releases || []
        const value = {
          breaking: releases.filter(r => hasBreakingChanges(r.body)).map(r => ({ tag: r.tag, url: r.url })),
          incomplete: Boolean(result.incomplete || releases.some(r => r.truncated))
        }
        if (cache.size >= CACHE_MAX) {
          const oldestSettled = [...cache].find(([, entry]) => !entry.promise)
          if (oldestSettled) cache.delete(oldestSettled[0])
        }
        cache.set(key, { time: Date.now(), value })
        return value
      } catch (error) {
        if (cache.get(key)?.promise === pending) cache.delete(key)
        throw error
      }
    })()
    cache.set(key, { promise: pending })
    return pending
  }

  let cursor = 0
  let rateLimited = false
  async function worker() {
    while (cursor < candidates.length && !rateLimited) {
      const { app, request } = candidates[cursor++]
      try {
        const { breaking, incomplete } = await lookup(request)
        if (breaking.length) app.breakingChanges = breaking
        if (incomplete) app.changelogIncomplete = true
      } catch (error) {
        app.changelogCheckUnavailable = true
        if (/rate limit|HTTP 429/i.test(error.message || '')) rateLimited = true
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, candidates.length) }, worker))
  // Apps that were never tried because the limit was hit. Apps that were checked keep their result.
  for (const { app } of candidates.slice(cursor)) app.changelogCheckUnavailable = true
}
