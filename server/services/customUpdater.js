export const CUSTOM_UPDATER = '/etc/proxmox-hive/hive-update'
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

export function trustedUpdaterStat(output) {
  const lines = output.trim().split('\n')
  if (lines.length !== 3) return false
  return lines.every((line, i) => {
    const m = line.match(/^(\d+) ([0-7]{3,4}) (.+)$/)
    if (!m || m[1] !== '0') return false
    const mode = parseInt(m[2], 8)
    return !(mode & 0o022) && (i < 2 ? m[3] === 'directory' : m[3] === 'regular file' && Boolean(mode & 0o111))
  })
}

export async function detectCustomUpdates(ssh, vmid, execute) {
  const probe = await execute(ssh, vmid, `sh -c 'if [ -e ${CUSTOM_UPDATER} ] || [ -L ${CUSTOM_UPDATER} ]; then LC_ALL=C stat -c "%u %a %F" -- /etc /etc/proxmox-hive ${CUSTOM_UPDATER}; else echo absent; fi'`)
  if (probe.code === 0 && probe.stdout.trim() === 'absent') return null
  const unknown = reason => ({ updates: [], statuses: [{ name: 'custom-updater', displayName: 'Custom updater', status: 'unknown', reason, source: 'app-api', appType: 'custom' }] })
  if (probe.code !== 0 || !trustedUpdaterStat(probe.stdout)) return unknown('Custom updater must be a root-owned executable regular file in root-owned, non-writable directories.')
  const result = await execute(ssh, vmid, `timeout -k 2s 25s ${CUSTOM_UPDATER} --check`)
  if (result.code !== 0) return unknown(`Custom updater check exited with code ${result.code}.`)
  try {
    const statuses = parseCustomCheck(result.stdout)
    return { updates: statuses.filter(item => item.status === 'pending'), statuses }
  } catch (error) {
    return unknown(error.message)
  }
}

export function customApplyCommand(id) {
  if (typeof id !== 'string' || !ID.test(id)) throw new Error('Invalid custom update ID.')
  return `${CUSTOM_UPDATER} --apply ${id}`
}

export function confirmedCustomUpdate(result, requested) {
  return result?.updates.find(item => item.id === requested.id && item.name === requested.name &&
    item.currentVersion === requested.currentVersion && item.newVersion === requested.newVersion)
}
