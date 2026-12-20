// Read-only fallback for helpers without a supported release provider.
export function helperManagementMode(script) {
  if (/can only be updated via (?:the )?user interface/i.test(script)) return 'manual'
  if (/\bapt(?:-get)?\s+(?:-[^\s]+\s+)*upgrade\b/.test(script)) return 'apt'
  return null
}

// Base OS containers carry no application: their updates are the package list.
const OS_HELPERS = new Set(['alpine', 'almalinux', 'amazonlinux', 'archlinux', 'centos', 'debian', 'devuan', 'fedora', 'gentoo', 'kalilinux', 'linuxmint', 'openeuler', 'opensuse', 'oraclelinux', 'rockylinux', 'ubuntu'])

export async function communityFallback(script, slug, run) {
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(slug || '')) return null
  if (OS_HELPERS.has(slug)) return { currentVersion: '', newVersion: '', status: 'managed', reason: 'This is a base OS container. Its updates are in the package list.' }
  const mode = helperManagementMode(script)
  if (mode === 'manual') {
    let currentVersion = 'unknown'
    if (slug === 'adguard') {
      const probe = await run('timeout 5 /opt/AdGuardHome/AdGuardHome --version 2>/dev/null')
      if (probe.code === 0) currentVersion = probe.stdout.match(/\bv(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)/)?.[1] || 'unknown'
    }
    return { currentVersion, newVersion: 'unknown', status: 'manual', reason: 'The helper directs application updates through the user interface.' }
  }
  if (mode !== 'apt') return null
  for (const pkg of [slug, slug + '-tools']) {
    const probe = await run("dpkg-query -W -f='${db:Status-Status} ${Version}' -- " + pkg + ' 2>/dev/null')
    const match = probe.code === 0 && probe.stdout.trim().match(/^installed\s+(\S+)$/)
    if (match) return { currentVersion: match[1], newVersion: match[1], status: 'managed', reason: 'This package is managed by APT. Available upgrades appear in the package list.' }
  }
  return null
}
