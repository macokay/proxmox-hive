// TrueNAS manages system upgrades itself. Only query middleware here.
export default {
  id: 'truenas',
  label: 'TrueNAS',
  updatePath: '/ui/system/update',
  updatePort: 80,

  async probe(exec) {
    const result = await exec('command -v midclt >/dev/null 2>&1')
    if (!result.exited || result.exitcode == null) throw new Error('VM platform detection did not complete.')
    return result.exitcode === 0
  },

  async check(exec) {
    const versionResult = await exec('midclt call system.version')
    if (versionResult.exitcode !== 0 || !versionResult.exited) {
      throw new Error('Could not read the TrueNAS version through midclt.')
    }
    let currentVersion
    try { currentVersion = JSON.parse(versionResult.stdout.trim()) } catch { currentVersion = versionResult.stdout.trim() }
    if (typeof currentVersion !== 'string' || !currentVersion || currentVersion.length > 128) {
      throw new Error('Invalid TrueNAS version response.')
    }

    const result = await exec('midclt call update.status')
    if (result.exitcode !== 0 || !result.exited) throw new Error('TrueNAS update status query failed.')
    let data
    try { data = JSON.parse(result.stdout) } catch { throw new Error('Invalid TrueNAS update status response.') }
    if (!data || typeof data !== 'object' || Array.isArray(data) ||
        data.code !== 'NORMAL' || !data.status || typeof data.status !== 'object' ||
        Array.isArray(data.status)) {
      throw new Error('TrueNAS update status is unavailable.')
    }
    const next = data.status.new_version ?? null
    if (next != null && (typeof next !== 'object' || Array.isArray(next) ||
        typeof next.version !== 'string' || !next.version || next.version.length > 128)) {
      throw new Error('Invalid TrueNAS available version.')
    }
    return {
      status: next ? 'pending' : 'current',
      currentVersion,
      newVersion: next?.version || currentVersion,
      ...(typeof next?.release_notes_url === 'string' ? { releaseNotesUrl: next.release_notes_url } : {})
    }
  }
}
