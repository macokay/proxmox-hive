import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import da from '../src/i18n/da.js'
import es from '../src/i18n/es.js'
import { keysInDirectory, keysInSource } from './helpers/i18nKeys.js'

const src = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src')
const used = keysInDirectory(src)
const placeholders = text => [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(',')

test('the finder reads every way a text is passed', () => {
  const code = `t('A'), t("B \\"quoted\\""), tx('C {x}', { x: 1 }), msg('D'),
    tn(items.length, '{n} item', '{n} items'), txn(f(a, b), '{n} x {y}', '{n} xs {y}', { y: 1 }),
    foo.t('not this'), format('nor this')`
  assert.deepEqual(keysInSource(code), ['A', 'B "quoted"', 'C {x}', 'D', '{n} item', '{n} items', '{n} x {y}', '{n} xs {y}'])
})

test('every text in the interface has a Danish translation', () => {
  const missing = [...used].filter(text => !(text in da))
  assert.deepEqual(missing, [], 'Add these to client/src/i18n/da.js')
})

test('no Danish translation is left without a text to translate', () => {
  const stale = Object.keys(da).filter(text => !used.has(text))
  assert.deepEqual(stale, [], 'Remove these from client/src/i18n/da.js')
})

test('a translation keeps the placeholders of its English text', () => {
  for (const dictionary of [da, es]) {
    for (const [english, translated] of Object.entries(dictionary)) assert.equal(placeholders(translated), placeholders(english), english)
  }
})

test('a translation is not empty', () => {
  for (const dictionary of [da, es]) {
    for (const [english, translated] of Object.entries(dictionary)) assert.ok(translated.trim(), english)
  }
})

test('every text in the interface has a Spanish translation', () => {
  const missing = [...used].filter(text => !(text in es))
  assert.deepEqual(missing, [], 'Add these to client/src/i18n/es.js')
})

test('no Spanish translation is left without a text to translate', () => {
  const stale = Object.keys(es).filter(text => !used.has(text))
  assert.deepEqual(stale, [], 'Remove these from client/src/i18n/es.js')
})
