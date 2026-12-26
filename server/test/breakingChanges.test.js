import test from 'node:test'
import assert from 'node:assert/strict'
import { hasBreakingChanges, annotateBreakingChanges } from '../services/breakingChanges.js'

test('recognizes explicit breaking changes and ignores empty sections', () => {
  for (const body of ['## Breaking Changes\n- API removed', '**Breaking change:** config renamed',
    'This introduces backwards-incompatible changes.']) assert.equal(hasBreakingChanges(body), true, body)
  for (const body of ['No breaking changes', 'Breaking Changes: None', '## Breaking changes\nNone',
    '## Breaking changes\n\n## Fixes\n- Bug fixed', 'Bug fixes and improvements']) {
    assert.equal(hasBreakingChanges(body), false, body)
  }
  assert.equal(hasBreakingChanges('## Breaking changes\n## Fixes\nBreaking changes: none'), false)
})

const app = (version = '2.0') => ({ currentVersion: '1.0', newVersion: version, releaseNotes: { type: 'github', repo: 'org/app' } })
const release = body => ({ releases: [{ tag: 'v2.0', url: 'https://github.com/org/app/releases', body }] })

test('checks only pending GitHub notes and does not flag apps without them', async () => {
  const a = app(), unknown = { ...app(), status: 'unknown' }, link = { ...app(), releaseNotes: { type: 'link' } }, none = { currentVersion: '1.0', newVersion: '2.0' }
  let calls = 0
  await annotateBreakingChanges([a, unknown, link, none], { cache: new Map(), load: async () => { calls++; return release('## Breaking Changes\n- Removed API') } })
  assert.equal(calls, 1)
  assert.equal(a.breakingChanges[0].tag, 'v2.0')
  for (const x of [unknown, link, none]) {
    assert.equal(x.breakingChanges, undefined)
    assert.equal(x.changelogCheckUnavailable, undefined)
  }
})

test('a rate limit only marks apps that were not checked', async () => {
  const limited = app('2.0'), inFlight1 = app('3.0'), inFlight2 = app('4.0'), never1 = app('5.0'), never2 = app('6.0')
  const slow = () => new Promise(resolve => setTimeout(resolve, 20))
  await annotateBreakingChanges([limited, inFlight1, inFlight2, never1, never2], { cache: new Map(), load: async request => {
    if (request.to === '2.0') throw new Error('GitHub rate limit reached. Try again later.')
    await slow()
    return release('Bug fixes only')
  } })
  assert.equal(limited.changelogCheckUnavailable, true)
  // two lookups were already running and finished; they keep their result
  assert.equal(inFlight1.changelogCheckUnavailable, undefined)
  assert.equal(inFlight2.changelogCheckUnavailable, undefined)
  // these were never tried
  assert.equal(never1.changelogCheckUnavailable, true)
  assert.equal(never2.changelogCheckUnavailable, true)
})

test('looks up each version once and does not cache failures', async () => {
  const cache = new Map()
  let calls = 0, fail = true
  const load = async () => { calls++; if (fail) throw new Error('GitHub returned HTTP 500'); return release('Breaking change: config renamed') }
  const first = app()
  await annotateBreakingChanges([first], { cache, load })
  assert.equal(first.changelogCheckUnavailable, true)
  fail = false
  const second = app(), third = app()
  await annotateBreakingChanges([second], { cache, load })
  await annotateBreakingChanges([third], { cache, load })
  assert.equal(calls, 2)
  assert.equal(second.breakingChanges[0].tag, 'v2.0')
  assert.equal(third.breakingChanges[0].tag, 'v2.0')
})

test('shares an in-flight lookup for the same version', async () => {
  const cache = new Map()
  let calls = 0
  let resolveLoad
  const load = () => {
    calls++
    return new Promise(resolve => { resolveLoad = resolve })
  }
  const first = app(), second = app()
  const one = annotateBreakingChanges([first], { cache, load })
  const two = annotateBreakingChanges([second], { cache, load })
  await Promise.resolve()
  assert.equal(calls, 1)
  resolveLoad(release('Breaking change: config renamed'))
  await Promise.all([one, two])
  assert.equal(first.breakingChanges[0].tag, 'v2.0')
  assert.equal(second.breakingChanges[0].tag, 'v2.0')
})

test('does not evict an in-flight cache entry at CACHE_MAX', async () => {
  const cache = new Map()
  let calls = 0, finish
  const load = () => {
    calls++
    return new Promise(resolve => { finish = resolve })
  }
  for (let i = 0; i < 200; i++) cache.set(`settled-${i}`, { time: Date.now(), value: {} })
  const first = app()
  const pending = annotateBreakingChanges([first], { cache, load })
  const second = app()
  const duplicate = annotateBreakingChanges([second], { cache, load })
  await Promise.resolve()
  assert.equal(calls, 1)
  finish(release('No changes'))
  await Promise.all([pending, duplicate])
})
