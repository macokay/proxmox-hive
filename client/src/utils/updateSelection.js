// keptBack is set by Hive's APT dry run for packages needing a full-upgrade.
export function updateNames(packages = [], apps = [], includeFull = false) {
  return [
    ...apps.map(app => app.name),
    ...packages.filter(pkg => includeFull || !pkg.keptBack).map(pkg => pkg.name),
  ]
}

// A null selection means "all" to the update API. Send an explicit list when
// full-upgrades are excluded, including an empty list if there is nothing to do.
export function standardLxcSelection(lxc) {
  const packages = lxc.packages || []
  if (!packages.some(pkg => pkg.keptBack)) return null
  return updateNames(packages, lxc.appUpdates || [])
}

export function sameSelection(a, b) {
  return a.size === b.size && [...a].every(name => b.has(name))
}

export function updateButtonLabel(selectedCount, totalCount) {
  return selectedCount === totalCount ? '↑ Update all' : '↑ Update selected'
}

// Only an explicit `true` skips the confirmation. A click handler passed straight
// to onClick receives the event object, which is truthy.
export function needsBreakingConfirmation(breakingNames, force = false) {
  return breakingNames.length > 0 && force !== true
}

