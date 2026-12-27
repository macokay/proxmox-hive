import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { SERVER_TEXTS } from '../src/utils/serverTexts.js'

const read = name => fs.readFileSync(new URL(`../../server/services/${name}`, import.meta.url), 'utf8')

test('every fixed reason the server sends is listed for translation', () => {
  const reasons = ['communityFallback.js', 'appUpdates.js']
    .flatMap(name => [...read(name).matchAll(/status: '(?:manual|managed)', reason: '([^']+)'|reason: '(This container was made[^']+)'/g)])
    .map(match => match[1] || match[2])
  assert.ok(reasons.length >= 6, `found ${reasons.length}`)
  assert.deepEqual(reasons.filter(reason => !SERVER_TEXTS.includes(reason)), [])
})
