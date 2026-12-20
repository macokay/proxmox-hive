import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { compareCommunityVersions, pickChannelRelease, legacyHelperName } from '../services/appUpdates.js'
import { communityVersionConfirmed } from '../services/appUpdater.js'

describe('Community Scripts version comparison', () => {
  it('treats the helper marker and the release tag as the same version', () => {
    // The helper stores 4.0.0 where GitHub says v4.0.0
    assert.equal(compareCommunityVersions('v4.0.0', '4.0.0'), 0)
    assert.equal(compareCommunityVersions('v4.0.1', '4.0.0'), 1)
    assert.equal(compareCommunityVersions('4.0.0', 'v4.0.1'), -1)
  })

  it('keeps the digits of a prefix that only selects a release line', () => {
    // JumpServer: check_for_gh_release ... "v5." and a marker of 5.3.1
    assert.equal(compareCommunityVersions('v5.3.1', '5.3.1', 'v5.'), 0)
    assert.equal(compareCommunityVersions('v5.4.0', '5.3.1', 'v5.'), 1, 'a newer release must not look up to date')
    assert.equal(compareCommunityVersions('v5.3.1', '5.4.0', 'v5.'), -1)
    assert.equal(compareCommunityVersions('v4.12.9', '4.12.8', 'v4.'), 1)
  })

  it('strips a name prefix from both sides', () => {
    assert.equal(compareCommunityVersions('deemix-webui@1.2.4', 'deemix-webui@1.2.3', 'deemix-webui@'), 1)
    assert.equal(compareCommunityVersions('deemix-webui@1.2.3', '1.2.3', 'deemix-webui@'), 0)
    assert.equal(compareCommunityVersions('v1.2.4', '1.2.3', 'v'), 1)
    assert.equal(compareCommunityVersions('release-5.3.1_v2.1.3', '5.3.1_2.1.3'), 0)
  })

  it('does not guess when the labels cannot be compared', () => {
    assert.equal(compareCommunityVersions('nightly', '1.2.3'), null)
    assert.equal(compareCommunityVersions('5.3.1_2.1.2', '5.3.0_2.1.3'), null)
  })
})

describe('Community Scripts release channel', () => {
  const release = (tag_name, extra = {}) => ({ tag_name, ...extra })

  it('ignores pre-releases and drafts', () => {
    const picked = pickChannelRelease([
      release('v5.5.0-rc.1', { prerelease: true }),
      release('v5.4.0', { draft: true }),
      release('v5.3.1'),
      release('v5.3.0'),
    ], 'v5.')
    assert.equal(picked.version, 'v5.3.1')
  })

  it('stays inside the requested line', () => {
    const picked = pickChannelRelease([release('v6.0.0'), release('v5.3.1'), release('v5.3.0')], 'v5.')
    assert.equal(picked.version, 'v5.3.1')
  })

  it('refuses a channel it cannot order', () => {
    assert.match(pickChannelRelease([release('v5.3.1'), release('v5.nightly')], 'v5.').error, /cannot be compared/)
    assert.match(pickChannelRelease([release('v9.0.0')], 'v5.').error, /No GitHub releases match/)
  })
})

describe('update verification', () => {
  const pending = { slug: 'immich', newVersion: 'v4.0.0' }

  it('accepts the marker the helper really writes', () => {
    const installed = { slug: 'immich', status: 'current', currentVersion: '4.0.0' }
    assert.equal(communityVersionConfirmed([installed], pending), installed)
  })

  it('works inside a release line', () => {
    const installed = { slug: 'jumpserver', status: 'current', currentVersion: '5.4.0' }
    assert.equal(communityVersionConfirmed([installed], { slug: 'jumpserver', newVersion: 'v5.4.0', tagPrefix: 'v5.' }), installed)
  })

  it('rejects unknown, missing, other and older versions', () => {
    for (const item of [
      { slug: 'immich', status: 'unknown', currentVersion: '4.0.0' },
      { slug: 'other', status: 'current', currentVersion: '4.0.0' },
      { slug: 'immich', status: 'pending', currentVersion: '3.4.3' },
    ]) assert.equal(communityVersionConfirmed([item], pending), null)
    assert.equal(communityVersionConfirmed([], pending), null)
  })
})

describe('old tteck containers', () => {
  it('names the app an old tteck update command pulls', () => {
    assert.equal(legacyHelperName('bash -c "$(wget -qLO - https://github.com/tteck/Proxmox/raw/main/ct/qbittorrent.sh)"'), 'qbittorrent')
    assert.equal(legacyHelperName('bash -c "$(curl -fsSL https://raw.githubusercontent.com/tteck/Proxmox/main/ct/plex.sh)"'), 'plex')
  })

  it('leaves current Community Scripts and other commands alone', () => {
    assert.equal(legacyHelperName('bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/adguard.sh)"'), null)
    assert.equal(legacyHelperName('apt update && apt upgrade -y'), null)
    assert.equal(legacyHelperName(undefined), null)
  })
})
