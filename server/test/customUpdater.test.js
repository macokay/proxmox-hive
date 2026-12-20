import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { CUSTOM_UPDATER, parseCustomCheck, trustedUpdaterStat, detectCustomUpdates, customApplyCommand, confirmedCustomUpdate } from '../services/customUpdater.js'

const stat = '0 755 directory\n0 755 directory\n0 755 regular file\n'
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
    assert.equal(customApplyCommand('amule'), CUSTOM_UPDATER + ' --apply amule')
  })
  it('accepts only root-owned non-writable directories and executable files', () => {
    assert.equal(trustedUpdaterStat(stat), true)
    for (const bad of [stat.replace('0 755 directory', '1000 755 directory'),
      stat.replace('0 755 directory', '0 775 directory'),
      stat.replace('regular file', 'symbolic link'), stat.replace('755 regular', '644 regular')]) {
      assert.equal(trustedUpdaterStat(bad), false)
    }
  })
  it('does not execute anything when no adapter is installed or permissions are unsafe', async () => {
    for (const out of ['absent\n', stat.replace('0 755 directory', '0 777 directory')]) {
      const calls = []
      const result = await detectCustomUpdates({}, 101, async (_ssh, _id, cmd) => {
        calls.push(cmd); return { code: 0, stdout: out }
      })
      assert.equal(calls.length, 1)
      if (out.startsWith('absent')) assert.equal(result, null)
      else assert.equal(result.statuses[0].status, 'unknown')
    }
  })
  it('checks without applying and reports errors honestly', async () => {
    const calls = []
    const result = await detectCustomUpdates({}, 101, async (_ssh, _id, cmd) => {
      calls.push(cmd)
      return { code: 0, stdout: calls.length === 1 ? stat : response([pending]) }
    })
    assert.equal(result.updates.length, 1)
    assert.equal(calls[1], 'timeout -k 2s 25s ' + CUSTOM_UPDATER + ' --check')
    assert.ok(!calls.some(cmd => cmd.includes('--apply')))
    const failed = await detectCustomUpdates({}, 101, async (_ssh, _id, cmd) =>
      cmd.startsWith('timeout') ? { code: 124, stdout: '' } : { code: 0, stdout: stat })
    assert.equal(failed.statuses[0].status, 'unknown')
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
