import cron from 'node-cron'
import { configuredPlatform, detectPlatform, checkPlatform, platformById } from './vmPlatforms/index.js'
import { suggestUpdateUrl } from './vmPlatforms/suggestUrl.js'
import { createSSHConnection, toVmid, validVmids, validPackageNames } from './ssh.js'
import { detectAppUpdates, detectCustomUpdates } from './appUpdates.js'
import { notify } from './notifications.js'
import { annotateBreakingChanges } from './breakingChanges.js'
import { getAllSites, getSite, saveSite, getAppSettings } from './config.js'
import { broadcast, getActiveJobs } from '../broadcast.js'
import { getCurrentVersion, resolveUpdate, applySelfUpdate, getDockerHostname } from './selfUpdate.js'
import { startEntry, finishEntry, updateEntry, parseInstalled } from './history.js'
import {
  snapshotName, keepDays, guestCommands, supportCommand, parseSupport,
  listSnapshots, addSnapshot, removeSnapshot,
} from './snapshots.js'

// Map of siteId -> array of cron tasks
const siteTasks = new Map()

export function initScheduler() {
  // Destroy all existing tasks
  for (const tasks of siteTasks.values()) tasks.forEach(t => t.destroy())
  siteTasks.clear()

  const sites = getAllSites()
  for (const site of sites) {
    initSiteScheduler(site)
  }
  console.log(`Scheduler initialized for ${sites.length} site(s)`)
}

export function initSiteScheduler(site) {
  // Clear existing tasks for this site
  if (siteTasks.has(site.id)) {
    siteTasks.get(site.id).forEach(t => t.destroy())
  }
  const tasks = []

  const checkTimes = site.schedule?.times || ['08:00', '20:00']
  const timezone = site.schedule?.timezone || undefined
  checkTimes.forEach(time => {
    const [hour, minute] = time.split(':').map(Number)
    tasks.push(cron.schedule(`${minute} ${hour} * * *`, () => {
      console.log(`[${site.name}] Scheduled check at ${time}`)
      runCheck(site.id)
    }, { timezone }))
  })

  const groups = site.autoUpdate?.groups || []
  groups.filter(g => g.enabled && g.time).forEach(group => {
    const [hour, minute] = group.time.split(':').map(Number)
    tasks.push(cron.schedule(`${minute} ${hour} * * *`, () => {
      console.log(`[${site.name}] Auto-update group "${group.name}"`)
      runGroupUpdate(site.id, group)
    }, { timezone }))
  })

  siteTasks.set(site.id, tasks)
}

// ─── SSH helpers per site ──────────────────────────────────────────────────────

// Package commands carry their own timeout on the remote side, so a stalled apt
// is killed inside the container instead of surviving as an orphan when the SSH
// stream gives up. The stream timeout is the outer safety net and must stay
// above the remote ones so the remote timeout is always the one that fires.
const REMOTE_UPDATE_TIMEOUT = 180
const REMOTE_UPGRADE_TIMEOUT = 1800
const STREAM_TIMEOUT_MS = 35 * 60 * 1000

// busybox and coreutils both ship `timeout`, but not every minimal image does —
// fall back to running unguarded rather than failing the whole upgrade.
const TIMEOUT_VARS = `if command -v timeout >/dev/null 2>&1; then TU="timeout ${REMOTE_UPDATE_TIMEOUT}"; TG="timeout ${REMOTE_UPGRADE_TIMEOUT}"; else TU=""; TG=""; fi`

function updateRcReport(varName) {
  return [
    `[ $${varName} -eq 124 ] && echo "ERROR: apt-get update timed out after ${REMOTE_UPDATE_TIMEOUT}s - DNS or repositories unreachable from this target"`,
    `[ $${varName} -ne 0 ] && [ $${varName} -ne 124 ] && echo "WARNING: apt-get update failed (exit $${varName}) - continuing with cached package lists"`,
    `true`,
  ].join('; ')
}

async function siteExec(site, cmd, execTimeout = 60000) {
  const conn = await createSSHConnection(site.ssh)
  return new Promise((resolve, reject) => {
    let stdout = '', stderr = ''
    const t = setTimeout(() => {
      conn.end()
      reject(new Error(`Command timed out after ${execTimeout / 1000}s: ${cmd.slice(0, 80)}`))
    }, execTimeout)
    conn.exec(cmd, (err, stream) => {
      if (err) { clearTimeout(t); conn.end(); return reject(err) }
      stream.on('data', d => { stdout += d })
      stream.stderr.on('data', d => { stderr += d })
      stream.on('close', (code) => { clearTimeout(t); conn.end(); resolve({ stdout, stderr, code }) })
    })
  })
}

async function siteExecStream(site, cmd, onData, onDone, execTimeout = STREAM_TIMEOUT_MS) {
  const conn = await createSSHConnection(site.ssh)
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      conn.end()
      reject(new Error(`Stream command timed out after ${execTimeout / 1000}s`))
    }, execTimeout)
    conn.exec(cmd, (err, stream) => {
      if (err) { clearTimeout(t); conn.end(); return reject(err) }
      stream.on('data', d => onData(d.toString(), 'stdout'))
      stream.stderr.on('data', d => onData(d.toString(), 'stderr'))
      stream.on('close', (code) => { clearTimeout(t); conn.end(); onDone(code); resolve(code) })
    })
  })
}

// pct list works directly as root; with sudo for restricted user
// `ok` tells an empty node apart from a command that failed.
export async function getPctList(site) {
  const first = await siteExec(site, 'pct list')
  if (first.code === 0 && first.stdout.trim()) return { output: first.stdout, ok: true }
  const second = await siteExec(site, 'sudo pct list')
  if (second.code === 0) return { output: second.stdout, ok: true }
  return { output: second.stdout, ok: first.code === 0 }
}

// With "monitor new containers" on, a container the node did not list last time
// is added to the monitored list. knownLXC is that last listing, so a container
// you untick stays unticked. With no listing yet, this one is only recorded.
function adoptNewContainers(siteId, list) {
  const site = getSite(siteId)
  const monitored = validVmids(site?.monitoredLXC)
  if (!site?.autoMonitorLXC || !list.ok) return monitored
  const found = Object.keys(parseLXCList(list.output)).map(Number)
  const known = Array.isArray(site.knownLXC) ? new Set(site.knownLXC) : null
  const added = known ? found.filter(v => !known.has(v) && !monitored.includes(v)) : []
  if (added.length) console.log(`[${site.name}] Now monitoring new container(s): ${added.join(', ')}`)
  saveSite({ ...site, knownLXC: found, monitoredLXC: [...monitored, ...added] })
  return [...monitored, ...added]
}

// qm list for VMs
async function getQMList(site) {
  const isRoot = !site.ssh.username || site.ssh.username === 'root'
  const prefix = isRoot ? '' : 'sudo '
  const first = await siteExec(site, `${prefix}qm list`)
  if (first.code === 0 && first.stdout.trim()) return { output: first.stdout, ok: true }
  const second = await siteExec(site, 'sudo qm list')
  if (second.code === 0) return { output: second.stdout, ok: true }
  return { output: second.stdout, ok: first.code === 0 }
}

// ostype from qm config; null when it cannot be read
async function getVmOstype(site, vmid) {
  vmid = toVmid(vmid)
  const isRoot = !site.ssh.username || site.ssh.username === 'root'
  const { stdout, code } = await siteExec(site, `${isRoot ? '' : 'sudo '}qm config ${vmid}`)
  return code === 0 ? parseQmOstype(stdout) : null
}

// Detection is only called during setup or an explicit settings action.
export async function detectVmPlatform(site, vmid) {
  vmid = toVmid(vmid)
  return detectPlatform(cmd => qmGuestExecSimple(site, vmid, cmd, 30, 'sh'))
}

export async function suggestVmUpdateUrl(site, vmid, type) {
  vmid = toVmid(vmid)
  const platform = platformById(type)
  if (!platform) return ''
  try {
    const prefix = !site.ssh.username || site.ssh.username === 'root' ? '' : 'sudo '
    const { stdout, code } = await siteExec(site, `${prefix}qm guest cmd ${vmid} network-get-interfaces`, 15000)
    if (code !== 0) return ''
    const data = JSON.parse(stdout)
    return suggestUpdateUrl(data?.return || data, platform)
  } catch { return '' }
}

export async function detectInitialVmPlatforms(site) {
  const { output, ok } = await getQMList(site)
  if (!ok) throw new Error('Could not list VMs for platform detection.')
  const found = {}
  for (const [id, vm] of Object.entries(parseQMList(output))) {
    if (vm.status !== 'running') continue
    try {
      const type = await detectVmPlatform(site, id)
      if (type) found[id] = { type, updateUrl: await suggestVmUpdateUrl(site, id, type) }
    } catch { /* An unavailable guest remains a standard Linux VM. */ }
  }
  return found
}

// Execute a command inside a VM via QEMU guest agent.
async function qmGuestExecSimple(site, vmid, cmd, timeout = 60, shell = 'bash') {
  vmid = toVmid(vmid)
  const isRoot = !site.ssh.username || site.ssh.username === 'root'
  const prefix = isRoot ? '' : 'sudo '
  // Escape single quotes in cmd for embedding in shell string
  const escaped = cmd.replace(/'/g, `'\\''`)
  const fullCmd = `${prefix}qm guest exec ${vmid} --timeout ${timeout} -- ${shell} -c '${escaped}'`
  const { stdout, stderr, code } = await siteExec(site, fullCmd)
  if (code !== 0 && !stdout.trim()) {
    throw new Error(stderr.trim() || `qm guest exec exited with code ${code}`)
  }
  try {
    const json = JSON.parse(stdout.trim())
    return {
      stdout: json['out-data'] || '',
      stderr: json['err-data'] || '',
      exitcode: json['exitcode'] ?? null,
      exited: json['exited'] ?? 1
    }
  } catch {
    // Fallback if output is not JSON (older Proxmox)
    return { stdout, stderr, exitcode: code ?? 0, exited: 1 }
  }
}

function pctExecCmd(site, vmid, inner) {
  // If SSH user is root, no sudo needed
  const isRoot = !site.ssh.username || site.ssh.username === 'root'
  const prefix = isRoot ? '' : 'sudo '
  return `${prefix}pct exec ${vmid} -- ${inner}`
}

function aptUpdateCmd(site) {
  const isRoot = !site.ssh.username || site.ssh.username === 'root'
  const p = isRoot ? '' : 'sudo '
  return `DEBIAN_FRONTEND=noninteractive ${p}apt-get update -qq ${APT_TIMEOUT_OPTS} 2>/dev/null || true`
}

const DPKG_OPTS = `-o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold -o Dpkg::Options::=--force-overwrite`
const APT_TIMEOUT_OPTS = `-o Acquire::http::Timeout=15 -o Acquire::https::Timeout=15`

function aptUpgradeCmd(site) {
  const isRoot = !site.ssh.username || site.ssh.username === 'root'
  const p = isRoot ? '' : 'sudo '
  const script = [
    TIMEOUT_VARS,
    `echo "[1/4] Repairing interrupted installs..."`,
    `DEBIAN_FRONTEND=noninteractive ${p}$TG dpkg --configure -a 2>&1 || true`,
    `DEBIAN_FRONTEND=noninteractive ${p}$TG apt-get install -f -y ${DPKG_OPTS} 2>&1 || true`,
    `echo "[2/4] Updating package lists..."`,
    `DEBIAN_FRONTEND=noninteractive ${p}$TU apt-get update -q ${APT_TIMEOUT_OPTS} 2>&1; UR=$?`,
    updateRcReport('UR'),
    `echo "[3/4] Upgrading packages..."`,
    `DEBIAN_FRONTEND=noninteractive ${p}$TG apt-get dist-upgrade -y ${DPKG_OPTS} 2>&1; RC=$?`,
    `[ $RC -eq 124 ] && echo "ERROR: upgrade timed out after ${REMOTE_UPGRADE_TIMEOUT}s and was killed"`,
    `echo "[4/4] Removing unused packages..."`,
    `DEBIAN_FRONTEND=noninteractive ${p}$TG apt-get autoremove -y 2>&1 || true`,
    `exit $RC`,
  ].join('; ')
  return `sh -c '${script}'`
}

function lxcAptUpgradeCmd(site, vmid) {
  const isRoot = !site.ssh.username || site.ssh.username === 'root'
  const p = isRoot ? '' : 'sudo '
  const script = [
    TIMEOUT_VARS,
    `echo "[1/4] Repairing interrupted installs..."`,
    `DEBIAN_FRONTEND=noninteractive $TG dpkg --configure -a 2>&1 || true`,
    `DEBIAN_FRONTEND=noninteractive $TG apt-get install -f -y ${DPKG_OPTS} 2>&1 || true`,
    `echo "[2/4] Updating package lists..."`,
    `DEBIAN_FRONTEND=noninteractive $TU apt-get update -q ${APT_TIMEOUT_OPTS} 2>&1; UR=$?`,
    updateRcReport('UR'),
    `echo "[3/4] Upgrading packages..."`,
    `DEBIAN_FRONTEND=noninteractive $TG apt-get dist-upgrade -y ${DPKG_OPTS} 2>&1; RC=$?`,
    `[ $RC -eq 124 ] && echo "ERROR: upgrade timed out after ${REMOTE_UPGRADE_TIMEOUT}s and was killed"`,
    `echo "[4/4] Removing unused packages..."`,
    `DEBIAN_FRONTEND=noninteractive $TG apt-get autoremove -y 2>&1 || true`,
    `exit $RC`,
  ].join('; ')
  return `${p}pct exec ${vmid} -- sh -c '${script}'`
}

function lxcAptForceInstallCmd(site, vmid, packages) {
  const isRoot = !site.ssh.username || site.ssh.username === 'root'
  const p = isRoot ? '' : 'sudo '
  const pkgList = validPackageNames(packages).join(' ')
  const script = [
    TIMEOUT_VARS,
    `DEBIAN_FRONTEND=noninteractive $TG apt-get install -y ${DPKG_OPTS} ${pkgList} 2>&1; RC=$?`,
    `[ $RC -eq 124 ] && echo "ERROR: install timed out after ${REMOTE_UPGRADE_TIMEOUT}s and was killed"`,
    `exit $RC`,
  ].join('; ')
  return `${p}pct exec ${vmid} -- sh -c '${script}'`
}

function lxcAptSelectiveUpgradeCmd(site, vmid, packages) {
  const isRoot = !site.ssh.username || site.ssh.username === 'root'
  const p = isRoot ? '' : 'sudo '
  // Sanitize package names
  const pkgList = validPackageNames(packages).join(' ')
  const script = [
    TIMEOUT_VARS,
    `echo "[1/2] Updating package lists..."`,
    `DEBIAN_FRONTEND=noninteractive $TU apt-get update -q ${APT_TIMEOUT_OPTS} 2>&1; UR=$?`,
    updateRcReport('UR'),
    `echo "[2/2] Upgrading selected packages..."`,
    `DEBIAN_FRONTEND=noninteractive $TG apt-get install --only-upgrade -y ${DPKG_OPTS} ${pkgList} 2>&1; RC=$?`,
    `[ $RC -eq 124 ] && echo "ERROR: upgrade timed out after ${REMOTE_UPGRADE_TIMEOUT}s and was killed"`,
    `exit $RC`,
  ].join('; ')
  return `${p}pct exec ${vmid} -- sh -c '${script}'`
}

function nodeAptSelectiveUpgradeCmd(site, packages) {
  const isRoot = !site.ssh.username || site.ssh.username === 'root'
  const p = isRoot ? '' : 'sudo '
  const pkgList = validPackageNames(packages).join(' ')
  const script = [
    TIMEOUT_VARS,
    `echo "[1/2] Updating package lists..."`,
    `DEBIAN_FRONTEND=noninteractive ${p}$TU apt-get update -q ${APT_TIMEOUT_OPTS} 2>&1; UR=$?`,
    updateRcReport('UR'),
    `echo "[2/2] Upgrading selected packages..."`,
    `DEBIAN_FRONTEND=noninteractive ${p}$TG apt-get install --only-upgrade -y ${DPKG_OPTS} ${pkgList} 2>&1; RC=$?`,
    `[ $RC -eq 124 ] && echo "ERROR: upgrade timed out after ${REMOTE_UPGRADE_TIMEOUT}s and was killed"`,
    `exit $RC`,
  ].join('; ')
  return `sh -c '${script}'`
}

// ─── Package manager detection ───────────────────────────────────────────────

// 'unknown' is a system Hive has no package manager for. null means the
// container could not run the command at all.
// An if/elif chain: `A && echo a || B && echo b` runs every later echo once A
// succeeds, so Alpine printed `apk dnf yum apt` and was read as apt.
export const PACKAGE_MANAGER_PROBE = `sh -c 'if command -v apk >/dev/null 2>&1; then echo apk; elif command -v dnf >/dev/null 2>&1; then echo dnf; elif command -v yum >/dev/null 2>&1; then echo yum; elif command -v apt-get >/dev/null 2>&1; then echo apt; else echo unknown; fi'`

async function detectLxcPackageManager(site, vmid) {
  const cmd = pctExecCmd(site, vmid, PACKAGE_MANAGER_PROBE)
  try {
    const { stdout, code } = await siteExec(site, cmd)
    if (code !== 0) return null
    return stdout.trim().split('\n').pop().trim() || 'unknown'
  } catch {
    return null
  }
}

// The package list of a container. A failed command must not read as "no updates".
async function listUpgradable(site, vmid, command) {
  const { stdout, code } = await siteExec(site, pctExecCmd(site, vmid, command))
  if (code !== 0) throw new Error(`Could not list updates (exit ${code})`)
  return stdout
}

function lxcApkUpgradeCmd(site, vmid) {
  const p = (!site.ssh.username || site.ssh.username === 'root') ? '' : 'sudo '
  return `${p}pct exec ${vmid} -- sh -c '${TIMEOUT_VARS}; $TU apk update -q 2>&1 || true; $TG apk upgrade 2>&1; RC=$?; exit $RC'`
}

function lxcDnfUpgradeCmd(site, vmid) {
  const p = (!site.ssh.username || site.ssh.username === 'root') ? '' : 'sudo '
  return `${p}pct exec ${vmid} -- sh -c '${TIMEOUT_VARS}; $TG dnf upgrade -y 2>&1; RC=$?; $TG dnf autoremove -y 2>&1 || true; exit $RC'`
}

function lxcYumUpgradeCmd(site, vmid) {
  const p = (!site.ssh.username || site.ssh.username === 'root') ? '' : 'sudo '
  return `${p}pct exec ${vmid} -- sh -c '${TIMEOUT_VARS}; $TG yum upgrade -y 2>&1; RC=$?; $TG yum autoremove -y 2>&1 || true; exit $RC'`
}

// A container that inherits an unreachable nameserver (host-only resolvers such
// as Tailscale MagicDNS are the common case) makes every apt lookup block for
// ~40s, so an upgrade stalls for many minutes with nothing on screen. Probing
// the first repository host costs one round-trip and turns that into a message.
async function checkTargetDns(site, vmid) {
  const probe = [
    `command -v getent >/dev/null 2>&1 || { echo dns_skip; exit 0; }`,
    `H=$(cat /etc/apt/sources.list /etc/apt/sources.list.d/* 2>/dev/null | grep -v "^#" | grep -oE "https?://[^/ ]+" | head -1 | cut -d/ -f3)`,
    `[ -z "$H" ] && echo dns_skip && exit 0`,
    `if command -v timeout >/dev/null 2>&1; then TP="timeout 8"; else TP=""; fi`,
    `if $TP getent hosts "$H" >/dev/null 2>&1; then echo dns_ok; else echo "dns_fail $H"; fi`,
  ].join('; ')
  const cmd = vmid == null ? `sh -c '${probe}'` : pctExecCmd(site, vmid, `sh -c '${probe}'`)
  try {
    const { stdout } = await siteExec(site, cmd, 20000)
    const line = stdout.trim().split('\n').pop().trim()
    if (line.startsWith('dns_fail')) return { ok: false, host: line.split(/\s+/)[1] || '' }
    return { ok: true }
  } catch {
    // Probe itself is best-effort — never block an update because it failed.
    return { ok: true }
  }
}

const DOCKER_PACKAGES = new Set([
  'docker-ce', 'docker-ce-cli', 'docker-ce-rootless-extras', 'docker.io', 'containerd.io', 'containerd'
])

// Hive runs as a Docker container inside one of the containers it updates.
// Upgrading Docker there makes dpkg restart the daemon, which stops this
// container mid-stream: the upgrade finishes on the target with nobody left to
// report it, and the terminal simply stops. Say so before it happens.
async function warnIfUpgradingOwnDocker(site, vmid, packageNames, onLog) {
  if (!packageNames.some(name => DOCKER_PACKAGES.has(name))) return
  const ownHost = getDockerHostname()
  if (!ownHost) return
  try {
    const { stdout } = await siteExec(site, pctExecCmd(site, vmid, 'hostname'), 20000)
    if (stdout.trim().split('\n').pop().trim() !== ownHost) return
  } catch {
    // Best-effort probe — never block an update because the hostname lookup failed.
    return
  }
  onLog(`\nNOTE: CT ${vmid} is the container running Proxmox Hive, and this upgrade includes Docker.\n`)
  onLog(`Installing it restarts the Docker daemon, which stops this container, so the log below will cut off mid-upgrade.\n`)
  onLog(`The upgrade keeps running inside CT ${vmid} and finishes on its own — reload this page and run a check to see the result.\n`)
}

// ─── Snapshots ────────────────────────────────────────────────────────────────

const SNAPSHOT_TIMEOUT_MS = 10 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

const isRootUser = site => !site.ssh.username || site.ssh.username === 'root'
const commandsFor = (site, kind, vmid) => guestCommands(kind, toVmid(vmid), isRootUser(site))

export const isBusy = (siteId, kind, vmid) =>
  getActiveJobs().includes(`${siteId}:${kind === 'node' ? 'node' : `${kind}-${vmid}`}`)

// Runs a command on the host and fails with its last line of output
async function hostRun(site, cmd) {
  const { stdout, stderr, code } = await siteExec(site, cmd, SNAPSHOT_TIMEOUT_MS)
  if (code !== 0) throw new Error((stderr || stdout).trim().split('\n').pop() || `exit ${code}`)
  return stdout
}

export async function snapshotSupport(site, guests) {
  if (!guests.length) return {}
  return parseSupport(await hostRun(site, supportCommand(guests, isRootUser(site))))
}

// Rolling back the guest Hive runs in would stop Hive halfway through
async function isHiveGuest(site, kind, vmid) {
  const ownHost = getDockerHostname()
  if (!ownHost) return false
  try {
    const { stdout } = kind === 'vm'
      ? await qmGuestExecSimple(site, vmid, 'hostname', 20)
      : await siteExec(site, pctExecCmd(site, vmid, 'hostname'), 20000)
    return stdout.trim().split('\n').pop().trim() === ownHost
  } catch {
    return false
  }
}

// Removes Hive's own snapshots once they are older than the site keeps them
async function pruneSnapshots(siteId) {
  const site = getSite(siteId)
  if (!site) return
  const limit = Date.now() - keepDays(site.snapshotKeepDays) * DAY_MS
  for (const snap of listSnapshots(siteId).filter(s => Date.parse(s.createdAt) < limit)) {
    if (isBusy(siteId, snap.kind, snap.vmid)) continue
    try {
      await hostRun(site, commandsFor(site, snap.kind, snap.vmid).remove(snap.name))
    } catch (e) {
      // Already gone (removed by hand, or the guest was deleted): just forget it
      if (!/does not exist/i.test(e.message)) {
        console.error(`[${site.name}] Could not remove snapshot ${snap.name} of ${snap.vmid}: ${e.message}`)
        continue
      }
    }
    removeSnapshot(siteId, snap.vmid, snap.name)
  }
}

// A rolled back guest has whatever updates it had back then: show it as not checked
function markUnchecked(siteId, kind, vmid) {
  const site = getSite(siteId)
  const list = site?.lastCheck?.[kind === 'vm' ? 'vms' : 'lxc']
  const i = list?.findIndex(g => g.vmid === vmid) ?? -1
  if (i < 0) return
  const { name, running } = list[i]
  list[i] = { vmid, name, running, updates: 0, packages: [], appUpdates: [], pending: true }
  saveSite(site)
  broadcast({ type: 'status_update', siteId, lastCheck: site.lastCheck })
}

export async function runRestore(siteId, { target: kind, vmid, snapshot, label }) {
  const site = getSite(siteId)
  if (!site) return false
  const key = `${kind}-${vmid}`
  broadcast({ type: 'update_start', siteId, target: kind, vmid, targetLabel: `Restore ${label}`, key })
  const onLog = data => broadcast({ type: 'log', siteId, data, key })
  const historyId = startEntry({ siteId, siteName: site.name, target: kind, vmid, label, trigger: 'restore' })
  updateEntry(historyId, { restoredFrom: snapshot })

  let ok = false
  try {
    if (await isHiveGuest(site, kind, vmid)) {
      throw new Error('Proxmox Hive runs in this guest, so it cannot roll it back. Restore it from Proxmox instead.')
    }
    const commands = commandsFor(site, kind, vmid)
    const wasRunning = /status:\s*running/.test(await hostRun(site, commands.status))
    onLog(`Rolling ${label} back to snapshot ${snapshot}...\n`)
    onLog(await hostRun(site, commands.rollback(snapshot, wasRunning)))
    onLog(wasRunning ? '\nDone. It has been started again.\n' : '\nDone. It was stopped and has been left stopped.\n')
    ok = true
  } catch (e) {
    onLog(`\nERROR: ${e.message}\n`)
  }

  finishEntry(historyId, { status: ok ? 'success' : 'failed' })
  broadcast({ type: 'update_done', siteId, target: kind, vmid, success: ok, key })
  broadcast({ type: 'history_updated' })
  if (ok) markUnchecked(siteId, kind, vmid)
  return ok
}

// ─── Check ────────────────────────────────────────────────────────────────────

export async function runCheck(siteId) {
  const site = getSite(siteId)
  if (!site) return null

  broadcast({ type: 'check_start', siteId, timestamp: new Date().toISOString() })

  const results = {
    timestamp: new Date().toISOString(),
    node: { updates: 0, packages: [] },
    lxc: [],
    vms: [],
    error: null,
    listErrors: []
  }
  const listFailures = results.listErrors

  try {
    await siteExec(site, aptUpdateCmd(site))
    const { stdout: nodeOut, code: nodeCode } = await siteExec(site, 'apt list --upgradable 2>/dev/null')
    if (nodeCode !== 0) listFailures.push(`Could not list the node's updates (exit ${nodeCode})`)
    let nodePackages = parseAptOutput(nodeOut)
    try {
      const { stdout: dryRun, code } = await siteExec(site, 'LC_ALL=C apt-get -s upgrade 2>/dev/null')
      if (code === 0) {
        const held = parseKeptBack(dryRun)
        nodePackages = nodePackages.map(p => held.has(p.name) ? { ...p, keptBack: true } : p)
      }
    } catch {
      // Classification is optional; the package list remains usable.
    }
    results.node = { updates: nodePackages.length, packages: nodePackages }

    // ── LXC containers ──
    const lxcList = await getPctList(site)
    const lxcMap = parseLXCList(lxcList.output)

    const monitoredCts = adoptNewContainers(siteId, lxcList)
    if (!lxcList.ok && monitoredCts.length) listFailures.push('Could not list the containers (pct list failed)')

    for (const vmid of monitoredCts) {
      const lxcInfo = lxcMap[vmid] || { name: `CT-${vmid}`, status: 'unknown' }
      try {
        if (lxcInfo.status !== 'running') {
          results.lxc.push({ vmid, name: lxcInfo.name, updates: 0, packages: [], appUpdates: [], running: false })
          continue
        }

        const pm = await detectLxcPackageManager(site, vmid)
        if (!pm) throw new Error('Could not run commands in the container (pct exec failed)')

        let packages = []
        if (pm === 'apt') {
          await siteExec(site, pctExecCmd(site, vmid, 'apt-get update -qq -o Acquire::http::Timeout=15 -o Acquire::https::Timeout=15 2>/dev/null || true'), 120000)
          packages = parseAptOutput(await listUpgradable(site, vmid, 'apt list --upgradable 2>/dev/null'))
        } else if (pm === 'apk') {
          await siteExec(site, pctExecCmd(site, vmid, 'apk update -q 2>/dev/null || true'))
          packages = parseApkOutput(await listUpgradable(site, vmid, 'apk list --upgradable 2>/dev/null'))
        } else if (pm === 'dnf' || pm === 'yum') {
          const { stdout } = await siteExec(site, pctExecCmd(site, vmid, `${pm} check-update 2>/dev/null; true`))
          packages = parseDnfOutput(stdout)
        }

        let appUpdates = []
        let appStatuses = []
        {
          try {
            const detected = pm === 'apt'
              ? await detectAppUpdates(vmid, site)
              : await detectCustomUpdates(site.ssh, vmid)
            if (detected) {
              appUpdates = detected.updates
              appStatuses = detected.statuses
            }
          } catch { }
        }

        // Detect kept-back packages (require full-upgrade)
        let keptBackNames = new Set()
        if (pm === 'apt') try {
          const { stdout: dryRun } = await siteExec(site, pctExecCmd(site, vmid, 'env LC_ALL=C apt-get -s upgrade 2>/dev/null'))
          keptBackNames = parseKeptBack(dryRun)
        } catch { }

        const appNames = new Set(appUpdates.map(a => a.name))
        const filteredPkgs = packages
          .filter(p => !appNames.has(p.name))
          .map(p => keptBackNames.has(p.name) ? { ...p, keptBack: true } : p)
        results.lxc.push({ vmid, name: lxcInfo.name, updates: filteredPkgs.length + appUpdates.length, packages: filteredPkgs, appUpdates, appStatuses, running: true, pm })
      } catch (e) {
        results.lxc.push({ vmid, name: lxcInfo.name, updates: 0, packages: [], appUpdates: [], appStatuses: [], running: true, error: e.message })
      }
    }

    // ── QEMU VMs ──
    const monitoredVmids = validVmids(site.monitoredVMs)
    if (monitoredVmids.length > 0) {
      let vmMap = {}
      try {
        const vmList = await getQMList(site)
        vmMap = parseQMList(vmList.output)
        if (!vmList.ok) listFailures.push('Could not list the VMs (qm list failed)')
      } catch (e) {
        console.error(`[${site.name}] Failed to list VMs: ${e.message}`)
        listFailures.push(`Could not list the VMs: ${e.message}`)
      }

      for (const vmid of monitoredVmids) {
        const vmInfo = vmMap[vmid] || { name: `VM-${vmid}`, status: 'unknown' }
        try {
          // Windows has no bash or apt, so the Linux checks below do not apply to it
          const ostype = await getVmOstype(site, vmid).catch(() => null)
          if (isWindowsOstype(ostype)) {
            results.vms.push({ vmid, name: vmInfo.name, updates: 0, packages: [], running: vmInfo.status === 'running', unsupported: 'windows' })
            continue
          }
          if (vmInfo.status !== 'running') {
            results.vms.push({ vmid, name: vmInfo.name, updates: 0, packages: [], running: false })
            continue
          }
          // Agent liveness only: running `bash` inside the guest says nothing about the agent
          const isRoot = !site.ssh.username || site.ssh.username === 'root'
          const agentOk = await siteExec(site, `${isRoot ? '' : 'sudo '}qm guest cmd ${vmid} ping`, 15000)
            .then(r => r.code === 0)
            .catch(() => false)

          if (!agentOk) {
            results.vms.push({ vmid, name: vmInfo.name, updates: 0, packages: [], running: true, noAgent: true })
            continue
          }

          // ostype may be unset or wrong; the guest's own OS id is the second check
          const osId = await siteExec(site, `${isRoot ? '' : 'sudo '}qm guest cmd ${vmid} get-osinfo`, 15000)
            .then(r => osInfoId(r.stdout))
            .catch(() => null)
          if (osId === 'mswindows') {
            results.vms.push({ vmid, name: vmInfo.name, updates: 0, packages: [], running: true, unsupported: 'windows' })
            continue
          }

          // Platform adapters own the whole VM and never use apt for installation.
          // A failed platform check must not fall through to the package manager.
          let platform
          try {
            const exec = cmd => qmGuestExecSimple(site, vmid, cmd, 30, 'sh')
            platform = configuredPlatform(site, vmid)
            if (platform) {
              const platformUpdate = await checkPlatform(platform, site, vmid, exec)
              results.vms.push({
                vmid, name: vmInfo.name, running: true, packages: [],
                updates: platformUpdate.status === 'pending' ? (platformUpdate.components?.filter(c => c.status === 'pending').length || 1) : 0, platformUpdate
              })
              continue
            }
          } catch (e) {
            results.vms.push({
              vmid, name: vmInfo.name, updates: 0, packages: [], running: true,
              ...(platform ? { platformUpdate: { type: platform.id, label: platform.label, status: 'unknown' } } : {}),
              error: `VM platform check failed: ${e.message}`
            })
            continue
          }

          let vmPackages
          try {
            const vmRes = await qmGuestExecSimple(site, vmid,
              'apt-get update -qq -o Acquire::http::Timeout=15 -o Acquire::https::Timeout=15 2>/dev/null; apt list --upgradable 2>/dev/null', 90)
            const failure = aptListFailure(vmRes)
            if (failure) throw new Error(failure)
            vmPackages = parseAptOutput(vmRes.stdout)
          } catch (e) {
            results.vms.push({ vmid, name: vmInfo.name, updates: 0, packages: [], running: true, error: `Guest agent responds, but the update check failed: ${e.message}` })
            continue
          }
          results.vms.push({ vmid, name: vmInfo.name, updates: vmPackages.length, packages: vmPackages, running: true })
        } catch (e) {
          results.vms.push({ vmid, name: vmInfo.name, updates: 0, packages: [], running: false, error: e.message })
        }
      }
    }
  } catch (e) {
    results.error = e.message
    console.error(`[${site.name}] Check failed:`, e.message)
  }

  if (getAppSettings().checkBreakingChanges === true) {
    const apps = results.lxc.flatMap(l => l.appUpdates || [])
    await annotateBreakingChanges(apps)
  }

  // Read the site again: settings saved while the check ran must not be undone,
  // and a site deleted meanwhile must stay deleted.
  const current = getSite(siteId)
  if (current) saveSite({ ...current, lastCheck: results })
  broadcast({ type: 'check_complete', siteId, data: results })

  const totalUpdates = results.node.updates
    + results.lxc.reduce((a, l) => a + (l.packages?.length || 0) + (l.appUpdates?.length || 0), 0)
    + results.vms.reduce((a, v) => a + (v.updates || 0), 0)

  // Everything that could not be checked. A check with any of these in it must
  // never be reported as "all up to date".
  const errors = [
    ...(results.error ? [results.error] : []),
    ...listFailures,
    ...results.lxc.filter(l => l.error).map(l => `${l.name} (CT ${l.vmid}): ${l.error}`),
    ...results.vms.filter(v => v.error).map(v => `${v.name} (VM ${v.vmid}): ${v.error}`),
  ]

  if (totalUpdates > 0) {
    await notify(site, 'updates_found', {
      nodeUpdates: results.node.updates,
      ...(() => {
        const breakingChanges = results.lxc.flatMap(l => (l.appUpdates || [])
          .filter(a => a.breakingChanges?.length)
          .map(a => ({ name: a.displayName || a.name, vmid: l.vmid, releases: a.breakingChanges.map(r => r.tag) })))
        return breakingChanges.length ? { breakingChanges } : {}
      })(),
      lxcUpdates: results.lxc.map(l => ({ ...l, updates: (l.packages?.length || 0) + (l.appUpdates?.length || 0) })),
      vmUpdates: results.vms.map(v => ({ ...v, updates: v.updates || 0 }))
    })
  }
  // Which channels get these two is decided per channel, inside notify()
  if (errors.length) {
    await notify(site, 'check_failed', { errors })
  } else if (totalUpdates === 0) {
    await notify(site, 'check_complete_no_updates', {})
  }

  await pruneSnapshots(siteId).catch(e => console.error(`[${site.name}] Snapshot cleanup failed:`, e.message))
  return results
}

// ─── Update ───────────────────────────────────────────────────────────────────

// Enough for a full dist-upgrade of a stale container; beyond it the tail is
// dropped from the history parse only, never from the live terminal.
const HISTORY_OUTPUT_CAP = 2 * 1024 * 1024

export async function runTargetUpdate(siteId, target, vmid, targetLabel, appUpdates = [], packages = null, { trigger = 'manual', group = null } = {}) {
  const site = getSite(siteId)
  if (!site) return false
  if (target !== 'node') vmid = toVmid(vmid)
  // Reject package upgrades for managed appliances, including scheduled groups.
  if (target === 'vm' && (configuredPlatform(site, vmid) ||
      site.lastCheck?.vms?.some(v => v.vmid === vmid && v.platformUpdate))) {
    console.warn(`[${site.name}] VM ${vmid} is managed through its platform UI.`)
    return false
  }
  const { updateApp } = await import('./appUpdater.js')

  // Unique key for multi-terminal routing
  const updateKey = target === 'node' ? 'node' : `${target}-${vmid}`
  if (isBusy(siteId, target, vmid)) {
    console.log(`[${site.name}] ${updateKey} already has a job running, not starting another`)
    return false
  }

  broadcast({ type: 'update_start', siteId, target, vmid, targetLabel, key: updateKey })
  let output = ''
  const onLog = (data) => {
    if (output.length < HISTORY_OUTPUT_CAP) output += data
    broadcast({ type: 'log', siteId, data, key: updateKey })
  }

  const historyId = startEntry({ siteId, siteName: site.name, target, vmid, label: targetLabel, trigger, group })
  const appInstalled = []
  // apt and apk name every package they touch; dnf/yum and a VM whose output
  // came back empty do not, so only those fall back to the planned list.
  let outputHasVersions = true
  const finish = async (ok) => {
    let installed = parseInstalled(output)
    if (installed.length === 0 && ok && !outputHasVersions) installed = plannedPackages(site, target, vmid, packages)
    finishEntry(historyId, { status: ok ? 'success' : 'failed', packages: [...appInstalled, ...installed] })
    if (ok) pruneLastCheck(siteId, target, vmid, packages, [...appInstalled, ...installed].map(p => p.name))
    broadcast({ type: 'update_done', siteId, target, vmid, success: ok, key: updateKey })
    broadcast({ type: 'history_updated' })
    await notify(site, 'update_complete', { target: targetLabel, success: ok })
    return ok
  }

  let success = true
  try {
    if (target !== 'node' && validVmids(site.snapshotTargets).includes(vmid)) {
      const name = snapshotName()
      onLog(`Taking snapshot ${name} before the update...\n`)
      try {
        await hostRun(site, commandsFor(site, target, vmid).create(name))
      } catch (e) {
        onLog(`\nERROR: Could not take a snapshot: ${e.message}\n`)
        onLog(`The update was not started. Untick snapshots for this guest to update it without one.\n`)
        return finish(false)
      }
      addSnapshot({ siteId, vmid, kind: target, name })
      updateEntry(historyId, { snapshot: name })
    }

    if (target === 'node') {
      const dns = await checkTargetDns(site, null)
      if (!dns.ok) {
        onLog(`\nERROR: cannot resolve ${dns.host} on the Proxmox node — apt would stall on every lookup.\n`)
        onLog(`Check /etc/resolv.conf on the node before retrying.\n`)
        return finish(false)
      }
      const cmd = (packages && packages.length > 0)
        ? nodeAptSelectiveUpgradeCmd(site, packages)
        : aptUpgradeCmd(site)
      await siteExecStream(site, cmd, onLog, (code) => { success = code === 0 })

    } else if (target === 'lxc') {
      const pm = await detectLxcPackageManager(site, vmid)

      // Custom adapters also work on guests without APT. Selecting only an
      // adapter must never implicitly trigger a distribution-wide upgrade.
      if (pm !== 'apt') {
        const custom = appUpdates.filter(u => u.appType === 'custom' && u.source === 'app-api' && (!packages || packages.includes(u.name)))
        for (const app of custom) {
          if (!await updateApp(vmid, app, onLog, site)) return finish(false)
          appInstalled.push({ name: app.name, from: app.currentVersion, to: app.newVersion, action: 'upgrade' })
        }
        if (custom.length && packages && packages.every(name => custom.some(app => app.name === name))) return finish(true)
      }

      if (pm === 'apt') {
        const hasAptSelection = !packages || packages.some(name => !appUpdates.some(u => u.source === 'app-api' && u.name === name))
        if (hasAptSelection) {
          const dns = await checkTargetDns(site, vmid)
          if (!dns.ok) {
            onLog(`\nERROR: CT ${vmid} cannot resolve ${dns.host} — apt would stall on every lookup.\n`)
            onLog(`Its nameserver is unreachable from inside the container. Fix with:\n`)
            onLog(`  pct set ${vmid} --nameserver "<working-dns-ip>"\n`)
            onLog(`then rewrite /etc/resolv.conf in the container or restart it.\n`)
            return finish(false)
          }
        }
        const appApiUpdates = appUpdates.filter(u => u.source === 'app-api' && (!packages || packages.includes(u.name)))
        for (const appUpdate of appApiUpdates) {
          const ok = await updateApp(vmid, appUpdate, onLog, site)
          if (!ok && appUpdate.appType === 'custom') return finish(false)
          if (!ok) success = false
          else appInstalled.push({ name: appUpdate.name, from: appUpdate.currentVersion || null, to: appUpdate.newVersion || null, action: 'upgrade' })
        }
        const appNames = new Set(appUpdates.filter(u => u.source === 'app-api').map(u => u.name))
        const aptSelection = packages ? packages.filter(name => !appNames.has(name)) : null
        const pending = aptSelection ?? (site.lastCheck?.lxc?.find(l => l.vmid === vmid)?.packages || []).map(p => p.name)
        await warnIfUpgradingOwnDocker(site, vmid, pending, onLog)

        if (aptSelection === null || aptSelection.length > 0) {
          onLog('\n[apt] Running package upgrade...\n')
          const cmd = aptSelection
            ? lxcAptSelectiveUpgradeCmd(site, vmid, aptSelection)
            : lxcAptUpgradeCmd(site, vmid)
          await siteExecStream(site, cmd, onLog, (code) => { if (code !== 0) success = false })
        }

        // Force-install any held-back packages (apt-get install bypasses the hold where dist-upgrade cannot)
        const lxcData = site.lastCheck?.lxc?.find(l => l.vmid === vmid)
        const keptBackPkgs = (lxcData?.packages || [])
          .filter(p => p.keptBack)
          .filter(p => !packages || packages.includes(p.name))
          .map(p => p.name)
        if (keptBackPkgs.length > 0) {
          onLog(`\n[apt] Force-installing ${keptBackPkgs.length} held-back package(s): ${keptBackPkgs.join(' ')}\n`)
          await siteExecStream(site, lxcAptForceInstallCmd(site, vmid, keptBackPkgs), onLog, (code) => { if (code !== 0) success = false })
        }
      } else if (pm === 'apk') {
        onLog('\n[apk] Running package upgrade...\n')
        await siteExecStream(site, lxcApkUpgradeCmd(site, vmid), onLog, (code) => { if (code !== 0) success = false })
      } else if (pm === 'dnf') {
        outputHasVersions = false
        onLog('\n[dnf] Running package upgrade...\n')
        await siteExecStream(site, lxcDnfUpgradeCmd(site, vmid), onLog, (code) => { if (code !== 0) success = false })
      } else if (pm === 'yum') {
        outputHasVersions = false
        onLog('\n[yum] Running package upgrade...\n')
        await siteExecStream(site, lxcYumUpgradeCmd(site, vmid), onLog, (code) => { if (code !== 0) success = false })
      } else {
        onLog('\n[update] Unsupported package manager — skipping.\n')
      }

    } else if (target === 'vm') {
      onLog('\n[VM] Running update via QEMU guest agent...\n')
      onLog('[VM] Note: output appears when update completes (buffered)\n\n')
      const script = packages && packages.length > 0
        ? [
            `DEBIAN_FRONTEND=noninteractive apt-get update -qq ${APT_TIMEOUT_OPTS} 2>&1 || true`,
            `DEBIAN_FRONTEND=noninteractive apt-get install --only-upgrade -y ${DPKG_OPTS} ${validPackageNames(packages).join(' ')} 2>&1; RC=$?`,
            `exit $RC`
          ].join('; ')
        : [
            `DEBIAN_FRONTEND=noninteractive dpkg --configure -a 2>&1 || true`,
            `DEBIAN_FRONTEND=noninteractive apt-get install -f -y ${DPKG_OPTS} 2>&1 || true`,
            `DEBIAN_FRONTEND=noninteractive apt-get update -qq ${APT_TIMEOUT_OPTS} 2>&1 || true`,
            `DEBIAN_FRONTEND=noninteractive apt-get dist-upgrade -y ${DPKG_OPTS} 2>&1; RC=$?`,
            `DEBIAN_FRONTEND=noninteractive apt-get autoremove -y 2>&1 || true`,
            `exit $RC`
          ].join('; ')

      const result = await qmGuestExecSimple(site, vmid, script, 300)
      if (!result.stdout.trim()) outputHasVersions = false
      if (result.stdout) onLog(result.stdout)
      if (result.stderr) onLog(result.stderr)
      success = result.exitcode === 0
    }
  } catch (e) {
    onLog(`\nError: ${e.message}\n`)
    success = false
  }

  return finish(success)
}

// After a successful update, take what was updated off the last check, so the
// dashboard stops offering it. Only the ticked packages are not enough: apt also
// upgrades what a ticked package depends on (login comes along with passwd), so
// every name the update really touched counts. No selection means everything.
function pruneLastCheck(siteId, target, vmid, selected, touched) {
  const s = getSite(siteId)
  if (!s?.lastCheck) return
  const done = selected?.length ? new Set([...selected, ...touched]) : null
  const prune = list => done ? (list || []).filter(p => !done.has(p.name)) : []
  if (target === 'node') {
    const packages = prune(s.lastCheck.node?.packages)
    s.lastCheck.node = { ...s.lastCheck.node, packages, updates: packages.length }
  } else if (target === 'lxc') {
    const e = s.lastCheck.lxc?.find(l => l.vmid === vmid)
    if (!e) return
    e.packages = prune(e.packages)
    e.appUpdates = prune(e.appUpdates)
    e.appStatuses = prune(e.appStatuses)
    e.updates = e.packages.length + e.appUpdates.length
  } else if (target === 'vm') {
    const e = s.lastCheck.vms?.find(v => v.vmid === vmid)
    if (!e) return
    e.packages = prune(e.packages)
    e.updates = e.packages.length
  }
  saveSite(s)
  broadcast({ type: 'status_update', siteId: s.id, lastCheck: s.lastCheck })
}

// dnf/yum summaries and empty VM output carry no parseable versions; the last
// check's list of what was pending is the best record left.
function plannedPackages(site, target, vmid, selected) {
  const check = site.lastCheck
  const pending = target === 'node' ? check?.node?.packages
    : target === 'lxc' ? check?.lxc?.find(l => l.vmid === vmid)?.packages
    : check?.vms?.find(v => v.vmid === vmid)?.packages
  const chosen = selected?.length ? new Set(selected) : null
  return (pending || [])
    .filter(p => !chosen || chosen.has(p.name))
    .map(p => ({ name: p.name, from: null, to: p.newVersion || null, action: 'upgrade' }))
}

export async function runGroupUpdate(siteId, group) {
  const site = getSite(siteId)
  if (!site) return
  broadcast({ type: 'auto_update_start', siteId, groupName: group.name, timestamp: new Date().toISOString() })
  const checkResult = await runCheck(siteId)
  if (!checkResult) return
  const auto = { trigger: 'auto', group: group.name }
  for (const target of (group.targets || [])) {
    if (target === 'node') {
      if (checkResult.node.updates > 0) await runTargetUpdate(siteId, 'node', null, 'Proxmox Node', [], null, auto)
    } else if (target === 'hive') {
      try {
        const current = getCurrentVersion()
        if (current === 'dev') continue
        const update = await resolveUpdate(getAppSettings().betaUpdates)
        if (!update.updateAvailable) continue
        broadcast({ type: 'update_start', siteId, target: 'hive', vmid: null, targetLabel: 'Proxmox Hive', key: 'hive' })
        const onLog = (data) => broadcast({ type: 'log', siteId, data, key: 'hive' })
        await applySelfUpdate(onLog, update.beta, update.beta ? null : update.latest)
        broadcast({ type: 'update_done', siteId, target: 'hive', vmid: null, success: true, key: 'hive' })
      } catch (e) {
        console.error(`[${site.name}] Hive self-update failed:`, e.message)
        broadcast({ type: 'update_done', siteId, target: 'hive', vmid: null, success: false, key: 'hive' })
      }
    } else {
      const vmid = Number(target)
      // Check LXC first
      const lxcInfo = checkResult.lxc.find(l => l.vmid === vmid)
      if (lxcInfo) {
        const total = (lxcInfo?.packages?.length || 0) + (lxcInfo?.appUpdates?.length || 0)
        if (lxcInfo?.running && total > 0) {
          await runTargetUpdate(siteId, 'lxc', vmid, `${lxcInfo.name} (CT ${vmid})`, lxcInfo.appUpdates, null, auto)
        }
        continue
      }
      // Check VM
      const vmInfo = checkResult.vms?.find(v => v.vmid === vmid)
      if (vmInfo?.running && (vmInfo.packages?.length || 0) > 0) {
        await runTargetUpdate(siteId, 'vm', vmid, `${vmInfo.name} (VM ${vmid})`, [], null, auto)
      }
    }
  }
  broadcast({ type: 'auto_update_done', siteId, groupName: group.name })
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

export function parseLXCList(output) {
  const map = {}
  output.split('\n').forEach(line => {
    const parts = line.trim().split(/\s+/)
    if (parts.length >= 3 && /^\d+$/.test(parts[0])) {
      map[Number(parts[0])] = { name: parts[2] || `CT-${parts[0]}`, status: parts[1] || 'unknown' }
    }
  })
  return map
}

export function parseQMList(output) {
  const map = {}
  output.split('\n').forEach(line => {
    const parts = line.trim().split(/\s+/)
    // qm list header: VMID NAME STATUS MEM(MB) BOOTDISK(GB) PID
    if (parts.length >= 3 && /^\d+$/.test(parts[0])) {
      map[Number(parts[0])] = { name: parts[1] || `VM-${parts[0]}`, status: parts[2] || 'unknown' }
    }
  })
  return map
}

export function parseQmOstype(output) {
  const match = output.match(/^ostype:\s*(\S+)/m)
  return match ? match[1] : null
}

// Proxmox Windows ostypes: wxp, w2k, w2k3, w2k8, wvista, win7, win8, win10, win11
export function isWindowsOstype(ostype) {
  return !!ostype && /^(wxp|w2k\d*|wvista|win\d+)$/.test(ostype)
}

// Guest OS id from `qm guest cmd <vmid> get-osinfo`, null when unreadable
export function osInfoId(output) {
  try { return JSON.parse(output).id ?? null } catch { return null }
}

// null when the apt list finished with exit code 0, otherwise why it did not
export function aptListFailure(res) {
  if (res.exitcode === 0) return null
  if (res.exitcode == null) return `apt list did not finish (exited=${res.exited})`
  return `apt list exited ${res.exitcode}`
}

export function parseAptOutput(output) {
  return output.split('\n')
    .filter(line => line.includes('/') && !line.startsWith('Listing') && line.trim())
    .map(line => {
      const parts = line.split(/\s+/)
      const name = (parts[0] || '').split('/')[0]
      return { name, newVersion: parts[1] || '', arch: parts[2] || '' }
    })
    .filter(p => p.name)
}

export function parseApkOutput(output) {
  // `apk list --upgradable` output: name-version [repo]
  return output.split('\n')
    .filter(line => line.trim() && !line.startsWith('fetch'))
    .map(line => {
      const match = line.match(/^([a-zA-Z0-9._+-]+)-([^\s]+)\s/)
      if (!match) return null
      return { name: match[1], newVersion: match[2], arch: '' }
    })
    .filter(Boolean)
}

export function parseKeptBack(output) {
  const names = new Set()
  const lines = output.split('\n')
  let inSection = false
  for (const line of lines) {
    if (/kept back:/i.test(line)) { inSection = true; continue }
    if (inSection) {
      if (line.startsWith(' ') || line.startsWith('\t')) {
        line.trim().split(/\s+/).forEach(n => { if (n) names.add(n) })
      } else {
        inSection = false
      }
    }
  }
  return names
}

export function parseDnfOutput(output) {
  // `dnf check-update` lists: name.arch  newVersion  repo
  return output.split('\n')
    .filter(line => line.trim() && !line.startsWith('Last') && !line.startsWith('Loaded') && !line.startsWith('Obsoleting') && !/^[A-Z]/.test(line))
    .map(line => {
      const parts = line.trim().split(/\s+/)
      if (parts.length < 2) return null
      const name = (parts[0] || '').split('.')[0]
      return { name, newVersion: parts[1] || '', arch: '' }
    })
    .filter(p => p?.name)
}
