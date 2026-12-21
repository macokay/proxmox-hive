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
    assert.equal(customApplyCommand('amule'), CUSTOM_UPDATERS + '/amule --apply')
  })
  it('does not execute anything when no directory exists or permissions are unsafe', async () => {
    for (const out of ['absent\n', '0 777 directory\n'.repeat(2)]) {
      const calls = []
      const result = await detectCustomUpdates({}, 101, async (_ssh, _id, cmd) => {
        calls.push(cmd); return { code: 0, stdout: out }
      })
      assert.equal(calls.length, 1)
      if (out.startsWith('absent')) assert.equal(result, null)
      else assert.equal(result.statuses[0].status, 'unknown')
    }
  })
  it('checks individual trusted files and isolates failures', async () => {
    const calls = []
    const result = await detectCustomUpdates({}, 101, async (_ssh, _id, cmd) => {
      calls.push(cmd)
      if (cmd.includes('-- /etc /etc/proxmox-hive')) return { code: 0, stdout: '0 755 directory\n'.repeat(2) }
      if (cmd.includes('for f in')) return { code: 0, stdout: 'amule\nother\nBAD;id\n' }
      if (cmd.includes('stat -c')) return { code: 0, stdout: cmd.endsWith('/amule') ? '0 755 regular file' : '1000 755 regular file' }
      return { code: 0, stdout: response([pending]) }
    })
    assert.equal(result.updates.length, 1)
    assert.ok(calls.some(c => c.startsWith('env LC_ALL=C stat -c')), 'stat must run through env under pct exec')
    assert.equal(result.statuses[1].status, 'unknown')
    assert.equal(calls.filter(c => c.startsWith('timeout')).length, 1)
    assert.ok(!calls.some(c => c.includes('--apply') || c.includes('BAD;id')))
  })
  it('rejects mismatched IDs and reports failed checks', async () => {
    for (const check of [{ code: 124, stdout: '' }, { code: 0, stdout: response([{ ...pending, id: 'other' }]) }]) {
      const result = await detectCustomUpdates({}, 101, async (_ssh, _id, cmd) => {
        if (cmd.includes('-- /etc /etc/proxmox-hive')) return { code: 0, stdout: '0 755 directory\n'.repeat(2) }
        if (cmd.includes('for f in')) return { code: 0, stdout: 'amule\n' }
        if (cmd.includes('stat -c')) return { code: 0, stdout: '0 755 regular file' }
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

describe('custom display versions', () => {
  it('preserves internal versions and accepts optional display labels', () => {
    const row = parseCustomCheck(response([{ ...pending, currentVersion: 'sha256:old',
      newVersion: 'sha256:new', currentDisplayVersion: '2.3.3', newDisplayVersion: '2.3.4', rebuild: true }]))[0]
    assert.equal(row.currentVersion, 'sha256:old')
    assert.equal(row.newVersion, 'sha256:new')
    assert.equal(row.currentDisplayVersion, '2.3.3')
    assert.equal(row.newDisplayVersion, '2.3.4')
    assert.equal(row.rebuild, true)
  })
  it('ignores invalid display labels', () => {
    const row = parseCustomCheck(response([{ ...pending, newDisplayVersion: 'bad\nlabel' }]))[0]
    assert.equal(row.newDisplayVersion, undefined)
  })
})
