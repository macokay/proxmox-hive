import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { communityCatalogTarget, catalogVersion, publicIPv4 } from '../services/communityReleaseCatalog.js'

const helper = [
  'function update_script() {',
  '  ASSET_PATH=$(curl -fsSL https://downloads.example.org/ |',
  '    grep -oE "v5/dist/App-[0-9.]+-linux-$(arch_resolve)\\\\.tar\\\\.xz" |',
  '    head -1)',
  '  ASSET_URL="https://downloads.example.org/${ASSET_PATH}"',
  '  fetch_and_deploy_from_url "${ASSET_URL}"',
  '  VERSION=$(basename "${ASSET_PATH}" | grep -oE \'[0-9]+(\\.[0-9]+)+\')',
  '  CURRENT=$(cat ~/.app 2>/dev/null || true)',
  '  echo "${VERSION}" >~/.app',
  '}'
].join('\n')

describe('Community Scripts release catalogs', () => {
  it('recognizes a static catalog lookup and version marker', () => {
    const target = communityCatalogTarget(helper)
    assert.equal(target.url, 'https://downloads.example.org/')
    assert.equal(target.marker, 'app')
    assert.equal(target.needsArch, true)
  })
  it('matches only the requested architecture and release channel', () => {
    const target = communityCatalogTarget(helper)
    const html = 'v4/dist/App-4.9-linux-amd64.tar.xz v5/dist/App-5.3.6-linux-arm64.tar.xz v5/dist/App-5.3.5-linux-amd64.tar.xz'
    assert.deepEqual(catalogVersion(html, target, 'amd64'), { version: '5.3.5' })
    assert.deepEqual(catalogVersion(html, target, 'arm64'), { version: '5.3.6' })
    assert.ok(catalogVersion(html, target, 'unknown').error)
  })
  it('uses the first matching asset as the helper does', () => {
    const target = communityCatalogTarget(helper)
    assert.deepEqual(catalogVersion('v5/dist/App-5.1-linux-amd64.tar.xz v5/dist/App-5.2-linux-amd64.tar.xz', target, 'amd64'), { version: '5.1' })
  })
  it('rejects shell substitutions, unsupported regexes and mismatched markers', () => {
    assert.equal(communityCatalogTarget(helper.replace('$(arch_resolve)', '$(whoami)')), null)
    assert.equal(communityCatalogTarget(helper.replace('[0-9.]+', '.*')), null)
    assert.equal(communityCatalogTarget(helper.replace('>~/.app', '>~/.other')), null)
    assert.equal(communityCatalogTarget(helper.replace('https://', 'http://')), null)
  })
  it('rejects non-public IPv4 addresses', () => {
    for (const address of ['127.0.0.1', '10.0.0.1', '192.168.1.1', '172.16.0.1', '169.254.169.254', '100.64.0.1', '::1']) {
      assert.equal(publicIPv4(address), false, address)
    }
    assert.equal(publicIPv4('8.8.8.8'), true)
  })
})
