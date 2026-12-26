import { communityFallback } from './communityFallback.js'
import { createSSHConnection, toVmid } from './ssh.js'
import { communityReleaseTarget } from './communityReleaseParser.js'
import { communityCatalogTarget, catalogVersion, fetchCommunityCatalog } from './communityReleaseCatalog.js'
import { detectCustomUpdates as detectCustomUpdater } from './customUpdater.js'

// ─── SSH helpers ──────────────────────────────────────────────────────────────

async function execInLXC(sshConfig, vmid, cmd) {
  vmid = toVmid(vmid)
  const isRoot = !sshConfig.username || sshConfig.username === 'root'
  const prefix = isRoot ? '' : 'sudo '
  const full = `${prefix}pct exec ${vmid} -- ${cmd}`
  const conn = await createSSHConnection(sshConfig)
  return new Promise((resolve, reject) => {
    let stdout = '', stderr = ''
    conn.exec(full, (err, stream) => {
      if (err) { conn.end(); return reject(err) }
      stream.on('data', d => { stdout += d })
      stream.stderr.on('data', d => { stderr += d })
      stream.on('close', code => { conn.end(); resolve({ stdout, stderr, code }) })
    })
  })
}

export async function detectCustomUpdates(sshConfig, vmid) {
  return detectCustomUpdater(sshConfig, vmid, execInLXC)
}

// Write content via base64 to avoid all quoting issues
async function writeFileInLXC(sshConfig, vmid, path, content) {
  const b64 = Buffer.from(content).toString('base64')
  const { code } = await execInLXC(sshConfig, vmid, `sh -c "echo ${b64} | base64 -d > ${path}"`)
  return code === 0
}

// Run curl inside LXC via base64 script
async function curlInLXC(sshConfig, vmid, url) {
  const script = `curl -sf --max-time 10 "${url}"`
  const b64 = Buffer.from(script).toString('base64')
  const scriptPath = `/tmp/pxd_curl.sh`
  await execInLXC(sshConfig, vmid, `sh -c "echo ${b64} | base64 -d > ${scriptPath}"`)
  const { stdout, code } = await execInLXC(sshConfig, vmid, `sh ${scriptPath}`)
  await execInLXC(sshConfig, vmid, `rm -f ${scriptPath} 2>/dev/null`)
  return { stdout, code }
}

// ─── *arr config finder ────────────────────────────────────────────────────────

async function findArrConfig(sshConfig, vmid, appName) {
  const candidates = [
    `/var/lib/${appName}/config.xml`,
    `/home/${appName}/.config/${appName.charAt(0).toUpperCase() + appName.slice(1)}/config.xml`,
    `/data/config.xml`,
    `/config/config.xml`,
    `/opt/${appName}/config.xml`,
  ]
  for (const path of candidates) {
    const { stdout, code } = await execInLXC(sshConfig, vmid, `cat "${path}" 2>/dev/null`)
    if (code === 0 && stdout.includes('<ApiKey>')) return stdout
  }
  return null
}

// ─── Check functions ──────────────────────────────────────────────────────────

async function checkArrApp(sshConfig, vmid, appName, defaultPort) {
  const { code: activeCode } = await execInLXC(sshConfig, vmid, `systemctl is-active ${appName} 2>/dev/null`)
  if (activeCode !== 0) return []

  const xml = await findArrConfig(sshConfig, vmid, appName)
  if (!xml) return []

  const apiKey = (xml.match(/<ApiKey>([^<]+)<\/ApiKey>/) || [])[1]
  const port = parseInt((xml.match(/<Port>([^<]+)<\/Port>/) || [])[1]) || defaultPort
  if (!apiKey) return []

  const { stdout, code } = await curlInLXC(sshConfig, vmid, `http://localhost:${port}/api/${ARR_API[appName]}/update?apikey=${apiKey}`)
  if (code !== 0 || !stdout.trim()) return []

  try {
    const updates = JSON.parse(stdout)
    if (!Array.isArray(updates) || updates.length === 0) return []
    const latest = updates[0]
    // installed: true = already on latest, no update needed
    // installed: false = update available
    if (latest.installed) return []
    const currentEntry = updates.find(u => u.installed) || null
    return [{ name: appName, currentVersion: currentEntry?.version || 'unknown', newVersion: latest.version, source: 'app-api', appType: 'arr' }]
  } catch { return [] }
}

async function checkPlex(sshConfig, vmid) {
  const { stdout: dpkgOut, code } = await execInLXC(sshConfig, vmid, `dpkg-query -W -f='\${Version}' plexmediaserver 2>/dev/null`)
  if (code !== 0 || !dpkgOut.trim()) return []
  const installedVersion = dpkgOut.trim()

  const { stdout: jsonOut, code: curlCode } = await curlInLXC(sshConfig, vmid, 'https://plex.tv/api/downloads/5.json')
  if (curlCode !== 0 || !jsonOut.trim()) return []

  try {
    const data = JSON.parse(jsonOut)
    const latestVersion = data?.computer?.Linux?.version
    if (!latestVersion) return []
    if (latestVersion !== installedVersion && versionIsNewer(latestVersion, installedVersion)) {
      const releases = data?.computer?.Linux?.releases || []
      const { stdout: archOut } = await execInLXC(sshConfig, vmid, 'dpkg --print-architecture')
      const arch = archOut.trim() || 'amd64'
      const deb = releases.find(r => r.url?.endsWith('.deb') && r.url.includes(`_${arch}.deb`))
        || releases.find(r => r.url?.endsWith('.deb') && r.url.includes(arch))
        || releases.find(r => r.url?.endsWith('.deb'))
      return [{ name: 'plexmediaserver', currentVersion: installedVersion, newVersion: latestVersion, downloadUrl: deb?.url || null, source: 'app-api', appType: 'plex' }]
    }
  } catch { }
  return []
}

async function checkJellyfin(sshConfig, vmid) {
  const { code } = await execInLXC(sshConfig, vmid, 'systemctl is-active jellyfin 2>/dev/null')
  if (code !== 0) return []
  const { stdout: apiOut, code: apiCode } = await curlInLXC(sshConfig, vmid, 'http://localhost:8096/System/Info/Public')
  if (apiCode !== 0 || !apiOut.trim()) return []
  try {
    const info = JSON.parse(apiOut)
    const { stdout: ghOut, code: ghCode } = await curlInLXC(sshConfig, vmid, 'https://api.github.com/repos/jellyfin/jellyfin/releases/latest')
    if (ghCode !== 0 || !ghOut.trim()) return []
    const release = JSON.parse(ghOut)
    const latestVersion = release.tag_name?.replace(/^v/, '')
    if (latestVersion && info.Version && versionIsNewer(latestVersion, info.Version)) {
      return [{ name: 'jellyfin', currentVersion: info.Version, newVersion: latestVersion, source: 'app-api', appType: 'jellyfin' }]
    }
  } catch { }
  return []
}

async function checkSeerr(sshConfig, vmid) {
  for (const [appName, port] of [['overseerr', 5055], ['jellyseerr', 5055]]) {
    const { code } = await execInLXC(sshConfig, vmid, `systemctl is-active ${appName} 2>/dev/null`)
    if (code !== 0) continue
    const { stdout, code: apiCode } = await curlInLXC(sshConfig, vmid, `http://localhost:${port}/api/v1/status`)
    if (apiCode !== 0 || !stdout.trim()) continue
    try {
      const status = JSON.parse(stdout)
      if (status.updateAvailable) return [{ name: appName, currentVersion: status.version, newVersion: 'available', source: 'app-api', appType: 'overseerr' }]
    } catch { }
  }
  return []
}

const ARR_PORTS = { sonarr: 8989, radarr: 7878, prowlarr: 9696, lidarr: 8686, readarr: 8787 }

const ARR_API = { sonarr: 'v3', radarr: 'v3', prowlarr: 'v1', lidarr: 'v1', readarr: 'v1' }

const SERVICE_REGISTRY = {
  'sonarr':          (sc, vmid) => checkArrApp(sc, vmid, 'sonarr',   ARR_PORTS.sonarr),
  'radarr':          (sc, vmid) => checkArrApp(sc, vmid, 'radarr',   ARR_PORTS.radarr),
  'prowlarr':        (sc, vmid) => checkArrApp(sc, vmid, 'prowlarr', ARR_PORTS.prowlarr),
  'lidarr':          (sc, vmid) => checkArrApp(sc, vmid, 'lidarr',   ARR_PORTS.lidarr),
  'readarr':         (sc, vmid) => checkArrApp(sc, vmid, 'readarr',  ARR_PORTS.readarr),
  'plexmediaserver': (sc, vmid) => checkPlex(sc, vmid),
  'jellyfin':        (sc, vmid) => checkJellyfin(sc, vmid),
  'overseerr':       (sc, vmid) => checkSeerr(sc, vmid),
  'jellyseerr':      (sc, vmid) => checkSeerr(sc, vmid),
}

// Detection follows PATH but reads the winning command as data. It never invokes
// `update`, sources a helper, or evaluates a Community Scripts file.
async function effectiveUpdateCommand(sshConfig, vmid) {
  const { stdout, code } = await execInLXC(sshConfig, vmid,
    `sh -c 'p=$(command -v update 2>/dev/null) || exit 127; printf "%s\\n" "$p"; [ -f "$p" ] && cat -- "$p"'`
  )
  if (code !== 0 || !stdout.trim()) return null
  const nl = stdout.indexOf('\n')
  if (nl < 0) return null
  return { path: stdout.slice(0, nl).trim(), text: stdout.slice(nl + 1) }
}

const OFFICIAL_SCRIPT_REPOS = new Set(['ProxmoxVE', 'DevScripts', 'ProxmoxVED'])

function officialScriptBase(base) {
  try {
    const url = new URL(base)
    const parts = url.pathname.split('/').filter(Boolean)
    if (url.hostname === 'raw.githubusercontent.com' && parts[0] === 'community-scripts' && OFFICIAL_SCRIPT_REPOS.has(parts[1]) && parts[2]) {
      const branch = parts[2] === 'refs' && ['heads', 'tags'].includes(parts[3]) ? parts[4] : parts[2]
      if (!branch) return null
      return `https://raw.githubusercontent.com/${parts[0]}/${parts[1]}/${branch}`
    }
    if (url.hostname === 'git.community-scripts.org' && parts[0] === 'community-scripts' && OFFICIAL_SCRIPT_REPOS.has(parts[1])) {
      const repo = parts[1]
      const raw = parts.indexOf('raw')
      const ref = raw >= 0 && ['branch', 'tag', 'commit'].includes(parts[raw + 1]) ? raw + 2 : -1
      const branch = ref >= 0 ? parts[ref] : 'main'
      return `https://raw.githubusercontent.com/community-scripts/${repo}/${branch}`
    }
  } catch { }
  return null
}

function communityBootstrapInfo(text) {
  const value = name => text.match(new RegExp(`^\\s*export\\s+${name}=["']([^"']+)["']\\s*$`, 'm'))?.[1]
  const scriptUrl = text.match(/https?:\/\/(?:raw\.githubusercontent\.com|git\.community-scripts\.org)\/[^\s"'`]+\/ct\/([A-Za-z0-9._-]+)\.sh/)?.[0]
  let base = value('COMMUNITY_SCRIPTS_URL')
  let scriptName = value('UPDATE_SCRIPT_NAME')
  if (scriptUrl) {
    scriptName ||= scriptUrl.match(/\/ct\/([^/]+)\.sh/)?.[1]
    base ||= scriptUrl.slice(0, scriptUrl.indexOf('/ct/'))
  }
  const officialBase = base && officialScriptBase(base)
  const slug = value('SCRIPT_SLUG')
  const helperBootstrap = /misc\/update\.sh/.test(text) && /bash\s+-c\s+["']\$_cs_helper["']/.test(text)
  const legacyBootstrap = Boolean(
    (scriptUrl && /bash\s+-c[\s\S]{0,240}(?:curl|wget)[\s\S]{0,240}\/ct\/[A-Za-z0-9._-]+\.sh/.test(text)) ||
    (scriptName && /bash\s+-c[\s\S]{0,240}(?:curl|wget)[\s\S]{0,240}\/ct\/["'${]*UPDATE_SCRIPT_NAME/.test(text))
  )
  return officialBase && scriptName && (helperBootstrap || legacyBootstrap)
    ? { base: officialBase, scriptName, slug, scriptUrl }
    : null
}

function parseVersionComponent(value) {
  const m = String(value || '').match(/^(?:release-)?v?(\d+(?:\.\d+){1,3})(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/i)
  if (!m) return null
  return { core: m[1].split('.').map(Number), pre: m[2] ? m[2].split('.') : null }
}

function comparableVersion(value, tagPrefix = '') {
  let raw = String(value || '').trim()
  // A name prefix ("release-", "app@") is not part of the version. A prefix that
  // starts with a version number ("v5.") only selects a release line, and the
  // installed marker keeps those digits, so stripping it would compare 3.1 with 5.3.1.
  if (tagPrefix && !/^[vV]?\d/.test(tagPrefix) && raw.startsWith(tagPrefix)) raw = raw.slice(tagPrefix.length)
  const components = raw.split('_')
  if (components.some(part => !part)) return null
  const parsed = components.map(parseVersionComponent)
  return parsed.every(Boolean) ? parsed : null
}

function compareVersionComponents(a, b) {
  for (let i = 0; i < Math.max(a.core.length, b.core.length); i++) {
    const diff = (a.core[i] || 0) - (b.core[i] || 0)
    if (diff) return Math.sign(diff)
  }
  if (!a.pre && !b.pre) return 0
  if (!a.pre) return 1
  if (!b.pre) return -1
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    if (a.pre[i] == null) return -1
    if (b.pre[i] == null) return 1
    const na = /^\d+$/.test(a.pre[i]), nb = /^\d+$/.test(b.pre[i])
    if (na && nb) { const diff = Number(a.pre[i]) - Number(b.pre[i]); if (diff) return Math.sign(diff) }
    else if (na !== nb) return na ? -1 : 1
    else if (a.pre[i] !== b.pre[i]) return a.pre[i] < b.pre[i] ? -1 : 1
  }
  return 0
}

function compareCommunityVersionsDetailed(a, b, tagPrefix = '') {
  const pa = comparableVersion(a, tagPrefix), pb = comparableVersion(b, tagPrefix)
  if (!pa || !pb) return { comparison: null, reason: 'One or both release labels are not supported version formats.' }
  if (pa.length !== pb.length) return { comparison: null, reason: `Compound version component count differs (${pa.length} vs ${pb.length}).` }
  const directions = pa.map((component, i) => compareVersionComponents(component, pb[i]))
  if (directions.includes(1) && directions.includes(-1)) {
    return { comparison: null, reason: 'Compound version components move in opposite directions; update safety cannot be established.' }
  }
  return { comparison: directions.includes(1) ? 1 : directions.includes(-1) ? -1 : 0 }
}

export function compareCommunityVersions(a, b, tagPrefix = '') {
  return compareCommunityVersionsDetailed(a, b, tagPrefix).comparison
}

async function fetchCommunityScript(url) {
  const response = await fetch(
    url,
    { signal: AbortSignal.timeout(15000), redirect: 'error' }
  )
  if (!response.ok) return null
  let size = 0
  const chunks = []
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > 1024 * 1024) return null
    chunks.push(Buffer.from(chunk))
  }
  return Buffer.concat(chunks).toString('utf8')
}

// Newest stable release in a tag channel, or why it cannot be named safely.
// Pre-releases and drafts never count: the helper deploys the stable release.
export function pickChannelRelease(data, tagPrefix = '') {
  const releases = data.filter(release => !release.draft && !release.prerelease && release.tag_name?.startsWith(tagPrefix))
  if (!releases.length) return { error: `No GitHub releases match tag channel "${tagPrefix}".` }
  // The channel is comparable only when every candidate tag has a supported
  // version form; otherwise choosing one could disagree with the helper.
  const ordered = releases.map(release => ({ release, parsed: comparableVersion(release.tag_name, tagPrefix) }))
  if (ordered.some(item => !item.parsed)) return { error: `The "${tagPrefix}" channel contains tags that cannot be compared reliably.` }
  for (let i = 0; i < releases.length; i++) {
    for (let j = i + 1; j < releases.length; j++) {
      const comparison = compareCommunityVersionsDetailed(releases[i].tag_name, releases[j].tag_name, tagPrefix)
      if (comparison.comparison == null) return { error: `Cannot order releases in the "${tagPrefix}" channel: ${comparison.reason}` }
    }
  }
  ordered.sort((a, b) => compareCommunityVersions(a.release.tag_name, b.release.tag_name, tagPrefix))
  const newestByVersion = ordered.at(-1).release
  const newestByReleaseOrder = releases[0]
  if (compareCommunityVersions(newestByVersion.tag_name, newestByReleaseOrder.tag_name, tagPrefix) !== 0) {
    return { error: `Release order and version order disagree in the "${tagPrefix}" channel.` }
  }
  return { version: newestByReleaseOrder.tag_name }
}

async function communityRelease(target) {
  if (target.pinned) {
    const url = `https://api.github.com/repos/${target.repo}/releases/tags/${encodeURIComponent(target.pinned)}`
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(15000), headers: githubHeaders() })
      if (!response.ok) return { error: `Pinned GitHub release ${target.pinned} in ${target.repo} returned HTTP ${response.status}.` }
      const data = await response.json()
      return data.tag_name ? { version: data.tag_name, repo: target.repo, tagPrefix: target.tagPrefix } : { error: `Pinned release ${target.pinned} has no tag name.` }
    } catch (error) { return { error: `Pinned release lookup failed: ${error.message}` } }
  }
  try {
    const url = target.tagPrefix
      ? `https://api.github.com/repos/${target.repo}/releases?per_page=100`
      : `https://api.github.com/repos/${target.repo}/releases/latest`
    const response = await fetch(url, { signal: AbortSignal.timeout(15000), headers: githubHeaders() })
    if (!response.ok) return { error: `GitHub release lookup for ${target.repo} returned HTTP ${response.status}.` }
    const data = await response.json()
    if (!Array.isArray(data)) {
      return data.tag_name ? { repo: target.repo, version: data.tag_name, tagPrefix: target.tagPrefix } : { error: 'GitHub latest release response has no tag name.' }
    }
    const picked = pickChannelRelease(data, target.tagPrefix)
    return picked.error ? picked : { repo: target.repo, version: picked.version, tagPrefix: target.tagPrefix }
  } catch (error) { return { error: `GitHub release lookup for ${target.repo} failed: ${error.message}` } }
}

function githubHeaders() {
  return { 'User-Agent': 'Proxmox-Hive', Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }
}

// The name of the app a container's old tteck `update` command pulls, or null.
export function legacyHelperName(text) {
  const m = String(text || '').match(/https:\/\/(?:github\.com\/tteck\/Proxmox\/raw|raw\.githubusercontent\.com\/tteck\/Proxmox)\/[^\s"')]*\/ct\/([A-Za-z0-9._-]+)\.sh/)
  return m ? m[1] : null
}

export async function detectCommunityUpdate(sshConfig, vmid) {
  const command = await effectiveUpdateCommand(sshConfig, vmid)
  if (!command) return { slug: null, updates: [], statuses: [] }
  const bootstrap = communityBootstrapInfo(command.text)
  // A PATH-preferred custom updater owns the command. Do not infer the hidden
  // /usr/bin Community Scripts helper or claim its app as installed.
  if (!bootstrap) {
    // Containers made with the retired tteck scripts pull ct/<app>.sh from a repo
    // that no longer matches today's helpers, and leave no version marker to read.
    const legacy = legacyHelperName(command.text)
    if (!legacy) return { slug: null, updates: [], statuses: [] }
    return { slug: legacy, updates: [], statuses: [{
      name: legacy, currentVersion: 'unknown', newVersion: 'unknown', status: 'unknown', source: 'app-api',
      appType: 'community', slug: legacy,
      reason: 'This container was made with the old tteck script, which leaves no version Hive can read. Recreate it with the current Community Scripts to get update checks.',
    }] }
  }
  const unknown = reason => ({ slug: bootstrap.slug || bootstrap.scriptName, updates: [], statuses: [{
    name: bootstrap.slug || bootstrap.scriptName, currentVersion: 'unknown', newVersion: 'unknown',
    status: 'unknown', reason, source: 'app-api', appType: 'community', slug: bootstrap.slug || bootstrap.scriptName,
  }] })
  try {
    const script = await fetchCommunityScript(`${bootstrap.base}/ct/${bootstrap.scriptName}.sh`)
    if (!script) return unknown(`Could not read official ${bootstrap.scriptName}.sh from ${bootstrap.base}.`)
    const target = communityReleaseTarget(script, bootstrap.slug || bootstrap.scriptName)
    if (target.error) {
      const catalog = communityCatalogTarget(script)
      if (!catalog) {
        const identity = bootstrap.slug || bootstrap.scriptName
        const fallback = await communityFallback(script, identity, cmd => execInLXC(sshConfig, vmid, cmd))
        if (fallback) return { slug: identity, updates: [], statuses: [{
          ...fallback, name: identity, slug: identity, source: 'app-api', appType: 'community'
        }] }
        return unknown(target.error)
      }
      const markerRead = await execInLXC(sshConfig, vmid, `cat -- /root/.${catalog.marker} 2>/dev/null`)
      const currentVersion = markerRead.code === 0 ? markerRead.stdout.trim() : null
      if (!currentVersion) return unknown(`Application version marker /root/.${catalog.marker} is missing or empty.`)
      let architecture = ''
      if (catalog.needsArch) {
        const arch = await execInLXC(sshConfig, vmid, 'dpkg --print-architecture')
        architecture = arch.code === 0 ? arch.stdout.trim() : ''
      }
      const html = await fetchCommunityCatalog(catalog.url)
      const release = catalogVersion(html, catalog, architecture)
      if (release.error) return unknown(release.error)
      const comparison = compareCommunityVersionsDetailed(release.version, currentVersion)
      if (comparison.comparison == null) return unknown(comparison.reason)
      const status = comparison.comparison > 0 ? 'pending' : 'current'
      const identity = bootstrap.slug || catalog.marker
      const item = { name: catalog.marker, currentVersion, newVersion: release.version, status, source: 'app-api', appType: 'community', slug: identity, updatePath: command.path }
      return { slug: identity, updates: status === 'pending' ? [item] : [], statuses: [item] }
    }
    const marker = target.marker
    const markerRead = await execInLXC(sshConfig, vmid, `cat -- /root/.${marker} 2>/dev/null`)
    const currentVersion = markerRead.code === 0 ? markerRead.stdout.trim() : null
    if (!currentVersion) return unknown(`Application version marker /root/.${marker} is missing or empty.`)
    const release = await communityRelease(target)
    if (!release.version) return unknown(release.error || 'The helper release target could not be determined.')
    const comparison = compareCommunityVersions(release.version, currentVersion, target.tagPrefix)
    if (comparison == null) {
      const detail = compareCommunityVersionsDetailed(release.version, currentVersion, target.tagPrefix)
      return unknown(`Cannot compare marker "${currentVersion}" with target "${release.version}" in channel "${target.tagPrefix || 'latest'}": ${detail.reason}`)
    }
    const identity = bootstrap.slug || target.marker
    const status = target.pinned ? (comparison === 0 ? 'current' : 'pending') : (comparison > 0 ? 'pending' : 'current')
    const item = { name: target.marker, currentVersion, newVersion: release.version, status, source: 'app-api', appType: 'community', slug: identity, updatePath: command.path, tagPrefix: target.tagPrefix, releaseNotes: { type: 'github', repo: target.repo, tagPrefix: target.tagPrefix || '' } }
    return { slug: identity, updates: status === 'pending' ? [item] : [], statuses: [item] }
  } catch (error) {
    return unknown(`Community Scripts check failed: ${error.message}`)
  }
}

export async function detectAppUpdates(vmid, site) {
  const sshConfig = site.ssh
  const custom = await detectCustomUpdates(sshConfig, vmid)
  const appUpdates = []
  const community = await detectCommunityUpdate(sshConfig, vmid)

  const { stdout, code } = await execInLXC(sshConfig, vmid,
    'systemctl list-units --type=service --state=running --no-legend --plain 2>/dev/null'
  )
  if (code !== 0) return mergeCustomUpdates(custom, community)

  const runningServices = stdout.split('\n')
    .map(line => line.trim().split(/\s+/)[0]?.replace('.service', ''))
    .filter(Boolean)

  const toCheck = [...new Set(runningServices.filter(svc => SERVICE_REGISTRY[svc]))]

  await Promise.allSettled(
    toCheck.map(async svc => {
      try {
        const results = await SERVICE_REGISTRY[svc](sshConfig, vmid)
        appUpdates.push(...results)
      } catch { }
    })
  )

  // A native API/official feed is more reliable than reverse engineering a
  // Community Script helper. Do not show a duplicate unknown row in that case.
  const keepCommunity = item => {
    const identities = [item.slug, item.name].filter(Boolean).map(value => value.toLowerCase().replace(/[^a-z0-9]/g, ''))
    return !runningServices.some(svc => SERVICE_REGISTRY[svc] && identities.some(identity =>
      identity.length >= 4 && (svc.includes(identity) || identity.includes(svc))
    ))
  }
  appUpdates.push(...community.updates.filter(keepCommunity))

  return mergeCustomUpdates(custom, { updates: appUpdates, statuses: community.statuses.filter(keepCommunity) })
}

// Match stable application IDs, not display names or the container name.
export function mergeCustomUpdates(custom, detected) {
  if (!custom) return detected
  const normalize = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '')
  const ids = new Set(custom.statuses.map(item => normalize(item.id)).filter(Boolean))
  const keep = item => ![item.slug, item.name].filter(Boolean).some(value => ids.has(normalize(value)))
  return {
    updates: [...detected.updates.filter(keep), ...custom.updates],
    statuses: [...detected.statuses.filter(keep), ...custom.statuses],
  }
}

// ─── Update functions (used by appUpdater.js) ─────────────────────────────────

export { execInLXC, curlInLXC, writeFileInLXC, findArrConfig, ARR_PORTS, ARR_API }

function versionIsNewer(a, b) {
  if (!a || !b) return false
  const parse = v => v.replace(/[-+].*$/, '').split('.').map(n => parseInt(n) || 0)
  const pa = parse(String(a)), pb = parse(String(b))
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0)
    if (diff !== 0) return diff > 0
  }
  return false
}
