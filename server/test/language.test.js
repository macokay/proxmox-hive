import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { notify, testChannel } from '../services/notifications.js'
import { tr, trn, LANGUAGES, dictionary } from '../services/i18n.js'
import { startHive } from './helpers/hive.js'
import { receiver } from './helpers/receiver.js'

let inbox
before(async () => { inbox = await receiver() })
after(async () => { await inbox.close() })

const alerts = { onUpdatesFound: true, onUpdateSuccess: true, onUpdateFailed: true, onCheckFailed: true, onNoUpdates: true }
const channel = (type, url) => ({ id: url, type, name: 'Kanal', url: inbox.base + url, enabled: true, alerts })
const makeSite = () => ({ name: 'Lab', notifications: { channels: [
  channel('discord', '/discord'), channel('slack', '/slack'), channel('teams', '/teams'),
  channel('gotify', '/gotify/message?token=abc'), channel('webhook', '/hook'),
] } })
const found = { nodeUpdates: 1, vmUpdates: [], lxcUpdates: [{ vmid: 101, name: 'app', updates: 2 }], breakingChanges: [{ name: 'Frigate' }] }

const send = async (language, type, data) => {
  inbox.clear()
  await notify(makeSite(), type, data, language)
  await inbox.settle()
}

describe('notifications follow the language', () => {
  it('English stays as before', async () => {
    await send('en', 'updates_found', found)
    assert.equal(inbox.body('/gotify/message?token=abc').title, 'Lab: 3 updates available')
    assert.match(inbox.body('/slack').text, /3 updates available/)
    assert.equal(inbox.body('/discord').embeds[0].fields[0].value, '1 package')
  })

  it('Danish updates found, in every format', async () => {
    await send('da', 'updates_found', found)
    const gotify = inbox.body('/gotify/message?token=abc')
    assert.equal(gotify.title, 'Lab: 3 opdateringer tilgængelige')
    assert.match(gotify.message, /Proxmox-node: 1/)
    assert.match(gotify.message, /Mulige ændringer, der kan give problemer: Frigate/)
    assert.match(inbox.body('/slack').text, /3 opdateringer tilgængelige/)
    assert.match(inbox.body('/teams').attachments[0].content.body[0].text, /3 opdateringer tilgængelige/)
    const embed = inbox.body('/discord').embeds[0]
    assert.equal(embed.title, '🔄 3 opdateringer tilgængelige')
    assert.equal(embed.fields[0].value, '1 pakke')
    assert.equal(embed.fields[1].value, '2 pakker')
  })

  it('Danish singular, results and failures', async () => {
    await send('da', 'updates_found', { ...found, nodeUpdates: 1, lxcUpdates: [], breakingChanges: [] })
    assert.equal(inbox.body('/gotify/message?token=abc').title, 'Lab: 1 opdatering tilgængelig')
    await send('da', 'update_complete', { success: true, target: 'CT 101' })
    assert.match(inbox.body('/slack').text, /opdateret/)
    await send('da', 'update_complete', { success: false, target: 'CT 101' })
    assert.equal(inbox.body('/gotify/message?token=abc').title, 'Lab: opdateringen mislykkedes')
    await send('da', 'check_failed', { errors: ['x'] })
    assert.equal(inbox.body('/discord').embeds[0].title, '❌ Tjekket mislykkedes')
    await send('da', 'check_complete_no_updates', {})
    assert.equal(inbox.body('/gotify/message?token=abc').message, 'Der er intet at opdatere.')
  })

  it('Spanish notifications and channel test', async () => {
    await send('es', 'updates_found', found)
    assert.equal(inbox.body('/gotify/message?token=abc').title, 'Lab: hay 3 actualizaciones disponibles')
    assert.match(inbox.body('/gotify/message?token=abc').message, /Nodo de Proxmox: 1/)
    assert.match(inbox.body('/discord').embeds[0].fields[0].value, /1 paquete/)
    inbox.clear()
    await testChannel(channel('gotify', '/gotify/message?token=es'), 'es')
    assert.equal(inbox.body('/gotify/message?token=es').title, 'Proxmox Hive conectado')
  })

  it('a webhook still gets the same data, not translated text', async () => {
    await send('da', 'updates_found', found)
    const hook = inbox.body('/hook')
    assert.equal(hook.type, 'updates_found')
    assert.equal(hook.nodeUpdates, 1)
    assert.equal('lang' in hook || 'language' in hook, false)
  })

  it('the channel test follows the language', async () => {
    inbox.clear()
    await testChannel(channel('gotify', '/gotify/message?token=t'), 'da')
    assert.equal(inbox.body('/gotify/message?token=t').title, 'Proxmox Hive er forbundet')
    assert.equal(inbox.body('/gotify/message?token=t').message, 'Kanalen Kanal virker.')
  })
})

describe('translation helpers', () => {
  it('fills placeholders, falls back to English and picks plurals', () => {
    assert.equal(tr('da', 'and {n} more', { n: 4 }), 'og 4 flere')
    assert.equal(tr('xx', 'and {n} more', { n: 4 }), 'and 4 more')
    assert.equal(tr('da', 'a text nobody translated'), 'a text nobody translated')
    assert.equal(trn('da', 1, '{n} package', '{n} packages'), '1 pakke')
    assert.equal(trn('da', 0, '{n} package', '{n} packages'), '0 pakker')
    assert.equal(trn('es', 1, '{n} package', '{n} packages'), '1 paquete')
    assert.equal(trn('es', 0, '{n} package', '{n} packages'), '0 paquetes')
  })

  it('keeps every placeholder of the English text in the translation', () => {
    for (const code of LANGUAGES.filter(l => l !== 'en')) {
      for (const [english, translated] of Object.entries(dictionary(code))) {
        const names = text => [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(',')
        assert.equal(names(translated), names(english), english)
      }
    }
  })

  it('keeps Spanish notification coverage equal to Danish', () => {
    const reference = Object.keys(dictionary('da')).sort()
    const spanish = Object.keys(dictionary('es')).sort()
    assert.ok(reference.length > 0)
    assert.deepEqual(spanish, reference)
    for (const key of reference) {
      assert.ok(dictionary('es')[key].trim(), `Empty Spanish translation: ${key}`)
    }
  })
})

describe('language setting', () => {
  let hive
  before(async () => { hive = await startHive() })
  after(async () => { await hive.stop() })

  it('stores a known language and refuses an unknown one', async () => {
    const patch = body => fetch(`${hive.url}/api/app-settings`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    assert.equal((await patch({ language: 'xx' })).status, 400)
    assert.equal((await patch({ language: 'da' })).status, 200)
    const settings = await (await fetch(`${hive.url}/api/app-settings`)).json()
    assert.equal(settings.language, 'da')
    assert.equal((await patch({ language: 'es' })).status, 200)
    assert.equal((await (await fetch(`${hive.url}/api/app-settings`)).json()).language, 'es')
    assert.equal((await patch({ showWhatsNew: false })).status, 200)
    assert.equal((await (await fetch(`${hive.url}/api/app-settings`)).json()).language, 'es')
  })
})
