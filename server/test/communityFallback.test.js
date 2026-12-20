import test from 'node:test'
import assert from 'node:assert/strict'
import { helperManagementMode, communityFallback } from '../services/communityFallback.js'

test('recognizes explicit update mechanisms', () => {
  assert.equal(helperManagementMode('apt upgrade -y'), 'apt')
  assert.equal(helperManagementMode('apt-get -y upgrade'), 'apt')
  assert.equal(helperManagementMode('can only be updated via the user interface'), 'manual')
  assert.equal(helperManagementMode('echo hello'), null)
})
test('reads the installed package without executing helper', async () => {
  const commands = []
  const result = await communityFallback('apt upgrade -y', 'wireguard', async command => {
    commands.push(command)
    return command.includes('-- wireguard-tools ') ? { code: 0, stdout: 'installed 1.0.20210914-1+b1' } : { code: 1 }
  })
  assert.equal(result.status, 'managed')
  assert.equal(result.currentVersion, '1.0.20210914-1+b1')
  assert.equal(commands.length, 2)
  assert.ok(commands.every(c => c.startsWith('dpkg-query ')))
})
test('manual probe is read only and never offers an update', async () => {
  const result = await communityFallback('can only be updated via the user interface', 'adguard', async () => ({ code: 0, stdout: 'AdGuard Home, version v0.107.78' }))
  assert.equal(result.currentVersion, '0.107.78')
  assert.equal(result.status, 'manual')
})
test('rejects unsafe slugs and missing packages', async () => {
  assert.equal(await communityFallback('apt upgrade', 'x;id', () => { throw Error() }), null)
  assert.equal(await communityFallback('apt upgrade', 'example', async () => ({ code: 1 })), null)
})
test('a base OS container is managed by its package list, without probing anything', async () => {
  const result = await communityFallback('apt -y upgrade', 'debian', () => { throw Error('must not probe') })
  assert.equal(result.status, 'managed')
  assert.equal(await communityFallback('apt -y upgrade', 'crafty-controller', async () => ({ code: 1 })), null)
})
