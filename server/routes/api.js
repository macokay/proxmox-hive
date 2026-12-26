import { Router } from 'express'
import { getReleaseNotes, validNotesRequest } from '../services/releaseNotes.js'
import { loadWhatsNew } from '../services/whatsNew.js'
import net from 'net'
import os from 'os'
import { createSSHConnection, toVmid, toVmidList, validVmids, toPackageNames } from '../services/ssh.js'
import {
  isConfigured, getAllSites, getSite, saveSite, deleteSite,
  resetAll, safeSiteForClient, newSiteId, getAppSettings, saveAppSettings
} from '../services/config.js'
import { initScheduler, initSiteScheduler, runCheck, runTargetUpdate, runGroupUpdate, runRestore, snapshotSupport, isBusy, getPctList, parseLXCList, parseQMList, detectVmPlatform, detectInitialVmPlatforms, suggestVmUpdateUrl } from '../services/scheduler.js'
import { testChannel } from '../services/notifications.js'
import { platformDescriptors, platformById, validatePlatformSettings, configuredPlatform } from '../services/vmPlatforms/index.js'
import { getHistory, getEntry } from '../services/history.js'
import { isKeepDays, MAX_KEEP_DAYS, hasSnapshot, listSnapshots } from '../services/snapshots.js'
import { offboardScript } from '../services/offboard.js'
import { isLanguage } from '../services/i18n.js'
import { broadcast } from '../broadcast.js'
import { getCurrentVersion, resolveUpdate, applySelfUpdate, checkDockerSocket } from '../services/selfUpdate.js'

const router = Router()

router.post('/release-notes', async (req, res) => {
  if (!validNotesRequest(req.body)) return res.status(400).json({ error: 'Invalid release notes request.' })
  try {
    const notes = await getReleaseNotes(req.body)
    if (getAppSettings().checkBreakingChanges === true) return res.json(notes)
    res.json({ ...notes, releases: notes.releases.map(({ breaking, ...release }) => release) })
  }
  catch (error) { res.status(502).json({ error: error.message || 'Could not load release notes.' }) }
})

router.get('/whats-new', async (req, res) => {
  if (getAppSettings().showWhatsNew === false) return res.json({ show: false })
  try { res.json(await loadWhatsNew(getCurrentVersion(), typeof req.query.since === 'string' ? req.query.since : '')) }
  catch (error) { res.status(502).json({ error: error.message || 'Could not load what is new.' }) }
})

// ─── Version ──────────────────────────────────────────────────────────────────

router.get('/version', (req, res) => {
  res.json({ version: getCurrentVersion() })
})

// ─── Diagnostics ──────────────────────────────────────────────────────────────

router.get('/diagnostics', (req, res) => {
  res.json({ dockerSocket: checkDockerSocket() })
})

// ─── App settings ─────────────────────────────────────────────────────────────

router.get('/app-settings', (req, res) => {
  res.json(getAppSettings())
})

router.patch('/app-settings', (req, res) => {
  if (req.body?.language !== undefined && !isLanguage(req.body.language)) return res.status(400).json({ error: 'Unknown language' })
  saveAppSettings(req.body)
  _updateCache = null
  res.json(getAppSettings())
})

// ─── App self-update ──────────────────────────────────────────────────────────

let _updateCache = null
let _updateCacheAt = 0

router.get('/app-update', async (req, res) => {
  const current = getCurrentVersion()
  if (current === 'dev') return res.json({ current, latest: null, updateAvailable: false })

  const now = Date.now()
  const force = req.query.force === '1'
  if (!force && _updateCache && now - _updateCacheAt < 10 * 60 * 1000) return res.json(_updateCache)

  const { betaUpdates } = getAppSettings()
  try {
    const result = await resolveUpdate(betaUpdates)
    _updateCache = result
    _updateCacheAt = now
    res.json(result)
  } catch (e) {
    res.json({ current, latest: null, updateAvailable: false, error: e.message })
  }
})

router.post('/app-update/apply', (req, res) => {
  const useBeta = req.body?.beta === true
  const knownVersion = req.body?.latest || null
  res.json({ started: true })
  ;(async () => {
    try {
      await applySelfUpdate(data => broadcast({ type: 'app_update_log', data }), useBeta, knownVersion)
      broadcast({ type: 'app_update_done', success: true })
    } catch (e) {
      broadcast({ type: 'app_update_log', data: `\nError: ${e.message}\n` })
      broadcast({ type: 'app_update_done', success: false })
    }
  })()
})

// ─── Update history ───────────────────────────────────────────────────────────

router.get('/history', (req, res) => {
  const days = Number(req.query.days ?? 7)
  if (!Number.isInteger(days) || days < 1 || days > 30) {
    return res.status(400).json({ error: 'days must be an integer from 1 to 30' })
  }
  const siteId = typeof req.query.siteId === 'string' && req.query.siteId ? req.query.siteId : null
  // An entry can be rolled back while Hive still has the snapshot it took
  const kept = new Set(listSnapshots().map(s => `${s.siteId}:${s.vmid}:${s.name}`))
  const entries = getHistory({ days, siteId }).map(e => ({
    ...e,
    restorable: !!e.snapshot && e.status !== 'running' && kept.has(`${e.siteId}:${e.vmid}:${e.snapshot}`),
  }))
  res.json({ entries })
})

// ─── Config status ────────────────────────────────────────────────────────────

router.get('/config/status', (req, res) => {
  res.json({ configured: isConfigured() })
})

router.get('/vm-platforms', (req, res) => res.json({ platforms: platformDescriptors() }))

// ─── Sites ────────────────────────────────────────────────────────────────────

router.get('/sites', (req, res) => {
  res.json({ sites: getAllSites().map(safeSiteForClient) })
})

router.get('/sites/:id', (req, res) => {
  const site = getSite(req.params.id)
  if (!site) return res.status(404).json({ error: 'Site not found' })
  res.json(safeSiteForClient(site))
})

router.patch('/sites/:id', async (req, res) => {
  try {
    const existing = getSite(req.params.id)
    if (!existing) return res.status(404).json({ error: 'Site not found' })

    const incoming = req.body
    try {
      if (incoming.monitoredLXC !== undefined) incoming.monitoredLXC = toVmidList(incoming.monitoredLXC)
      if (incoming.monitoredVMs !== undefined) incoming.monitoredVMs = toVmidList(incoming.monitoredVMs)
      if (incoming.snapshotTargets !== undefined) incoming.snapshotTargets = toVmidList(incoming.snapshotTargets)
      if (incoming.vmPlatforms !== undefined) incoming.vmPlatforms = validatePlatformSettings(incoming.vmPlatforms)
    } catch (e) { return res.status(400).json({ error: e.message }) }
    if (incoming.snapshotKeepDays !== undefined && !isKeepDays(incoming.snapshotKeepDays)) {
      return res.status(400).json({ error: `Snapshots are kept for 1 to ${MAX_KEEP_DAYS} days` })
    }
    // Preserve sensitive fields if placeholder sent
    if (incoming.ssh?.privateKey === '[set]' || incoming.ssh?.privateKey === '') incoming.ssh.privateKey = existing.ssh?.privateKey
    if (incoming.ssh?.password === '[set]' || incoming.ssh?.password === '') incoming.ssh.password = existing.ssh?.password

    // knownLXC is what the node listed last time. It is the server's own
    // bookkeeping, so the copy in the request is only read, never stored.
    const seenByClient = Array.isArray(incoming.knownLXC) ? new Set(incoming.knownLXC) : null
    delete incoming.knownLXC
    if (incoming.autoMonitorLXC !== undefined) incoming.autoMonitorLXC = incoming.autoMonitorLXC === true
    let knownLXC = existing.knownLXC
    const newHost = incoming.ssh?.host !== undefined && incoming.ssh.host !== existing.ssh?.host
    if (!(incoming.autoMonitorLXC ?? existing.autoMonitorLXC)) {
      knownLXC = undefined
    } else if (!existing.autoMonitorLXC || newHost) {
      // Just switched on (or another host): what is there now is not new. If the
      // node cannot be reached, the next check records it instead.
      const list = await getPctList({ ssh: incoming.ssh || existing.ssh }).catch(() => null)
      knownLXC = list?.ok ? Object.keys(parseLXCList(list.output)).map(Number) : undefined
    } else if (incoming.monitoredLXC && seenByClient) {
      // Keep what a check added after the settings page was loaded
      const added = validVmids(existing.monitoredLXC).filter(v => knownLXC?.includes(v) && !seenByClient.has(v))
      incoming.monitoredLXC = [...new Set([...incoming.monitoredLXC, ...added])]
    }

    // Sync lastCheck.lxc with new monitoredLXC
    let lastCheck = existing.lastCheck
    if (lastCheck && incoming.monitoredLXC) {
      const monitoredSet = new Set(incoming.monitoredLXC)
      const existingVmids = new Set((lastCheck.lxc || []).map(l => l.vmid))
      const newVmids = incoming.monitoredLXC.filter(v => !existingVmids.has(v))
      if (newVmids.length > 0) {
        let lxcMap = {}
        try {
          const raw = await siteExecSimple(incoming.ssh || existing.ssh, 'pct list').catch(() =>
            siteExecSimple(incoming.ssh || existing.ssh, 'sudo pct list')
          )
          lxcMap = parseLXCList(raw)
        } catch { }
        for (const vmid of newVmids) {
          const info = lxcMap[vmid] || { name: `CT-${vmid}`, status: 'unknown' }
          lastCheck.lxc.push({ vmid, name: info.name, updates: 0, packages: [], appUpdates: [], running: info.status === 'running', pending: true })
        }
      }
      lastCheck.lxc = lastCheck.lxc.filter(l => monitoredSet.has(l.vmid))
    }

    // Sync lastCheck.vms with new monitoredVMs
    if (lastCheck && incoming.monitoredVMs !== undefined) {
      const monitoredSet = new Set(incoming.monitoredVMs || [])
      const existingVmids = new Set((lastCheck.vms || []).map(v => v.vmid))
      const newVmids = (incoming.monitoredVMs || []).filter(v => !existingVmids.has(v))
      if (newVmids.length > 0) {
        let vmMap = {}
        try {
          const isRoot = !existing.ssh.username || existing.ssh.username === 'root'
          const prefix = isRoot ? '' : 'sudo '
          const raw = await siteExecSimple(existing.ssh, `${prefix}qm list`).catch(() =>
            siteExecSimple(existing.ssh, 'sudo qm list')
          )
          vmMap = parseQMList(raw)
        } catch { }
        if (!lastCheck.vms) lastCheck.vms = []
        for (const vmid of newVmids) {
          const info = vmMap[vmid] || { name: `VM-${vmid}`, status: 'unknown' }
          lastCheck.vms.push({ vmid, name: info.name, updates: 0, packages: [], running: info.status === 'running', pending: true })
        }
      }
      lastCheck.vms = (lastCheck.vms || []).filter(v => monitoredSet.has(v.vmid))
    }

    // Reconcile lastCheck.vms for VMs whose platform setting changed
    if (lastCheck && incoming.vmPlatforms !== undefined) {
      const oldPlatforms = existing.vmPlatforms || {}
      const newPlatforms = incoming.vmPlatforms
      for (const key of new Set([...Object.keys(oldPlatforms), ...Object.keys(newPlatforms)])) {
        const previous = oldPlatforms[key]
        const next = newPlatforms[key]
        const oldType = previous?.type || null
        const newType = next?.type || null
        const vm = (lastCheck.vms || []).find(v => v.vmid === Number(key))
        if (!vm) continue
        if (oldType !== newType) {
          const platform = newType ? platformById(newType) : null
          if (platform) {
            vm.platformUpdate = {
              type: platform.id, label: platform.label, status: 'unknown',
              updateUrl: next.updateUrl || ''
            }
          } else {
            delete vm.platformUpdate
          }
          vm.updates = 0
          vm.packages = []
          vm.pending = true
          delete vm.error
        } else if (oldType && (previous?.updateUrl || '') !== (next?.updateUrl || '') && vm.platformUpdate) {
          vm.platformUpdate.updateUrl = next?.updateUrl || ''
        }
      }
    }

    const updated = { ...existing, ...incoming, knownLXC, lastCheck }
    saveSite(updated)
    initSiteScheduler(updated)
    if (lastCheck) broadcast({ type: 'status_update', siteId: updated.id, lastCheck })
    res.json({ ok: true, site: safeSiteForClient(updated) })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

router.delete('/sites/:id', (req, res) => {
  deleteSite(req.params.id)
  initScheduler()
  broadcast({ type: 'site_deleted', siteId: req.params.id })
  res.json({ ok: true })
})

// ─── Setup ────────────────────────────────────────────────────────────────────

// ─── Autodiscover ─────────────────────────────────────────────────────────────

router.get('/setup/discover', async (req, res) => {
  // Probe a single host:port with TCP connect, resolve true/false
  function probe(host, port, timeout = 800) {
    return new Promise(resolve => {
      const s = net.createConnection({ host, port, timeout })
      s.once('connect', () => { s.destroy(); resolve(true) })
      s.once('error', () => resolve(false))
      s.once('timeout', () => { s.destroy(); resolve(false) })
    })
  }

  // Collect unique /24 subnets from local interfaces
  const subnets = new Set()
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const iface of ifaces) {
      if (iface.family === 'IPv4' && !iface.internal) {
        const parts = iface.address.split('.')
        subnets.add(`${parts[0]}.${parts[1]}.${parts[2]}`)
      }
    }
  }

  if (subnets.size === 0) return res.json({ hosts: [] })

  const targets = []
  for (const subnet of subnets) {
    for (let i = 1; i <= 254; i++) targets.push(`${subnet}.${i}`)
  }

  // Scan in batches of 40 concurrent probes
  const BATCH = 40
  const found = []
  for (let i = 0; i < targets.length; i += BATCH) {
    const batch = targets.slice(i, i + BATCH)
    const results = await Promise.all(batch.map(async ip => ({ ip, ok: await probe(ip, 8006) })))
    results.filter(r => r.ok).forEach(r => found.push(r.ip))
  }

  res.json({ hosts: found })
})

router.post('/setup/test-ssh', async (req, res) => {
  try {
    const conn = await createSSHConnection(req.body)
    await new Promise((resolve, reject) => {
      conn.exec('echo ok', (err, stream) => {
        if (err) { conn.end(); return reject(err) }
        let out = ''
        stream.on('data', d => { out += d })
        stream.on('close', () => { conn.end(); out.trim() === 'ok' ? resolve() : reject(new Error('Unexpected response')) })
      })
    })
    res.json({ ok: true })
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message })
  }
})

router.post('/setup/list-lxc', async (req, res) => {
  try {
    const conn = await createSSHConnection(req.body)
    const tryCmd = (cmd) => new Promise((resolve) => {
      let out = '', err = ''
      conn.exec(cmd, (e, stream) => {
        if (e) return resolve({ out: '', err: e.message, code: 1 })
        stream.on('data', d => { out += d })
        stream.stderr.on('data', d => { err += d })
        stream.on('close', (code) => resolve({ out, err, code }))
      })
    })

    // Try without sudo first (works as root), then with sudo
    let result = await tryCmd('pct list')
    if (result.code !== 0 || !result.out.trim()) {
      result = await tryCmd('sudo pct list')
    }
    conn.end()

    if (result.code !== 0 && !result.out.trim()) {
      return res.status(400).json({ error: `pct list failed: ${result.err.trim() || 'no output'}` })
    }

    const lxcMap = parseLXCList(result.out)
    res.json({ lxc: Object.entries(lxcMap).map(([vmid, info]) => ({ vmid: Number(vmid), ...info })) })
  } catch (e) {
    res.status(400).json({ error: e.message })
  }
})

router.post('/setup/list-vms', async (req, res) => {
  try {
    const conn = await createSSHConnection(req.body)
    const tryCmd = (cmd) => new Promise((resolve) => {
      let out = '', err = ''
      conn.exec(cmd, (e, stream) => {
        if (e) return resolve({ out: '', err: e.message, code: 1 })
        stream.on('data', d => { out += d })
        stream.stderr.on('data', d => { err += d })
        stream.on('close', (code) => resolve({ out, err, code }))
      })
    })

    let result = await tryCmd('qm list')
    if (result.code !== 0 || !result.out.trim()) {
      result = await tryCmd('sudo qm list')
    }
    conn.end()

    if (result.code !== 0 && !result.out.trim()) {
      return res.status(400).json({ error: `qm list failed: ${result.err.trim() || 'no output'}` })
    }

    const vmMap = parseQMList(result.out)
    res.json({ vms: Object.entries(vmMap).map(([vmid, info]) => ({ vmid: Number(vmid), ...info })) })
  } catch (e) {
    res.status(400).json({ error: e.message })
  }
})

router.post('/setup/save', async (req, res) => {
  try {
    const { name, ssh, notifications, schedule, autoUpdate } = req.body
    let monitoredLXC, monitoredVMs
    try {
      monitoredLXC = toVmidList(req.body.monitoredLXC)
      monitoredVMs = toVmidList(req.body.monitoredVMs)
    } catch (e) { return res.status(400).json({ error: e.message }) }
    const site = {
      id: newSiteId(),
      name: name || 'Home Lab',
      ssh,
      notifications: notifications || { channels: [] },
      schedule: schedule || { times: ['08:00', '20:00'] },
      monitoredLXC,
      monitoredVMs,
      autoUpdate: autoUpdate || { groups: [] },
      lastCheck: null
    }
    if (req.body.detectVmPlatforms === true) {
      try {
        site.vmPlatforms = await detectInitialVmPlatforms(site)
        site.monitoredVMs = Object.keys(site.vmPlatforms).map(Number)
      } catch { /* Setup remains usable if the node cannot be queried. */ }
    }
    saveSite(site)
    initSiteScheduler(site)
    res.json({ ok: true, siteId: site.id })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// ─── LXC list (live, for settings) ────────────────────────────────────────────

router.get('/sites/:id/lxc', async (req, res) => {
  try {
    const site = getSite(req.params.id)
    if (!site) return res.status(404).json({ error: 'Site not found' })

    let raw = ''
    let lastErr = ''

    for (const cmd of ['pct list', 'sudo pct list']) {
      try {
        raw = await siteExecSimple(site.ssh, cmd)
        if (raw.trim()) break
      } catch (e) {
        lastErr = e.message
      }
    }

    if (!raw.trim()) {
      return res.status(500).json({ error: lastErr || 'pct list returned no output. Is pct in PATH?' })
    }

    const lxc = Object.entries(parseLXCList(raw)).map(([vmid, info]) => ({ vmid: Number(vmid), ...info }))
    res.json({ lxc })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// ─── VM list (live, for settings) ──────────────────────────────────────────────

router.post('/sites/:id/vms/:vmid/detect-platform', async (req, res) => {
  const site = getSite(req.params.id)
  if (!site) return res.status(404).json({ error: 'Site not found' })
  try {
    const vmid = toVmid(req.params.vmid)
    const type = await detectVmPlatform(site, vmid)
    const updateUrl = type ? await suggestVmUpdateUrl(site, vmid, type) : ''
    res.json({ type, updateUrl })
  } catch (e) {
    res.status(502).json({ error: e.message || 'Platform detection failed.' })
  }
})

router.get('/sites/:id/vms', async (req, res) => {
  try {
    const site = getSite(req.params.id)
    if (!site) return res.status(404).json({ error: 'Site not found' })

    const isRoot = !site.ssh.username || site.ssh.username === 'root'
    const prefix = isRoot ? '' : 'sudo '
    let raw = ''
    let lastErr = ''

    for (const cmd of [`${prefix}qm list`, 'sudo qm list']) {
      try {
        raw = await siteExecSimple(site.ssh, cmd)
        if (raw.trim()) break
      } catch (e) {
        lastErr = e.message
      }
    }

    if (!raw.trim()) {
      return res.status(500).json({ error: lastErr || 'qm list returned no output' })
    }

    const vms = Object.entries(parseQMList(raw)).map(([vmid, info]) => ({ vmid: Number(vmid), ...info }))
    res.json({ vms })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// ─── Actions ──────────────────────────────────────────────────────────────────

router.post('/sites/:id/check', (req, res) => {
  res.json({ ok: true })
  runCheck(req.params.id).catch(e => console.error('Check error:', e.message))
})

router.post('/sites/:id/update', async (req, res) => {
  const { target } = req.body
  if (!['node', 'lxc', 'vm'].includes(target)) return res.status(400).json({ error: 'Invalid target' })
  let vmid, packages
  try {
    if (target !== 'node') vmid = toVmid(req.body.vmid)
    packages = toPackageNames(req.body.packages)
  } catch (e) { return res.status(400).json({ error: e.message }) }
  const site = getSite(req.params.id)
  if (!site) return res.status(404).json({ error: 'Site not found' })
  if (target === 'vm' && (configuredPlatform(site, vmid) ||
      site.lastCheck?.vms?.some(v => v.vmid === vmid && v.platformUpdate))) {
    return res.status(409).json({ error: 'This VM is managed through its platform update page.' })
  }
  if (isBusy(site.id, target, vmid)) return res.status(409).json({ error: 'Another job is running on it' })

  let targetLabel = target === 'node' ? 'Proxmox Node' : `${target.toUpperCase()}-${vmid}`
  let appUpdates = []

  if (vmid && target === 'lxc' && site.lastCheck?.lxc) {
    const found = site.lastCheck.lxc.find(l => l.vmid === vmid)
    if (found) { targetLabel = `${found.name} (CT ${vmid})`; appUpdates = found.appUpdates || [] }
  }
  if (vmid && target === 'vm' && site.lastCheck?.vms) {
    const found = site.lastCheck.vms.find(v => v.vmid === vmid)
    if (found) { targetLabel = `${found.name} (VM ${vmid})` }
  }

  res.json({ ok: true })

  runTargetUpdate(req.params.id, target, vmid, targetLabel, appUpdates, packages || null)
    .catch(e => console.error('Update error:', e.message))
})

// ─── Snapshots ────────────────────────────────────────────────────────────────

// guests=lxc:101,vm:112 → { support: { 101: true, 112: false } }
router.get('/sites/:id/snapshot-support', async (req, res) => {
  const site = getSite(req.params.id)
  if (!site) return res.status(404).json({ error: 'Site not found' })
  let guests
  try {
    guests = String(req.query.guests || '').split(',').filter(Boolean).map(part => {
      const [kind, id] = part.split(':')
      if (kind !== 'lxc' && kind !== 'vm') throw new Error('Invalid guest')
      return { kind, vmid: toVmid(id) }
    })
  } catch (e) { return res.status(400).json({ error: e.message }) }
  try {
    res.json({ support: await snapshotSupport(site, guests) })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

router.post('/sites/:id/restore', (req, res) => {
  const site = getSite(req.params.id)
  if (!site) return res.status(404).json({ error: 'Site not found' })
  // Only a snapshot Hive took for this very history entry can be restored
  const entry = typeof req.body?.historyId === 'string' ? getEntry(req.body.historyId) : null
  if (!entry || entry.siteId !== site.id || !['lxc', 'vm'].includes(entry.target) || !entry.snapshot
    || !hasSnapshot(site.id, entry.vmid, entry.snapshot)) {
    return res.status(404).json({ error: 'There is no snapshot for this update' })
  }
  if (isBusy(site.id, entry.target, entry.vmid)) return res.status(409).json({ error: 'Another job is running on it' })

  res.json({ ok: true })
  runRestore(site.id, entry).catch(e => console.error('Restore error:', e.message))
})

router.post('/sites/:id/fix-sudo', async (req, res) => {
  const site = getSite(req.params.id)
  if (!site) return res.status(404).json({ error: 'Site not found' })

  const username = site.ssh?.username || 'root'
  const isRoot = !username || username === 'root'
  const safeUser = username.replace(/[^a-zA-Z0-9_-]/g, '')
  const p = isRoot ? '' : 'sudo '
  const script = [
    `printf 'Defaults:${safeUser} !requiretty\\n${safeUser} ALL=(ALL) NOPASSWD: ALL\\n' | ${p}tee /etc/sudoers.d/${safeUser}`,
    `${p}chmod 440 /etc/sudoers.d/${safeUser}`,
    `echo __fix_sudo_ok__`,
  ].join(' && ')
  const manual = `printf 'Defaults:${safeUser} !requiretty\\n${safeUser} ALL=(ALL) NOPASSWD: ALL\\n' > /etc/sudoers.d/${safeUser} && chmod 440 /etc/sudoers.d/${safeUser}`

  try {
    const out = await siteExecSimple(site.ssh, script)
    if (out.includes('__fix_sudo_ok__')) {
      res.json({ ok: true })
    } else {
      res.json({ ok: false, error: 'No confirmation received', manual })
    }
  } catch (e) {
    res.json({ ok: false, error: e.message, manual })
  }
})

router.post('/sites/:id/group-update', (req, res) => {
  const { group } = req.body
  if (!group) return res.status(400).json({ error: 'Missing group' })
  res.json({ ok: true })
  runGroupUpdate(req.params.id, group).catch(e => console.error('Group update error:', e.message))
})

// ─── Notifications ────────────────────────────────────────────────────────────

router.post('/test-notification', async (req, res) => {
  try {
    await testChannel(req.body)
    res.json({ ok: true })
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message })
  }
})

// ─── Offboard ─────────────────────────────────────────────────────────────────

router.post('/sites/:id/offboard', async (req, res) => {
  const site = getSite(req.params.id)
  if (!site) return res.status(404).json({ error: 'Site not found' })

  const username = site.ssh?.username || 'root'
  const isRoot = username === 'root'
  const hasKey = !!site.ssh?.privateKey && site.ssh.privateKey !== '[set]'
    ? true
    : !!(site.ssh?.privateKey) // '[set]' means key was configured

  // Undo everything done during setup:
  // 1. Remove user + home dir (includes ~/.ssh/authorized_keys) — non-root only
  // 2. Remove /etc/sudoers.d/<username>
  // 3. Remove the generated key pair /root/.ssh/pvehive{,.pub}
  // 4. For root: remove the specific public key from /root/.ssh/authorized_keys
  //    (done before removing key files so we can read the pub key)
  // NOTE: sudo itself is intentionally left installed.

  let script
  try {
    script = offboardScript(username)
  } catch (e) {
    return res.json({ ok: false, fallback: true, error: e.message, username, isRoot, hasKey })
  }

  try {
    const out = await siteExecSimple(site.ssh, script)
    if (out.includes('__offboard_ok__')) {
      res.json({ ok: true, isRoot, hasKey })
    } else {
      res.json({ ok: false, fallback: true, error: 'Commands ran but no confirmation received', username, isRoot, hasKey })
    }
  } catch (e) {
    res.json({ ok: false, fallback: true, error: e.message, username, isRoot, hasKey })
  }
})

// ─── Reset ────────────────────────────────────────────────────────────────────

router.post('/reset', (req, res) => {
  try {
    resetAll()
    broadcast({ type: 'reset' })
    res.json({ ok: true })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function siteExecSimple(sshConfig, cmd, execTimeout = 60000) {
  const conn = await createSSHConnection(sshConfig)
  return new Promise((resolve, reject) => {
    let out = '', err = ''
    const t = setTimeout(() => {
      conn.end()
      reject(new Error(`Command timed out after ${execTimeout / 1000}s`))
    }, execTimeout)
    conn.exec(cmd, (e, stream) => {
      if (e) { clearTimeout(t); conn.end(); return reject(e) }
      stream.on('data', d => { out += d })
      stream.stderr.on('data', d => { err += d })
      stream.on('close', code => {
        clearTimeout(t)
        conn.end()
        if (code !== 0 && !out.trim()) reject(new Error(err.trim() || `exit ${code}`))
        else resolve(out)
      })
    })
  })
}

export default router
