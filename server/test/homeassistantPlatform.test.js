import test from 'node:test'
import assert from 'node:assert/strict'
import homeassistant from '../services/vmPlatforms/homeassistant.js'
import { detectPlatform } from '../services/vmPlatforms/index.js'

const ok = data => ({ exited: 1, exitcode: 0, stdout: JSON.stringify({ result: 'ok', data }) })
const info = (version, latest) => ({ version, version_latest: latest, update_available: version !== latest })

test('reports Core, OS and individual apps without installing', async () => {
  const commands = []
  const result = await homeassistant.check(async cmd => {
    commands.push(cmd)
    if (cmd.includes('core')) return ok(info('2026.1', '2026.2'))
    if (cmd.includes('os info')) return ok(info('17.0', '17.0'))
    return ok({ addons: [{ slug: 'mqtt', name: 'MQTT', ...info('1', '2') }] })
  })
  assert.equal(result.status, 'pending')
  assert.deepEqual(result.components.map(c => c.status), ['pending', 'current', 'pending'])
  assert.deepEqual(commands, ['ha core info --raw-json', 'ha os info --raw-json', 'ha addons --raw-json'])
})

test('fails closed on missing or invalid Supervisor responses', async () => {
  await assert.rejects(() => homeassistant.check(async () => ({ exited: 1, exitcode: 1 })))
  await assert.rejects(() => homeassistant.check(async () => ok({})))
})

test('detects Home Assistant using the guest CLI', async () => {
  const id = await detectPlatform(async cmd => ({ exited: 1, exitcode: cmd.includes('/usr/bin/ha') ? 0 : 1 }))
  assert.equal(id, 'homeassistant')
})

test('summarizes the pending app when Core and OS are current', async () => {
  const result = await homeassistant.check(async cmd => {
    if (cmd.includes('core')) return ok(info('2026.12.3', '2026.12.3'))
    if (cmd.includes('os info')) return ok(info('18.4', '18.4'))
    return ok({ addons: [{ slug: 'matter', name: 'Matter Server', ...info('9.3.0', '9.4.0') }] })
  })
  assert.equal(result.status, 'pending')
  assert.equal(result.summaryComponent, 'app:matter')
  assert.equal(result.currentVersion, '9.3.0')
  assert.equal(result.newVersion, '9.4.0')
  assert.equal(result.components.filter(c => c.status === 'pending')[0].label, 'Matter Server')
})
