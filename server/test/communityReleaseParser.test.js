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

// Trimmed from community-scripts ct/paperless-ngx.sh: one app deployed with a
// fixed version for old installs and with latest for the rest.
const paperless = `APP="Paperless-ngx"
function update_script() {
  if check_for_gh_release "paperless" "paperless-ngx/paperless-ngx"; then
    if [[ "$OLD" == "yes" ]]; then
      CLEAN_INSTALL=1 fetch_and_deploy_gh_release "paperless" "paperless-ngx/paperless-ngx" "prebuild" "v2.20.15" "/opt/paperless" "paperless*tar.xz"
    else
      CLEAN_INSTALL=1 fetch_and_deploy_gh_release "paperless" "paperless-ngx/paperless-ngx" "prebuild" "latest" "/opt/paperless" "paperless*tar.xz"
    fi
    CLEAN_INSTALL=1 fetch_and_deploy_gh_release "jbig2enc" "ie13/jbig2enc" "tarball" "latest" "/opt/jbig2enc"
  fi
}`

describe('one app with several deploy calls', () => {
  it('uses the latest release when the check is unpinned and one deploy is latest', () => {
    const target = communityReleaseTarget(paperless, 'paperless-ngx')
    assert.equal(target.error, undefined)
    assert.equal(target.marker, 'paperless')
    assert.equal(target.repo, 'paperless-ngx/paperless-ngx')
    assert.equal(target.pinned, '')
  })

  it('rejects different versions when the check is pinned', () => {
    const pinned = paperless.replace('"paperless-ngx/paperless-ngx"; then', '"paperless-ngx/paperless-ngx" "v2.20.15"; then')
    assert.match(communityReleaseTarget(pinned, 'paperless-ngx').error, /^The deploy calls use different versions/)
  })

  it('rejects fixed versions that differ from each other', () => {
    const fixed = paperless.replace('"latest" "/opt/paperless"', '"v3.0.0" "/opt/paperless"')
    assert.match(communityReleaseTarget(fixed, 'paperless-ngx').error, /^The deploy calls use different versions/)
  })

  it('rejects deploys on different tag channels', () => {
    const channels = paperless
      .replace('"paperless*tar.xz"\n    else', '"paperless*tar.xz" "stable-"\n    else')
      .replace('"latest" "/opt/paperless" "paperless*tar.xz"', '"latest" "/opt/paperless" "paperless*tar.xz" "beta-"')
    assert.match(communityReleaseTarget(channels, 'paperless-ngx').error, /^The deploy calls use different tag channels/)
  })

  it('matches the repository without regard to case', () => {
    const script = `APP="Dashy"
function update_script() {
  if check_for_gh_release "dashy" "Lissy93/dashy"; then
    fetch_and_deploy_gh_release "dashy" "lissy93/dashy" "tarball" "latest" "/opt/dashy"
  fi
}`
    assert.equal(communityReleaseTarget(script, 'dashy').error, undefined)
  })
})
