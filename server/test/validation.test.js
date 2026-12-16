// Container IDs and package names end up on command lines that run as root.
import { describe, it, before, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { startHive } from './helpers/hive.js'
import { fakeProxmox } from './helpers/proxmox.js'
import { toVmid, validVmids, isPackageName, toPackageNames, validPackageNames } from '../services/ssh.js'

let hive, proxmox
before(async () => { proxmox = await fakeProxmox(); hive = await startHive() })
after(async () => { await hive.stop(); await proxmox.close() })
beforeEach(() => { proxmox.reset(); hive.writeSite(proxmox.port) })

const badNames = ['--allow-unauthenticated', '-y', 'vim-', 'a b', 'vim; reboot', '$(id)', '`id`', '']

describe('helpers', () => {
  it('accept only whole container IDs', () => {
    assert.equal(toVmid('101'), 101)
    for (const bad of ['100; reboot', 'abc', 1.5, -1, 0]) assert.throws(() => toVmid(bad), undefined, String(bad))
    assert.deepEqual(validVmids(['100; reboot', 101, null]), [101])
  })

  it('accept only real package names', () => {
    for (const good of ['vim', 'libssl3', 'g++', 'python3.11', 'foo:amd64']) assert.ok(isPackageName(good), good)
    for (const bad of badNames) assert.ok(!isPackageName(bad), bad)
    assert.deepEqual(validPackageNames([...badNames, 'vim']), ['vim'])
    assert.throws(() => toPackageNames(['vim', '--reinstall']))
  })
})

describe('requests and stored settings', () => {
  it('never put a stored bad ID on a command line', async () => {
    proxmox.state.cts = [101]
    hive.writeSite(proxmox.port, { monitoredLXC: ['100; echo PWNED', 101], monitoredVMs: ['112 && echo PWNED'] })
    await hive.check()
    assert.ok(proxmox.commands.length > 0)
    assert.deepEqual(proxmox.commands.filter(c => c.includes('PWNED')), [])
  })

  it('refuse to save a bad ID', async () => {
    for (const body of [{ monitoredLXC: ['100; reboot'] }, { monitoredVMs: 'all' }]) {
      assert.equal((await hive.api('PATCH', '/api/sites/site-t', { body })).status, 400)
    }
  })

  it('refuse an update with a bad target, ID or package', async () => {
    const bodies = [
      { target: 'host' },
      { target: 'lxc', vmid: '101; reboot' },
      ...badNames.map(name => ({ target: 'node', packages: [name] })),
    ]
    for (const body of bodies) {
      assert.equal((await hive.api('POST', '/api/sites/site-t/update', { body })).status, 400, JSON.stringify(body))
    }
    assert.deepEqual(proxmox.commands, [])
  })
})
