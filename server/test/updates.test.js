import { describe, it, before, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { startHive } from './helpers/hive.js'
import { fakeProxmox } from './helpers/proxmox.js'

let hive, proxmox
before(async () => { proxmox = await fakeProxmox(); hive = await startHive() })
after(async () => { await hive.stop(); await proxmox.close() })

const pending = () => ['login', 'passwd', 'zzz'].map(name => ({ name, newVersion: '2.0' }))
beforeEach(() => {
  proxmox.reset()
  hive.writeSite(proxmox.port, {
    monitoredLXC: [101],
    lastCheck: {
      timestamp: 'x',
      node: { updates: 3, packages: pending() },
      lxc: [{ vmid: 101, name: 'ct101', running: true, updates: 3, packages: pending(), appUpdates: [] }],
      vms: [],
    },
  })
})

// apt also upgrades what a ticked package depends on: login comes with passwd
const unpack = (...names) => names.map(n => `Unpacking ${n} (2.0) over (1.0) ...`).join('\n') + '\n'
const names = entry => entry.packages.map(p => p.name)
const container = () => hive.site().lastCheck.lxc[0]

describe('pending list after an update', () => {
  it('drops everything apt upgraded, not only the ticked packages', async () => {
    proxmox.state.upgrade = { out: unpack('login', 'passwd'), code: 0 }
    assert.equal((await hive.update({ target: 'lxc', vmid: 101, packages: ['passwd'] })).success, true)
    assert.deepEqual(names(container()), ['zzz'])
    assert.equal(container().updates, 1)
  })

  it('is empty after a full update', async () => {
    proxmox.state.upgrade = { out: unpack('login'), code: 0 }
    await hive.update({ target: 'lxc', vmid: 101 })
    assert.deepEqual(names(container()), [])
  })

  it('is unchanged when the update fails', async () => {
    proxmox.state.upgrade = { out: unpack('login'), code: 100 }
    assert.equal((await hive.update({ target: 'lxc', vmid: 101, packages: ['passwd'] })).success, false)
    assert.deepEqual(names(container()), ['login', 'passwd', 'zzz'])
  })

  it('works for the node too', async () => {
    proxmox.state.upgrade = { out: unpack('login', 'passwd'), code: 0 }
    await hive.update({ target: 'node', packages: ['passwd'] })
    assert.deepEqual(names(hive.site().lastCheck.node), ['zzz'])
  })
})
