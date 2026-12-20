import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { validNotesRequest, selectNotes, warningTerms } from '../services/releaseNotes.js'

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
  it('marks possible migration instructions as advisory', () => {
    assert.deepEqual(warningTerms('Breaking Changes: migration required'), ['breaking change', 'migration'])
    assert.deepEqual(warningTerms('Bug fixes'), [])
  })
})
