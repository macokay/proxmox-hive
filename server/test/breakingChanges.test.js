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
})

test('checks only supported pending GitHub notes and preserves advisory failures', async () => {
  const app = () => ({ currentVersion: '1.0', newVersion: '2.0', releaseNotes: { type: 'github', repo: 'org/app' } })
  const a = app(), b = app(), c = { ...app(), status: 'unknown' }, d = { ...app(), releaseNotes: { type: 'link' } }
  let calls = 0
  await annotateBreakingChanges([a, b, c, d], async () => {
    if (++calls === 2) throw new Error('GitHub rate limit reached')
    return { releases: [{ tag: 'v2.0', url: 'https://github.com/org/app/releases', body: '## Breaking Changes\n- Removed API' }] }
  })
  assert.equal(calls, 2)
  assert.equal(a.breakingChanges[0].tag, 'v2.0')
  assert.equal(b.changelogCheckUnavailable, true)
  assert.equal(c.breakingChanges, undefined)
  assert.equal(d.breakingChanges, undefined)
  assert.equal(d.changelogCheckUnavailable, true)
})
