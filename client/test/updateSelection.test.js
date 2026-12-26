import test from 'node:test'
import assert from 'node:assert/strict'
import { updateNames, standardLxcSelection, sameSelection, updateButtonLabel, needsBreakingConfirmation, countUpdates, vmUpdateCount } from '../src/utils/updateSelection.js'

const packages = [{ name: 'curl' }, { name: 'kernel', keptBack: true }]
const apps = [{ name: 'custom:app' }]

test('standard selection excludes held packages and retains app updates', () => {
  assert.deepEqual(updateNames(packages, apps), ['custom:app', 'curl'])
  assert.deepEqual(standardLxcSelection({ packages, appUpdates: apps }), ['custom:app', 'curl'])
})

test('all explicitly includes held packages', () => {
  assert.deepEqual(updateNames(packages, apps, true), ['custom:app', 'curl', 'kernel'])
})

test('a held-only selection remains empty instead of requesting all', () => {
  assert.deepEqual(standardLxcSelection({ packages: [packages[1]] }), [])
  assert.equal(standardLxcSelection({ packages: [packages[0]] }), null)
})

test('selection equality is independent of order', () => {
  assert.equal(sameSelection(new Set(['a', 'b']), new Set(['b', 'a'])), true)
  assert.equal(sameSelection(new Set(['a']), new Set(['b'])), false)
})

test('update labels distinguish all, partial and empty selections', () => {
  assert.equal(updateButtonLabel(3, 3), '↑ Update all')
  assert.equal(updateButtonLabel(2, 3), '↑ Update selected')
  assert.equal(updateButtonLabel(0, 3), '↑ Update selected')
})

test('global counts split standard updates from held-back ones', () => {
  const node = { packages: [{ name: 'a' }, { name: 'b', keptBack: true }] }
  const lxc = [
    { running: true, packages: [{ name: 'c' }, { name: 'd', keptBack: true }], appUpdates: [{ name: 'app' }] },
    { running: false, packages: [{ name: 'e' }, { name: 'f', keptBack: true }] },
  ]
  const vms = [{ running: true, packages: [{ name: 'g' }] }, { running: true, noAgent: true, packages: [{ name: 'h' }] }]
  assert.deepEqual(countUpdates(node, lxc, vms), { standardUpdates: 4, allUpdates: 6, keptBackCount: 2 })
})

test('global counts are zero without a check', () => {
  assert.deepEqual(countUpdates(undefined), { standardUpdates: 0, allUpdates: 0, keptBackCount: 0 })
})

test('breaking changes need a confirmation that only an explicit true skips', () => {
  assert.equal(needsBreakingConfirmation([]), false)
  assert.equal(needsBreakingConfirmation(['App']), true)
  assert.equal(needsBreakingConfirmation(['App'], false), true)
  assert.equal(needsBreakingConfirmation(['App'], true), false)
  // A click event passed as the argument must not count as a confirmation.
  assert.equal(needsBreakingConfirmation(['App'], { type: 'click' }), true)
})

test('the overview counts a pending platform update, and packages for a plain VM', () => {
  assert.equal(vmUpdateCount({ packages: [{ name: 'a' }, { name: 'b' }], updates: 2 }), 2)
  assert.equal(vmUpdateCount({ packages: [{ name: 'a' }] }), 1)
  assert.equal(vmUpdateCount({ packages: [], updates: 1, platformUpdate: { status: 'pending' } }), 1)
  assert.equal(vmUpdateCount({ packages: [], updates: 0, platformUpdate: { status: 'current' } }), 0)
  assert.equal(vmUpdateCount({}), 0)
})

