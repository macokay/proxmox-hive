import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { CUSTOM_UPDATERS, parseCustomCheck, detectCustomUpdates, customApplyCommand, confirmedCustomUpdate } from '../services/customUpdater.js'

const pending = { id: 'amule', name: 'aMule', currentVersion: '2.3.3', newVersion: '2.3.4', status: 'pending' }
const response = updates => JSON.stringify({ schema: 1, updates })

describe('custom updater protocol', () => {
  it('validates multiple updates and keeps IDs separate from packages', () => {
    const rows = parseCustomCheck(response([pending, { id: 'other', status: 'current', currentVersion: '1', newVersion: '1' }]))
    assert.equal(rows[0].name, 'custom:amule')
    assert.equal(rows[0].displayName, 'aMule')
    assert.equal(rows[1].status, 'current')
    assert.ok(confirmedCustomUpdate({ updates: [rows[0]] }, rows[0]))
    assert.equal(confirmedCustomUpdate({ updates: [rows[0]] }, { ...rows[0], newVersion: '3' }), undefined)
  })
  it('rejects invalid responses and shell arguments', () => {
    for (const data of ['bad', '{"schema":2,"updates":[]}', response([pending, pending]),
      response([{ ...pending, id: 'a;id' }]), response([{ ...pending, newVersion: pending.currentVersion }]),
      response([{ ...pending, status: 'current' }])]) assert.throws(() => parseCustomCheck(data))
    assert.throws(() => customApplyCommand('amule;id'))
    assert.equal(customApplyCommand('amule'), CUSTOM_UPDATERS + 'amule --apply')
  })
  it('does not execute anything when no directory exists or permissions are unsafe', async () => {
    for (const out of ['absent\n', 'D 0 777 directory\n'.repeat(3)]) {
      const calls = []
      const result = await detectCustomUpdates({}, 101, async (_ssh, _id, cmd) => {
        calls.push(cmd); return { code: 0, stdout: out }
      })
      assert.equal(calls.length, 1)
      if (out.startsWith('absent')) assert.equal(result, null)
      else assert.equal(result.statuses[0].status, 'unknown')
    }
  })
  it('batches metadata and checks only trusted files', async () => {
    const calls = []
    const result = await detectCustomUpdates({}, 101, async (_ssh, _id, cmd) => {
      calls.push(cmd)
      if (cmd.includes('for f in')) return { code: 0, stdout: 'D 0 755 directory\n'.repeat(3) +
        'F amule 0 755 regular file\nF other 1000 755 regular file\nF symlink 0 777 symbolic link\n' }
      return { code: 0, stdout: response([pending]) }
    })
    assert.equal(result.updates.length, 1)
    assert.equal(result.statuses[1].status, 'unknown')
    assert.equal(result.statuses[2].status, 'unknown')
    assert.equal(calls.length, 2)
    assert.ok(calls[1].startsWith('timeout'))
    assert.ok(!calls.some(c => c.includes('--apply')))
  })
  it('rejects mismatched IDs and reports failed checks', async () => {
    for (const check of [{ code: 124, stdout: '' }, { code: 0, stdout: response([{ ...pending, id: 'other' }]) }]) {
      const result = await detectCustomUpdates({}, 101, async (_ssh, _id, cmd) => {
        if (cmd.includes('for f in')) return { code: 0, stdout: 'D 0 755 directory\n'.repeat(3) + 'F amule 0 755 regular file\n' }
        return check
      })
      assert.equal(result.statuses[0].status, 'unknown')
    }
  })
})

import { customReleaseNotes } from '../services/customUpdater.js'
describe('optional custom release notes', () => {
  it('accepts GitHub sources and HTTPS links only', () => {
    assert.equal(customReleaseNotes({ type: 'github', repo: 'blakeblackshear/frigate', tagPrefix: 'v' }).repo, 'blakeblackshear/frigate')
    assert.equal(customReleaseNotes({ type: 'link', url: 'https://example.org/notes' }).type, 'link')
    assert.equal(customReleaseNotes({ type: 'link', url: 'javascript:alert(1)' }), undefined)
    assert.equal(customReleaseNotes({ type: 'github', repo: '../x' }), undefined)
  })
})
