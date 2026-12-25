import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { validNotesRequest, selectNotes, hasBreakingChanges, getReleaseNotes } from '../services/releaseNotes.js'

describe('release notes', () => {
  const request = { repo: 'blakeblackshear/frigate', from: '0.18.2', to: 'v0.18.4' }
  it('accepts repository and version labels and rejects URL or path injection', () => {
    assert.ok(validNotesRequest(request))
    for (const repo of ['https://evil.example/x', '../x', 'a/..', 'a/b?x=1', 'a/b/c'])
      assert.equal(validNotesRequest({ ...request, repo }), null)
    assert.equal(validNotesRequest({ ...request, to: '../../x' }), null)
  })
  it('includes intermediate stable releases and excludes installed, newer and drafts', () => {
    const releases = ['v0.18.4', 'v0.18.3', 'v0.18.2', 'v0.19.0'].map(tag_name => ({ tag_name }))
    releases.push({ tag_name: 'v0.18.5', draft: true }, { tag_name: 'v0.18.3-beta', prerelease: true })
    const result = selectNotes(releases, request)
    assert.deepEqual(result.releases.map(r => r.tag_name), ['v0.18.4', 'v0.18.3'])
  })
  it('keeps target notes when versions cannot be compared', () => {
    const result = selectNotes([{ tag_name: 'v1.0.0' }], { from: 'unknown', to: 'v1.0.0' })
    assert.equal(result.incomplete, true)
    assert.equal(result.releases[0].tag_name, 'v1.0.0')
  })
  it('marks possible breaking changes as advisory', () => {
    assert.equal(hasBreakingChanges('Breaking Changes: migration required'), true)
    assert.equal(hasBreakingChanges('Bug fixes'), false)
  })
  it('ignores empty breaking sections before Setext headings', () => {
    assert.equal(hasBreakingChanges('## Breaking changes\n\nImprovements\n------------\n- Faster startup'), false)
    assert.equal(hasBreakingChanges('Breaking changes\n----------------\n\nImprovements\n============\n- Faster startup'), false)
    assert.equal(hasBreakingChanges('Breaking changes\n----------------\n- Removed API'), true)
    assert.equal(hasBreakingChanges('Breaking changes\n================\nNone'), false)
  })
  it('does not cache partial results when a releases page fails', async () => {
    const originalFetch = globalThis.fetch
    let calls = 0
    globalThis.fetch = async url => {
      calls++
      if (calls === 2) throw new Error('temporary page failure')
      const body = url.includes('/tags/')
        ? { tag_name: 'v0.18.4', body: 'Target' }
        : [{ tag_name: 'v0.18.4', body: 'Target' }, { tag_name: 'v0.18.3', body: 'Intermediate' }]
      return { ok: true, body: (async function * () { yield Buffer.from(JSON.stringify(body)) })() }
    }
    try {
      await assert.rejects(getReleaseNotes({ ...request, repo: 'test/retry-page-failure' }), /temporary page failure/)
      const recovered = await getReleaseNotes({ ...request, repo: 'test/retry-page-failure' })
      assert.deepEqual(recovered.releases.map(r => r.tag), ['v0.18.4', 'v0.18.3'])
      assert.equal(calls, 4)
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})
