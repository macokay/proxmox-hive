export const CUSTOM_UPDATERS = '/etc/proxmox-hive/updaters/'
export const LEGACY_CUSTOM_UPDATER = '/etc/proxmox-hive/hive-update'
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
export function customApplyCommand(id, legacy = false) {
  if (typeof id !== 'string' || !ID.test(id)) throw new Error('Invalid custom update ID.')
  return legacy ? `${LEGACY_CUSTOM_UPDATER} --apply ${id}` : `${CUSTOM_UPDATERS}${id} --apply`
}

const unknown = (reason, id = 'updater', legacy = false) => ({
  name: `custom:${id}`, id, displayName: id, currentVersion: 'unknown',
  newVersion: 'unknown', status: 'unknown', reason, source: 'app-api', appType: 'custom',
  ...(legacy ? { legacy: true } : {}),
})

const validDir = line => {
  const m = line.match(/^(\d+) ([0-7]{3,4}) directory$/)
  return m && m[1] === '0' && !(parseInt(m[2], 8) & 0o022)
}
const validExecutable = line => {
  const m = line.match(/^(\d+) ([0-7]{3,4}) regular file$/)
  return m && m[1] === '0' && !(parseInt(m[2], 8) & 0o022) && (parseInt(m[2], 8) & 0o111)
}

function mergeUpdaters(legacyRows, appRows) {
  const merged = new Map()
  for (const row of legacyRows) merged.set(row.id, row)
  for (const row of appRows) merged.set(row.id, row)
  const statuses = [...merged.values()]
  return { updates: statuses.filter(item => item.status === 'pending'), statuses }
}

export async function detectCustomUpdates(ssh, vmid, execute) {
  // One SSH command reads directory and file metadata and runs every trusted
  // read-only check. The shell validates permissions before invoking a file;
  // the output is validated again below before any result is accepted.
  const scan = `sh -c 'export LC_ALL=C
    dir=${CUSTOM_UPDATERS}
    d=${'$'}{dir%/}
    legacy=${LEGACY_CUSTOM_UPDATER}
    safe() {
      p=${'$'}1; want=${'$'}2
      m=${'$'}(stat -c "%u %a %F" -- "${'$'}p" 2>/dev/null) || return 1
      set -- ${'$'}m
      [ "${'$'}1" = 0 ] || return 1
      case "${'$'}2" in *[!0-7]*) return 1;; esac
      mode=${'$'}((0${'$'}2))
      [ ${'$'}((mode & 022)) -eq 0 ] || return 1
      [ "${'$'}3${'$'}{4:+ ${'$'}4}" = "${'$'}want" ] || return 1
      if [ "${'$'}want" = "regular file" ]; then [ ${'$'}((mode & 0111)) -ne 0 ] || return 1; fi
      return 0
    }
    hasdir=0
    if [ -e "${'$'}d" ] || [ -L "${'$'}d" ]; then hasdir=1; fi
    haslegacy=0
    if [ -e "${'$'}legacy" ] || [ -L "${'$'}legacy" ]; then haslegacy=1; fi
    if [ "${'$'}hasdir" = 0 ] && [ "${'$'}haslegacy" = 0 ]; then echo absent; exit 0; fi
    printf "D %s\\n" "${'$'}(stat -c "%u %a %F" -- /etc)" || exit 1
    printf "D %s\\n" "${'$'}(stat -c "%u %a %F" -- /etc/proxmox-hive)" || exit 1
    if [ "${'$'}hasdir" = 1 ]; then printf "U %s\\n" "${'$'}(stat -c "%u %a %F" -- "${'$'}d")"; else echo "U absent"; fi
    if [ "${'$'}haslegacy" = 1 ]; then printf "L %s\\n" "${'$'}(stat -c "%u %a %F" -- "${'$'}legacy")"; else echo "L absent"; fi
    baseok=0
    if safe /etc directory && safe /etc/proxmox-hive directory; then baseok=1; fi
    if [ "${'$'}baseok" = 1 ]; then
      if [ "${'$'}hasdir" = 1 ] && safe "${'$'}d" directory; then
        ids=""
        n=0
        for f in "${'$'}dir"*; do
          [ -e "${'$'}f" ] || [ -L "${'$'}f" ] || continue
          id=${'$'}{f##*/}
          case "${'$'}id" in ""|[!a-z0-9]*|*[!a-z0-9._-]*) continue;; esac
          [ "${'$'}{#id}" -le 63 ] || continue
          n=${'$'}((n+1))
          [ "${'$'}n" -le 32 ] || { echo too-many; exit 1; }
          ids="${'$'}ids ${'$'}id"
        done
        for id in ${'$'}ids; do
          f="${'$'}d/${'$'}id"
          printf "F %s %s\\n" "${'$'}id" "${'$'}(stat -c "%u %a %F" -- "${'$'}f")" || exit 1
          if safe "${'$'}f" "regular file"; then
            out=${'$'}(timeout -k 2s 25s "${'$'}f" --check 2>/dev/null)
            code=${'$'}?
            b64=${'$'}(printf "%s" "${'$'}out" | base64 | tr -d "\\n")
            printf "C %s %s %s\\n" "${'$'}id" "${'$'}code" "${'$'}b64"
          fi
        done
      fi
      if [ "${'$'}haslegacy" = 1 ] && safe "${'$'}legacy" "regular file"; then
        out=${'$'}(timeout -k 2s 25s "${'$'}legacy" --check 2>/dev/null)
        code=${'$'}?
        b64=${'$'}(printf "%s" "${'$'}out" | base64 | tr -d "\\n")
        printf "LC %s %s\\n" "${'$'}code" "${'$'}b64"
      fi
    fi'`
  const scanResult = await execute(ssh, vmid, scan)
  if (scanResult.code === 0 && scanResult.stdout.trim() === 'absent') return null
  const lines = scanResult.stdout.trim().split('\n')

  if (scanResult.code !== 0) {
    if (lines.includes('too-many')) {
      return { updates: [], statuses: [unknown('Too many custom updaters: the maximum is 32 per container.')] }
    }
    return { updates: [], statuses: [unknown('Custom updater directories must be root-owned and protected from writes by others.')] }
  }
  const dirLines = lines.filter(line => line.startsWith('D ')).map(line => line.slice(2))
  if (dirLines.length !== 2 || !dirLines.every(validDir)) {
    return { updates: [], statuses: [unknown('Custom updater directories must be root-owned and protected from writes by others.')] }
  }

  const appStatuses = []
  const legacyStatuses = []
  const uLine = lines.find(line => line.startsWith('U '))
  const uMeta = uLine?.slice(2)
  if (uMeta !== 'absent' && !validDir(uMeta || '')) {
    appStatuses.push(unknown('Custom updater directories must be root-owned and protected from writes by others.'))
  }
  const lLine = lines.find(line => line.startsWith('L '))
  const lMeta = lLine?.slice(2)
  const legacyValid = lMeta && lMeta !== 'absent' && validExecutable(lMeta)
  if (lMeta && lMeta !== 'absent' && !legacyValid) {
    legacyStatuses.push(unknown('The legacy hive-update must be a root-owned executable regular file, protected from writes by others.', 'hive-update', true))
  }

  const checks = new Map()
  for (const line of lines) {
    const m = line.match(/^C ([a-z0-9][a-z0-9._-]{0,62}) (\d+) ?([A-Za-z0-9+/=]*)$/)
    if (m) checks.set(m[1], { code: Number(m[2]), b64: m[3] })
  }
  for (const line of lines) {
    const entry = line.match(/^F ([a-z0-9][a-z0-9._-]{0,62}) (.+)$/)
    if (!entry) continue
    const id = entry[1]
    if (!validExecutable(entry[2])) {
      appStatuses.push(unknown('Updater must be a root-owned executable regular file, protected from writes by others.', id))
      continue
    }
    const check = checks.get(id)
    if (!check) {
      appStatuses.push(unknown('Custom updater check did not run.', id))
      continue
    }
    if (check.code !== 0) {
      appStatuses.push(unknown(`Custom updater check exited with code ${check.code}.`, id))
      continue
    }
    try {
      const rows = parseCustomCheck(Buffer.from(check.b64, 'base64').toString('utf8'))
      if (rows.length !== 1 || rows[0].id !== id) throw new Error('Updater must return exactly one entry matching its filename.')
      appStatuses.push(rows[0])
    } catch (error) { appStatuses.push(unknown(error.message, id)) }
  }

  const legacyLine = lines.find(line => line.startsWith('LC '))
  if (legacyLine) {
    const m = legacyLine.match(/^LC (\d+) ?([A-Za-z0-9+/=]*)$/)
    if (!legacyValid) {
      if (!lMeta || lMeta === 'absent') legacyStatuses.push(unknown('Legacy updater check did not run.', 'hive-update', true))
    } else if (!m) {
      legacyStatuses.push(unknown('Invalid legacy updater response.', 'hive-update', true))
    } else if (Number(m[1]) !== 0) {
      legacyStatuses.push(unknown(`Custom updater check exited with code ${Number(m[1])}.`, 'hive-update', true))
    } else {
      try {
        const rows = parseCustomCheck(Buffer.from(m[2], 'base64').toString('utf8'))
        for (const row of rows) legacyStatuses.push({ ...row, legacy: true })
      } catch (error) {
        legacyStatuses.push(unknown(error.message, 'hive-update', true))
      }
    }
  } else if (legacyValid) {
    legacyStatuses.push(unknown('Legacy updater check did not run.', 'hive-update', true))
  }

  return mergeUpdaters(legacyStatuses, appStatuses)
}

export function confirmedCustomUpdate(result, requested) {
  return result?.updates.find(item => item.id === requested.id && item.name === requested.name &&
    item.currentVersion === requested.currentVersion && item.newVersion === requested.newVersion)
}
