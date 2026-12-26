import test from 'node:test'
import assert from 'node:assert/strict'
import { updateNames, standardLxcSelection, sameSelection, updateButtonLabel, needsBreakingConfirmation } from '../src/utils/updateSelection.js'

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

test('breaking changes need a confirmation that only an explicit true skips', () => {
  assert.equal(needsBreakingConfirmation([]), false)
  assert.equal(needsBreakingConfirmation(['App']), true)
  assert.equal(needsBreakingConfirmation(['App'], false), true)
  assert.equal(needsBreakingConfirmation(['App'], true), false)
  // A click event passed as the argument must not count as a confirmation.
  assert.equal(needsBreakingConfirmation(['App'], { type: 'click' }), true)
})

