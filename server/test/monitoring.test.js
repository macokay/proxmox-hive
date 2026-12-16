import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { startHive } from './helpers/hive.js'
import { fakeProxmox } from './helpers/proxmox.js'

let hive, proxmox
before(async () => { proxmox = await fakeProxmox(); hive = await startHive() })
after(async () => { await hive.stop(); await proxmox.close() })

const patch = body => hive.api('PATCH', '/api/sites/site-t', { body })
const monitored = () => hive.site().monitoredLXC
const setup = (extra, cts = [100, 101]) => {
  proxmox.reset()
  proxmox.state.cts = cts
  hive.writeSite(proxmox.port, { monitoredLXC: [101], ...extra })
}

describe('monitor new containers', () => {
  it('does nothing while switched off', async () => {
    setup()
    await hive.check()
    proxmox.state.cts.push(102)
    await hive.check()
    assert.deepEqual(monitored(), [101])
    assert.equal(hive.site().knownLXC, undefined)
  })

  it('leaves existing containers alone and adds new ones', async () => {
    setup({}, [100, 101, 102])
    await patch({ autoMonitorLXC: true, knownLXC: [999] })
    assert.deepEqual(hive.site().knownLXC, [100, 101, 102], 'the copy in the request is ignored')
    await hive.check()
    assert.deepEqual(monitored(), [101])
    proxmox.state.cts.push(103)
    const result = await hive.check()
    assert.deepEqual(monitored(), [101, 103])
    assert.ok(result.lxc.some(c => c.vmid === 103))
  })

  it('keeps an unticked container unticked', async () => {
    setup({ autoMonitorLXC: true, knownLXC: [100, 101] })
    proxmox.state.cts.push(102)
    await hive.check()
    await patch({ ...hive.site(), monitoredLXC: [101] })
    await hive.check()
    assert.deepEqual(monitored(), [101])
  })

  it('keeps what a check added after the settings page was loaded', async () => {
    setup({ autoMonitorLXC: true, knownLXC: [100, 101] })
    const loaded = hive.site()
    proxmox.state.cts.push(102)
    await hive.check()
    await patch({ ...loaded, name: 'Renamed' })
    assert.deepEqual(monitored(), [101, 102])
  })

  it('ignores a failed listing', async () => {
    setup({ autoMonitorLXC: true, knownLXC: [100, 101] })
    proxmox.state.fail.pct = true
    await hive.check()
    assert.deepEqual(hive.site().knownLXC, [100, 101])
    proxmox.state.fail = {}
    await hive.check()
    assert.deepEqual(monitored(), [101])
  })

  it('treats a recreated ID as new', async () => {
    setup({ autoMonitorLXC: true, knownLXC: [100, 101] })
    proxmox.state.cts = [101]
    await hive.check()
    proxmox.state.cts = [101, 100]
    await hive.check()
    assert.deepEqual(monitored(), [101, 100])
  })

  it('adds the first container on an empty node', async () => {
    setup({ monitoredLXC: [] }, [])
    await patch({ autoMonitorLXC: true })
    assert.deepEqual(hive.site().knownLXC, [])
    proxmox.state.cts = [105]
    await hive.check()
    assert.deepEqual(monitored(), [105])
  })

  it('only records on the first check if the node was unreachable when switched on', async () => {
    setup()
    proxmox.state.fail.pct = true
    await patch({ autoMonitorLXC: true })
    assert.equal(hive.site().knownLXC, undefined)
    proxmox.state.fail = {}
    await hive.check()
    assert.deepEqual(monitored(), [101])
    assert.deepEqual(hive.site().knownLXC, [100, 101])
  })

  it('forgets the list when switched off', async () => {
    setup({ autoMonitorLXC: true, knownLXC: [100, 101] })
    await patch({ autoMonitorLXC: false })
    assert.equal(hive.site().knownLXC, undefined)
  })
})

describe('changes during a check', () => {
  it('keeps settings saved meanwhile', async () => {
    setup()
    proxmox.state.onNodeList = () => patch({ name: 'Renamed' })
    await hive.check()
    assert.equal(hive.site().name, 'Renamed')
    assert.ok(hive.site().lastCheck)
  })

  it('does not bring back a deleted site', async () => {
    setup()
    proxmox.state.onNodeList = () => hive.api('DELETE', '/api/sites/site-t')
    await hive.check()
    assert.deepEqual(hive.sites(), [])
  })
})
