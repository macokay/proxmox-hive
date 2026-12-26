// Home Assistant OS exposes its Supervisor CLI on the guest host.
function unwrap(result, name) {
  if (!result.exited || result.exitcode !== 0) throw new Error(`Home Assistant ${name} query failed.`)
  let json
  try { json = JSON.parse(result.stdout) } catch { throw new Error(`Invalid Home Assistant ${name} response.`) }
  if (!json || (json.result && json.result !== 'ok')) throw new Error(`Home Assistant ${name} unavailable.`)
  return json.data ?? json
}

function component(id, label, info) {
  if (!info || typeof info.version !== 'string' || !info.version ||
      typeof info.version_latest !== 'string' || !info.version_latest ||
      typeof info.update_available !== 'boolean') {
    throw new Error(`Invalid Home Assistant ${label} version information.`)
  }
  return { id, label, currentVersion: info.version, newVersion: info.version_latest,
    status: info.update_available ? 'pending' : 'current' }
}

export default {
  id: 'homeassistant',
  label: 'Home Assistant OS',
  updatePath: '/config/updates',
  updatePort: 8123,

  async probe(exec) {
    const result = await exec('test -x /usr/bin/ha')
    if (!result.exited || result.exitcode == null) throw new Error('VM platform detection did not complete.')
    return result.exitcode === 0
  },

  async check(exec) {
    const core = unwrap(await exec('ha core info --raw-json'), 'Core')
    const os = unwrap(await exec('ha os info --raw-json'), 'OS')
    const components = [component('core', 'Core', core), component('os', 'OS', os)]
    const pending = components.filter(c => c.status === 'pending')
    const summary = pending[0] || components[0]
    return { status: pending.length ? 'pending' : 'current',
      currentVersion: summary.currentVersion, newVersion: summary.newVersion, components }
  }
}
