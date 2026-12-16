import { describe, it, before, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { startHive, sleep } from './helpers/hive.js'
import { fakeProxmox } from './helpers/proxmox.js'

let hive, proxmox, bin
before(async () => {
  proxmox = await fakeProxmox()
  hive = await startHive()
  // Stands in for the Docker CLI, which tells Hive the name of the host it runs on
  bin = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-docker-'))
  fs.writeFileSync(path.join(bin, 'docker'), '#!/bin/sh\necho hive-host\n', { mode: 0o755 })
  await hive.halt()
  await hive.start({ PATH: `${bin}${path.delimiter}${process.env.PATH}` })
})
after(async () => { await hive.stop(); await proxmox.close(); fs.rmSync(bin, { recursive: true, force: true }) })

const days = n => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString()
const sent = pattern => proxmox.commands.filter(c => pattern.test(c))
const registry = () => { try { return hive.read('snapshots.json').snapshots } catch { return [] } }
const setRegistry = snapshots => fs.writeFileSync(hive.file('snapshots.json'), JSON.stringify({ snapshots }))
const history = async () => (await hive.api('GET', '/api/history?days=7')).json.entries
const restore = historyId => hive.api('POST', '/api/sites/site-t/restore', { body: { historyId } })

beforeEach(() => {
  proxmox.reset()
  for (const file of ['history.json', 'snapshots.json']) fs.rmSync(hive.file(file), { force: true })
  hive.writeSite(proxmox.port, { monitoredLXC: [101, 102], snapshotTargets: [101] })
})

async function restoreAndWait(historyId) {
  const { message } = await hive.listen('update_done')
  assert.equal((await restore(historyId)).status, 200)
  return message
}
const updatedEntry = async () => {
  await hive.update({ target: 'lxc', vmid: 101 })
  return (await history())[0]
}

describe('snapshot before an update', () => {
  it('is taken first, and offered for restore', async () => {
    const entry = await updatedEntry()
    const snap = proxmox.commands.findIndex(c => /^pct snapshot 101 hive_\d{8}_\d{6} /.test(c))
    const upgrade = proxmox.commands.findIndex(c => /dist-upgrade/.test(c))
    assert.ok(snap >= 0 && upgrade > snap, 'snapshot before upgrade')
    assert.match(entry.snapshot, /^hive_\d{8}_\d{6}$/)
    assert.equal(entry.restorable, true)
    assert.equal(registry()[0].name, entry.snapshot)
  })

  it('is only taken for guests that opted in', async () => {
    await hive.update({ target: 'lxc', vmid: 102 })
    assert.deepEqual(sent(/snapshot/), [])
    assert.equal((await history())[0].restorable, false)
  })

  it('stops the update when it fails', async () => {
    proxmox.state.fail.snapshot = true
    assert.equal((await hive.update({ target: 'lxc', vmid: 101 })).success, false)
    assert.deepEqual(sent(/dist-upgrade|apt-get install/), [])
    assert.deepEqual(registry(), [])
    assert.equal((await history())[0].status, 'failed')
  })

  it('is kept when the update itself fails', async () => {
    proxmox.state.upgrade = { out: '', code: 100 }
    const entry = await updatedEntry()
    assert.deepEqual([entry.status, entry.restorable], ['failed', true])
  })

  it('works for a VM', async () => {
    hive.writeSite(proxmox.port, { monitoredVMs: [200], snapshotTargets: [200] })
    await hive.update({ target: 'vm', vmid: 200 })
    assert.equal(sent(/^qm snapshot 200 hive_/).length, 1)
  })

  it('uses sudo when the user is not root', async () => {
    const site = hive.site()
    fs.writeFileSync(hive.file('sites.json'), JSON.stringify({ sites: [{ ...site, ssh: { ...site.ssh, username: 'pvehive' } }] }))
    await hive.update({ target: 'lxc', vmid: 101 })
    assert.equal(sent(/^sudo pct snapshot 101 /).length, 1)
  })
})

describe('restore', () => {
  it('rolls back and starts a guest that was running', async () => {
    const entry = await updatedEntry()
    assert.equal((await restoreAndWait(entry.id)).success, true)
    assert.equal(sent(/^pct rollback /)[0], `pct rollback 101 ${entry.snapshot} --start 1`)
    const [log] = await history()
    assert.deepEqual([log.trigger, log.status, log.restoredFrom], ['restore', 'success', entry.snapshot])
  })

  it('leaves a stopped guest stopped', async () => {
    const entry = await updatedEntry()
    proxmox.state.guestStatus = 'stopped'
    await restoreAndWait(entry.id)
    assert.equal(sent(/^pct rollback /)[0], `pct rollback 101 ${entry.snapshot}`)
  })

  it('shows the guest as not checked afterwards', async () => {
    const pkg = { name: 'curl', newVersion: '2.0' }
    hive.writeSite(proxmox.port, {
      monitoredLXC: [101], snapshotTargets: [101],
      lastCheck: { timestamp: 'x', node: { updates: 0, packages: [] }, vms: [], lxc: [{ vmid: 101, name: 'ct101', running: true, updates: 1, packages: [pkg], appUpdates: [] }] },
    })
    const entry = await updatedEntry()
    await restoreAndWait(entry.id)
    await sleep(100)
    assert.equal(hive.site().lastCheck.lxc[0].pending, true)
  })

  it('reports what Proxmox says when it fails', async () => {
    const entry = await updatedEntry()
    proxmox.state.fail.rollback = "can't rollback, more recent snapshots exist"
    const logged = await hive.listen('log')
    const done = await hive.listen('update_done')
    await restore(entry.id)
    assert.equal((await done.message).success, false)
    assert.ok(await logged.message)
    assert.equal((await history())[0].status, 'failed')
  })

  it('refuses the guest Hive runs in', async () => {
    const entry = await updatedEntry()
    proxmox.state.hostnames = { 101: 'hive-host' }
    assert.equal((await restoreAndWait(entry.id)).success, false)
    assert.deepEqual(sent(/rollback/), [])
  })

  it('only takes an entry with a snapshot Hive still has', async () => {
    const entry = await updatedEntry()
    await hive.update({ target: 'lxc', vmid: 102 })
    const without = (await history())[0]
    for (const id of ['h-0-nothing', without.id, undefined, { id: entry.id }]) {
      assert.equal((await restore(id)).status, 404, JSON.stringify(id))
    }
    setRegistry([])
    assert.equal((await restore(entry.id)).status, 404)
    assert.deepEqual(sent(/rollback/), [])
  })

  it('refuses while another job runs on the guest', async () => {
    const entry = await updatedEntry()
    let release
    proxmox.state.onSnapshot = () => new Promise(r => { release = r })
    const { message } = await hive.listen('update_done')
    await hive.api('POST', '/api/sites/site-t/update', { body: { target: 'lxc', vmid: 101 } })
    while (!release) await sleep(20)
    assert.equal((await restore(entry.id)).status, 409)
    assert.equal((await hive.api('POST', '/api/sites/site-t/update', { body: { target: 'lxc', vmid: 101 } })).status, 409)
    proxmox.state.onSnapshot = null
    release()
    await message
    assert.deepEqual(sent(/rollback/), [])
  })
})

describe('old snapshots', () => {
  const snap = (vmid, age, name = `hive_2026010${vmid - 100}_000000`) => ({ siteId: 'site-t', vmid, kind: 'lxc', name, createdAt: days(age) })
  async function checkAndPrune() {
    await hive.check()
    await sleep(500)
  }

  it('are removed after the days the site keeps them', async () => {
    hive.writeSite(proxmox.port, { snapshotKeepDays: 3 })
    setRegistry([snap(101, 4), snap(102, 2)])
    await checkAndPrune()
    assert.deepEqual(sent(/delsnapshot/), ['pct delsnapshot 101 hive_20260101_000000'])
    assert.deepEqual(registry().map(s => s.vmid), [102])
  })

  it('are forgotten when already gone, and retried after other errors', async () => {
    setRegistry([snap(101, 10)])
    proxmox.state.fail.remove = "can't lock file '/var/lock/qemu-server/lock-101.conf' - got timeout"
    await checkAndPrune()
    assert.equal(registry().length, 1)
    proxmox.state.fail.remove = "snapshot 'hive_20260101_000000' does not exist"
    await checkAndPrune()
    assert.deepEqual(registry(), [])
  })
})

describe('snapshot settings', () => {
  const patch = body => hive.api('PATCH', '/api/sites/site-t', { body })

  it('are validated', async () => {
    for (const body of [{ snapshotTargets: ['101; reboot'] }, { snapshotKeepDays: 0 }, { snapshotKeepDays: 31 }, { snapshotKeepDays: '7' }]) {
      assert.equal((await patch(body)).status, 400, JSON.stringify(body))
    }
    assert.equal((await patch({ snapshotTargets: [102], snapshotKeepDays: 30 })).status, 200)
    assert.deepEqual(hive.site().snapshotTargets, [102])
  })

  it('show which guests Proxmox can snapshot', async () => {
    proxmox.state.noSnapshot = [101]
    const res = await hive.api('GET', '/api/sites/site-t/snapshot-support?guests=lxc:101,vm:200')
    assert.deepEqual(res.json.support, { 101: false, 200: true })
    assert.equal((await hive.api('GET', '/api/sites/site-t/snapshot-support?guests=lxc:1;reboot')).status, 400)
  })
})
