import { useState } from 'react'
import ReleaseNotesDialog from './ReleaseNotesDialog.jsx'
import { updateNames, sameSelection, updateButtonLabel } from '../utils/updateSelection.js'
import { t, tn, txn, msg } from '../i18n/index.js'
import { serverText } from '../utils/serverTexts.js'

const APP_BADGES = {
  custom:      { label: msg('custom'), color: 'bg-cyan-500/10 text-cyan-400 border-cyan-500/20' },
  community: { label: msg('helper'), color: 'bg-green-500/10 text-green-400 border-green-500/20' },
  arr:         { label: 'arr',        color: 'bg-purple-500/10 text-purple-400 border-purple-500/20' },
  plex:        { label: 'plex',       color: 'bg-yellow-500/10 text-yellow-400 border-yellow-500/20' },
  jellyfin:    { label: 'jellyfin',   color: 'bg-purple-400/10 text-purple-300 border-purple-400/20' },
  qbittorrent: { label: 'qbit',       color: 'bg-blue-400/10 text-blue-300 border-blue-400/20' },
  overseerr:   { label: 'overseerr',  color: 'bg-orange-500/10 text-orange-400 border-orange-500/20' },
}

function AppBadge({ appType }) {
  const badge = APP_BADGES[appType] || { label: msg('app'), color: 'bg-base-600 text-muted border-border' }
  return (
    <span className={`text-[10px] px-1.5 py-0.5 rounded border shrink-0 ${badge.color}`}>
      {t(badge.label)}
    </span>
  )
}

export default function LXCCard({ lxc, onUpdate, updating, delay = 0, isCardSelected, onCardSelect }) {
  const aptCount = lxc?.packages?.length || 0
  const appUpdates = (lxc?.appUpdates || []).filter(p => p.status !== 'unknown')
  const legacyUnknown = (lxc?.appUpdates || []).filter(p => p.status === 'unknown')
  const unknownApps = [
    ...(lxc?.appStatuses || []).filter(p => p.status === 'unknown'),
    ...legacyUnknown.filter(old => !(lxc?.appStatuses || []).some(item => item.name === old.name)),
  ]
  const appCount = appUpdates.length
  const totalUpdates = aptCount + appCount
  const hasUpdates = totalUpdates > 0
  const hasUnknown = unknownApps.length > 0
  // A "managed by APT" row only repeats what the package list says, so it shows next to
  // something else on the card. A "manual" row stays: Hive cannot check that app, and
  // "Up to date" alone would claim more than it knows.
  const manualApps = (lxc?.appStatuses || []).filter(p => p.status === 'manual')
  const managedApps = (lxc?.appStatuses || []).filter(p => p.status === 'managed')
  const informationalApps = [...manualApps, ...(hasUpdates || hasUnknown ? managedApps : [])]
  const hasInformational = informationalApps.length > 0

  const [notesApp, setNotesApp] = useState(null)
  const [selectedPkgs, setSelectedPkgs] = useState(null)
  const [confirmUpdate, setConfirmUpdate] = useState(false)
  const [expanded, setExpanded] = useState(false)

  const SHOW_COUNT = 5
  const visibleAppCount = expanded ? appCount : Math.min(appCount, SHOW_COUNT)
  const visibleAptCount = expanded ? aptCount : Math.max(0, SHOW_COUNT - appCount)
  const hiddenCount = totalUpdates - SHOW_COUNT
  const sortedPackages = [...(lxc.packages || [])].sort((a, b) => (b.keptBack ? 1 : 0) - (a.keptBack ? 1 : 0))

  const allPkgNames = updateNames(lxc.packages || [], appUpdates, true)
  const standardNames = updateNames(lxc.packages || [], appUpdates)
  const effectiveSelected = selectedPkgs ?? new Set(standardNames)
  const selectionCount = effectiveSelected.size

  // Kept-back packages that are in the current selection
  const selectedKeptBack = (lxc.packages || []).filter(p => p.keptBack && effectiveSelected.has(p.name))
  const selectedBreaking = appUpdates.filter(p => p.breakingChanges?.length && effectiveSelected.has(p.name))

  function togglePkg(name) {
    const base = effectiveSelected
    const next = new Set(base)
    next.has(name) ? next.delete(name) : next.add(name)
    setConfirmUpdate(false)
    setSelectedPkgs(sameSelection(next, new Set(standardNames)) ? null : next)
  }

  function handleUpdateClick() {
    if ((selectedKeptBack.length > 0 || selectedBreaking.length > 0) && !confirmUpdate) {
      setConfirmUpdate(true)
      return
    }
    const pkgList = sameSelection(effectiveSelected, new Set(allPkgNames)) ? null : [...effectiveSelected]
    onUpdate(lxc.vmid, pkgList)
    setConfirmUpdate(false)
  }

  return (
    <div className={`card p-5 transition-all duration-300 fade-up fade-up-delay-${Math.min(delay, 3)} ${hasUpdates ? 'glow-accent' : ''} ${!lxc.running ? 'opacity-60' : ''} ${isCardSelected ? 'ring-2 ring-accent/50' : ''}`}>
      <div className="flex items-start justify-between gap-4 mb-4">
        <div className="flex items-center gap-3">
          {hasUpdates && lxc.running && onCardSelect && (
            <button onClick={e => { e.stopPropagation(); onCardSelect(lxc.vmid) }}
              className={`w-5 h-5 rounded border shrink-0 flex items-center justify-center text-[10px] transition-all ${
                isCardSelected ? 'bg-accent border-accent text-white' : 'border-base-500 hover:border-accent/60'
              }`} title={t('Select for batch update')}>
              {isCardSelected && '✓'}
            </button>
          )}
          <div className={`w-10 h-10 rounded-xl flex items-center justify-center overflow-hidden border ${hasUpdates ? 'bg-accent/10 border-accent/30' : 'bg-base-700 border-border'}`}>
            <img src="/lxc.svg" className="w-8 h-8" alt="LXC" />
          </div>
          <div>
            <div className="font-semibold text-white text-sm">{lxc.name}</div>
            <div className="text-xs text-muted flex items-center gap-1.5">
              <span>CT {lxc.vmid}</span>
              <span className="w-1 h-1 rounded-full bg-base-500" />
              <span className={lxc.running ? 'text-success' : 'text-muted'}>{lxc.running ? t('running') : t('stopped')}</span>
              {lxc.pm && lxc.pm !== 'apt' && lxc.pm !== 'unknown' && (
                <>
                  <span className="w-1 h-1 rounded-full bg-base-500" />
                  <span className="uppercase tracking-wide">{lxc.pm}</span>
                </>
              )}
            </div>
          </div>
        </div>
        <div className="text-right shrink-0">
          {lxc.pending ? (
            <span className="text-xs px-2.5 py-1 rounded-full bg-base-700 text-muted border border-border italic">{t('Pending check')}</span>
          ) : !lxc.running ? (
            <span className="text-xs px-2.5 py-1 rounded-full bg-base-700 text-muted border border-border">{t('Offline')}</span>
          ) : lxc.error ? (
            <span className="text-xs px-2.5 py-1 rounded-full bg-danger/10 text-danger border border-danger/20">{t('Check failed')}</span>
          ) : lxc.pm === 'unknown' ? (
            <span className="text-xs px-2.5 py-1 rounded-full bg-base-700 text-muted border border-border">{t('Unsupported OS')}</span>
          ) : hasUpdates ? (
            <div className="flex flex-col items-end gap-1">
              <span className="text-2xl font-semibold text-white tabular-nums">{totalUpdates}</span>
              <span className="text-xs text-muted">{tn(totalUpdates, 'update', 'updates', {  })}</span>
            </div>
          ) : hasUnknown ? (
            <span className="text-xs px-2.5 py-1 rounded-full bg-warning/10 text-warning border border-warning/20">{t('Version unknown')}</span>
          ) : (
            <span className="text-xs px-2.5 py-1 rounded-full bg-success/10 text-success border border-success/20">{t('Up to date')}</span>
          )}
        </div>
      </div>

      {lxc.error && (
        <div className="mb-3 text-xs text-danger/80 bg-danger/5 border border-danger/10 rounded-md px-3 py-2">{lxc.error}</div>
      )}

      {(hasUpdates || hasUnknown || hasInformational) && (
        <div className="mb-4 space-y-1">
          {hasUpdates && <div className="flex items-center justify-between mb-1.5">
            <span className="text-[10px] text-muted uppercase tracking-wider">
              {selectionCount === allPkgNames.length ? t('All selected') : t('{selected} of {total} selected', { selected: selectionCount, total: allPkgNames.length })}
            </span>
            <div className="flex gap-2">
              <button className="text-[10px] text-accent/70 hover:text-accent transition-colors"
                onClick={() => { setSelectedPkgs(new Set(allPkgNames)); setConfirmUpdate(false) }}>{t('All')}</button>
              <span className="text-[10px] text-border">·</span>
              <button className="text-[10px] text-accent/70 hover:text-accent transition-colors"
                onClick={() => { setSelectedPkgs(null); setConfirmUpdate(false) }} title={t('Exclude packages requiring full-upgrade')}>{t('Standard')}</button>
              <span className="text-[10px] text-border">·</span>
              <button className="text-[10px] text-accent/70 hover:text-accent transition-colors"
                onClick={() => { setSelectedPkgs(new Set()); setConfirmUpdate(false) }}>{t('None')}</button>
            </div>
          </div>}

          {appUpdates.slice(0, visibleAppCount).map((pkg, i) => (
            <div key={`app-${i}`} className="flex items-center gap-1">
              <button onClick={() => togglePkg(pkg.name)}
                className={`flex-1 min-w-0 flex items-center gap-2 text-xs py-1.5 px-2.5 rounded-md border text-left transition-all ${
                  effectiveSelected.has(pkg.name) ? 'bg-base-800 border-border' : 'bg-base-900 border-border/40 opacity-50'
                }`}>
                <div className={`w-3.5 h-3.5 rounded border shrink-0 flex items-center justify-center text-[9px] transition-all ${
                  effectiveSelected.has(pkg.name) ? 'bg-accent border-accent text-white' : 'border-base-500'
                }`}>{effectiveSelected.has(pkg.name) && '✓'}</div>
                <span className="font-mono text-white/80 flex-1 text-left min-w-0 truncate" title={pkg.name}>{pkg.displayName || pkg.name}</span>
                <AppBadge appType={pkg.appType} />
                <span className="text-muted shrink-0 max-w-[80px] truncate" title={pkg.newVersion}>{pkg.newVersion}</span>
              </button>
              {(pkg.releaseNotes || pkg.breakingChanges?.length) && <button
                className={pkg.breakingChanges?.length
                  ? "text-[10px] text-warning bg-warning/10 border border-warning/30 rounded px-1.5 py-1 shrink-0"
                  : "text-[10px] text-accent border border-border rounded px-1.5 py-1 shrink-0"}
                onClick={() => setNotesApp(pkg)} title={t('Release notes')}>
                {pkg.breakingChanges?.length ? t('⚠ Breaking changes') : t('Notes')}
              </button>}
            </div>
          ))}

          {appUpdates.filter(pkg => pkg.changelogCheckUnavailable || pkg.changelogIncomplete).map(pkg => (
            <p key={pkg.name} className="text-[10px] text-muted px-1">
              {t('{name}: changelog {state}', { name: pkg.displayName || pkg.name, state: pkg.changelogCheckUnavailable ? t('check unavailable') : t('check incomplete') })}
            </p>
          ))}
          {notesApp && <ReleaseNotesDialog app={notesApp} onClose={() => setNotesApp(null)} />}

          {informationalApps.map(pkg => (
            <div key={pkg.name} className="w-full text-xs py-2 px-2.5 rounded-md border border-border bg-base-800">
              <div className="flex items-center gap-2">
                <span className="font-mono text-white/80 flex-1 min-w-0 truncate">{pkg.displayName || pkg.name}</span>
                <span className="text-muted">{pkg.status === 'managed' ? 'APT' : t('Manual')}</span>
                <span className="text-muted">{pkg.currentVersion}</span>
              </div>
              <div className="text-[10px] text-muted mt-1">{serverText(pkg.reason)}</div>
            </div>
          ))}
          {unknownApps.map((pkg, i) => (
            <div key={`unknown-${pkg.name}-${i}`} className="w-full text-xs py-2 px-2.5 rounded-md border border-warning/20 bg-warning/5">
              <div className="flex items-center gap-2">
                <span className="font-mono text-white/80 flex-1 min-w-0" style={{wordBreak:'break-all'}}>{pkg.displayName || pkg.name}</span>
                <AppBadge appType={pkg.appType} />
                <span className="text-warning shrink-0">{t('unknown')}</span>
              </div>
              <div className="text-[10px] text-muted mt-1">{serverText(pkg.reason) || t('Could not verify the installed or target version.')}</div>
            </div>
          ))}

          {sortedPackages.slice(0, visibleAptCount).map((pkg, i) => (
            <button key={`apt-${i}`} onClick={() => togglePkg(pkg.name)}
              className={`w-full flex items-center gap-2 text-xs py-1.5 px-2.5 rounded-md border text-left transition-all ${
                effectiveSelected.has(pkg.name) ? 'bg-base-800 border-border' : 'bg-base-900 border-border/40 opacity-50'
              }`}>
              <div className={`w-3.5 h-3.5 rounded border shrink-0 flex items-center justify-center text-[9px] transition-all ${
                effectiveSelected.has(pkg.name) ? 'bg-accent border-accent text-white' : 'border-base-500'
              }`}>{effectiveSelected.has(pkg.name) && '✓'}</div>
              <span className="font-mono text-white/80 flex-1 text-left min-w-0 truncate" title={pkg.name}>{pkg.name}</span>
              {pkg.keptBack && (
                <span className="text-[9px] px-1 py-0.5 rounded border bg-warning/10 text-warning border-warning/20 shrink-0">{t('held back')}</span>
              )}
              <span className="text-muted shrink-0 max-w-[100px] truncate" title={pkg.newVersion}>{pkg.newVersion}</span>
            </button>
          ))}

          {hiddenCount > 0 && (
            <button onClick={() => setExpanded(v => !v)}
              className="w-full text-[11px] text-accent/70 hover:text-accent py-1.5 px-2.5 rounded-md border border-dashed border-border/40 hover:border-accent/30 transition-all text-center">
              {expanded ? t('↑ Show less') : t('↓ Show {count} more', { count: hiddenCount })}
            </button>
          )}
        </div>
      )}

      {hasUpdates && lxc.running && confirmUpdate && (
        <div className="mb-3 rounded-md border border-warning/30 bg-warning/5 px-3 py-2.5">
          {selectedKeptBack.length > 0 && <p className="text-xs text-warning/90 mb-2">
            {txn(selectedKeptBack.length, '{length} package requires {span} — may install new packages or remove existing ones.', '{length} packages require {span} — may install new packages or remove existing ones.', { length: selectedKeptBack.length, span: <span className="font-mono">full-upgrade</span> })}</p>}
          {selectedBreaking.length > 0 && <div className="text-xs text-warning/90 mb-2">
            <p>{t('Possible breaking changes in the selected updates.')}</p>
            <div className="flex flex-wrap gap-2 mt-1">
              {selectedBreaking.map(pkg => <button key={pkg.name} className="underline"
                onClick={() => setNotesApp(pkg)}>{t('{name} · Review notes', { name: pkg.displayName || pkg.name })}</button>)}
            </div>
          </div>}
          <p className="text-xs text-warning/90 mb-2">{t('Continue with these updates?')}</p>
          <div className="flex gap-2">
            <button className="text-[10px] px-2.5 py-1 rounded border border-warning/40 text-warning hover:bg-warning/10 transition-colors"
              onClick={handleUpdateClick}>
              {t('Confirm update')}
            </button>
            <button className="text-[10px] px-2.5 py-1 rounded border border-border text-muted hover:text-white transition-colors"
              onClick={() => setConfirmUpdate(false)}>
              {t('Cancel')}
            </button>
          </div>
        </div>
      )}

      {hasUpdates && lxc.running && (
        <button className="btn-primary w-full justify-center" onClick={handleUpdateClick}
          disabled={updating || selectionCount === 0 || confirmUpdate}>
          {updating
            ? <><span className="pulse-dot w-2 h-2 rounded-full bg-white inline-block mr-1.5" />{t('Updating...')}</>
            : updateButtonLabel(selectionCount, allPkgNames.length)
          }
        </button>
      )}
    </div>
  )
}
