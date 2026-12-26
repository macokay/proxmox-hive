import { test } from 'node:test'
import assert from 'node:assert/strict'
import ssh2 from 'ssh2'
import { hostKey } from './helpers/proxmox.js'

const { utils } = ssh2

test('a key ssh2 cannot read is thrown away and another one is made', () => {
  const good = utils.generateKeyPairSync('ed25519').private
  const answers = ['not a key', '-----BEGIN OPENSSH PRIVATE KEY-----\nbm90IGEga2V5\n-----END OPENSSH PRIVATE KEY-----', good]
  let calls = 0
  assert.equal(hostKey(() => answers[calls++]), good)
  assert.equal(calls, 3)
})

test('the default key can always be read', () => {
  for (let i = 0; i < 300; i++) assert.ok(!(utils.parseKey(hostKey()) instanceof Error))
})
