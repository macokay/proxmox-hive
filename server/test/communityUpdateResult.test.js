import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { communityVersionConfirmed } from '../services/appUpdater.js'
import { compareCommunityVersions } from '../services/appUpdates.js'

describe('Community Scripts update verification', () => {
  const pending = { slug: 'immich', newVersion: 'v4.0.0' }
  it('accepts equivalent release labels for the same application', () => {
    const installed = { slug: 'immich', status: 'current', currentVersion: '4.0.0' }
    assert.equal(communityVersionConfirmed([installed], pending), installed)
  })
  it('rejects unknown, missing, different and older versions', () => {
    for (const item of [
      { slug: 'immich', status: 'unknown', currentVersion: '4.0.0' },
      { slug: 'other', status: 'current', currentVersion: '4.0.0' },
      { slug: 'immich', status: 'pending', currentVersion: '3.4.3' }
    ]) assert.equal(communityVersionConfirmed([item], pending), null)
    assert.equal(communityVersionConfirmed([], pending), null)
  })
  it('compares compound tags and explicit channels safely', () => {
    assert.equal(compareCommunityVersions('release-5.3.1_v2.1.3', '5.3.1_2.1.3'), 0)
    assert.equal(compareCommunityVersions('stable-1.2.3', '1.2.3', 'stable-'), 0)
    assert.equal(compareCommunityVersions('5.3.1_2.1.2', '5.3.0_2.1.3'), null)
  })
})
