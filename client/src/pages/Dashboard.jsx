import { useState, useEffect, useCallback, useRef } from 'react'
import { useWebSocket } from '../hooks/useWebSocket.js'
import NodeCard from '../components/NodeCard.jsx'
import LXCCard from '../components/LXCCard.jsx'
import VMCard from '../components/VMCard.jsx'
import Terminal from '../components/Terminal.jsx'
import HistoryModal from '../components/HistoryModal.jsx'
import { standardLxcSelection, updateNames, needsBreakingConfirmation, countUpdates, vmUpdateCount } from '../utils/updateSelection.js'
import { t, tx, tn, txn } from '../i18n/index.js'
import { serverText } from '../utils/serverTexts.js'

function formatRelative(ts, now = Date.now()) {
  if (!ts) return null
  const diff = now - new Date(ts).getTime()
  const mins = Math.floor(diff / 60000)
  const hours = Math.floor(mins / 60)
  if (hours > 0) return t('{hours}h ago', { hours })
  if (mins > 0) return t('{mins}m ago', { mins })
  return t('Just now')
}

// ─── Site Dropdown ─────────────────────────────────────────────────────────────

function SiteDropdown({ sites, activeSiteId, onSiteChange, onAddSite }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const activeSite = activeSiteId === 'all'
    ? { id: 'all', name: t('All Sites') }
    : sites.find(s => s.id === activeSiteId) || sites[0]

  useEffect(() => {
    function handle(e) { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', handle)
    return () => document.removeEventListener('mousedown', handle)
  }, [])

  return (
    <div className="relative" ref={ref} style={{ zIndex: 100 }}>
      <button onClick={() => setOpen(o => !o)}
        className="flex items-center gap-2 text-white text-sm font-medium hover:text-white/80 transition-colors">
        <span className="w-2 h-2 rounded-full bg-success block shrink-0" />
        {activeSite?.name || t('Select site')}
        <span className="text-muted text-xs">▾</span>
      </button>
      {open && (
        <div style={{
          position: 'absolute', top: 'calc(100% + 8px)', left: 0,
          width: '13rem', zIndex: 9999,
          background: '#0e0e12', border: '1px solid #1e1e28',
          borderRadius: '12px', boxShadow: '0 20px 60px rgba(0,0,0,0.6)',
          padding: '4px 0'
        }}>
          {/* All Sites option */}
          {sites.length > 1 && (
            <button onClick={() => { onSiteChange('all'); setOpen(false) }}
              className={`w-full text-left px-4 py-2.5 text-sm flex items-center gap-2.5 transition-colors ${
                activeSiteId === 'all' ? 'text-accent bg-accent/10' : 'text-white hover:bg-[#1a1a22]'
              }`}>
              <span className="text-base leading-none">⬡</span>
              {t('All Sites')}
            </button>
          )}
          {sites.map(site => (
            <button key={site.id} onClick={() => { onSiteChange(site.id); setOpen(false) }}
              className={`w-full text-left px-4 py-2.5 text-sm flex items-center gap-2.5 transition-colors ${
                site.id === activeSiteId ? 'text-accent bg-accent/10' : 'text-white hover:bg-[#1a1a22]'
              }`}>
              <span className="w-1.5 h-1.5 rounded-full bg-success shrink-0" />
              {site.name}
            </button>
          ))}
          <div style={{ borderTop: '1px solid #1e1e28', marginTop: '4px', paddingTop: '4px' }}>
            <button onClick={() => { onAddSite(); setOpen(false) }}
              className="w-full text-left px-4 py-2.5 text-sm text-muted hover:text-white hover:bg-[#1a1a22] transition-colors flex items-center gap-2">
              {t('+ New site')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Update Selection Modal ────────────────────────────────────────────────────

// Apps whose version Hive could not read. They are not updates, but "up to date" would claim too much.
const unknownAppCount = lc => (lc?.lxc || []).reduce((a, l) => a + (l.appStatuses || []).filter(s => s.status === 'unknown').length, 0)
const notCheckedText = n => tn(n, '{n} app could not be checked', '{n} apps could not be checked')

function UpdateSelectionModal({ nodeData, lxcData, vmData, initialMode = 'standard', onClose, onUpdate }) {
  const initialFull = initialMode === 'all'
  const [selected, setSelected] = useState(() => {
    const s = new Set()
    if (updateNames(nodeData?.packages || [], [], initialFull).length) s.add('node')
    lxcData.forEach(l => { if (updateNames(l.packages, l.appUpdates, initialFull).length > 0 && l.running) s.add(`lxc-${l.vmid}`) })
    vmData.forEach(v => { if ((v.packages?.length || 0) > 0 && v.running && !v.noAgent && !v.platformUpdate) s.add(`vm-${v.vmid}`) })
    return s
  })
  const [includeFull, setIncludeFull] = useState(initialFull)
  const [nodeFull, setNodeFull] = useState(initialFull)
  const [mode, setMode] = useState(initialMode)
  const [running, setRunning] = useState(false)
  const [keptBackWarning, setKeptBackWarning] = useState(false)

  function toggle(id) {
    setMode(null)
    setSelected(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
    setKeptBackWarning(false)
  }

  function selectMode(mode) {
    const full = mode === 'all'
    setIncludeFull(full)
    setNodeFull(full)
    setMode(mode)
    setKeptBackWarning(false)
    const keys = new Set()
    if (mode !== 'none') {
      if (updateNames(nodeData?.packages || [], [], full).length) keys.add('node')
      lxcData.forEach(l => {
        if (l.running && updateNames(l.packages, l.appUpdates, full).length) keys.add(`lxc-${l.vmid}`)
      })
      vmData.forEach(v => {
        if (v.running && !v.noAgent && !v.platformUpdate && v.packages?.length) keys.add(`vm-${v.vmid}`)
      })
    }
    setSelected(keys)
  }

  const selectedKeptBackCount = (selected.has('node') && nodeFull ? (nodeData?.packages || []).filter(p => p.keptBack).length : 0) + lxcData
    .filter(l => selected.has(`lxc-${l.vmid}`))
    .reduce((a, l) => a + (includeFull ? (l.packages || []).filter(p => p.keptBack).length : 0), 0)

  const selectedBreaking = lxcData
    .filter(l => selected.has(`lxc-${l.vmid}`) && l.running)
    .flatMap(l => (l.appUpdates || []).filter(p => p.breakingChanges?.length)
      .map(p => p.displayName || p.name))

  async function start(force = false) {
    if ((selectedKeptBackCount > 0 || selectedBreaking.length > 0) && !force) {
      setKeptBackWarning(true)
      return
    }
    setRunning(true)
    const targets = []
    if (selected.has('node') && (nodeData?.updates || 0) > 0) targets.push({ type: 'node', vmid: null, label: 'Proxmox Node', packages: nodeFull || !(nodeData.packages || []).some(p => p.keptBack) ? null : updateNames(nodeData.packages) })
    lxcData.forEach(l => {
      const key = `lxc-${l.vmid}`
      if (selected.has(key) && ((l.packages?.length || 0) + (l.appUpdates?.length || 0)) > 0 && l.running)
        targets.push({ type: 'lxc', vmid: l.vmid, label: l.name, packages: includeFull ? null : standardLxcSelection(l) })
    })
    vmData.forEach(v => {
      const key = `vm-${v.vmid}`
      if (selected.has(key) && (v.packages?.length || 0) > 0 && v.running && !v.noAgent && !v.platformUpdate)
        targets.push({ type: 'vm', vmid: v.vmid, label: v.name })
    })
    onClose()
    // Run all updates concurrently
    await Promise.all(targets.filter(t => !t.packages || t.packages.length > 0).map(t => onUpdate(t.type, t.vmid, t.packages)))
  }

  const totalSelected = [...selected].reduce((acc, id) => {
    if (id === 'node') return acc + updateNames(nodeData?.packages || [], [], nodeFull).length
    if (id.startsWith('lxc-')) {
      const vmid = Number(id.slice(4))
      const l = lxcData.find(x => x.vmid === vmid)
      return acc + (l ? updateNames(l.packages, l.appUpdates, includeFull).length : 0)
    }
    if (id.startsWith('vm-')) {
      const vmid = Number(id.slice(3))
      const v = vmData.find(x => x.vmid === vmid)
      return acc + (v ? v.packages?.length || 0 : 0)
    }
    return acc
  }, 0)

  const allItems = [
    ...(nodeData?.updates > 0 ? [{ key: 'node', icon: 'proxmox', name: 'Proxmox Node', count: updateNames(nodeData.packages || [], [], nodeFull).length, disabled: !nodeFull && !updateNames(nodeData.packages || []).length }] : []),
    ...lxcData.filter(l => ((l.packages?.length || 0) + (l.appUpdates?.length || 0)) > 0).map(l => ({
      key: `lxc-${l.vmid}`, icon: 'lxc', name: l.name, count: updateNames(l.packages, l.appUpdates, includeFull).length,
      disabled: !l.running || (!includeFull && !updateNames(l.packages, l.appUpdates).length)
    })),
    ...vmData.filter(v => (v.packages?.length || 0) > 0 && !v.platformUpdate).map(v => ({
      key: `vm-${v.vmid}`, icon: 'vm', name: `${v.name} (VM)`, count: v.packages?.length || 0,
      disabled: !v.running || v.noAgent
    })),
  ]

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(8,8,10,0.85)', backdropFilter: 'blur(6px)' }}
      onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="slide-up w-full max-w-md card border-border">
        <div className="flex items-center justify-between px-5 py-4 border-b border-border">
          <h3 className="text-white font-semibold text-sm">{t('Select updates to apply')}</h3>
          <button onClick={onClose} className="text-muted hover:text-white text-sm transition-colors">✕</button>
        </div>
        <div className="px-5 pt-4 flex flex-wrap gap-3 text-xs text-accent">
          <button title={t('Select all updates, including full-upgrades')} aria-pressed={mode === 'all'} onClick={() => selectMode('all')}
            className={mode === 'all' ? 'text-white underline' : ''}>{t('All')}</button>
          <button title={t('Select standard updates only')} aria-pressed={mode === 'standard'} onClick={() => selectMode('standard')}
            className={mode === 'standard' ? 'text-white underline' : ''}>{t('Standard')}</button>
          <button title={t('Clear the selection')} aria-pressed={mode === 'none'} onClick={() => selectMode('none')}
            className={mode === 'none' ? 'text-white underline' : ''}>{t('None')}</button>
        </div>
        <div className="p-4 space-y-2 max-h-80 overflow-y-auto">
          {allItems.map(item => (
            <button key={item.key} onClick={() => !item.disabled && toggle(item.key)} disabled={item.disabled}
              className={`w-full flex items-center gap-3 p-3 rounded-lg border text-left transition-all ${
                item.disabled ? 'opacity-40 cursor-not-allowed bg-base-800 border-border' :
                selected.has(item.key) ? 'bg-accent/10 border-accent/40' : 'bg-base-800 border-border hover:border-base-500'
              }`}>
              <div className={`w-4 h-4 rounded border flex items-center justify-center text-xs shrink-0 ${
                selected.has(item.key) ? 'bg-accent border-accent text-white' : 'border-base-500'
              }`}>{selected.has(item.key) && '✓'}</div>
              <img src={`/${item.icon}.svg`} className="w-5 h-5 rounded shrink-0" alt="" />
              <span className="text-white text-sm flex-1">{serverText(item.name)}</span>
              <span className="text-muted text-xs">{item.count === 1 ? t('{count} pkg', { count: item.count }) : t('{count} pkgs', { count: item.count })}</span>
            </button>
          ))}
        </div>
        {keptBackWarning && (
          <div className="mx-5 mb-3 rounded-md border border-warning/30 bg-warning/5 px-3 py-2.5">
            {selectedKeptBackCount > 0 && <p className="text-xs text-warning/90 mb-2">
              {txn(selectedKeptBackCount, '{selectedKeptBackCount} package requires {span} — may install new packages or remove existing ones.', '{selectedKeptBackCount} packages require {span} — may install new packages or remove existing ones.', { selectedKeptBackCount: selectedKeptBackCount, span: <span className="font-mono">full-upgrade</span> })}</p>}
            {selectedBreaking.length > 0 && <p className="text-xs text-warning/90 mb-2">{t('Possible breaking changes: {names}.', { names: selectedBreaking.join(', ') })}</p>}
            <p className="text-xs text-warning/90 mb-2">{t('Continue with these updates?')}</p>
            <div className="flex gap-2">
              <button className="text-[10px] px-2.5 py-1 rounded border border-warning/40 text-warning hover:bg-warning/10 transition-colors"
                onClick={() => start(true)}>
                {t('Confirm update')}
              </button>
              <button className="text-[10px] px-2.5 py-1 rounded border border-border text-muted hover:text-white transition-colors"
                onClick={() => setKeptBackWarning(false)}>
                {t('Cancel')}
              </button>
            </div>
          </div>
        )}
        <div className="px-5 py-4 border-t border-border flex items-center justify-between">
          <span className="text-xs text-muted">{t('{targets}, {updates}', { targets: tn(selected.size, '{n} target', '{n} targets'), updates: tn(totalSelected, '{n} update', '{n} updates') })}</span>
          <div className="flex gap-2">
            <button className="btn-ghost text-xs" onClick={onClose}>{t('Cancel')}</button>
            <button className="btn-primary text-xs" onClick={() => start(false)} disabled={selected.size === 0 || running || keptBackWarning}>
              {running ? t('Starting...') : t('↑ Apply updates')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

// ─── Multi-Terminal overlay ────────────────────────────────────────────────────

function MultiTerminal({ terminals, onCloseAll, onClose }) {
  const keys = Object.keys(terminals)
  if (keys.length === 0) return null
  const allDone = keys.every(k => terminals[k].done)
  const runningCount = keys.filter(k => !terminals[k].done).length

  return (
    <div className="fixed inset-0 z-50 flex flex-col p-4 sm:p-6 gap-4 overflow-y-auto"
      style={{ background: 'rgba(8,8,10,0.9)', backdropFilter: 'blur(8px)' }}>
      <div className="flex items-center justify-between shrink-0">
        <span className="text-white font-semibold text-sm">
          {allDone
            ? tn(keys.length, '{n} update finished', '{n} updates finished')
            : tn(keys.length, '{running} of {n} update running', '{running} of {n} updates running', { running: runningCount })}
        </span>
        {allDone && (
          <button onClick={onCloseAll} className="btn-ghost text-xs">{t('Close all')}</button>
        )}
      </div>
      <div className={`grid gap-4 flex-1 ${keys.length > 1 ? 'sm:grid-cols-2' : ''}`}>
        {keys.map(key => {
          const term = terminals[key]
          return (
            <TerminalPanel key={key} term={term} onClose={() => onClose(key)} />
          )
        })}
      </div>
    </div>
  )
}

function TerminalPanel({ term, onClose }) {
  const containerRef = useRef(null)
  const userScrolledUp = useRef(false)

  const handleScroll = () => {
    const el = containerRef.current
    if (!el) return
    userScrolledUp.current = el.scrollHeight - el.scrollTop - el.clientHeight > 50
  }

  useEffect(() => {
    if (!userScrolledUp.current) {
      const el = containerRef.current
      if (el) el.scrollTop = el.scrollHeight
    }
  }, [term.logs])

  return (
    <div className="card border-border flex flex-col" style={{ minHeight: '320px', maxHeight: '480px' }}>
      <div className="flex items-center gap-3 px-4 py-3 border-b border-border shrink-0">
        <div className="flex gap-1.5">
          <div className="w-3 h-3 rounded-full bg-danger/70" />
          <div className="w-3 h-3 rounded-full bg-warning/70" />
          <div className="w-3 h-3 rounded-full bg-success/70" />
        </div>
        <div className="flex-1 text-center">
          <span className="font-mono text-xs text-muted">{serverText(term.target) || t('Terminal')}</span>
        </div>
        <div className="flex items-center gap-2">
          {!term.done && <span className="pulse-dot w-2 h-2 rounded-full bg-accent block" />}
          {term.done && term.interrupted && <span className="text-xs font-medium text-warning">{t('Interrupted')}</span>}
          {term.done && !term.success && !term.interrupted && <span className="text-xs font-medium text-danger">{t('Error')}</span>}
          {term.done && term.success && <img src="/check.svg" className="w-5 h-5" alt={t('Done')} />}
          {term.done && <button onClick={onClose} className="text-muted hover:text-white transition-colors text-sm px-2">✕</button>}
        </div>
      </div>
      <div ref={containerRef} onScroll={handleScroll} className="terminal flex-1 overflow-y-auto p-4 text-xs">
        {term.logs.length === 0 && <span className="text-muted">{t('Starting...')}</span>}
        {term.logs.map((entry, i) => (
          <span key={i} className={entry.type === 'stderr' ? 'stderr' : ''}>{entry.text}</span>
        ))}
      </div>
    </div>
  )
}

// ─── Single Site View ──────────────────────────────────────────────────────────

function SiteView({ site, activeUpdates, onUpdate, onCheck, checking }) {
  const [updateModalMode, setUpdateModalMode] = useState(null)
  const [selectedCards, setSelectedCards] = useState(new Set())
  const [batchKeptBackWarning, setBatchKeptBackWarning] = useState(false)

  // Auto-run first check when site has no data yet
  const autoCheckedRef = useRef(false)
  useEffect(() => {
    if (!site.lastCheck && !checking && !autoCheckedRef.current) {
      autoCheckedRef.current = true
      onCheck(site.id)
    }
  }, [site.id, site.lastCheck, checking])

  const nodeData = site.lastCheck?.node
  const lxcData = site.lastCheck?.lxc || []
  const vmData = site.lastCheck?.vms || []

  // Only running targets can actually be selected and updated.
  const { standardUpdates, allUpdates, keptBackCount } = countUpdates(nodeData, lxcData, vmData)
  const totalUpdates = (nodeData?.updates || 0)
    + lxcData.reduce((a, l) => a + (l.packages?.length || 0) + (l.appUpdates?.length || 0), 0)
    + vmData.reduce((a, v) => a + vmUpdateCount(v), 0)
  // Something that could not be checked must not be summed up as up to date
  const listErrors = site.lastCheck?.listErrors || []
  const checkIncomplete = !!site.lastCheck?.error || listErrors.length > 0 || [...lxcData, ...vmData].some(g => g.error)
  const unknownApps = unknownAppCount(site.lastCheck)

  // All selectable (updatable) containers
  const updatableLXC = lxcData.filter(l => ((l.packages?.length || 0) + (l.appUpdates?.length || 0)) > 0 && l.running)
  const updatableVMs = vmData.filter(v => (v.packages?.length || 0) > 0 && v.running && !v.noAgent && !v.platformUpdate)
  const allUpdatableKeys = [
    ...updatableLXC.filter(l => updateNames(l.packages, l.appUpdates).length > 0).map(l => `lxc-${l.vmid}`),
    ...updatableVMs.map(v => `vm-${v.vmid}`),
  ]
  const allCardsSelected = allUpdatableKeys.length > 0 && allUpdatableKeys.every(k => selectedCards.has(k))

  function toggleCard(type, vmid) {
    const key = `${type}-${vmid}`
    setSelectedCards(prev => {
      const next = new Set(prev)
      next.has(key) ? next.delete(key) : next.add(key)
      return next
    })
  }

  function selectAllCards() {
    setSelectedCards(new Set(allUpdatableKeys))
  }

  function clearSelection() {
    setSelectedCards(new Set())
  }

  const batchBreaking = lxcData
    .filter(l => selectedCards.has(`lxc-${l.vmid}`))
    .flatMap(l => (l.appUpdates || []).filter(p => p.breakingChanges?.length).map(p => p.displayName || p.name))

  async function updateSelected(force = false) {
    if (needsBreakingConfirmation(batchBreaking, force)) {
      setBatchKeptBackWarning(true)
      return
    }
    setBatchKeptBackWarning(false)
    const targets = []
    for (const key of selectedCards) {
      if (key.startsWith('lxc-')) {
        const vmid = Number(key.slice(4))
        targets.push({ type: 'lxc', vmid, packages: standardLxcSelection(lxcData.find(l => l.vmid === vmid) || {}) })
      } else if (key.startsWith('vm-')) {
        const vmid = Number(key.slice(3))
        targets.push({ type: 'vm', vmid })
      }
    }
    clearSelection()
    await Promise.all(targets.filter(t => !t.packages || t.packages.length > 0).map(t => onUpdate(site.id, t.type, t.vmid, t.packages ?? null)))
  }

  return (
    <div>
      {updateModalMode && (
        <UpdateSelectionModal
          nodeData={nodeData}
          lxcData={lxcData}
          vmData={vmData}
          initialMode={updateModalMode}
          onClose={() => setUpdateModalMode(null)}
          onUpdate={(target, vmid, packages) => onUpdate(site.id, target, vmid, packages)}
        />
      )}

      {!checking && site.lastCheck && (
        <div className={`card px-5 py-4 mb-8 flex flex-wrap items-center gap-4 fade-up ${totalUpdates > 0 ? 'border-accent/30' : ''}`}>
          <div className="w-8 h-8 shrink-0"><img src={totalUpdates > 0 ? '/sync.svg' : checkIncomplete ? '/cross.svg' : '/check.svg'} className="w-8 h-8" alt="" /></div>
          <div className="flex-1">
            <div className="font-semibold text-white text-sm">
              {totalUpdates > 0 ? tn(totalUpdates, '{n} update available', '{n} updates available') : checkIncomplete ? t('Check incomplete') : unknownApps > 0 ? t('No updates found') : t('Everything is up to date')}
            </div>
            {listErrors.map(e => <div key={e} className="text-xs text-danger/80 mt-0.5">{e}</div>)}
            {unknownApps > 0 && <div className="text-xs text-warning mt-0.5">{notCheckedText(unknownApps)}</div>}
            <div className="text-xs text-muted mt-0.5">{t('Next check: {times}', { times: site.schedule?.times?.join(` ${t('and')} `) })}</div>
          </div>
          {allUpdates > 0 && (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {keptBackCount > 0 && (
                <button className="btn-primary text-xs whitespace-nowrap" disabled={Object.keys(activeUpdates).length > 0 || standardUpdates === 0}
                  title={t('Exclude packages requiring full-upgrade')}
                  onClick={() => setUpdateModalMode('standard')}>{t('↑ Update standard ({standardUpdates})', { standardUpdates: standardUpdates })}</button>
              )}
              <button className={`text-xs whitespace-nowrap ${keptBackCount > 0 ? 'px-3 py-2 rounded-md border border-warning/40 bg-warning/10 text-warning hover:bg-warning/20 transition-colors disabled:opacity-40 disabled:cursor-not-allowed' : 'btn-primary'}`}
                disabled={Object.keys(activeUpdates).length > 0}
                title={keptBackCount > 0 ? t('Includes packages requiring full-upgrade') : undefined}
                onClick={() => setUpdateModalMode('all')}>
                {t('{icon} Update all ({count})', { icon: keptBackCount > 0 ? '⚠' : '↑', count: allUpdates })}</button>
            </div>
          )}
        </div>
      )}

      {checking && !site.lastCheck && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1,2,3].map(i => <div key={i} className="shimmer card h-40" />)}
        </div>
      )}

      {!checking && !site.lastCheck && (
        <div className="text-center py-20 fade-up">
          <div className="text-5xl mb-4">⬡</div>
          <div className="text-white font-semibold mb-2">{t('Ready for first check')}</div>
          <p className="text-muted text-sm mb-6">{t('Click "Check now" to scan for updates')}</p>
          <button className="btn-primary" onClick={() => onCheck(site.id)}><img src="/sync.svg" className="w-4 h-4 inline mr-1.5 align-middle" alt="" />{t('Run check')}</button>
        </div>
      )}

      {site.lastCheck && (
        <div className="space-y-8">
          <section>
            <h2 className="text-xs font-semibold text-muted uppercase tracking-widest mb-3">{t('Node')}</h2>
            <NodeCard node={nodeData}
              onUpdate={(pkgs) => onUpdate(site.id, 'node', null, pkgs)}
              updating={!!activeUpdates['node']} />
          </section>

          {lxcData.length > 0 && (
            <section>
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-xs font-semibold text-muted uppercase tracking-widest">{t('LXC Containers')}</h2>
                {updatableLXC.length > 1 && (
                  <div className="flex items-center gap-3">
                    {selectedCards.size > 0 && (
                      <>
                        {batchKeptBackWarning ? (
                          <>
                            <span className="text-xs text-warning/90">{t('Possible breaking changes: {names}', { names: batchBreaking.join(', ') })}</span>
                            <button className="text-xs px-2.5 py-1 rounded border border-warning/40 text-warning hover:bg-warning/10 transition-colors"
                              onClick={() => updateSelected(true)}>
                              {t('Confirm')}
                            </button>
                            <button className="text-xs text-muted hover:text-white transition-colors"
                              onClick={() => setBatchKeptBackWarning(false)}>
                              {t('Cancel')}
                            </button>
                          </>
                        ) : (
                          <>
                        <button className="text-xs text-muted hover:text-white transition-colors" onClick={clearSelection}>
                          {t('Clear')}
                        </button>
                        <button className="btn-primary text-xs py-1 px-3"
                          disabled={Object.keys(activeUpdates).length > 0}
                          onClick={() => updateSelected()}>{t('↑ Update {size} selected', { size: selectedCards.size })}</button>
                      </>
                      )}
                      </>
                    )}
                    {selectedCards.size === 0 && (
                      <button className="text-xs text-accent/70 hover:text-accent transition-colors"
                        onClick={selectAllCards}>
                        {t('Select all')}
                      </button>
                    )}
                  </div>
                )}
              </div>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {lxcData.map((lxc, i) => (
                  <LXCCard key={lxc.vmid} lxc={lxc} delay={i + 1}
                    onUpdate={(vmid, pkgs) => onUpdate(site.id, 'lxc', vmid, pkgs)}
                    updating={!!activeUpdates[`lxc-${lxc.vmid}`]}
                    isCardSelected={selectedCards.has(`lxc-${lxc.vmid}`)}
                    onCardSelect={updatableLXC.length > 1 && updateNames(lxc.packages, lxc.appUpdates).length > 0 ? (vmid) => toggleCard('lxc', vmid) : null} />
                ))}
              </div>
            </section>
          )}

          {vmData.length > 0 && (
            <section>
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-xs font-semibold text-muted uppercase tracking-widest">{t('Virtual machines')}</h2>
                {updatableVMs.length > 1 && (
                  <div className="flex items-center gap-3">
                    {selectedCards.size > 0 && (
                      <>
                        <button className="text-xs text-muted hover:text-white transition-colors" onClick={clearSelection}>
                          {t('Clear')}
                        </button>
                        <button className="btn-primary text-xs py-1 px-3"
                          disabled={Object.keys(activeUpdates).length > 0}
                          onClick={() => updateSelected()}>{t('↑ Update {size} selected', { size: selectedCards.size })}</button>
                      </>
                    )}
                    {selectedCards.size === 0 && (
                      <button className="text-xs text-accent/70 hover:text-accent transition-colors"
                        onClick={selectAllCards}>
                        {t('Select all')}
                      </button>
                    )}
                  </div>
                )}
              </div>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {vmData.map((vm, i) => (
                  <VMCard key={vm.vmid} vm={vm} delay={i + 1}
                    onUpdate={(vmid, pkgs) => onUpdate(site.id, 'vm', vmid, pkgs)}
                    updating={!!activeUpdates[`vm-${vm.vmid}`]}
                    isCardSelected={selectedCards.has(`vm-${vm.vmid}`)}
                    onCardSelect={updatableVMs.length > 1 ? (vmid) => toggleCard('vm', vmid) : null} />
                ))}
              </div>
            </section>
          )}

          {site.lastCheck.error && (
            <div className="card p-4 border-danger/20 bg-danger/5 text-danger text-sm flex items-center gap-2"><img src="/cross.svg" className="w-5 h-5 shrink-0" alt="" />{site.lastCheck.error}</div>
          )}
        </div>
      )}
    </div>
  )
}

// ─── Global View (all sites) ───────────────────────────────────────────────────

function GlobalView({ sites, activeUpdates, onUpdate, onCheck }) {
  const totalUpdates = sites.reduce((sum, site) => {
    const lc = site.lastCheck
    if (!lc) return sum
    return sum + (lc.node?.updates || 0)
      + (lc.lxc || []).reduce((a, l) => a + (l.packages?.length || 0) + (l.appUpdates?.length || 0), 0)
      + (lc.vms || []).reduce((a, v) => a + vmUpdateCount(v), 0)
  }, 0)

  const sitesWithData = sites.filter(s => s.lastCheck)
  const unknownApps = sitesWithData.reduce((sum, site) => sum + unknownAppCount(site.lastCheck), 0)

  return (
    <div className="space-y-12">
      {sitesWithData.length > 0 && (
        <div className={`card px-5 py-4 flex items-center gap-4 fade-up ${totalUpdates > 0 ? 'border-accent/30' : ''}`}>
          <div className="w-8 h-8 shrink-0"><img src={totalUpdates > 0 ? '/sync.svg' : '/check.svg'} className="w-8 h-8" alt="" /></div>
          <div className="flex-1">
            <div className="font-semibold text-white text-sm">
              {totalUpdates > 0 ? t('{updates} across {sites}', { updates: tn(totalUpdates, '{n} total update', '{n} total updates'), sites: tn(sitesWithData.length, '{n} site', '{n} sites') }) : unknownApps > 0 ? t('No updates found') : t('All sites up to date')}
            </div>
            {unknownApps > 0 && <div className="text-xs text-warning mt-0.5">{notCheckedText(unknownApps)}</div>}
            <div className="text-xs text-muted mt-0.5">{tn(sites.length, '{length} of {length2} site checked', '{length} of {length2} sites checked', { length: sitesWithData.length, length2: sites.length })}</div>
          </div>
        </div>
      )}

      {sites.map(site => {
        const lc = site.lastCheck
        const siteUpdates = lc
          ? (lc.node?.updates || 0)
            + (lc.lxc || []).reduce((a, l) => a + (l.packages?.length || 0) + (l.appUpdates?.length || 0), 0)
            + (lc.vms || []).reduce((a, v) => a + vmUpdateCount(v), 0)
          : 0

        return (
          <div key={site.id}>
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-success block" />
                <h2 className="text-sm font-semibold text-white">{site.name}</h2>
                {siteUpdates > 0 && (
                  <span className="text-xs px-2 py-0.5 rounded-full bg-accent/20 text-accent border border-accent/30">
                    {tn(siteUpdates, '{siteUpdates} update', '{siteUpdates} updates', { siteUpdates: siteUpdates })}
                  </span>
                )}
              </div>
              <button className="text-xs text-muted hover:text-white transition-colors"
                onClick={() => onCheck(site.id)}><img src="/sync.svg" className="w-3.5 h-3.5 inline mr-1 align-middle" alt="" />{t('Check')}</button>
            </div>

            {!lc && (
              <div className="card p-4 text-center text-muted text-sm">{tx('No data yet — {button}', { button: <button className="text-accent underline" onClick={() => onCheck(site.id)}>{t('run check')}</button> })}
              </div>
            )}

            {lc && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-xs font-medium text-muted uppercase tracking-widest mb-2">{t('Node')}</h3>
                  <NodeCard node={lc.node}
                    onUpdate={(pkgs) => onUpdate(site.id, 'node', null, pkgs)}
                    updating={!!activeUpdates[`${site.id}:node`]} />
                </div>
                {(lc.lxc || []).length > 0 && (
                  <div>
                    <h3 className="text-xs font-medium text-muted uppercase tracking-widest mb-2">LXC</h3>
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      {lc.lxc.map((lxc, i) => (
                        <LXCCard key={lxc.vmid} lxc={lxc} delay={i}
                          onUpdate={(vmid, pkgs) => onUpdate(site.id, 'lxc', vmid, pkgs)}
                          updating={!!activeUpdates[`${site.id}:lxc-${lxc.vmid}`]} />
                      ))}
                    </div>
                  </div>
                )}
                {(lc.vms || []).length > 0 && (
                  <div>
                    <h3 className="text-xs font-medium text-muted uppercase tracking-widest mb-2">VMs</h3>
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      {lc.vms.map((vm, i) => (
                        <VMCard key={vm.vmid} vm={vm} delay={i}
                          onUpdate={(vmid, pkgs) => onUpdate(site.id, 'vm', vmid, pkgs)}
                          updating={!!activeUpdates[`${site.id}:vm-${vm.vmid}`]} />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

// ─── Main Dashboard ────────────────────────────────────────────────────────────

export default function Dashboard({ sites, activeSiteId, onSiteChange, onSettings, onAddSite, auth, onLogout }) {
  const [appVersion, setAppVersion] = useState(null)
  const [lastChecks, setLastChecks] = useState({}) // siteId → lastCheck data
  const [checking, setChecking] = useState({})     // siteId → bool
  const [terminals, setTerminals] = useState({})   // updateKey → terminal data
  const [activeUpdates, setActiveUpdates] = useState({}) // key → bool
  const [now, setNow] = useState(Date.now())
  const [showAbout, setShowAbout] = useState(false)
  const [showHistory, setShowHistory] = useState(false)

  useEffect(() => {
    fetch('/api/version').then(r => r.json()).then(d => setAppVersion(d.version)).catch(() => {})
  }, [])

  // Seed lastChecks from initial sites data
  useEffect(() => {
    const initial = {}
    sites.forEach(s => { if (s.lastCheck) initial[s.id] = s.lastCheck })
    setLastChecks(prev => ({ ...initial, ...prev }))
  }, [sites])

  // Compute the active site with merged lastCheck
  const activeSite = activeSiteId === 'all'
    ? null
    : (sites.find(s => s.id === activeSiteId) || sites[0])

  const activeSiteWithCheck = activeSite
    ? { ...activeSite, lastCheck: lastChecks[activeSite.id] ?? activeSite.lastCheck }
    : null

  const sitesWithChecks = sites.map(s => ({ ...s, lastCheck: lastChecks[s.id] ?? s.lastCheck }))

  useWebSocket(useCallback((msg) => {
    const sId = msg.siteId

    if (msg.type === 'check_start') {
      setChecking(prev => ({ ...prev, [sId]: true }))
    }
    if (msg.type === 'check_complete') {
      setChecking(prev => ({ ...prev, [sId]: false }))
      setLastChecks(prev => ({ ...prev, [sId]: msg.data }))
    }
    if (msg.type === 'update_start') {
      const key = msg.key || (msg.target === 'node' ? 'node' : `${msg.target}-${msg.vmid}`)
      const scopedKey = `${sId}:${key}`
      setActiveUpdates(prev => ({ ...prev, [scopedKey]: true, [key]: true }))
      setTerminals(prev => ({ ...prev, [scopedKey]: { logs: [], target: msg.targetLabel, done: false, success: false } }))
    }
    if (msg.type === 'log') {
      const key = msg.key || ''
      const scopedKey = `${sId}:${key}`
      setTerminals(prev => {
        if (!prev[scopedKey]) return prev
        return { ...prev, [scopedKey]: { ...prev[scopedKey], logs: [...prev[scopedKey].logs, { text: msg.data, type: 'stdout' }] } }
      })
    }
    if (msg.type === 'update_done') {
      const key = msg.key || (msg.target === 'node' ? 'node' : `${msg.target}-${msg.vmid}`)
      const scopedKey = `${sId}:${key}`
      setActiveUpdates(prev => { const n = { ...prev }; delete n[scopedKey]; delete n[key]; return n })
      setTerminals(prev => prev[scopedKey]
        ? { ...prev, [scopedKey]: { ...prev[scopedKey], done: true, success: msg.success } }
        : prev
      )
    }
    if (msg.type === 'status_update') {
      setLastChecks(prev => ({ ...prev, [sId]: msg.lastCheck }))
    }
    if (msg.type === 'auto_update_start') {
      const scopedKey = `${sId}:auto-${msg.groupName}`
      setTerminals(prev => ({ ...prev, [scopedKey]: { logs: [{ text: t('Auto-update group "{group}" started', { group: msg.groupName }) + '\n', type: 'stdout' }], target: msg.groupName, done: false, success: false } }))
    }
    if (msg.type === 'auto_update_done') {
      const scopedKey = `${sId}:auto-${msg.groupName}`
      setTerminals(prev => prev[scopedKey] ? { ...prev, [scopedKey]: { ...prev[scopedKey], done: true, success: true } } : prev)
    }
    // Sent on every (re)connect. Anything this tab still shows as running that
    // the server does not know about lost its closing event when the server
    // went away — its result is unknown, not successful and not failed.
    if (msg.type === 'active_jobs') {
      const live = new Set(msg.keys)
      setTerminals(prev => {
        const next = {}
        let changed = false
        for (const [key, term] of Object.entries(prev)) {
          if (term.done || live.has(key)) { next[key] = term; continue }
          next[key] = {
            ...term,
            done: true,
            success: false,
            interrupted: true,
            logs: [...term.logs, { text: t('\n--- Lost contact with Proxmox Hive while this was running. It may well have finished on the target; run a check to see. ---\n'), type: 'stderr' }]
          }
          changed = true
        }
        return changed ? next : prev
      })
      setActiveUpdates(() => {
        const next = {}
        for (const key of msg.keys) {
          next[key] = true
          next[key.slice(key.indexOf(':') + 1)] = true
        }
        return next
      })
    }
  }, []))

  async function runCheck(siteId) {
    setChecking(prev => ({ ...prev, [siteId]: true }))
    await fetch(`/api/sites/${siteId}/check`, { method: 'POST' })
  }

  async function runUpdate(siteId, target, vmid, packages) {
    await fetch(`/api/sites/${siteId}/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target, vmid, packages: packages || null })
    })
  }

function closeTerminal(key) {
    setTerminals(prev => { const n = { ...prev }; delete n[key]; return n })
  }

  const isGlobal = activeSiteId === 'all'
  const activeCheckId = activeSite?.id
  const isChecking = checking[activeCheckId] || false

  // Latest check for display in header
  const latestCheck = activeSiteWithCheck?.lastCheck

  // Live relative-time ticker: every minute if < 1h old, else every hour
  useEffect(() => {
    const ts = latestCheck?.timestamp
    if (!ts) return
    setNow(Date.now())
    function getInterval() {
      const diff = Date.now() - new Date(ts).getTime()
      return diff < 3600000 ? 60000 : 3600000
    }
    let id
    function tick() {
      setNow(Date.now())
      id = setTimeout(tick, getInterval())
    }
    id = setTimeout(tick, getInterval())
    return () => clearTimeout(id)
  }, [latestCheck?.timestamp])

  const terminalCount = Object.keys(terminals).length

  return (
    <div className="min-h-full flex flex-col">
      {terminalCount > 0 && (
        <MultiTerminal
          terminals={terminals}
          onClose={closeTerminal}
          onCloseAll={() => setTerminals({})}
        />
      )}

      <header className="border-b border-border bg-base-900/80 backdrop-blur-md sticky top-0" style={{ zIndex: 10 }}>
        <div className="max-w-5xl mx-auto px-5 h-14 flex items-center gap-4" style={{ overflow: 'visible' }}>
          <button onClick={() => setShowAbout(true)} className="shrink-0 opacity-90 hover:opacity-100 transition-opacity" title={t('About Proxmox Hive')}>
            <img src="/hive.svg" className="w-7 h-7" alt="Proxmox Hive" />
          </button>
          <SiteDropdown sites={sites} activeSiteId={activeSiteId} onSiteChange={onSiteChange} onAddSite={onAddSite} />
          <div className="flex-1" />
          {!isGlobal && latestCheck && (
            <div className="hidden sm:flex items-center gap-1.5 text-xs text-muted">
              <span className="w-1.5 h-1.5 rounded-full bg-success block" />
              {formatRelative(latestCheck.timestamp, now)}
            </div>
          )}
          {!isGlobal && (
            <button className={`btn-ghost text-xs ${isChecking ? 'opacity-60 pointer-events-none' : ''}`}
              onClick={() => activeSite && runCheck(activeSite.id)} disabled={isChecking || !activeSite}>
              {isChecking ? <><span className="pulse-dot w-2 h-2 rounded-full bg-accent inline-block mr-1.5" />{t('Checking...')}</> : <><img src="/sync.svg" className="w-3.5 h-3.5 inline mr-1.5 align-middle" alt="" />{t('Check now')}</>}
            </button>
          )}
          <button className="btn-ghost text-xs" onClick={() => setShowHistory(true)}>{t('History')}</button>
          <button className="btn-ghost text-xs" onClick={onSettings}>{t('⚙ Settings')}</button>
          {auth?.enabled && <button className="btn-ghost text-xs" onClick={onLogout}>{t('Log out')}</button>}
        </div>
      </header>

      <main className="flex-1 max-w-5xl mx-auto w-full px-5 py-8">
        {isGlobal ? (
          <GlobalView
            sites={sitesWithChecks}
            activeUpdates={activeUpdates}
            onUpdate={runUpdate}
            onCheck={runCheck}
          />
        ) : activeSiteWithCheck ? (
          <SiteView
            site={activeSiteWithCheck}
            activeUpdates={activeUpdates}
            onUpdate={runUpdate}
            onCheck={runCheck}
            checking={isChecking}
          />
        ) : null}
      </main>

      <footer className="border-t border-border px-5 py-3 text-center">
        <span className="text-xs text-muted">
          {(() => {
            const isRelease = appVersion && /^\d+(\.\d+){2,3}$/.test(appVersion)
            const href = isRelease
              ? `https://github.com/macokay/proxmox-hive/releases/tag/v${appVersion}`
              : 'https://github.com/macokay/proxmox-hive'
            const label = appVersion ? `Proxmox Hive v${appVersion}` : 'Proxmox Hive'
            return <a href={href} target="_blank" rel="noopener noreferrer" className="hover:text-white transition-colors">{label}</a>
          })()} · <a href="https://github.com/macokay/proxmox-hive" target="_blank" rel="noopener noreferrer" className="hover:text-white transition-colors">GitHub</a>
        </span>
      </footer>

      {showHistory && (
        <HistoryModal siteId={isGlobal ? null : activeSite?.id} onClose={() => setShowHistory(false)} />
      )}

      {showAbout && (
        <div className="fixed inset-0 flex items-center justify-center p-4" style={{ zIndex: 200, background: 'rgba(8,8,10,0.85)', backdropFilter: 'blur(6px)' }}
          onClick={e => { if (e.target === e.currentTarget) setShowAbout(false) }}>
          <div className="slide-up w-full max-w-xs card border-border overflow-hidden">
            <div className="px-6 pt-8 pb-5 text-center border-b border-border">
              <img src="/hive.svg" className="w-16 h-16 mx-auto mb-4" alt="Proxmox Hive" />
              <h2 className="text-base font-semibold text-white mb-1">Proxmox Hive</h2>
              <p className="text-xs text-muted mb-3">{t('Update manager for Proxmox VE')}</p>
              {appVersion && <p className="text-xs text-white/70 font-mono mb-3">{t('Version {current}', { current: appVersion })}</p>}
              <span className="inline-block text-[10px] px-2 py-0.5 rounded border border-accent/30 bg-accent/10 text-accent">Mac O Kay</span>
            </div>
            <div className="p-4 space-y-2">
              <a href="https://www.buymeacoffee.com/macokay" target="_blank" rel="noopener noreferrer"
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium text-white transition-colors"
                style={{ background: '#FFDD00', color: '#000' }}>
                {t('☕ Buy me a coffee')}
              </a>
              <a href="https://github.com/macokay/proxmox-hive" target="_blank" rel="noopener noreferrer"
                className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-sm text-muted hover:text-white bg-base-800 hover:bg-base-700 border border-border transition-colors">
                GitHub
              </a>
              <a href="https://github.com/macokay/proxmox-hive/issues" target="_blank" rel="noopener noreferrer"
                className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs text-muted hover:text-white bg-base-800 hover:bg-base-700 border border-border transition-colors">
                {t('⚠ Issues')}
              </a>
            </div>
            <div className="px-4 pb-4">
              <button onClick={() => setShowAbout(false)}
                className="w-full text-xs py-2 rounded-lg border border-border text-muted hover:text-white hover:border-accent/40 transition-colors">
                {t('Close')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
