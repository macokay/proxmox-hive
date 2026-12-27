import { useState, useEffect, useCallback } from 'react'
import { useWebSocket } from '../hooks/useWebSocket.js'
import { t, tx, tn, msg, locale } from '../i18n/index.js'
import { serverText } from '../utils/serverTexts.js'

const RANGES = [7, 14, 30]

const STATUS = {
  success: { label: msg('Installed'), cls: 'bg-success/10 text-success border-success/20' },
  failed: { label: msg('Failed'), cls: 'bg-danger/10 text-danger border-danger/20' },
  interrupted: { label: msg('Interrupted'), cls: 'bg-warning/10 text-warning border-warning/20' },
  running: { label: msg('Running'), cls: 'bg-accent/10 text-accent border-accent/20' },
}

function dayLabel(ts) {
  return new Date(ts).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
}

function timeLabel(ts) {
  return new Date(ts).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })
}

function groupByDay(entries) {
  const groups = []
  for (const e of entries) {
    const day = dayLabel(e.startedAt)
    const last = groups[groups.length - 1]
    if (last?.day === day) last.entries.push(e)
    else groups.push({ day, entries: [e] })
  }
  return groups
}

function PackageLine({ pkg }) {
  let change
  if (pkg.action === 'remove') change = <span className="text-muted">{t('removed {from}', { from: pkg.from })}</span>
  else if (pkg.action === 'install') change = <span className="text-muted">{t('new {to}', { to: pkg.to })}</span>
  else change = <span className="text-muted">{pkg.from || '?'} <span className="text-accent">→</span> {pkg.to || '?'}</span>
  return (
    <div className="flex items-baseline justify-between gap-3 font-mono text-[11px] py-0.5">
      <span className="text-white/80 truncate">{pkg.name}</span>
      <span className="shrink-0 text-right">{change}</span>
    </div>
  )
}

function RestorePanel({ entry, onCancel, onStarted }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function restore() {
    setBusy(true); setError(null)
    try {
      const r = await fetch(`/api/sites/${entry.siteId}/restore`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ historyId: entry.id })
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`)
      onStarted()
    } catch (e) { setError(e.message); setBusy(false) }
  }

  return (
    <div className="mx-4 mb-3 p-3 rounded-lg bg-warning/5 border border-warning/20">
      <p className="text-xs text-warning/90">{tx('Roll {strong} back to how it was before this update, on {day} at {time}? Everything written since then is lost: files, databases, settings and later updates. It is stopped while this runs.', { strong: <strong>{serverText(entry.label)}</strong>, day: dayLabel(entry.startedAt), time: timeLabel(entry.startedAt) })}</p>
      {error && <p className="text-xs text-danger mt-2">{error}</p>}
      <div className="flex justify-end gap-2 mt-3">
        <button className="btn-ghost text-xs" onClick={onCancel} disabled={busy}>{t('Cancel')}</button>
        <button className="btn-danger text-xs" onClick={restore} disabled={busy}>{busy ? t('Starting...') : t('Roll back')}</button>
      </div>
    </div>
  )
}

function EntryRow({ entry, showSite, onRestoreStarted }) {
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const isRestore = entry.trigger === 'restore'
  const status = isRestore && entry.status === 'success'
    ? { ...STATUS.success, label: msg('Restored') }
    : STATUS[entry.status] || STATUS.running
  const count = entry.packages?.length || 0
  return (
    <div className="border-b border-border last:border-b-0">
      <div className="flex items-center">
      <button onClick={() => count && setOpen(o => !o)}
        className={`flex-1 min-w-0 flex items-center gap-3 px-4 py-2.5 text-left ${count ? 'hover:bg-base-800' : 'cursor-default'} transition-colors`}>
        <span className="font-mono text-xs text-muted w-11 shrink-0">{timeLabel(entry.startedAt)}</span>
        <span className="flex-1 min-w-0 text-sm text-white truncate">
          {serverText(entry.label)}
          {showSite && entry.siteName && <span className="text-muted text-xs ml-2">{entry.siteName}</span>}
        </span>
        {entry.trigger === 'auto' && (
          <span className="hidden sm:inline text-[10px] px-1.5 py-0.5 rounded border border-border text-muted shrink-0">{t('auto: {group}', { group: entry.group })}</span>
        )}
        <span className="text-xs text-muted shrink-0 w-20 text-right">{isRestore ? t('rollback') : tn(count, '{n} package', '{n} packages')}</span>
        <span className={`text-[10px] px-2 py-0.5 rounded-full border shrink-0 ${status.cls}`}>{t(status.label)}</span>
      </button>
      {entry.restorable && (
        <button onClick={() => setConfirming(c => !c)} className="btn-ghost text-xs shrink-0 mr-3">{t('Restore')}</button>
      )}
      </div>
      {confirming && <RestorePanel entry={entry} onCancel={() => setConfirming(false)} onStarted={onRestoreStarted} />}
      {open && (
        <div className="px-4 pb-3 pl-17">
          {entry.packages.map((p, i) => <PackageLine key={`${p.name}-${i}`} pkg={p} />)}
        </div>
      )}
    </div>
  )
}

export default function HistoryModal({ siteId, onClose }) {
  const [days, setDays] = useState(7)
  const [entries, setEntries] = useState(null)
  const [error, setError] = useState(null)

  const load = useCallback(() => {
    const params = new URLSearchParams({ days: String(days) })
    if (siteId) params.set('siteId', siteId)
    fetch(`/api/history?${params}`)
      .then(r => r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))
      .then(d => { setEntries(d.entries || []); setError(null) })
      .catch(e => setError(e.message))
  }, [days, siteId])

  useEffect(() => { load() }, [load])

  useWebSocket(useCallback((msg) => {
    if (msg.type === 'history_updated') load()
  }, [load]))

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="fixed inset-0 flex items-start sm:items-center justify-center p-4" style={{ zIndex: 200, background: 'rgba(8,8,10,0.85)', backdropFilter: 'blur(6px)' }}
      onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="slide-up w-full max-w-2xl card border-border flex flex-col" style={{ maxHeight: 'calc(100vh - 2rem)' }}>
        <div className="flex items-center justify-between gap-4 px-4 py-3 border-b border-border">
          <h2 className="text-sm font-semibold text-white">{t('Update history')}</h2>
          <div className="flex items-center gap-3">
            <div className="flex rounded-lg border border-border overflow-hidden">
              {RANGES.map(r => (
                <button key={r} onClick={() => setDays(r)}
                  className={`text-xs px-3 py-1 transition-colors ${days === r ? 'bg-accent/15 text-accent' : 'text-muted hover:text-white'}`}>
                  {t('{r} days', { r: r })}</button>
              ))}
            </div>
            <button onClick={onClose} className="text-muted hover:text-white text-sm transition-colors" aria-label={t('Close')}>✕</button>
          </div>
        </div>
        <div className="overflow-y-auto">
          {error && <p className="px-4 py-6 text-xs text-danger/80">{t('Could not load history: {error}', { error: error })}</p>}
          {!error && entries?.length === 0 && (
            <p className="px-4 py-10 text-center text-sm text-muted">{t('No updates in the last {days} days', { days: days })}</p>
          )}
          {!error && entries && groupByDay(entries).map(g => (
            <div key={g.day}>
              <div className="px-4 py-1.5 text-[11px] uppercase tracking-wide text-muted bg-base-800/60 border-b border-border sticky top-0">{g.day}</div>
              {g.entries.map(e => <EntryRow key={e.id} entry={e} showSite={!siteId} onRestoreStarted={onClose} />)}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
