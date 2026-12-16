import { describe, it, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { resolveUpdate, singleFlight } from '../services/selfUpdate.js'

const realFetch = global.fetch
afterEach(() => { global.fetch = realFetch; delete process.env.APP_VERSION })

// GitHub and ghcr as the update check sees them. `devImage` is the APP_VERSION
// inside the published :dev image, `files` what it changes compared to the release.
function world({ running, release, devImage, files = ['server.js'] }) {
  process.env.APP_VERSION = running
  const json = body => ({ ok: true, json: async () => body })
  global.fetch = async url => {
    const u = String(url)
    if (u.endsWith('/releases/latest')) return { headers: { get: () => `/releases/tag/v${release}` } }
    if (u.includes('ghcr.io/token')) return json({ token: 't' })
    if (u.endsWith('/manifests/dev')) {
      return json({ manifests: [{ digest: 'sha256:m', platform: { os: 'linux', architecture: 'amd64' } }] })
    }
    if (u.endsWith('/manifests/sha256:m')) return json({ config: { digest: 'sha256:c' } })
    if (u.endsWith('/blobs/sha256:c')) return json({ config: { Env: ['A=1', `APP_VERSION=${devImage}`] } })
    if (u.includes('/manifests/')) return json({})
    if (u.includes('/compare/')) return json({ ahead_by: 3, files: files.map(filename => ({ filename })) })
    // The newest commit on dev, which has no image of its own
    if (u.includes('/commits/dev')) return json({ sha: 'ffffff1234' })
    throw new Error(`unexpected request: ${u}`)
  }
}

describe('beta updates', () => {
  it('are done when the running build is the one in the :dev image, however many commits dev has since', async () => {
    world({ running: '1.0.39-abc1234', release: '1.0.39', devImage: '1.0.39-abc1234' })
    assert.equal((await resolveUpdate(true)).updateAvailable, false)
  })

  it('offer a newer :dev image once', async () => {
    world({ running: '1.0.39', release: '1.0.39', devImage: '1.0.39-abc1234' })
    const update = await resolveUpdate(true)
    assert.deepEqual([update.updateAvailable, update.beta, update.latestSha], [true, true, 'abc1234'])
    process.env.APP_VERSION = '1.0.39-abc1234'
    assert.equal((await resolveUpdate(true)).updateAvailable, false)
  })

  it('ignore a :dev image that only differs from the release by merge commits', async () => {
    world({ running: '1.0.39', release: '1.0.39', devImage: '1.0.39-abc1234', files: [] })
    const update = await resolveUpdate(true)
    assert.deepEqual([update.updateAvailable, update.beta], [false, false])
  })

  it('take the release when the :dev image is older than it', async () => {
    world({ running: '1.0.38-62406bd', release: '1.0.39', devImage: '1.0.38-62406bd' })
    const update = await resolveUpdate(true)
    assert.deepEqual([update.updateAvailable, update.beta, update.latest], [true, false, '1.0.39'])
  })
})

describe('singleFlight', () => {
  it('ignores a call while one is running or waiting for the restart', async () => {
    let calls = 0
    const run = singleFlight(async () => { calls++ }, 60000)
    await Promise.all([run(), run()])
    await run()
    assert.equal(calls, 1)
  })

  it('allows a new attempt after a failure', async () => {
    let calls = 0
    const run = singleFlight(async () => { if (++calls === 1) throw new Error('pull failed') }, 60000)
    await assert.rejects(run())
    await run()
    assert.equal(calls, 2)
  })
})
