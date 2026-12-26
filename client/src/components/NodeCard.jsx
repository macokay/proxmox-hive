import { useState } from 'react'
import { updateNames, updateButtonLabel } from '../utils/updateSelection.js'
import { t, tn } from '../i18n/index.js'

export default function NodeCard({ node, onUpdate, updating }) {
  const hasUpdates = node?.updates > 0
  const allPkgNames = (node?.packages || []).map(p => p.name)
  const [selectedPkgs, setSelectedPkgs] = useState(null)
  const [expanded, setExpanded] = useState(false)
  const [confirmFull, setConfirmFull] = useState(false)

  const SHOW_COUNT = 5
  const hiddenCount = (node?.packages?.length || 0) - SHOW_COUNT

  const standardNames = updateNames(node?.packages || [])
  const effectiveSelected = selectedPkgs ?? new Set(standardNames)
  const selectionCount = effectiveSelected.size

  function togglePkg(name) {
    const base = effectiveSelected
    const next = new Set(base)
    next.has(name) ? next.delete(name) : next.add(name)
    setSelectedPkgs(next)
    setConfirmFull(false)
  }

  function handleUpdate() {
    if (!confirmFull && (node.packages || []).some(p => p.keptBack && effectiveSelected.has(p.name))) {
      setConfirmFull(true)
      return
    }
    const pkgList = selectionCount === allPkgNames.length ? null : [...effectiveSelected]
    onUpdate(pkgList)
    setConfirmFull(false)
  }

  return (
    <div className={`card p-5 transition-all duration-300 fade-up ${hasUpdates ? 'glow-accent' : ''}`}>
      <div className="flex items-start justify-between gap-4 mb-4">
        <div className="flex items-center gap-3">
          <div className={`w-10 h-10 rounded-xl flex items-center justify-center overflow-hidden border ${hasUpdates ? 'bg-accent/10 border-accent/30' : 'bg-base-700 border-border'}`}>
            <img src="/proxmox.svg" className="w-8 h-8" alt="Proxmox" />
          </div>
          <div>
            <div className="font-semibold text-white text-sm">{t('Proxmox Node')}</div>
            <div className="text-xs text-muted">{t('Host OS packages')}</div>
          </div>
        </div>
        <div className="text-right shrink-0">
          {hasUpdates ? (
            <div className="flex flex-col items-end gap-1">
              <span className="text-2xl font-semibold text-white tabular-nums">{node.updates}</span>
              <span className="text-xs text-muted">{tn(node.updates, 'update', 'updates', {  })}</span>
            </div>
          ) : (
            <span className="text-xs px-2.5 py-1 rounded-full bg-success/10 text-success border border-success/20">{t('Up to date')}</span>
          )}
        </div>
      </div>

      {hasUpdates && node.packages?.length > 0 && (
        <div className="mb-4 space-y-1">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[10px] text-muted uppercase tracking-wider">
              {selectionCount === allPkgNames.length ? t('All selected') : t('{selected} of {total} selected', { selected: selectionCount, total: allPkgNames.length })}
            </span>
            <div className="flex gap-2">
              <button className="text-[10px] text-accent/70 hover:text-accent transition-colors"
                onClick={() => { setSelectedPkgs(new Set(allPkgNames)); setConfirmFull(false) }}>{t('All')}</button>
              <span className="text-[10px] text-border">·</span>
              <button className="text-[10px] text-accent/70 hover:text-accent transition-colors"
                title={t('Exclude packages requiring full-upgrade')} onClick={() => { setSelectedPkgs(null); setConfirmFull(false) }}>{t('Standard')}</button>
              <span className="text-[10px] text-border">·</span>
              <button className="text-[10px] text-accent/70 hover:text-accent transition-colors"
                onClick={() => { setSelectedPkgs(new Set()); setConfirmFull(false) }}>{t('None')}</button>
            </div>
          </div>
          {node.packages.slice(0, expanded ? undefined : SHOW_COUNT).map((pkg, i) => (
            <button key={i} onClick={() => togglePkg(pkg.name)}
              className={`w-full flex items-center gap-2 text-xs py-1.5 px-2.5 rounded-md border text-left transition-all ${
                effectiveSelected.has(pkg.name) ? 'bg-base-800 border-border' : 'bg-base-900 border-border/40 opacity-50'
              }`}>
              <div className={`w-3.5 h-3.5 rounded border shrink-0 flex items-center justify-center text-[9px] transition-all ${
                effectiveSelected.has(pkg.name) ? 'bg-accent border-accent text-white' : 'border-base-500'
              }`}>{effectiveSelected.has(pkg.name) && '✓'}</div>
              <span className="font-mono text-white/80 flex-1 text-left min-w-0 truncate" title={pkg.name}>{pkg.name}</span>
              {pkg.keptBack && <span className="text-[9px] px-1 py-0.5 rounded border bg-warning/10 text-warning border-warning/20 shrink-0">{t('held back')}</span>}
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

      {confirmFull && (
        <div className="mb-3 rounded-md border border-warning/30 bg-warning/5 px-3 py-2.5">
          <p className="text-xs text-warning/90 mb-2">{t('Selected packages may require full-upgrade, which can install or remove packages. Continue?')}</p>
          <div className="flex gap-2">
            <button className="text-xs text-warning" onClick={handleUpdate}>{t('Yes, run full-upgrade')}</button>
            <button className="text-xs text-muted" onClick={() => setConfirmFull(false)}>{t('Cancel')}</button>
          </div>
        </div>
      )}
      {hasUpdates && (
        <button className="btn-primary w-full justify-center" onClick={handleUpdate}
          disabled={updating || selectionCount === 0 || confirmFull}>
          {updating
            ? <><span className="pulse-dot w-2 h-2 rounded-full bg-white inline-block mr-1.5" />{t('Updating...')}</>
            : updateButtonLabel(selectionCount, allPkgNames.length)
          }
        </button>
      )}
    </div>
  )
}
