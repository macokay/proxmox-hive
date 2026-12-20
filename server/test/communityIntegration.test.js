// Community Scripts helpers end to end: the real server, a fake Proxmox host with
// helper containers, and a fake GitHub. Nothing leaves the machine.
import { describe, it, before, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { startHive } from './helpers/hive.js'
import { fakeProxmox } from './helpers/proxmox.js'
import { receiver } from './helpers/receiver.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const githubFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hive-github-')), 'github.json')
const github = data => fs.writeFileSync(githubFile, JSON.stringify(data))

let hive, proxmox, inbox
before(async () => {
  github({})
  proxmox = await fakeProxmox()
  inbox = await receiver()
  hive = await startHive({
    NODE_OPTIONS: `--import ${pathToFileURL(path.join(here, 'helpers/github.mjs')).href}`,
    HIVE_TEST_GITHUB: githubFile,
  })
})
after(async () => {
  await hive.stop(); await proxmox.close(); await inbox.close()
  fs.rmSync(path.dirname(githubFile), { recursive: true, force: true })
})
beforeEach(() => { proxmox.reset(); inbox.clear(); github({}) })

// What /usr/bin/update looks like on a container made with the current scripts
const bootstrap = (slug, name = slug) => [
  '#!/usr/bin/env bash',
  `export SCRIPT_SLUG="${slug}"`,
  `export UPDATE_SCRIPT_NAME="${name}"`,
  'export COMMUNITY_SCRIPTS_URL="https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main"',
  'export COMMUNITY_SCRIPTS_CORE_URL="https://raw.githubusercontent.com/community-scripts/core/main"',
  '_cs_helper="$(curl -fsSL --connect-timeout 10 "${COMMUNITY_SCRIPTS_CORE_URL}/misc/update.sh" 2>/dev/null)"',
  'if [[ -n "$_cs_helper" ]]; then',
  '  bash -c "$_cs_helper"',
  'fi',
].join('\n')
// ...and what the old tteck scripts left behind
const tteck = name => `bash -c "$(wget -qLO - https://github.com/tteck/Proxmox/raw/main/ct/${name}.sh)"\n`

const helperScript = (app, repo, { prefix = '', mode = 'prebuild' } = {}) => [
  `APP="${app}"`,
  'function update_script() {',
  `  if check_for_gh_release "${app.toLowerCase()}" "${repo}"${prefix ? ` "" "" "${prefix}"` : ''}; then`,
  `    fetch_and_deploy_gh_release "${app.toLowerCase()}" "${repo}" "${mode}" "latest" "/opt/${app.toLowerCase()}" ""${prefix ? ` "${prefix}"` : ''}`,
  '  fi',
  '  exit',
  '}',
].join('\n')

const release = (tag_name, extra = {}) => ({ tag_name, ...extra })
const container = (vmid, helper) => { proxmox.state.helper[vmid] = helper }
const ct = result => result.lxc.find(c => c.vmid === 101)
const applied = () => proxmox.commands.filter(c => /env PHS_SILENT=1 /.test(c))
const aptRun = () => proxmox.commands.filter(c => /apt-get (install|dist-upgrade)/.test(c))

const everything = { onUpdatesFound: true, onUpdateSuccess: true, onUpdateFailed: true, onCheckFailed: true, onNoUpdates: true }
const withAlerts = extra => ({ notifications: { channels: [{ id: 'a', type: 'webhook', name: 'a', url: inbox.base + '/all', enabled: true, alerts: everything }] }, ...extra })

const gotify = (marker = '3.1.1') => {
  container(101, { update: bootstrap('gotify'), marker: 'gotify', value: marker, writes: '3.2.0' })
  github({
    scripts: { gotify: helperScript('Gotify', 'gotify/server') },
    releases: { 'gotify/server': [release('v3.2.0'), release('v3.1.1')] },
  })
}
const site = extra => hive.writeSite(proxmox.port, { monitoredLXC: [101], ...extra })

describe('detecting a helper update', () => {
  it('finds a newer release although the tag has a v and the marker has none', async () => {
    gotify()
    site()
    const found = ct(await hive.check())
    assert.equal(found.appUpdates.length, 1)
    assert.deepEqual([found.appUpdates[0].name, found.appUpdates[0].status, found.appUpdates[0].newVersion], ['gotify', 'pending', 'v3.2.0'])
  })

  it('says nothing is pending when the marker is the newest release', async () => {
    gotify('3.2.0')
    site()
    const found = ct(await hive.check())
    assert.deepEqual(found.appUpdates, [])
    assert.equal(found.appStatuses[0].status, 'current')
  })

  it('stays inside a release line such as v5. and skips pre-releases', async () => {
    container(101, { update: bootstrap('jumpserver'), marker: 'jumpserver', value: '5.3.1' })
    github({
      scripts: { jumpserver: helperScript('JumpServer', 'jumpserver/jumpserver', { prefix: 'v5.', mode: 'tarball' }) },
      releases: { 'jumpserver/jumpserver': [release('v6.0.0'), release('v5.5.0-rc.1', { prerelease: true }), release('v5.4.0'), release('v5.3.1')] },
    })
    site()
    const found = ct(await hive.check())
    assert.deepEqual([found.appUpdates[0]?.status, found.appUpdates[0]?.newVersion], ['pending', 'v5.4.0'])
  })

  it('shows a plain Debian container as managed by its package list, not unknown', async () => {
    container(101, { update: bootstrap('debian'), marker: 'none' })
    github({ scripts: { debian: 'function update_script() {\n  $STD apt -y upgrade\n}' } })
    site()
    const found = ct(await hive.check())
    assert.deepEqual(found.appUpdates, [])
    assert.equal(found.appStatuses[0].status, 'managed')
  })

  it('shows a container made with the old tteck script as unknown, with the reason', async () => {
    container(101, { update: tteck('qbittorrent'), marker: 'none' })
    site()
    const found = ct(await hive.check())
    assert.deepEqual(found.appUpdates, [])
    assert.equal(found.appStatuses[0].status, 'unknown')
    assert.match(found.appStatuses[0].reason, /tteck/)
  })
})

describe('alerts', () => {
  it('does not send "check failed" for a helper whose version is unknown', async () => {
    container(101, { update: bootstrap('missing'), marker: 'missing', value: '1.0.0' })
    site(withAlerts())
    const found = ct(await hive.check())
    await inbox.settle()
    assert.equal(found.appStatuses[0].status, 'unknown')
    assert.ok(!inbox.types('/all').includes('check_failed'), inbox.types('/all').join())
  })

  it('still sends "check failed" when a container really cannot be checked', async () => {
    gotify()
    proxmox.state.fail = { ctApt: 101 }
    site(withAlerts())
    await hive.check()
    await inbox.settle()
    assert.ok(inbox.types('/all').includes('check_failed'))
  })
})

describe('updating a helper app', () => {
  it('runs the helper unattended and accepts a marker without the v', async () => {
    gotify()
    site()
    await hive.check()
    proxmox.commands.length = 0
    const done = await hive.update({ target: 'lxc', vmid: 101, packages: ['gotify'] })
    assert.equal(done.success, true)
    assert.equal(applied().length, 1)
    assert.match(applied()[0], /env PHS_SILENT=1 \/usr\/bin\/update <\/dev\/null$/)
    assert.equal(aptRun().length, 0, 'ticking only the app must not run apt')
    assert.equal(hive.site().lastCheck.lxc.find(c => c.vmid === 101).appUpdates.length, 0)
  })

  it('leaves the app alone when only an apt package is ticked', async () => {
    gotify()
    proxmox.state.ctPackages = ['curl']
    site()
    await hive.check()
    proxmox.commands.length = 0
    const done = await hive.update({ target: 'lxc', vmid: 101, packages: ['curl'] })
    assert.equal(done.success, true)
    assert.equal(applied().length, 0)
    assert.equal(aptRun().length, 1)
  })

  it('reports a failure when the marker never reaches the new version', async () => {
    gotify()
    proxmox.state.helper[101].writes = null
    site()
    await hive.check()
    const done = await hive.update({ target: 'lxc', vmid: 101, packages: ['gotify'] })
    assert.equal(done.success, false)
    assert.equal(applied().length, 1)
  })

  it('reports a failure when the helper exits with an error', async () => {
    gotify()
    proxmox.state.helper[101].failApply = true
    site()
    await hive.check()
    const done = await hive.update({ target: 'lxc', vmid: 101, packages: ['gotify'] })
    assert.equal(done.success, false)
  })

  it('updates helper apps in an auto-update group like everything else', async () => {
    gotify()
    proxmox.state.ctPackages = ['curl']
    site()
    const { message } = await hive.listen('update_done')
    await hive.api('POST', '/api/sites/site-t/group-update', { body: { group: { name: 'Nightly', targets: [101] } } })
    const done = await message
    assert.equal(done.success, true)
    assert.equal(applied().length, 1)
    assert.equal(proxmox.state.helper[101].value, '3.2.0')
  })
})

describe('Overseerr and Jellyseerr', () => {
  const seed = () => site({
    lastCheck: {
      timestamp: 'x', node: { updates: 0, packages: [] }, vms: [],
      lxc: [{ vmid: 101, name: 'ct101', running: true, updates: 1, packages: [], appUpdates: [{ name: 'overseerr', currentVersion: '1.34.0', newVersion: 'available', source: 'app-api', appType: 'overseerr' }] }],
    },
  })
  const overseerr = value => {
    container(101, { update: bootstrap('overseerr'), marker: 'overseerr', value, writes: '1.35.0' })
    github({
      scripts: { overseerr: helperScript('Overseerr', 'sct/overseerr', { mode: 'tarball' }) },
      releases: { 'sct/overseerr': [release('v1.35.0'), release('v1.34.0')] },
    })
  }

  it('runs the helper instead of only restarting the service', async () => {
    overseerr('1.34.0')
    seed()
    const done = await hive.update({ target: 'lxc', vmid: 101, packages: ['overseerr'] })
    assert.equal(done.success, true)
    assert.equal(applied().length, 1)
    assert.ok(!proxmox.commands.some(c => /systemctl restart overseerr/.test(c)))
  })

  it('says it cannot update, rather than succeed, when the helper finds nothing', async () => {
    overseerr('1.35.0')
    seed()
    const done = await hive.update({ target: 'lxc', vmid: 101, packages: ['overseerr'] })
    assert.equal(done.success, false)
    assert.equal(applied().length, 0)
    assert.ok(!proxmox.commands.some(c => /systemctl restart overseerr/.test(c)))
  })
})
