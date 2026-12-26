import truenas from './truenas.js'
import homeassistant from './homeassistant.js'

// Registration is explicit. Guest checks never load code from a directory.
const modules = new Map([truenas, homeassistant].map(adapter => [adapter.id, adapter]))

export function platformDescriptors() {
  return [...modules.values()].map(({ id, label, updatePath }) => ({ id, label, updatePath }))
}

export function platformById(id) { return modules.get(id) || null }

export function configuredPlatform(site, vmid) {
  const id = site.vmPlatforms?.[String(vmid)]?.type
  return modules.get(id) || null
}

export function safeUpdateUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return ''
  try {
    const url = new URL(value)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return ''
    return url.href
  } catch { return '' }
}

export function validatePlatformSettings(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid VM platform settings.')
  const result = {}
  for (const [id, settings] of Object.entries(value)) {
    if (!/^[1-9][0-9]*$/.test(id) || !settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error('Invalid VM platform entry.')
    if (settings.type === 'auto' || !settings.type) continue
    if (!modules.has(settings.type)) throw new Error('Unknown VM platform.')
    const updateUrl = settings.updateUrl ? safeUpdateUrl(settings.updateUrl) : ''
    if (settings.updateUrl && !updateUrl) throw new Error('Invalid VM update URL. Use an HTTP or HTTPS URL without credentials.')
    result[id] = { type: settings.type, updateUrl }
  }
  return result
}

// Called only by the explicit detection action or during initial setup.
export async function detectPlatform(exec) {
  for (const adapter of modules.values()) {
    if (adapter.probe && await adapter.probe(exec)) return adapter.id
  }
  return null
}

export async function checkPlatform(adapter, site, vmid, exec) {
  const result = await adapter.check(exec)
  return {
    ...result,
    releaseNotesUrl: safeUpdateUrl(result.releaseNotesUrl),
    type: adapter.id,
    label: adapter.label,
    updateUrl: safeUpdateUrl(site.vmPlatforms?.[String(vmid)]?.updateUrl)
  }
}
