import test from 'node:test'
import assert from 'node:assert/strict'
import { suggestUpdateUrl } from '../services/vmPlatforms/suggestUrl.js'
import truenas from '../services/vmPlatforms/truenas.js'
import homeassistant from '../services/vmPlatforms/homeassistant.js'

const interfaces = [
  { name: 'lo', 'ip-addresses': [{ 'ip-address': '127.0.0.1' }] },
  { name: 'docker0', 'ip-addresses': [{ 'ip-address': '172.17.0.1' }] },
  { name: 'ens18', 'ip-addresses': [{ 'ip-address': '169.254.1.1' }, { 'ip-address': '192.168.1.30' }] }
]

test('suggests editable platform URLs from guest ethernet addresses', () => {
  assert.equal(suggestUpdateUrl(interfaces, truenas), 'http://192.168.1.30/ui/system/update')
  assert.equal(suggestUpdateUrl(interfaces, homeassistant), 'http://192.168.1.30:8123/config/updates')
  assert.equal(suggestUpdateUrl(interfaces.slice(0, 2), homeassistant), '')
  assert.equal(suggestUpdateUrl(null, truenas), '')
})
