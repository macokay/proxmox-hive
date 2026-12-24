import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { planWhatsNew, loadWhatsNew } from '../services/whatsNew.js'

const rel = (tag, body = `notes ${tag}`) => ({ tag, url: `https://github.com/macokay/proxmox-hive/releases/tag/${tag}`, body, truncated: false })

describe('when the what is new dialog shows', () => {
  it('shows when A, B or C changed and stays silent for a bug-fix bump', () => {
    assert.equal(planWhatsNew('1.0.42.0', '1.0.41.1').show, true)
    assert.equal(planWhatsNew('1.0.42.1', '1.0.41.1').show, true)
    assert.equal(planWhatsNew('1.1.0.0', '1.0.41.1').show, true)
    assert.equal(planWhatsNew('2.0.0.0', '1.9.9.9').show, true)
    assert.equal(planWhatsNew('1.0.41.1', '1.0.41.0').show, false)
    assert.equal(planWhatsNew('1.0.41.1', '1.0.41.1').show, false)
  })
  it('stays silent after a downgrade and for builds that are not a plain release', () => {
    assert.equal(planWhatsNew('1.0.41.0', '1.0.42.0').show, false)
    for (const current of ['dev', '', undefined, '1.0.42', '1.0.42.0-beta']) {
      assert.deepEqual(planWhatsNew(current, '1.0.41.1'), { show: false, current: null })
    }
  })
  it('with nothing remembered shows only a feature release and remembers a bug-fix one', () => {
    assert.deepEqual(planWhatsNew('1.0.42.0', ''), { show: true, current: '1.0.42.0', from: null })
    assert.deepEqual(planWhatsNew('1.0.42.1', ''), { show: false, current: '1.0.42.1' })
  })
})

describe('what the dialog lists', () => {
  it('lists every feature release since the last one seen, newest first, without bug-fix releases', async () => {
    let request
    const result = await loadWhatsNew('1.1.0.0', '1.0.41.1', async input => {
      request = input
      return { incomplete: false, releases: [rel('v1.0.42.1'), rel('v1.0.42.0'), rel('v1.1.0.0'), rel('v1.0.41.1')] }
    })
    assert.deepEqual(request, { repo: 'macokay/proxmox-hive', from: '1.0.41.1', to: '1.1.0.0', tagPrefix: 'v' })
    assert.deepEqual(result.releases.map(r => r.tag), ['v1.1.0.0', 'v1.0.42.0'])
    assert.equal(result.show, true)
    assert.equal(result.current, '1.1.0.0')
  })
  it('drops the HTML comment that GitHub puts at the top of generated notes', async () => {
    const result = await loadWhatsNew('1.0.42.0', '1.0.41.0', async () => ({ releases: [rel('v1.0.42.0', '<!-- Release notes generated using configuration in .github/release.yml at v1.0.42.0 -->\n\n## What\'s Changed\n- a fix')] }))
    assert.equal(result.releases[0].body, "## What's Changed\n- a fix")
  })
  it('removes nested HTML comments completely', async () => {
    const result = await loadWhatsNew('1.0.42.0', '1.0.41.0', async () => ({ releases: [rel('v1.0.42.0', 'a <!<!-- x -->-- y --> b')] }))
    assert.equal(result.releases[0].body, 'a  b')
  })
  it('with nothing remembered lists only the current release', async () => {
    const result = await loadWhatsNew('1.0.42.0', '', async () => ({ incomplete: true, releases: [rel('v1.0.42.0'), rel('v1.0.41.0'), rel('v1.0.40.0')] }))
    assert.deepEqual(result.releases.map(r => r.tag), ['v1.0.42.0'])
    assert.equal(result.incomplete, false)
  })
  it('does not call GitHub when nothing is shown, and reports missing notes as nothing to show', async () => {
    let calls = 0
    const load = async () => { calls++; return { releases: [] } }
    assert.equal((await loadWhatsNew('1.0.41.1', '1.0.41.0', load)).show, false)
    assert.equal((await loadWhatsNew('dev', '1.0.41.0', load)).show, false)
    assert.equal(calls, 0)
    assert.equal((await loadWhatsNew('1.0.42.0', '1.0.41.0', load)).show, false)
    assert.equal(calls, 1)
  })
  it('passes a GitHub failure on so nothing is remembered', async () => {
    await assert.rejects(loadWhatsNew('1.0.42.0', '1.0.41.0', async () => { throw new Error('GitHub rate limit reached.') }), /rate limit/)
  })
})
