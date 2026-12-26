import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { notify } from '../services/notifications.js'
import { receiver } from './helpers/receiver.js'

let inbox
before(async () => { inbox = await receiver() })
after(async () => { await inbox.close() })

const alerts = { onUpdatesFound: true }
const channel = (type, url) => ({ id: url, type, name: url, url: inbox.base + url, enabled: true, alerts })
const data = (breakingChanges) => ({ siteName: 'Lab', nodeUpdates: 0, vmUpdates: [], breakingChanges,
  lxcUpdates: [{ vmid: 101, name: 'app', updates: 1 }] })

describe('breaking change notice in notifications', () => {
  it('names the apps in every format and stays silent without any', async () => {
    const site = { name: 'Lab', notifications: { channels: [channel('discord', '/discord'), channel('slack', '/slack'), channel('gotify', '/gotify/message?token=abc')] } }
    await notify(site, 'updates_found', data([{ name: 'Frigate', vmid: 101, releases: ['v1.0'] }]))
    await inbox.settle()
    assert.match(inbox.body('/discord').embeds[0].description, /Possible breaking changes: Frigate/)
    assert.match(inbox.body('/slack').text, /Possible breaking changes: Frigate/)
    assert.match(inbox.body('/gotify/message?token=abc').message, /Possible breaking changes: Frigate/)
    inbox.clear()
    await notify(site, 'updates_found', data([]))
    await inbox.settle()
    assert.doesNotMatch(inbox.body('/slack').text, /breaking/i)
  })
})
