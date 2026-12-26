import { t } from '../i18n/index.js'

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
  return selectedCount === totalCount ? t('↑ Update all') : t('↑ Update selected')
}

// What the global buttons offer. Only running targets can be updated, and a VM
// has no held-back packages, so it counts the same in both.
export function countUpdates(node, lxcData = [], vmData = []) {
  const nodePackages = node?.packages || []
  const lxc = lxcData.filter(l => l.running)
  const vmUpdates = vmData
    .filter(v => v.running && !v.noAgent && !v.platformUpdate)
    .reduce((sum, v) => sum + (v.packages?.length || 0), 0)
  const total = full => updateNames(nodePackages, [], full).length
    + lxc.reduce((sum, l) => sum + updateNames(l.packages, l.appUpdates, full).length, 0)
    + vmUpdates
  return {
    standardUpdates: total(false),
    allUpdates: total(true),
    keptBackCount: nodePackages.filter(p => p.keptBack).length
      + lxc.reduce((sum, l) => sum + (l.packages || []).filter(p => p.keptBack).length, 0),
  }
}

// Only an explicit `true` skips the confirmation. A click handler passed straight
// to onClick receives the event object, which is truthy.
export function needsBreakingConfirmation(breakingNames, force = false) {
  return breakingNames.length > 0 && force !== true
}

// What the overview counts for one VM. A VM that is managed through its own update
// page reports its pending components in `updates`, and has no packages.
export const vmUpdateCount = vm => vm.updates ?? vm.packages?.length ?? 0

