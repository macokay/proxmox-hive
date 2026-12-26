import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { startHive } from './helpers/hive.js'
import { fakeProxmox } from './helpers/proxmox.js'

let hive, proxmox
before(async () => { proxmox = await fakeProxmox(); hive = await startHive() })
after(async () => { await hive.stop(); await proxmox.close() })

describe('custom LXC adapter integration', () => {
  it('checks, selects and confirms only the requested custom update', async () => {
    proxmox.reset()
    proxmox.state.cts = [101]
    proxmox.state.ctPackages = ['curl']
    proxmox.state.custom[101] = { id: 'amule', name: 'aMule', currentVersion: '2.3.3', newVersion: '2.3.4', status: 'pending' }
    hive.writeSite(proxmox.port, { monitoredLXC: [101] })
    const check = await hive.check()
    const ct = check.lxc.find(c => c.vmid === 101)
    assert.equal(ct.appUpdates[0].name, 'custom:amule')
    assert.ok(!proxmox.commands.some(c => c.includes('--apply ')))
    proxmox.commands.length = 0
    const result = await hive.update({ target: 'lxc', vmid: 101, packages: ['custom:amule'] })
    assert.equal(result.success, true)
    assert.ok(proxmox.commands.some(c => c.includes('proxmox-hive/updaters/amule --apply')))
    assert.ok(!proxmox.commands.some(c => /apt-get (install|dist-upgrade)/.test(c)))
    assert.equal(proxmox.state.custom[101].currentVersion, '2.3.4')
  })

  it('does not apply an update if its target changed since the check', async () => {
    proxmox.reset()
    proxmox.state.cts = [101]
    proxmox.state.custom[101] = { id: 'amule', currentVersion: '1', newVersion: '2', status: 'pending' }
    hive.writeSite(proxmox.port, { monitoredLXC: [101] })
    await hive.check()
    proxmox.state.custom[101].newVersion = '3'
    proxmox.commands.length = 0
    const result = await hive.update({ target: 'lxc', vmid: 101, packages: ['custom:amule'] })
    assert.equal(result.success, false)
    assert.ok(!proxmox.commands.some(c => c.includes('--apply ')))
  })

  it('does not upgrade the distribution when selecting a custom update on APK', async () => {
    proxmox.reset()
    proxmox.state.cts = [101]
    proxmox.state.pm = 'apk'
    proxmox.state.custom[101] = { id: 'app', currentVersion: '1', newVersion: '2', status: 'pending' }
    hive.writeSite(proxmox.port, { monitoredLXC: [101] })
    const check = await hive.check()
    assert.equal(check.lxc[0].appUpdates[0].name, 'custom:app')
    proxmox.commands.length = 0
    const result = await hive.update({ target: 'lxc', vmid: 101, packages: ['custom:app'] })
    assert.equal(result.success, true)
    assert.ok(!proxmox.commands.some(c => /apk (upgrade|add)/.test(c)))
  })
})

it('applies one updater without changing another app in the same container', async () => {
  proxmox.reset()
  proxmox.state.cts = [101]
  proxmox.state.custom[101] = [
    { id: 'one', name: 'One', currentVersion: '1', newVersion: '2', status: 'pending' },
    { id: 'two', name: 'Two', currentVersion: '3', newVersion: '4', status: 'pending' },
  ]
  hive.writeSite(proxmox.port, { monitoredLXC: [101] })
  const check = await hive.check()
  assert.equal(check.lxc[0].appUpdates.length, 2)
  const result = await hive.update({ target: 'lxc', vmid: 101, packages: ['custom:one'] })
  assert.equal(result.success, true)
  assert.equal(proxmox.state.custom[101][0].currentVersion, '2')
  assert.equal(proxmox.state.custom[101][1].currentVersion, '3')
})
