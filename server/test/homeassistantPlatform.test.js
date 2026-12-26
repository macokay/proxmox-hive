import test from 'node:test'
import assert from 'node:assert/strict'
import homeassistant from '../services/vmPlatforms/homeassistant.js'
import { detectPlatform } from '../services/vmPlatforms/index.js'

const ok = data => ({ exited: 1, exitcode: 0, stdout: JSON.stringify({ result: 'ok', data }) })
const info = (version, latest) => ({ version, version_latest: latest, update_available: version !== latest })

test('reports only Core and OS without installing', async () => {
  const commands = []
  const result = await homeassistant.check(async cmd => {
    commands.push(cmd)
    if (cmd.includes('core')) return ok(info('2026.1', '2026.2'))
    return ok(info('17.0', '17.0'))
  })
  assert.equal(result.status, 'pending')
  assert.deepEqual(result.components.map(c => c.status), ['pending', 'current'])
  assert.deepEqual(commands, ['ha core info --raw-json', 'ha os info --raw-json'])
})

test('fails closed on missing or invalid Core/OS responses', async () => {
  await assert.rejects(() => homeassistant.check(async () => ({ exited: 1, exitcode: 1 })))
  await assert.rejects(() => homeassistant.check(async () => ok({})))
})

test('detects Home Assistant using the guest CLI', async () => {
  const id = await detectPlatform(async cmd => ({ exited: 1, exitcode: cmd.includes('/usr/bin/ha') ? 0 : 1 }))
  assert.equal(id, 'homeassistant')
})
