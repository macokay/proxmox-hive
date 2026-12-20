import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { communityReleaseTarget } from '../services/communityReleaseParser.js'

const repo = 'userdocs/qbittorrent-nox-static'

function helperScript({ checkArgs = '', deployArgs = '', asset = '$(arch_resolve "x86_64" "aarch64")-qbittorrent-nox' } = {}) {
  return `APP="qBittorrent"
function update_script() {
  if check_for_gh_release "qbittorrent" "${repo}"${checkArgs}; then
    fetch_and_deploy_gh_release "qbittorrent" "${repo}" "singlefile" "latest" "/opt/qbittorrent" "${asset}"${deployArgs}
  fi
}`
}

describe('Community Scripts release argument parser', () => {
  it('keeps the nested architecture substitution in the asset argument', () => {
    const target = communityReleaseTarget(helperScript(), 'qbittorrent')
    assert.equal(target.error, undefined)
    assert.equal(target.repo, repo)
    assert.equal(target.marker, 'qbittorrent')
    assert.equal(target.tagPrefix, '')
    assert.equal(target.pinned, '')
  })

  it('reads channel only from check argument 5 and deploy argument 7', () => {
    const target = communityReleaseTarget(helperScript({
      checkArgs: ' "" "" "release-"',
      deployArgs: ' "release-"',
    }), 'qbittorrent')
    assert.equal(target.error, undefined)
    assert.equal(target.tagPrefix, 'release-')
  })

  it('handles nested command substitutions inside the asset pattern without evaluating them', () => {
    const target = communityReleaseTarget(helperScript({
      asset: '$(arch_resolve "$(uname -m)" "$(dpkg --print-architecture)")-qbittorrent-nox',
    }), 'qbittorrent')
    assert.equal(target.error, undefined)
    assert.equal(target.tagPrefix, '')
  })

  it('rejects a dynamic channel instead of mistaking a later asset argument for it', () => {
    const target = communityReleaseTarget(helperScript({
      checkArgs: ' "" "" "$(choose_channel)"',
    }), 'qbittorrent')
    assert.match(target.error, /shell substitution/)
  })

  it('rejects conflicting check and deploy channels', () => {
    const target = communityReleaseTarget(helperScript({
      checkArgs: ' "" "" "stable-"',
      deployArgs: ' "preview-"',
    }), 'qbittorrent')
    assert.match(target.error, /different tag channels/)
  })
})
