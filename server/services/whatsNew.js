import { getReleaseNotes } from './releaseNotes.js'

const REPO = 'macokay/proxmox-hive'

export function parseVersion(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(String(value ?? ''))
  return match ? match.slice(1).map(Number) : null
}

function compare(a, b, length = 4) {
  for (let i = 0; i < length; i++) if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1
  return 0
}

// GitHub's generated notes start with an HTML comment that the viewer would print as text.
// Repeat until nothing is left to remove, so a comment inside a comment cannot leave a new one behind.
function withoutHtmlComments(text) {
  let previous
  do {
    previous = text
    text = text.replace(/<!--[\s\S]*?-->/g, '')
  } while (text !== previous)
  return text.trim()
}

// A release that changes something sets the fourth number to 0 (A, B or C was
// raised). A bug-fix bump of the fourth number alone stays silent. Builds that
// are not a plain release number (dev, beta) never show the dialog.
export function planWhatsNew(current, since) {
  const now = parseVersion(current)
  if (!now) return { show: false, current: null }
  const seen = parseVersion(since)
  const label = now.join('.')
  if (!seen) return now[3] === 0 ? { show: true, current: label, from: null } : { show: false, current: label }
  return compare(now, seen, 3) > 0 ? { show: true, current: label, from: seen.join('.') } : { show: false, current: label }
}

// Notes of every release the user has not seen, newest first. The fourth number
// is left out of the list: those are bug-fix releases.
export async function loadWhatsNew(current, since, load = getReleaseNotes) {
  const plan = planWhatsNew(current, since)
  if (!plan.show) return { show: false, current: plan.current }
  const result = await load({ repo: REPO, from: plan.from ?? '0.0.0.0', to: plan.current, tagPrefix: 'v' })
  const releases = (result.releases || [])
    .filter(release => {
      const version = parseVersion(release.tag)
      if (!version || version[3] !== 0) return false
      return plan.from ? compare(version, parseVersion(plan.from)) > 0 : version.join('.') === plan.current
    })
    .sort((a, b) => compare(parseVersion(b.tag), parseVersion(a.tag)))
    .map(({ tag, url, body, truncated }) => ({ tag, url, body: withoutHtmlComments(body), truncated }))
  return { show: releases.length > 0, current: plan.current, releases, incomplete: Boolean(plan.from && result.incomplete) }
}
