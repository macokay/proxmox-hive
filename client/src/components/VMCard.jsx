import { useState } from 'react'
import { updateButtonLabel } from '../utils/updateSelection.js'
import { t, tx, tn } from '../i18n/index.js'

export default function VMCard({ vm, onUpdate, updating, delay = 0, isCardSelected, onCardSelect }) {
  const totalUpdates = vm?.packages?.length || 0
  const platform = vm?.platformUpdate
  const hasUpdates = totalUpdates > 0 || platform?.status === 'pending'

  const [selectedPkgs, setSelectedPkgs] = useState(null)
  const [showAgentHelp, setShowAgentHelp] = useState(false)
  const [expanded, setExpanded] = useState(false)

  const SHOW_COUNT = 5
  const hiddenCount = totalUpdates - SHOW_COUNT

  const allPkgNames = (vm.packages || []).map(p => p.name)
  const effectiveSelected = selectedPkgs ?? new Set(allPkgNames)
  const selectionCount = effectiveSelected.size

  function togglePkg(name) {
    const base = selectedPkgs ?? new Set(allPkgNames)
    const next = new Set(base)
    next.has(name) ? next.delete(name) : next.add(name)
    setSelectedPkgs(next.size === allPkgNames.length ? null : next)
  }

  function handleUpdate() {
    const pkgList = selectedPkgs ? [...selectedPkgs] : null
    onUpdate(vm.vmid, pkgList)
  }

  const statusBadge = () => {
    if (vm.pending) return <span className="text-xs px-2.5 py-1 rounded-full bg-base-700 text-muted border border-border italic">{t('Pending check')}</span>
    if (vm.unsupported) return <span className="text-xs px-2.5 py-1 rounded-full bg-base-700 text-muted border border-border">{t('Not supported')}</span>
    if (!vm.running) return <span className="text-xs px-2.5 py-1 rounded-full bg-base-700 text-muted border border-border">{t('Offline')}</span>
    if (vm.noAgent) return <span className="text-xs px-2.5 py-1 rounded-full bg-warning/10 text-warning border border-warning/20">{t('No agent')}</span>
    if (vm.error) return <span className="text-xs px-2.5 py-1 rounded-full bg-danger/10 text-danger border border-danger/20">{t('Check failed')}</span>
    if (platform) return (
      <span className={`text-xs px-2.5 py-1 rounded-full border ${hasUpdates ? 'bg-warning/10 text-warning border-warning/20' : 'bg-success/10 text-success border-success/20'}`}>
        {hasUpdates ? t('Update available') : t('Up to date')}
      </span>
    )
    if (hasUpdates) return (
      <div className="flex flex-col items-end gap-1">
        <span className="text-2xl font-semibold text-white tabular-nums">{totalUpdates}</span>
        <span className="text-xs text-muted">{tn(totalUpdates, 'update', 'updates', {  })}</span>
      </div>
    )
    return <span className="text-xs px-2.5 py-1 rounded-full bg-success/10 text-success border border-success/20">{t('Up to date')}</span>
  }

  return (
    <div className={`card p-5 transition-all duration-300 fade-up fade-up-delay-${Math.min(delay, 3)} ${hasUpdates ? 'glow-accent' : ''} ${!vm.running ? 'opacity-60' : ''} ${isCardSelected ? 'ring-2 ring-accent/50' : ''}`}>
      <div className="flex items-start justify-between gap-4 mb-4">
        <div className="flex items-center gap-3">
          {!platform && hasUpdates && vm.running && !vm.noAgent && onCardSelect && (
            <button onClick={e => { e.stopPropagation(); onCardSelect(vm.vmid) }}
              className={`w-5 h-5 rounded border shrink-0 flex items-center justify-center text-[10px] transition-all ${
                isCardSelected ? 'bg-accent border-accent text-white' : 'border-base-500 hover:border-accent/60'
              }`} title={t('Select for batch update')}>
              {isCardSelected && '✓'}
            </button>
          )}
          <div className={`w-10 h-10 rounded-xl flex items-center justify-center overflow-hidden border ${hasUpdates ? 'bg-accent/10 border-accent/30' : 'bg-base-700 border-border'}`}>
            <img src="/vm.svg" className="w-8 h-8" alt="VM" />
          </div>
          <div>
            <div className="font-semibold text-white text-sm">{vm.name}</div>
            <div className="text-xs text-muted flex items-center gap-1.5">
              <span>VM {vm.vmid}</span>
              <span className="w-1 h-1 rounded-full bg-base-500" />
              <span className={vm.running ? 'text-success' : 'text-muted'}>{vm.running ? t('running') : t('stopped')}</span>
            </div>
          </div>
        </div>
        <div className="text-right shrink-0">{statusBadge()}</div>
      </div>

      {vm.error && (
        <div className="mb-3 text-xs text-danger/80 bg-danger/5 border border-danger/10 rounded-md px-3 py-2">{vm.error}</div>
      )}

      {vm.noAgent && (
        <div className="mb-3 text-xs text-warning/70 bg-warning/5 border border-warning/10 rounded-md px-3 py-2">
          <div className="flex items-center justify-between gap-2">
            <span>{tx('QEMU guest agent not running. Install {span} inside the VM and enable it in Proxmox VM Options.', { span: <span className="font-mono">qemu-guest-agent</span> })}</span>
            <button onClick={() => setShowAgentHelp(v => !v)} className="shrink-0 text-warning/50 hover:text-warning transition-colors" title={t('How to fix')}>
              {showAgentHelp ? '▲' : '▼'}
            </button>
          </div>
          {showAgentHelp && (
            <div className="mt-2.5 pt-2.5 border-t border-warning/10 space-y-2 text-warning/60">
              <p className="font-medium text-warning/80">{t('How to fix:')}</p>
              <ol className="space-y-1.5 list-none">
                <li><span className="text-warning/40 mr-1.5">1.</span>{tx('In Proxmox: VM → {span} → QEMU Guest Agent → {span2}', { span: <span className="font-medium text-warning/80">Options</span>, span2: <span className="font-medium text-warning/80">{t('Enable ✓')}</span> })}</li>
                <li><span className="text-warning/40 mr-1.5">2.</span>{tx('If the VM has no network (Cloud-Init): VM → {span} → IP Config → Edit → set to {span2} → Regenerate Image → reboot', { span: <span className="font-medium text-warning/80">Cloud-Init</span>, span2: <span className="font-mono font-medium text-warning/80">DHCP</span> })}</li>
                <li><span className="text-warning/40 mr-1.5">3.</span>{t('Inside the VM, run:')}
                  <div className="mt-1 font-mono bg-base-900/60 rounded px-2 py-1 text-warning/80 select-all">sudo apt update && sudo apt install -y qemu-guest-agent</div>
                </li>
                <li><span className="text-warning/40 mr-1.5">4.</span>{t('Reboot the VM — the agent starts automatically on boot.')}</li>
              </ol>
            </div>
          )}
        </div>
      )}

      {vm.unsupported && (
        <div className="mb-3 text-xs text-muted bg-base-900 border border-border rounded-md px-3 py-2">
          {t('Windows VM. Hive updates Linux guests with apt through the guest agent, so this VM is not checked. Untick it under Settings → Monitored VMs to hide it.')}
        </div>
      )}

      {platform?.status === 'pending' && (
        <div className="mb-3 text-xs bg-base-900 border border-border rounded-md px-3 py-2 space-y-2">
          <div className="text-muted">{t('{label} · managed by its own interface', { label: platform.label })}</div>
          {platform.components ? (
            <div className="space-y-2">
              {platform.components.filter(c => c.status === 'pending').map(c => (
                <div key={c.id} className="text-white/80">
                  {c.label}: {c.currentVersion} → {c.newVersion}
                </div>
              ))}
            </div>
          ) : (
            <div className="text-white/80">{platform.currentVersion} → {platform.newVersion}</div>
          )}
          {platform.updateUrl
            ? <a className="text-accent hover:underline" href={platform.updateUrl} target="_blank" rel="noopener noreferrer">{t('Open update page ↗')}</a>
            : <span className="text-muted">{t('Set the update page URL in Settings → Monitored VMs.')}</span>}
        </div>
      )}

      {!platform && hasUpdates && (
        <div className="mb-4 space-y-1">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[10px] text-muted uppercase tracking-wider">
              {selectionCount === allPkgNames.length ? t('All selected') : t('{selected} of {total} selected', { selected: selectionCount, total: allPkgNames.length })}
            </span>
            <div className="flex gap-2">
              <button className="text-[10px] text-accent/70 hover:text-accent transition-colors"
                onClick={() => setSelectedPkgs(null)}>{t('All')}</button>
              <span className="text-[10px] text-border">·</span>
              <button className="text-[10px] text-accent/70 hover:text-accent transition-colors"
                onClick={() => setSelectedPkgs(new Set())}>{t('None')}</button>
            </div>
          </div>
          {vm.packages?.slice(0, expanded ? undefined : SHOW_COUNT).map((pkg, i) => (
            <button key={i} onClick={() => togglePkg(pkg.name)}
              className={`w-full flex items-center gap-2 text-xs py-1.5 px-2.5 rounded-md border text-left transition-all ${
                effectiveSelected.has(pkg.name) ? 'bg-base-800 border-border' : 'bg-base-900 border-border/40 opacity-50'
              }`}>
              <div className={`w-3.5 h-3.5 rounded border shrink-0 flex items-center justify-center text-[9px] transition-all ${
                effectiveSelected.has(pkg.name) ? 'bg-accent border-accent text-white' : 'border-base-500'
              }`}>{effectiveSelected.has(pkg.name) && '✓'}</div>
              <span className="font-mono text-white/80 flex-1 text-left min-w-0 truncate" title={pkg.name}>{pkg.name}</span>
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

      {!platform && hasUpdates && vm.running && !vm.noAgent && (
        <button className="btn-primary w-full justify-center" onClick={handleUpdate}
          disabled={updating || selectionCount === 0}>
          {updating
            ? <><span className="pulse-dot w-2 h-2 rounded-full bg-white inline-block mr-1.5" />{t('Updating...')}</>
            : updateButtonLabel(selectionCount, allPkgNames.length)
          }
        </button>
      )}
    </div>
  )
}
