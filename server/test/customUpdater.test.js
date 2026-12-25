import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  CUSTOM_UPDATERS,
  LEGACY_CUSTOM_UPDATER,
  parseCustomCheck,
  detectCustomUpdates,
  customApplyCommand,
  confirmedCustomUpdate,
  customReleaseNotes,
} from '../services/customUpdater.js'

const pending = { id: 'amule', name: 'aMule', currentVersion: '2.3.3', newVersion: '2.3.4', status: 'pending' }
const response = updates => JSON.stringify({ schema: 1, updates })
const b64 = value => Buffer.from(value).toString('base64')
const scan = lines => lines.join('\n') + '\n'
const scanBase = ({ updaterDir = '0 755 directory', legacy = 'absent' } = {}) => [
  'D 0 755 directory',
  'D 0 755 directory',
  `U ${updaterDir}`,
  `L ${legacy}`,
]
const fileLine = (id, meta = '0 755 regular file') => `F ${id} ${meta}`
const checkLine = (id, code, output = '') => `C ${id} ${code} ${output ? b64(output) : ''}`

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
    assert.equal(customApplyCommand('amule', true), LEGACY_CUSTOM_UPDATER + ' --apply amule')
  })

  it('handles missing updater directories with a single scan', async () => {
    const calls = []
    const result = await detectCustomUpdates({}, 101, async (_ssh, _id, cmd) => {
      calls.push(cmd)
      return { code: 0, stdout: 'absent\n' }
    })
    assert.equal(result, null)
    assert.equal(calls.length, 1)
    assert.ok(!calls[0].includes('--apply'))
  })

  it('reports the custom updater limit separately from unsafe permissions', async () => {
    const result = await detectCustomUpdates({}, 101, async () => ({
      code: 1,
      stdout: 'D 0 755 directory\nD 0 755 directory\nU 0 755 directory\nL absent\ntoo-many\n',
    }))
    assert.equal(result.updates.length, 0)
    assert.equal(result.statuses.length, 1)
    assert.equal(result.statuses[0].status, 'unknown')
    assert.match(result.statuses[0].reason, /maximum is 32/)
  })

  it('rejects unsafe updater directory permissions without running checks', async () => {
    const calls = []
    const result = await detectCustomUpdates({}, 101, async (_ssh, _id, cmd) => {
      calls.push(cmd)
      return { code: 0, stdout: scan(['D 0 777 directory', 'D 0 755 directory', 'U 0 755 directory', 'L absent']) }
    })
    assert.equal(result.statuses[0].status, 'unknown')
    assert.match(result.statuses[0].reason, /root-owned/)
    assert.equal(calls.length, 1)
    assert.ok(!calls[0].includes('--apply'))
  })

  it('batches metadata and checks only trusted files in one call', async () => {
    const calls = []
    const result = await detectCustomUpdates({}, 101, async (_ssh, _id, cmd) => {
      calls.push(cmd)
      return {
        code: 0,
        stdout: scan([
          ...scanBase(),
          fileLine('amule'),
          checkLine('amule', 0, response([pending])),
          fileLine('other', '1000 755 regular file'),
          fileLine('symlink', '0 777 symbolic link'),
        ]),
      }
    })
    assert.equal(calls.length, 1)
    assert.ok(calls[0].includes('--check'))
    assert.ok(!calls[0].includes('--apply'))
    assert.equal(result.updates.length, 1)
    assert.equal(result.updates[0].id, 'amule')
    assert.equal(result.statuses[1].status, 'unknown')
    assert.match(result.statuses[1].reason, /root-owned executable/)
    assert.equal(result.statuses[2].status, 'unknown')
  })

  it('rejects mismatched IDs, malformed responses and failed checks', async () => {
    const cases = [
      { entry: { code: 124, output: '' }, reason: /exited with code 124/ },
      { entry: { code: 0, output: response([{ ...pending, id: 'other' }]) }, reason: /matching its filename/ },
      { entry: { code: 0, output: response([pending, { ...pending, id: 'other' }]) }, reason: /matching its filename/ },
      { entry: { code: 0, output: 'not json' }, reason: /valid JSON/ },
    ]
    for (const { entry, reason } of cases) {
      const calls = []
      const result = await detectCustomUpdates({}, 101, async (_ssh, _id, cmd) => {
        calls.push(cmd)
        return {
          code: 0,
          stdout: scan([
            ...scanBase(),
            fileLine('amule'),
            checkLine('amule', entry.code, entry.output),
          ]),
        }
      })
      assert.equal(result.updates.length, 0)
      assert.equal(result.statuses.length, 1)
      assert.equal(result.statuses[0].status, 'unknown')
      assert.match(result.statuses[0].reason, reason)
      assert.equal(calls.length, 1)
    }
  })

  it('supports the legacy hive-update dispatcher and gives per-app updaters precedence', async () => {
    const calls = []
    const legacyRows = [
      { ...pending, currentVersion: '0', newVersion: '9' },
      { id: 'other', status: 'current', currentVersion: '1', newVersion: '1' },
    ]
    const result = await detectCustomUpdates({}, 101, async (_ssh, _id, cmd) => {
      calls.push(cmd)
      return {
        code: 0,
        stdout: scan([
          ...scanBase({ legacy: '0 755 regular file' }),
          fileLine('amule'),
          checkLine('amule', 0, response([{ ...pending, currentVersion: '1', newVersion: '2' }])),
          `LC 0 ${b64(response(legacyRows))}`,
        ]),
      }
    })
    assert.equal(calls.length, 1)
    assert.deepEqual(result.statuses.map(item => [item.id, item.status]), [['amule', 'pending'], ['other', 'current']])
    const amule = result.statuses.find(item => item.id === 'amule')
    assert.equal(amule.currentVersion, '1')
    assert.equal(amule.newVersion, '2')
    assert.equal(amule.legacy, undefined)
    const other = result.statuses.find(item => item.id === 'other')
    assert.equal(other.legacy, true)
    assert.equal(result.updates.length, 1)
    assert.equal(result.updates[0].id, 'amule')
  })

  it('reports invalid legacy metadata, missing checks and failed legacy checks', async () => {
    const cases = [
      { lines: [...scanBase({ legacy: '0 777 regular file' })], reason: /root-owned executable/ },
      { lines: [...scanBase({ legacy: '0 755 regular file' })], reason: /did not run/ },
      { lines: [...scanBase({ legacy: '0 755 regular file' }), 'LC 124 '], reason: /exited with code 124/ },
      { lines: [...scanBase({ legacy: '0 755 regular file' }), `LC 0 ${b64('not json')}`], reason: /valid JSON/ },
    ]
    for (const { lines, reason } of cases) {
      const result = await detectCustomUpdates({}, 101, async () => ({ code: 0, stdout: scan(lines) }))
      assert.equal(result.updates.length, 0)
      assert.equal(result.statuses.length, 1)
      assert.equal(result.statuses[0].id, 'hive-update')
      assert.equal(result.statuses[0].legacy, true)
      assert.equal(result.statuses[0].status, 'unknown')
      assert.match(result.statuses[0].reason, reason)
    }
  })
})

describe('optional custom release notes', () => {
  it('accepts GitHub sources and HTTPS links only', () => {
    assert.equal(customReleaseNotes({ type: 'github', repo: 'blakeblackshear/frigate', tagPrefix: 'v' }).repo, 'blakeblackshear/frigate')
    assert.equal(customReleaseNotes({ type: 'link', url: 'https://example.org/notes' }).type, 'link')
    assert.equal(customReleaseNotes({ type: 'link', url: 'javascript:alert(1)' }), undefined)
    assert.equal(customReleaseNotes({ type: 'github', repo: '../x' }), undefined)
  })
})
