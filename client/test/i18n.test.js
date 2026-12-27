import test from 'node:test'
import assert from 'node:assert/strict'

const store = new Map()
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }
globalThis.document = { documentElement: {} }

const { t, tn, setLanguage, getLanguage, locale, LANGUAGES } = await import('../src/i18n/index.js')

test('English is the default and returns the text as written', () => {
  assert.equal(getLanguage(), 'en')
  assert.equal(t('Check now'), 'Check now')
  assert.equal(locale(), undefined)
})

test('placeholders are filled and unknown ones are left alone', () => {
  assert.equal(t('{n} of {total} selected', { n: 2, total: 5 }), '2 of 5 selected')
  assert.equal(t('Hello {name}'), 'Hello {name}')
})

test('plurals pick the singular text for one', () => {
  assert.equal(tn(1, '{n} update available', '{n} updates available'), '1 update available')
  assert.equal(tn(3, '{n} update available', '{n} updates available'), '3 updates available')
})

test('an unknown language is ignored, a known one sets the page language and is remembered', () => {
  setLanguage('xx')
  assert.equal(getLanguage(), 'en')
  setLanguage('da')
  assert.equal(getLanguage(), 'da')
  assert.equal(document.documentElement.lang, 'da')
  assert.equal(store.get('hive.language'), 'da')
  assert.equal(locale(), 'da-DK')
  setLanguage('es')
  assert.equal(document.documentElement.lang, 'es')
  assert.equal(locale(), 'es-ES')
  setLanguage('en')
  assert.deepEqual(LANGUAGES.map(l => l.code), ['en', 'da', 'es'])
})
