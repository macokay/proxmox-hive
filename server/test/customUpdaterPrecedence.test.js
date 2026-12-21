import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergeCustomUpdates } from '../services/appUpdates.js'

test('custom precedence applies per app and preserves other apps', () => {
  const helper = { name: 'ollama-com', slug: 'ollama', status: 'pending' }
  const other = { name: 'wireguard', slug: 'wireguard', status: 'pending' }
  const custom = { id: 'ollama', name: 'custom:ollama', status: 'current' }
  const result = mergeCustomUpdates({ updates: [], statuses: [custom] },
    { updates: [helper, other], statuses: [helper, other] })
  assert.deepEqual(result.updates, [other])
  assert.deepEqual(result.statuses, [other, custom])
})

test('custom app coexists with unrelated community app', () => {
  const helper = { name: 'ollama', slug: 'ollama', status: 'pending' }
  const custom = { id: 'open-webui', name: 'custom:open-webui', status: 'pending' }
  const result = mergeCustomUpdates({ updates: [custom], statuses: [custom] },
    { updates: [helper], statuses: [helper] })
  assert.deepEqual(result.updates, [helper, custom])
})
