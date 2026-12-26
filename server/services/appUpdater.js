import { createSSHConnection, toVmid } from './ssh.js'
import { execInLXC, curlInLXC, findArrConfig, ARR_PORTS, ARR_API, detectCommunityUpdate, detectCustomUpdates, compareCommunityVersions } from './appUpdates.js'
import { customApplyCommand, confirmedCustomUpdate } from './customUpdater.js'

function sleep(ms) { return new Promise(r => setTimeout(r, ms)) }

const APP_STREAM_TIMEOUT_MS = 15 * 60 * 1000

async function execStreamInLXC(sshConfig, vmid, cmd, onLog, timeoutMs = APP_STREAM_TIMEOUT_MS) {
  vmid = toVmid(vmid)
  const isRoot = !sshConfig.username || sshConfig.username === 'root'
  const prefix = isRoot ? '' : 'sudo '
  const full = `${prefix}pct exec ${vmid} -- ${cmd}`
  const conn = await createSSHConnection(sshConfig)
  return new Promise((resolve, reject) => {
    let settled = false
    const t = setTimeout(() => {
      settled = true
      onLog(`\n[app-updater] Command timed out after ${timeoutMs / 1000}s — giving up on this app.\n`)
      conn.end()
      resolve(124)
    }, timeoutMs)
    conn.exec(full, (err, stream) => {
      if (err) { clearTimeout(t); conn.end(); return reject(err) }
      stream.on('data', d => onLog(d.toString()))
      stream.stderr.on('data', d => onLog(d.toString()))
      stream.on('close', code => {
        clearTimeout(t)
        conn.end()
        if (!settled) resolve(code)
      })
    })
  })
}

export async function updateApp(vmid, appUpdate, onLog, site) {
  const { name, appType, newVersion, downloadUrl } = appUpdate
  const sshConfig = site.ssh
  onLog(`\n[app-updater] Updating ${name} (${appType})\n`)

  switch (appType) {
    case 'community': return updateCommunity(sshConfig, vmid, appUpdate, onLog)
    case 'custom':    return updateCustom(sshConfig, vmid, appUpdate, onLog)
    case 'arr':      return updateArrApp(sshConfig, vmid, name, newVersion, onLog)
    case 'plex':     return updatePlex(sshConfig, vmid, newVersion, downloadUrl, onLog)
    case 'jellyfin': return updateJellyfin(sshConfig, vmid, onLog)
    case 'overseerr': return updateSeerr(sshConfig, vmid, name, onLog)
    default:         return updateViaApt(sshConfig, vmid, name, onLog)
  }
}

async function updateCustom(sshConfig, vmid, requested, onLog) {
  const confirmed = confirmedCustomUpdate(await detectCustomUpdates(sshConfig, vmid), requested)
  if (!confirmed) {
    onLog('[custom-updater] Update could not be confirmed. Refresh the check.\n')
    return false
  }
  const command = customApplyCommand(confirmed.id, Boolean(confirmed.legacy))
  const code = await execStreamInLXC(sshConfig, vmid, command, onLog, 120 * 60 * 1000)
  if (code !== 0) {
    onLog(`[custom-updater] Exit code ${code}. Check the container before retrying.\n`)
    return false
  }
  const after = await detectCustomUpdates(sshConfig, vmid)
  if (!after?.statuses.some(item => item.name === requested.name && item.currentVersion === requested.newVersion && item.status !== 'unknown')) {
    onLog('[custom-updater] The requested version could not be confirmed after updating.\n')
    return false
  }
  onLog(`[custom-updater] Confirmed ${requested.name} ${requested.newVersion}.\n`)
  return true
}

export function communityVersionConfirmed(statuses, pending) {
  const installed = statuses.find(item => item.slug === pending.slug && item.status !== 'unknown')
  return installed && compareCommunityVersions(installed.currentVersion, pending.newVersion, pending.tagPrefix || '') === 0
    ? installed : null
}

async function updateCommunity(sshConfig, vmid, appUpdate, onLog) {
  if (appUpdate.status !== 'pending' || !appUpdate.newVersion || appUpdate.newVersion === 'unknown') {
    onLog('[app-updater] This Community Script version is unknown; refresh the check before updating.\n')
    return false
  }
  // Re-discover the local bootstrap and the official pin before executing anything.
  const { slug, updates } = await detectCommunityUpdate(sshConfig, vmid)
  const pending = updates.find(u => u.status === 'pending' && u.slug === appUpdate.slug && u.newVersion === appUpdate.newVersion)
  if (!slug || !pending) {
    onLog('[app-updater] Community Scripts update could not be confirmed. Run a fresh check.\n')
    return false
  }
  const updatePath = pending.updatePath || '/usr/bin/update'
  if (!/^\/[A-Za-z0-9._/-]+$/.test(updatePath)) {
    onLog('[app-updater] The resolved Community Scripts update command has an unsupported path. Update not started.\n')
    return false
  }
  onLog(`[app-updater] Running the resolved Community Scripts update command for ${slug}. This may take a while.\n`)
  // PHS_SILENT=1 makes the helper pick silent mode and refuse questions instead of waiting for an answer
  const code = await execStreamInLXC(sshConfig, vmid, `env PHS_SILENT=1 ${updatePath} </dev/null`, onLog, 30 * 60 * 1000)
  if (code !== 0) {
    onLog(`[app-updater] update exited with code ${code}. Check the container before retrying.\n`)
    return false
  }
  // Reuse the detector's actual marker and catalog after the updater exits.
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await sleep(5000)
    const result = await detectCommunityUpdate(sshConfig, vmid)
    const installed = communityVersionConfirmed(result.statuses, pending)
    if (installed) {
      onLog(`[app-updater] Confirmed ${slug} version ${installed.currentVersion}.\n`)
      return true
    }
    const detail = result.statuses.find(item => item.slug === pending.slug)
    onLog(`[app-updater] Verification ${attempt + 1}/3: ${detail?.reason || detail?.currentVersion || 'version unavailable'}.\n`)
  }
  onLog(`[app-updater] Updater exited successfully, but ${slug} ${pending.newVersion} could not be verified. Check the application before retrying.\n`)
  return false
}

async function updateArrApp(sshConfig, vmid, appName, newVersion, onLog) {
  const xml = await findArrConfig(sshConfig, vmid, appName)
  if (!xml) { onLog(`[app-updater] config.xml not found\n`); return false }

  const apiKey = (xml.match(/<ApiKey>([^<]+)<\/ApiKey>/) || [])[1]
  const port = parseInt((xml.match(/<Port>([^<]+)<\/Port>/) || [])[1]) || ARR_PORTS[appName] || 8989
  if (!apiKey) { onLog(`[app-updater] No API key found\n`); return false }

  onLog(`[app-updater] Triggering ${appName} built-in update on port ${port}...\n`)

  // Write JSON body and curl script via base64
  const jsonBody = JSON.stringify({ name: 'ApplicationUpdate', installMajorUpdate: true })
  const jsonB64 = Buffer.from(jsonBody).toString('base64')
  const jsonPath = `/tmp/pxd_body.json`
  await execInLXC(sshConfig, vmid, `sh -c "echo ${jsonB64} | base64 -d > ${jsonPath}"`)

  const curlScript = `#!/bin/sh\ncurl -sf -X POST "http://localhost:${port}/api/${ARR_API[appName] || 'v3'}/command" -H "X-Api-Key: ${apiKey}" -H "Content-Type: application/json" --data @${jsonPath}\n`
  const scriptB64 = Buffer.from(curlScript).toString('base64')
  const scriptPath = `/tmp/pxd_arr.sh`
  await execInLXC(sshConfig, vmid, `sh -c "echo ${scriptB64} | base64 -d > ${scriptPath} && chmod +x ${scriptPath}"`)

  const { stdout: curlOut, code } = await execInLXC(sshConfig, vmid, `sh ${scriptPath}`)
  await execInLXC(sshConfig, vmid, `rm -f ${scriptPath} ${jsonPath} 2>/dev/null`)

  onLog(`[app-updater] curl exit ${code}, response: ${curlOut.slice(0, 200) || '(empty)'}\n`)

  if (code !== 0) {
    const { stdout: portCheck } = await execInLXC(sshConfig, vmid, `sh -c "ss -tlnp 2>/dev/null | grep :${port} || echo 'nothing on port ${port}'"`)
    onLog(`[app-updater] Port ${port}: ${portCheck.trim()}\n`)
    onLog(`[app-updater] Try updating ${appName} from its web UI (System > Updates).\n`)
    return false
  }

  // The command is accepted even when the app then declines to install (e.g. a major update),
  // so only the version the app reports after the restart proves the update happened.
  onLog(`[app-updater] Update accepted. Waiting for ${appName} to report ${newVersion}...\n`)
  const statusUrl = `http://localhost:${port}/api/${ARR_API[appName] || 'v3'}/system/status?apikey=${apiKey}`
  let seen = null
  for (let waited = 0; waited < 180; waited += 10) {
    await sleep(10000)
    const { stdout: st, code: stCode } = await curlInLXC(sshConfig, vmid, statusUrl)
    seen = stCode === 0 ? (st.match(/"version"\s*:\s*"([^"]+)"/) || [])[1] || null : null
    if (seen === newVersion) { onLog(`[app-updater] ${appName} is running ${seen}.\n`); return true }
    onLog(`[app-updater] ${seen ? `Still on ${seen}` : 'Not responding'} (${waited + 10}s)\n`)
  }
  const { code: alive } = await execInLXC(sshConfig, vmid, `systemctl is-active ${appName} 2>/dev/null`)
  onLog(alive === 0
    ? `[app-updater] ${appName} still reports ${seen || 'no version'} after 180s. The update was not installed; see ${appName}'s System > Updates and UpdateLogs.\n`
    : `[app-updater] ${appName} is not running after the update. Check the service and free disk space in CT ${vmid}.\n`)
  return false
}

async function updatePlex(sshConfig, vmid, newVersion, downloadUrl, onLog) {
  if (!downloadUrl) {
    onLog(`[app-updater] Fetching Plex download info...\n`)

    // Detect container architecture
    const { stdout: archOut } = await execInLXC(sshConfig, vmid, 'dpkg --print-architecture')
    const arch = archOut.trim() || 'amd64'
    onLog(`[app-updater] Container architecture: ${arch}\n`)

    const { stdout: jsonOut, code } = await execInLXC(sshConfig, vmid, 'curl -sf --max-time 15 https://plex.tv/api/downloads/5.json')
    if (code !== 0 || !jsonOut.trim()) { onLog(`[app-updater] Could not reach plex.tv\n`); return false }
    try {
      const data = JSON.parse(jsonOut)
      const releases = data?.computer?.Linux?.releases || []
      // Match .deb for correct architecture
      const deb = releases.find(r => r.url?.endsWith('.deb') && r.url.includes(`_${arch}.deb`))
        || releases.find(r => r.url?.endsWith('.deb') && r.url.includes(arch))
        || releases.find(r => r.url?.endsWith('.deb'))
      if (!deb) { onLog(`[app-updater] No .deb found for ${arch}\n`); return false }
      onLog(`[app-updater] Selected: ${deb.url.split('/').pop()}\n`)
      downloadUrl = deb.url
    } catch (e) { onLog(`[app-updater] Parse error: ${e.message}\n`); return false }
  }

  onLog(`[app-updater] Downloading ${downloadUrl}\n`)
  const { code: dlCode } = await execInLXC(sshConfig, vmid, `curl -sfL --max-time 300 "${downloadUrl}" -o /tmp/plex.deb`)
  if (dlCode !== 0) {
    onLog(`[app-updater] Download failed (exit ${dlCode})\n`)
    // curl exit 6 is a name resolution failure — the usual cause is a container
    // that inherited a nameserver only the host can reach.
    if (dlCode === 6) onLog(`[app-updater] Could not resolve the download host — DNS is broken inside CT ${vmid}.\n`)
    return false
  }

  await execInLXC(sshConfig, vmid, 'systemctl stop plexmediaserver 2>/dev/null')
  onLog(`[app-updater] Installing...\n`)
  const code = await execStreamInLXC(sshConfig, vmid, 'dpkg -i /tmp/plex.deb 2>&1', onLog)
  await execInLXC(sshConfig, vmid, 'rm -f /tmp/plex.deb 2>/dev/null')
  if (code === 0) {
    await execInLXC(sshConfig, vmid, 'systemctl start plexmediaserver 2>/dev/null')
    onLog(`[app-updater] Plex updated and started.\n`)
  }
  return code === 0
}

async function updateJellyfin(sshConfig, vmid, onLog) {
  onLog(`[app-updater] Upgrading jellyfin via apt...\n`)
  const code = await execStreamInLXC(sshConfig, vmid, `sh -c 'apt-get install --only-upgrade -y jellyfin && apt-get autoremove -y' 2>&1`, onLog)
  return code === 0
}

async function updateSeerr(sshConfig, vmid, appName, onLog) {
  // A restart does not install anything. Overseerr and Jellyseerr update through
  // their Community Scripts helper, so run that or say plainly that Hive cannot.
  const { updates } = await detectCommunityUpdate(sshConfig, vmid)
  const pending = updates.find(u => u.status === 'pending')
  if (!pending) {
    onLog(`[app-updater] Hive found no Community Scripts update for ${appName}. Update it from its own settings page or run update in the container.\n`)
    return false
  }
  return updateCommunity(sshConfig, vmid, pending, onLog)
}

async function updateViaApt(sshConfig, vmid, packageName, onLog) {
  onLog(`[app-updater] Upgrading ${packageName} via apt...\n`)
  const code = await execStreamInLXC(sshConfig, vmid, `sh -c 'apt-get install --only-upgrade -y ${packageName} && apt-get autoremove -y' 2>&1`, onLog)
  return code === 0
}
