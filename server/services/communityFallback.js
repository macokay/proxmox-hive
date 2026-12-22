// Read-only fallback for helpers without a supported release provider.
export function helperManagementMode(script) {
  if (/can only be updated via (?:the )?user interface/i.test(script)) return 'manual'
  if (/\bapt(?:-get)?\s+(?:-[^\s]+\s+)*upgrade\b/.test(script)) return 'apt'
  return null
}

// Base OS containers carry no application: their updates are the package list.
const OS_HELPERS = new Set(['alpine', 'almalinux', 'amazonlinux', 'archlinux', 'centos', 'debian', 'devuan', 'fedora', 'gentoo', 'kalilinux', 'linuxmint', 'openeuler', 'opensuse', 'oraclelinux', 'rockylinux', 'ubuntu'])

function updateBody(script) {
  return script.match(/function\s+update_script\s*\(\)\s*\{([\s\S]*?)\n\}/)?.[1] || ''
}

// An update_script that only runs apt leaves the application to the package
// list, whatever the package is called (urbackupserver installs urbackup-server).
const NON_APT_STEP = /\b(?:curl|wget|git|npm|pnpm|yarn|pip3?|uv|docker|tar|unzip|cargo|make|fetch_and_deploy\w*|check_for_gh_release|setup_\w+)\b|\bdpkg\s+-i\b/
function onlyUsesApt(script) {
  const body = updateBody(script)
  return /\bapt(?:-get)?\s+(?:-[^\s]+\s+)*upgrade\b/.test(body) && !NON_APT_STEP.test(body)
}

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
  if (mode === 'apt') {
    for (const pkg of [slug, slug + '-tools']) {
      const probe = await run("dpkg-query -W -f='${db:Status-Status} ${Version}' -- " + pkg + ' 2>/dev/null')
      const match = probe.code === 0 && probe.stdout.trim().match(/^installed\s+(\S+)$/)
      if (match) return { currentVersion: match[1], newVersion: match[1], status: 'managed', reason: 'This package is managed by APT. Available upgrades appear in the package list.' }
    }
    if (onlyUsesApt(script)) return { currentVersion: '', newVersion: '', status: 'managed', reason: 'This application is managed by APT. Available upgrades appear in the package list.' }
  }
  return noReleaseSource(script)
}

// No GitHub release anywhere in update_script (Omada scrapes a download page):
// Hive has nothing to compare, and says so instead of reporting a failed check.
function noReleaseSource(script) {
  const body = updateBody(script)
  if (!body || /\b(?:check_for_gh_release|fetch_and_deploy_gh_release)\b/.test(body)) return null
  return { currentVersion: 'unknown', newVersion: 'unknown', status: 'manual', reason: 'Hive cannot check updates for this script. Run update in the container to update the application.' }
}
