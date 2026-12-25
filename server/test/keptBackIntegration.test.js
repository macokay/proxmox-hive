import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { startHive } from './helpers/hive.js'
import { fakeProxmox } from './helpers/proxmox.js'

let hive, proxmox
before(async () => { proxmox = await fakeProxmox(); hive = await startHive() })
after(async () => { await hive.stop(); await proxmox.close() })

const dryRun = 'The following packages have been kept back:\n  kernel\n0 upgraded, 0 newly installed.\n'

test('classifies kept-back LXC packages using env without a guest shell', async () => {
  proxmox.reset()
  proxmox.state.cts = [101]
  proxmox.state.ctPackages = ['curl', 'kernel']
  proxmox.state.ctDryRun = dryRun
  hive.writeSite(proxmox.port, { monitoredLXC: [101] })
  const result = await hive.check()
  const packages = result.lxc.find(l => l.vmid === 101).packages
  assert.equal(packages.find(p => p.name === 'kernel').keptBack, true)
  assert.ok(!packages.find(p => p.name === 'curl').keptBack)
  assert.ok(proxmox.commands.some(c => /pct exec 101 -- env LC_ALL=C apt-get -s upgrade/.test(c)))
})

test('node dry-run failure does not invalidate the package list', async () => {
  proxmox.reset()
  proxmox.state.cts = []
  proxmox.state.nodePackages = ['curl']
  proxmox.state.fail.nodeDryRun = true
  hive.writeSite(proxmox.port)
  const result = await hive.check()
  assert.equal(result.node.packages[0].name, 'curl')
  assert.ok(!(result.listErrors || []).some(e => /classify/i.test(e)))
})
