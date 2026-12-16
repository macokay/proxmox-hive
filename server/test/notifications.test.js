import { describe, it, before, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { startHive } from './helpers/hive.js'
import { fakeProxmox } from './helpers/proxmox.js'
import { receiver } from './helpers/receiver.js'

let hive, proxmox, inbox
before(async () => { proxmox = await fakeProxmox(); inbox = await receiver(); hive = await startHive() })
after(async () => { await hive.stop(); await proxmox.close(); await inbox.close() })
beforeEach(() => { proxmox.reset(); inbox.clear() })

const everything = { onUpdatesFound: true, onUpdateSuccess: true, onUpdateFailed: true, onCheckFailed: true, onNoUpdates: true }
const channel = (type, url, extra = { alerts: everything }) => ({ id: url, type, name: url, url: inbox.base + url, enabled: true, ...extra })

async function check(extra = {}, sshPort = proxmox.port) {
  const channels = [
    channel('webhook', '/all'),
    channel('webhook', '/quiet', { alerts: { ...everything, onCheckFailed: false, onNoUpdates: false } }),
    channel('webhook', '/legacy-on', { notifyNoUpdates: true }),
    channel('webhook', '/legacy-off', {}),
    channel('discord', '/discord'), channel('slack', '/slack'), channel('teams', '/teams'),
    channel('gotify', '/gotify/message?token=abc'),
    { ...channel('ntfy', '/topic'), url: `http://:tk_test@127.0.0.1:${inbox.port}/topic` },
  ]
  hive.writeSite(sshPort, { notifications: { channels }, monitoredLXC: [101, 102], ...extra })
  const result = await hive.check()
  await inbox.settle()
  return result
}
const errors = () => inbox.requests.find(r => r.url === '/all' && r.body.type === 'check_failed')?.body.errors

describe('alerts after a check', () => {
  it('says all up to date only to channels that ask', async () => {
    await check()
    assert.deepEqual(inbox.types('/all'), ['check_complete_no_updates'])
    assert.deepEqual(inbox.types('/legacy-on'), ['check_complete_no_updates'])
    assert.deepEqual(inbox.types('/quiet'), [])
    assert.deepEqual(inbox.types('/legacy-off'), [])
  })

  it('counts VM updates in every format', async () => {
    proxmox.state.vms = [200]
    proxmox.state.vmPackages = ['curl', 'nano']
    await check({ monitoredLXC: [], monitoredVMs: [200] })
    assert.deepEqual(inbox.types('/all'), ['updates_found'])
    assert.equal(inbox.body('/all').vmUpdates[0].updates, 2)
    assert.match(inbox.body('/discord').embeds[0].title, /2 updates/)
    assert.match(inbox.body('/discord').embeds[0].fields[0].name, /\(VM 200\)/)
    assert.match(inbox.body('/slack').text, /2 updates/)
    assert.deepEqual(inbox.body('/gotify/message?token=abc'), { title: 'Lab: 2 updates available', message: 'vm200 (VM 200): 2', priority: 5 })
    // ntfy takes JSON on the root, the topic in the body and the token as basic auth
    assert.equal(inbox.body('/').topic, 'topic')
    assert.equal(inbox.body('/').priority, 3)
    assert.equal(inbox.requests.find(r => r.url === '/').auth, `Basic ${Buffer.from(':tk_test').toString('base64')}`)
  })

  it('reports an unreachable host in every format', async () => {
    await check({}, 1)
    assert.deepEqual(inbox.types('/all'), ['check_failed'])
    assert.match(errors()[0], /ECONNREFUSED/)
    assert.deepEqual(inbox.types('/quiet'), [])
    assert.deepEqual(inbox.types('/legacy-off'), ['check_failed'])
    assert.equal(inbox.body('/discord').embeds[0].title, '❌ Check failed')
    assert.match(inbox.body('/slack').text, /check failed\n.*ECONNREFUSED/)
    assert.match(inbox.body('/teams').attachments[0].content.body[0].text, /check failed/)
    assert.equal(inbox.body('/gotify/message?token=abc').priority, 8)
    assert.equal(inbox.body('/').priority, 4)
  })

  const failures = [
    ['the container list', { pct: true }, {}, 'Could not list the containers (pct list failed)'],
    ['the VM list', { qm: true }, { monitoredVMs: [200] }, 'Could not list the VMs (qm list failed)'],
    ['the node', { nodeApt: true }, {}, "Could not list the node's updates (exit 100)"],
    ['a container that runs nothing', { ct: 102 }, {}, 'ct102 (CT 102): Could not run commands in the container (pct exec failed)'],
    ['a container that lists nothing', { ctApt: 102 }, {}, 'ct102 (CT 102): Could not list updates (exit 100)'],
  ]
  for (const [what, fail, extra, message] of failures) {
    it(`reports ${what} and does not say up to date`, async () => {
      proxmox.state.fail = fail
      await check(extra)
      assert.deepEqual(inbox.types('/all'), ['check_failed'])
      assert.ok(errors().includes(message), errors().join(' | '))
    })
  }

  it('shows a failed container as running, with the reason', async () => {
    proxmox.state.fail = { ctApt: 102 }
    const result = await check()
    const failed = result.lxc.find(c => c.vmid === 102)
    assert.equal(failed.running, true)
    assert.match(failed.error, /exit 100/)
  })

  it('reports a VM whose apt fails', async () => {
    proxmox.state.vms = [200]
    proxmox.state.fail = { vmApt: true }
    await check({ monitoredVMs: [200] })
    assert.match(errors()[0], /^vm200 \(VM 200\): Guest agent responds.*exited 100/)
  })

  it('sends both when there are updates and a failure', async () => {
    proxmox.state.ctPackages = ['curl']
    proxmox.state.fail = { ct: 102 }
    await check()
    assert.deepEqual(inbox.types('/all'), ['updates_found', 'check_failed'])
  })

  it('does not count an unsupported system, or root without sudo, as a failure', async () => {
    proxmox.state.pm = 'unknown'
    proxmox.state.fail = { sudo: true }
    await check({ monitoredVMs: [200] })
    assert.deepEqual(inbox.types('/all'), ['check_complete_no_updates'])
  })
})

describe('test button', () => {
  const send = (type, url) => hive.api('POST', '/api/test-notification', { body: { type, name: 'x', url } })

  it('sends to Gotify and ntfy', async () => {
    assert.equal((await send('gotify', `${inbox.base}/message?token=1`)).status, 200)
    assert.equal(inbox.body('/message?token=1').title, 'Proxmox Hive connected')
    assert.equal((await send('ntfy', `${inbox.base}/push/my-topic?auth=zz`)).status, 200)
    assert.equal(inbox.body('/push?auth=zz').topic, 'my-topic')
  })

  it('refuses a missing topic and other schemes', async () => {
    for (const [type, url] of [['ntfy', inbox.base], ['ntfy', 'file:///etc/passwd'], ['gotify', 'ftp://x/message'], ['webhook', 'data:text/plain,x']]) {
      assert.equal((await send(type, url)).status, 400, url)
    }
    assert.equal(inbox.requests.length, 0)
  })
})
