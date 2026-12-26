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
