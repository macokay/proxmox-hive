export const CUSTOM_UPDATERS = '/etc/proxmox-hive/updaters/'
const ID = /^[a-z0-9][a-z0-9._-]{0,62}$/
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 128 && !/[\x00-\x1f\x7f]/.test(value)

export function customReleaseNotes(value) {
  if (!value || typeof value !== 'object') return undefined
  if (value.type === 'github' && typeof value.repo === 'string' &&
      /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(value.repo) &&
      !['.', '..'].includes(value.repo.split('/')[1]) &&
      (value.tagPrefix == null || (typeof value.tagPrefix === 'string' && /^[A-Za-z0-9._-]{0,64}$/.test(value.tagPrefix)))) {
    return { type: 'github', repo: value.repo, tagPrefix: value.tagPrefix || '' }
  }
  if (value.type === 'link' && typeof value.url === 'string' && value.url.length <= 2048) {
    try {
      const url = new URL(value.url)
      if (url.protocol === 'https:' && !url.username && !url.password) return { type: 'link', url: url.href }
    } catch { }
  }
  return undefined
}

// This is an opt-in protocol. Only a root-owned executable at the fixed path
// is invoked, and checks never invoke the apply operation.
export function parseCustomCheck(output) {
  if (typeof output !== 'string' || Buffer.byteLength(output) > 65536) throw new Error('Custom updater response is too large.')
  let data
  try { data = JSON.parse(output) } catch { throw new Error('Custom updater did not return valid JSON.') }
  if (data?.schema !== 1 || !Array.isArray(data.updates) || data.updates.length > 32) throw new Error('Unsupported custom updater response schema.')
  const seen = new Set()
  return data.updates.map(item => {
    if (!item || typeof item.id !== 'string' || !ID.test(item.id) || seen.has(item.id)) throw new Error('Invalid or duplicate custom update ID.')
    seen.add(item.id)
    if (!['pending', 'current', 'unknown'].includes(item.status)) throw new Error('Invalid custom update status.')
    if (item.status !== 'unknown' && (!text(item.currentVersion) || !text(item.newVersion))) throw new Error('Missing custom update versions.')
    if (item.status === 'current' && item.currentVersion !== item.newVersion) throw new Error('Current versions must match.')
    if (item.status === 'pending' && item.currentVersion === item.newVersion) throw new Error('Pending versions must differ.')
    return {
      name: `custom:${item.id}`, id: item.id, displayName: text(item.name) ? item.name : item.id,
      currentVersion: text(item.currentVersion) ? item.currentVersion : 'unknown',
      newVersion: text(item.newVersion) ? item.newVersion : 'unknown',
      status: item.status, ...(text(item.reason) ? { reason: item.reason } : {}),
      source: 'app-api', appType: 'custom', ...(customReleaseNotes(item.releaseNotes) ? { releaseNotes: customReleaseNotes(item.releaseNotes) } : {}),
    }
  })
}

// Discover only files in the fixed, trusted directory. Validate names before
// constructing any command, and re-check permissions before every invocation.
export function customApplyCommand(id) {
  if (typeof id !== 'string' || !ID.test(id)) throw new Error('Invalid custom update ID.')
  return `${CUSTOM_UPDATERS}${id} --apply`
}

export async function detectCustomUpdates(ssh, vmid, execute) {
  const unknown = (reason, id = 'updater') => ({
    name: `custom:${id}`, id, displayName: id, currentVersion: 'unknown',
    newVersion: 'unknown', status: 'unknown', reason, source: 'app-api', appType: 'custom'
  })
  // One SSH command reads directory and file metadata. Checks run separately.
  // Only validated filenames are emitted, so delimiters cannot be injected.
  const scan = `sh -c 'export LC_ALL=C
    dir=${CUSTOM_UPDATERS}
    if [ ! -e "$dir" ] && [ ! -L "$dir" ]; then echo absent; exit 0; fi
    stat -c "D %u %a %F" -- /etc /etc/proxmox-hive "${'$'}{dir%/}" || exit 1
    n=0
    for f in "$dir"*; do
      [ -e "$f" ] || [ -L "$f" ] || continue
      id=${'$'}{f##*/}
      case "$id" in ""|[!a-z0-9]*|*[!a-z0-9._-]*) continue;; esac
      [ "${'$'}{#id}" -le 63 ] || continue
      n=$((n+1))
      [ "$n" -le 32 ] || { echo too-many; exit 1; }
      printf "F %s " "$id"
      stat -c "%u %a %F" -- "$f" || exit 1
    done'`
  const scanResult = await execute(ssh, vmid, scan)
  if (scanResult.code === 0 && scanResult.stdout.trim() === 'absent') return null
  const lines = scanResult.stdout.trim().split('\n')
  const dirs = lines.slice(0, 3)
  if (scanResult.code !== 0 || dirs.length !== 3 || !dirs.every(line => {
    const m = line.match(/^D (\d+) ([0-7]{3,4}) directory$/)
    return m && m[1] === '0' && !(parseInt(m[2], 8) & 0o022)
  })) return { updates: [], statuses: [unknown('Custom updater directories must be root-owned and protected from writes by others.')] }

  const statuses = []
  for (const line of lines.slice(3)) {
    const entry = line.match(/^F ([a-z0-9][a-z0-9._-]{0,62}) (.+)$/)
    if (!entry) continue
    const id = entry[1]
    const path = `${CUSTOM_UPDATERS}${id}`
    const stat = { stdout: entry[2] }
    const m = stat.stdout.trim().match(/^(\d+) ([0-7]{3,4}) regular file$/)
    if (!m || m[1] !== '0' || (parseInt(m[2], 8) & 0o022) || !(parseInt(m[2], 8) & 0o111)) {
      statuses.push(unknown('Updater must be a root-owned executable regular file, protected from writes by others.', id))
      continue
    }
    const result = await execute(ssh, vmid, `timeout -k 2s 25s ${path} --check`)
    if (result.code !== 0) { statuses.push(unknown(`Custom updater check exited with code ${result.code}.`, id)); continue }
    try {
      const rows = parseCustomCheck(result.stdout)
      if (rows.length !== 1 || rows[0].id !== id) throw new Error('Updater must return exactly one entry matching its filename.')
      statuses.push(rows[0])
    } catch (error) { statuses.push(unknown(error.message, id)) }
  }
  return { updates: statuses.filter(item => item.status === 'pending'), statuses }
}

export function confirmedCustomUpdate(result, requested) {
  return result?.updates.find(item => item.id === requested.id && item.name === requested.name &&
    item.currentVersion === requested.currentVersion && item.newVersion === requested.newVersion)
}
