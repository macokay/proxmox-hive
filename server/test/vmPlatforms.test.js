import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { platformDescriptors, detectPlatform, configuredPlatform, checkPlatform, validatePlatformSettings, safeUpdateUrl } from '../services/vmPlatforms/index.js'
import { startHive } from './helpers/hive.js'
import { fakeProxmox } from './helpers/proxmox.js'

describe('VM platform modules', () => {
  it('validates platform settings and safe links', () => {
    assert.ok(platformDescriptors().some(p => p.id === 'truenas'))
    assert.ok(platformDescriptors().some(p => p.id === 'homeassistant'))
    assert.equal(safeUpdateUrl('javascript:alert(1)'), '')
    assert.equal(safeUpdateUrl('https://user:pass@example.com'), '')
    assert.throws(() => validatePlatformSettings({ 100: { type: 'unknown' } }))
    assert.throws(() => validatePlatformSettings({ 100: { type: 'truenas', updateUrl: 'file:///etc' } }))
    assert.deepEqual(validatePlatformSettings({ 100: { type: 'truenas', updateUrl: 'https://nas.example/ui/system/update' } }),
      { 100: { type: 'truenas', updateUrl: 'https://nas.example/ui/system/update' } })
  })

  it('reports available and current versions without applying anything', async () => {
    const commands = []
    const exec = async cmd => {
      commands.push(cmd)
      const stdout = cmd.includes('system.version') ? JSON.stringify('25.10.3')
        : JSON.stringify({ code: 'NORMAL', status: { new_version: { version: '27.0.1' } } })
      return { stdout, exitcode: 0, exited: 1 }
    }
    const adapter = configuredPlatform({ vmPlatforms: { 100: { type: 'truenas' } } }, 100)
    const result = await checkPlatform(adapter, { vmPlatforms: { 100: { updateUrl: 'https://nas.example/ui/system/update' } } }, 100, exec)
    assert.equal(result.status, 'pending')
    assert.equal(result.newVersion, '27.0.1')
    assert.equal(result.updateUrl, 'https://nas.example/ui/system/update')
    assert.deepEqual(commands, ['midclt call system.version', 'midclt call update.status'])
  })

  it('reports no available TrueNAS update when middleware returns a null version', async () => {
    const adapter = configuredPlatform({ vmPlatforms: { 100: { type: 'truenas' } } }, 100)
    const exec = async cmd => ({
      stdout: cmd.includes('system.version') ? JSON.stringify('25.10.3')
        : JSON.stringify({ code: 'NORMAL', status: { new_version: null } }),
      exitcode: 0, exited: 1
    })
    const result = await checkPlatform(adapter, {}, 100, exec)
    assert.equal(result.status, 'current')
    assert.equal(result.newVersion, '25.10.3')
  })

  it('rejects malformed TrueNAS middleware status structures', async () => {
    const adapter = configuredPlatform({ vmPlatforms: { 100: { type: 'truenas' } } }, 100)
    const exec = async cmd => ({
      stdout: cmd.includes('system.version') ? JSON.stringify('25.10.3')
        : JSON.stringify({ code: 'NORMAL', status: 'no update' }),
      exitcode: 0, exited: 1
    })
    await assert.rejects(() => checkPlatform(adapter, {}, 100, exec), /unavailable/)
  })

  it('surfaces middleware errors', async () => {
    const adapter = configuredPlatform({ vmPlatforms: { 100: { type: 'truenas' } } }, 100)
    await assert.rejects(() => checkPlatform(adapter, {}, 100, async () => ({ exitcode: 1, exited: 1 })))
  })
})

let hive, proxmox
before(async () => { proxmox = await fakeProxmox(); hive = await startHive() })
after(async () => { await hive.stop(); await proxmox.close() })

describe('VM platform integration', () => {
  it('detects TrueNAS, counts its update and refuses package installation', async () => {
    proxmox.reset()
    proxmox.state.vms = [100, 101]
    proxmox.state.vmPlatforms = { 100: { version: '25.10.3', next: '27.0.1' } }
    proxmox.state.vmPackages = ['bash']
    hive.writeSite(proxmox.port, { monitoredVMs: [100, 101], vmPlatforms: {
      100: { type: 'truenas', updateUrl: 'https://nas.example/ui/system/update' }
    } })
    const result = await hive.check()
    const nas = result.vms.find(v => v.vmid === 100)
    assert.equal(nas.platformUpdate.status, 'pending')
    assert.equal(nas.updates, 1)
    assert.deepEqual(nas.packages, [])
    assert.equal(result.vms.find(v => v.vmid === 101).packages[0].name, 'bash')
    const response = await hive.api('POST', '/api/sites/site-t/update', { body: { target: 'vm', vmid: 100 } })
    assert.equal(response.status, 409)
    assert.ok(!proxmox.commands.some(c => c.includes('apt-get') && c.includes('qm guest exec 100')))
  })

  it('never falls back to apt when the TrueNAS API fails', async () => {
    proxmox.reset()
    proxmox.state.vms = [100]
    proxmox.state.vmPlatforms = { 100: { fail: true } }
    hive.writeSite(proxmox.port, { monitoredVMs: [100], vmPlatforms: { 100: { type: 'truenas' } } })
    const result = await hive.check()
    assert.ok(result.vms[0].error)
    assert.equal(result.vms[0].platformUpdate.type, 'truenas')
    assert.ok(!proxmox.commands.some(c => c.includes('apt-get') && c.includes('qm guest exec 100')))
  })

  it('reconciles lastCheck.vms when vmPlatforms changes', async () => {
    proxmox.reset()
    hive.writeSite(proxmox.port, {
      monitoredVMs: [100, 101],
      vmPlatforms: { 100: { type: 'truenas' } },
      lastCheck: {
        node: { updates: 0, packages: [] }, lxc: [],
        vms: [
          { vmid: 100, name: 'NAS', running: true, updates: 1, packages: [{ name: 'old' }],
            platformUpdate: { type: 'truenas', label: 'TrueNAS', status: 'pending', newVersion: '27.0.1' } },
          { vmid: 101, name: 'Linux', running: true, updates: 2, packages: [{ name: 'bash', newVersion: '5' }] }
        ]
      }
    })
    await hive.api('PATCH', '/api/sites/site-t', { body: { vmPlatforms: { 100: { type: 'homeassistant' } } } })
    let site = hive.site()
    let nas = site.lastCheck.vms.find(v => v.vmid === 100)
    let linux = site.lastCheck.vms.find(v => v.vmid === 101)
    assert.equal(nas.platformUpdate.type, 'homeassistant')
    assert.equal(nas.platformUpdate.status, 'unknown')
    assert.equal(nas.pending, true)
    assert.equal(nas.updates, 0)
    assert.deepEqual(nas.packages, [])
    assert.equal(linux.updates, 2)
    assert.deepEqual(linux.packages, [{ name: 'bash', newVersion: '5' }])

    await hive.api('PATCH', '/api/sites/site-t', { body: { vmPlatforms: {} } })
    site = hive.site()
    nas = site.lastCheck.vms.find(v => v.vmid === 100)
    linux = site.lastCheck.vms.find(v => v.vmid === 101)
    assert.equal(nas.platformUpdate, undefined)
    assert.equal(nas.pending, true)
    assert.equal(nas.updates, 0)
    assert.deepEqual(nas.packages, [])
    assert.equal(linux.updates, 2)
    assert.deepEqual(linux.packages, [{ name: 'bash', newVersion: '5' }])

    await hive.api('PATCH', '/api/sites/site-t', { body: { vmPlatforms: { 101: { type: 'truenas', updateUrl: 'https://nas.example/ui/system/update' } } } })
    site = hive.site()
    linux = site.lastCheck.vms.find(v => v.vmid === 101)
    assert.equal(linux.platformUpdate.type, 'truenas')
    assert.equal(linux.platformUpdate.updateUrl, 'https://nas.example/ui/system/update')
    assert.equal(linux.updates, 0)
    assert.deepEqual(linux.packages, [])
    const blocked = await hive.api('POST', '/api/sites/site-t/update', { body: { target: 'vm', vmid: 101 } })
    assert.equal(blocked.status, 409)
  })

  it('preserves platform update state when only updateUrl changes', async () => {
    proxmox.reset()
    const oldUrl = 'https://old.example/ui/system/update'
    const newUrl = 'https://new.example/ui/system/update'
    hive.writeSite(proxmox.port, {
      monitoredVMs: [100, 101],
      vmPlatforms: { 100: { type: 'truenas', updateUrl: oldUrl } },
      lastCheck: {
        node: { updates: 0, packages: [] }, lxc: [],
        vms: [
          { vmid: 100, name: 'NAS', running: true, updates: 1,
            packages: [{ name: 'bash', currentVersion: '5', newVersion: '6' }],
            platformUpdate: {
              type: 'truenas', label: 'TrueNAS', status: 'pending',
              currentVersion: '25.10.3', newVersion: '27.0.1', updateUrl: oldUrl
            } },
          { vmid: 101, name: 'Linux', running: true, updates: 2, packages: [{ name: 'bash', newVersion: '5' }] }
        ]
      }
    })
    const response = await hive.api('PATCH', '/api/sites/site-t', {
      body: { vmPlatforms: { 100: { type: 'truenas', updateUrl: newUrl } } }
    })
    assert.equal(response.status, 200)
    const site = hive.site()
    const nas = site.lastCheck.vms.find(v => v.vmid === 100)
    const linux = site.lastCheck.vms.find(v => v.vmid === 101)
    assert.equal(nas.platformUpdate.updateUrl, newUrl)
    assert.equal(nas.platformUpdate.status, 'pending')
    assert.equal(nas.platformUpdate.currentVersion, '25.10.3')
    assert.equal(nas.platformUpdate.newVersion, '27.0.1')
    assert.equal(nas.updates, 1)
    assert.deepEqual(nas.packages, [{ name: 'bash', currentVersion: '5', newVersion: '6' }])
    assert.equal(linux.updates, 2)
    assert.deepEqual(linux.packages, [{ name: 'bash', newVersion: '5' }])
  })
})

it('normal Linux checks never probe appliance platforms', async () => {
  proxmox.reset()
  proxmox.state.vms = [101]
  hive.writeSite(proxmox.port, { monitoredVMs: [101] })
  await hive.check()
  assert.ok(!proxmox.commands.some(c => c.includes('midclt') || c.includes('/usr/bin/ha')))
})

it('detects only on demand without changing stored settings', async () => {
  proxmox.reset()
  proxmox.state.vms = [100]
  proxmox.state.vmPlatforms = { 100: { version: '25.10.3' } }
  hive.writeSite(proxmox.port, { monitoredVMs: [100] })
  const response = await hive.api('POST', '/api/sites/site-t/vms/100/detect-platform')
  assert.equal(response.status, 200)
  assert.equal(response.json.type, 'truenas')
  proxmox.commands.length = 0
  await hive.check()
  assert.ok(!proxmox.commands.some(c => c.includes('midclt') || c.includes('/usr/bin/ha')))
})

it('rejects unsafe release note URLs returned by guests', async () => {
  const adapter = { id: 'test', label: 'Test', check: async () => ({
    status: 'pending', releaseNotesUrl: 'javascript:alert(1)'
  }) }
  const result = await checkPlatform(adapter, {}, 100, async () => {})
  assert.equal(result.releaseNotesUrl, '')
})
