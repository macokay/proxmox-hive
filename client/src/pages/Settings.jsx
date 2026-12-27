import { useState, useEffect, useRef } from 'react'
import Setup from './Setup.jsx'
import { SSHHowButton } from '../components/SSHHowModal.jsx'
import { useWebSocket } from '../hooks/useWebSocket.js'
import AuthSettings from '../components/AuthSettings.jsx'
import { t, tx, tn, msg, LANGUAGES, getLanguage, setLanguage } from '../i18n/index.js'

export const CHANNEL_TYPES = [
  { value: 'discord', label: 'Discord',         placeholder: 'https://discord.com/api/webhooks/...' },
  { value: 'slack',   label: 'Slack',           placeholder: 'https://hooks.slack.com/services/...' },
  { value: 'teams',   label: 'Microsoft Teams', placeholder: 'https://org.webhook.office.com/...' },
  { value: 'gotify',  label: 'Gotify',          placeholder: 'https://gotify.example.com/message?token=...' },
  { value: 'ntfy',    label: 'ntfy',            placeholder: 'https://ntfy.sh/your-topic' },
  { value: 'webhook', label: msg('Generic Webhook'), placeholder: 'https://your-server.com/webhook' },
]

export const ALERT_TYPES = [
  { key: 'onUpdatesFound',    label: msg('Updates found'),       description: msg('When new updates are detected') },
  { key: 'onUpdateSuccess',   label: msg('Update succeeded'),    description: msg('When an update completes successfully') },
  { key: 'onUpdateFailed',    label: msg('Update failed'),       description: msg('When an update errors out') },
  { key: 'onCheckFailed',     label: msg('Check failed'),        description: msg('When the update check itself errors') },
  { key: 'onNoUpdates',       label: msg('All up to date'),      description: msg('When check finds nothing to update') },
]

const TIMEZONES = [
  ['UTC', ['UTC']],
  [msg('Europe'), ['Europe/London','Europe/Dublin','Europe/Lisbon','Europe/Paris','Europe/Berlin','Europe/Rome','Europe/Madrid','Europe/Amsterdam','Europe/Brussels','Europe/Vienna','Europe/Zurich','Europe/Warsaw','Europe/Prague','Europe/Budapest','Europe/Stockholm','Europe/Oslo','Europe/Copenhagen','Europe/Helsinki','Europe/Tallinn','Europe/Riga','Europe/Vilnius','Europe/Athens','Europe/Bucharest','Europe/Sofia','Europe/Istanbul','Europe/Kyiv','Europe/Moscow']],
  [msg('Americas'), ['America/New_York','America/Detroit','America/Toronto','America/Chicago','America/Winnipeg','America/Denver','America/Phoenix','America/Los_Angeles','America/Vancouver','America/Anchorage','America/Halifax','America/St_Johns','America/Sao_Paulo','America/Argentina/Buenos_Aires','America/Santiago','America/Bogota','America/Lima','America/Mexico_City','America/Caracas','America/Panama','Pacific/Honolulu']],
  [msg('Asia & Middle East'), ['Asia/Dubai','Asia/Riyadh','Asia/Tehran','Asia/Karachi','Asia/Kolkata','Asia/Colombo','Asia/Dhaka','Asia/Kathmandu','Asia/Rangoon','Asia/Bangkok','Asia/Ho_Chi_Minh','Asia/Jakarta','Asia/Singapore','Asia/Kuala_Lumpur','Asia/Hong_Kong','Asia/Shanghai','Asia/Taipei','Asia/Seoul','Asia/Tokyo']],
  [msg('Africa & Middle East'), ['Africa/Casablanca','Africa/Lagos','Africa/Cairo','Africa/Nairobi','Africa/Johannesburg','Africa/Harare']],
  [msg('Pacific'), ['Australia/Perth','Australia/Darwin','Australia/Adelaide','Australia/Brisbane','Australia/Sydney','Australia/Melbourne','Pacific/Auckland','Pacific/Fiji']],
]

function tzOffset(tz) {
  try {
    const d = new Date()
    const utc = new Date(d.toLocaleString('en-US', { timeZone: 'UTC' }))
    const local = new Date(d.toLocaleString('en-US', { timeZone: tz }))
    const diff = Math.round((local - utc) / 60000)
    const sign = diff >= 0 ? '+' : '-'
    const abs = Math.abs(diff)
    return `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`
  } catch { return 'UTC' }
}

export function TimezoneSelect({ value, onChange }) {
  return (
    <select className="input" value={value || ''} onChange={e => onChange(e.target.value || undefined)}>
      <option value="">{t('UTC+00:00 — UTC (default)')}</option>
      {TIMEZONES.map(([region, zones]) => (
        <optgroup key={region} label={t(region)}>
          {zones.map(z => {
            const city = z.replace(/.*\//, '').replace(/_/g, ' ')
            const offset = tzOffset(z)
            return <option key={z} value={z}>{offset} — {city}</option>
          })}
        </optgroup>
      ))}
    </select>
  )
}

function normalizeTime(input) {
  const sep = input.includes(':') ? ':' : '.'
  const parts = input.replace(/[^\d:.]/g, '').split(sep)
  const h = Math.min(23, Math.max(0, parseInt(parts[0] || '0', 10) || 0))
  const m = Math.min(59, Math.max(0, parseInt(parts[1] || '0', 10) || 0))
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

export function TimeInput({ value, onChange }) {
  const [draft, setDraft] = useState(value || '')
  // sync if parent changes value externally
  useState(() => { setDraft(value || '') })
  return (
    <input
      className="input"
      value={draft}
      placeholder="08:00"
      onChange={e => setDraft(e.target.value)}
      onBlur={() => { const n = normalizeTime(draft); setDraft(n); onChange(n) }}
    />
  )
}

function Section({ title, description, children, danger }) {
  return (
    <div className={`card p-6 space-y-5 ${danger ? 'border-danger/30' : ''}`}>
      <div className="border-b border-border pb-4">
        <h2 className={`text-sm font-semibold ${danger ? 'text-danger' : 'text-white'}`}>{title}</h2>
        {description && <p className="text-xs text-muted mt-0.5">{description}</p>}
      </div>
      {children}
    </div>
  )
}

function Toggle({ value, onChange, label, description }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <div className="text-sm text-white">{label}</div>
        {description && <div className="text-xs text-muted mt-0.5">{description}</div>}
      </div>
      <button onClick={() => onChange(!value)}
        className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${value ? 'bg-accent' : 'bg-base-600'}`}>
        <span className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${value ? 'translate-x-5' : ''}`} />
      </button>
    </div>
  )
}

export function NotificationChannels({ channels, onChange }) {
  const [testing, setTesting] = useState({})
  const [testResults, setTestResults] = useState({})

  function add() {
    const defaults = Object.fromEntries(ALERT_TYPES.map(a => [a.key, a.key !== 'onNoUpdates']))
    onChange([...channels, { id: `ch-${Date.now()}`, type: 'discord', name: 'Discord', url: '', enabled: true, alerts: defaults }])
  }
  function update(id, patch) { onChange(channels.map(c => c.id === id ? { ...c, ...patch } : c)) }
  function remove(id) { onChange(channels.filter(c => c.id !== id)) }

  async function test(channel) {
    setTesting(state => ({ ...state, [channel.id]: true }))
    try {
      const r = await fetch('/api/test-notification', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(channel)
      })
      const result = await r.json()
      setTestResults(state => ({ ...state, [channel.id]: result }))
    } catch { setTestResults(state => ({ ...state, [channel.id]: { ok: false, error: t('Error') } })) }
    setTesting(state => ({ ...state, [channel.id]: false }))
  }

  return (
    <div className="space-y-4">
      {channels.length === 0 && <p className="text-muted text-sm text-center py-3">{t('No notification channels.')}</p>}
      {channels.map(ch => {
        const typeDef = CHANNEL_TYPES.find(t => t.value === ch.type) || CHANNEL_TYPES[0]
        const alerts = ch.alerts || {}
        return (
          <div key={ch.id} className="rounded-lg border border-border bg-base-800 overflow-hidden">
            <div className="flex items-center gap-3 px-4 py-3 border-b border-border">
              <button onClick={() => update(ch.id, { enabled: !ch.enabled })}
                className={`relative w-8 h-4 rounded-full transition-colors shrink-0 ${ch.enabled ? 'bg-accent' : 'bg-base-600'}`}>
                <span className={`absolute top-0.5 left-0.5 w-3 h-3 bg-white rounded-full shadow transition-transform ${ch.enabled ? 'translate-x-4' : ''}`} />
              </button>
              <input className="flex-1 bg-transparent text-white text-sm font-medium focus:outline-none"
                value={ch.name} onChange={e => update(ch.id, { name: e.target.value })} placeholder={t('Channel name')} />
              <select value={ch.type} onChange={e => update(ch.id, { type: e.target.value })}
                className="bg-base-700 border border-border rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-accent/60">
                {CHANNEL_TYPES.map(type => <option key={type.value} value={type.value}>{t(type.label)}</option>)}
              </select>
              <button onClick={() => remove(ch.id)} className="text-muted hover:text-danger text-sm px-1 transition-colors">✕</button>
            </div>
            <div className="p-3 space-y-3">
              <div className="flex gap-2">
                <input className="input flex-1 text-xs" placeholder={typeDef.placeholder}
                  value={ch.url} onChange={e => update(ch.id, { url: e.target.value })} />
                <button className="btn-ghost text-xs shrink-0" onClick={() => test(ch)} disabled={!ch.url || testing[ch.id]}>
                  {testing[ch.id] ? '...' : t('Test')}
                </button>
              </div>
              {testResults[ch.id] && (
                <p className={`text-xs ${testResults[ch.id].ok ? 'text-success' : 'text-danger'}`}>
                  <span className="flex items-center gap-1.5"><img src={testResults[ch.id].ok ? '/check.svg' : '/cross.svg'} className="w-4 h-4 shrink-0" alt="" />{testResults[ch.id].ok ? t('Message sent') : testResults[ch.id].error}</span>
                </p>
              )}
              <div>
                <div className="text-[10px] text-muted uppercase tracking-wider mb-2">{t('Alert types')}</div>
                <div className="grid grid-cols-1 gap-1.5">
                  {ALERT_TYPES.map(a => (
                    <label key={a.key} className="flex items-center gap-2.5 cursor-pointer group">
                      <div onClick={() => update(ch.id, { alerts: { ...alerts, [a.key]: !alerts[a.key] } })}
                        className={`w-3.5 h-3.5 rounded border shrink-0 flex items-center justify-center text-[9px] transition-all cursor-pointer ${
                          alerts[a.key] ? 'bg-accent border-accent text-white' : 'border-base-500 group-hover:border-accent/50'
                        }`}>
                        {alerts[a.key] && '✓'}
                      </div>
                      <div>
                        <span className="text-xs text-white">{t(a.label)}</span>
                        <span className="text-[10px] text-muted ml-1.5">{t(a.description)}</span>
                      </div>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )
      })}
      <button onClick={add} className="btn-ghost w-full justify-center text-xs border-dashed">{t('+ Add channel')}</button>
    </div>
  )
}

function GroupEditor({ groups, lxcList, vmList, onChange }) {
  function add() {
    onChange([...groups, { id: `grp-${Date.now()}`, name: `Group ${groups.length + 1}`, targets: [], time: '03:00', enabled: true }])
  }
  function upd(id, patch) { onChange(groups.map(g => g.id === id ? { ...g, ...patch } : g)) }
  function remove(id) { onChange(groups.filter(g => g.id !== id)) }
  function toggleTarget(group, target) {
    const targets = group.targets.includes(target) ? group.targets.filter(t => t !== target) : [...group.targets, target]
    upd(group.id, { targets })
  }

  const allTargets = [
    { id: 'node', icon: 'proxmox', name: t('Node') },
    ...lxcList.map(l => ({ id: l.vmid, icon: 'lxc', name: l.name })),
    ...vmList.map(v => ({ id: v.vmid, icon: 'vm', name: `${v.name} (VM)` })),
    { id: 'hive', icon: 'hive', name: 'Proxmox Hive' },
  ]

  return (
    <div className="space-y-4">
      {groups.length === 0 && <p className="text-muted text-sm text-center py-3">{t('No auto-update groups.')}</p>}
      {groups.map(group => (
        <div key={group.id} className="rounded-lg border border-border bg-base-800 overflow-hidden">
          <div className="flex items-center gap-3 px-4 py-3 border-b border-border">
            <button onClick={() => upd(group.id, { enabled: !group.enabled })}
              className={`relative w-8 h-4 rounded-full transition-colors shrink-0 ${group.enabled ? 'bg-accent' : 'bg-base-600'}`}>
              <span className={`absolute top-0.5 left-0.5 w-3 h-3 bg-white rounded-full shadow transition-transform ${group.enabled ? 'translate-x-4' : ''}`} />
            </button>
            <input className="flex-1 bg-transparent text-white text-sm font-medium focus:outline-none"
              value={group.name} onChange={e => upd(group.id, { name: e.target.value })} />
            <TimeInput value={group.time} onChange={v => upd(group.id, { time: v })} />
            <button onClick={() => remove(group.id)} className="text-muted hover:text-danger text-sm px-1 transition-colors">✕</button>
          </div>
          <div className="p-3">
            <div className="text-[10px] text-muted uppercase tracking-wider mb-2">{t('Targets')}</div>
            <div className="flex flex-wrap gap-2">
              {allTargets.map(t => (
                <button key={t.id} onClick={() => toggleTarget(group, t.id)}
                  className={`flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md border transition-all ${
                    group.targets.includes(t.id) ? 'bg-accent/20 border-accent/40 text-accent' : 'bg-base-700 border-border text-muted hover:text-white'
                  }`}>
                  <img src={`/${t.icon}.svg`} className="w-4 h-4 rounded shrink-0" alt="" />
                  {t.name}
                </button>
              ))}
            </div>
          </div>
        </div>
      ))}
      <button onClick={add} className="btn-ghost w-full justify-center text-xs border-dashed">{t('+ Add group')}</button>
      {groups.length > 0 && (
        <div className="p-3 rounded-lg bg-warning/5 border border-warning/20 text-xs text-warning/80">{tx('⚠ Runs {strong} automatically. Ensure backups exist.', { strong: <strong>apt-get dist-upgrade</strong> })}</div>
      )}
    </div>
  )
}

function ContainerList({ items, selectedSet, onToggle, onRetry, loading, error, type, renderSettings }) {
  const iconSrc = type === 'vm' ? '/vm.svg' : '/lxc.svg'
  const prefix = type === 'vm' ? 'VM' : 'CT'
  const allSelected = items.length > 0 && items.every(i => selectedSet.has(i.vmid))

  return (
    <div>
      {loading && <div className="space-y-2">{[1,2,3].map(i => <div key={i} className="shimmer h-12 rounded-lg bg-base-800" />)}</div>}
      {error && (
        <div className="p-3 rounded-lg bg-danger/10 text-danger border border-danger/20 text-sm space-y-1">
          <div className="flex justify-between items-start gap-2">
            <span className="flex items-start gap-1.5">
              <img src="/cross.svg" className="w-4 h-4 shrink-0 mt-0.5" alt="" />
              <span>
                {/handshake|timed out/i.test(error)
                  ? t('SSH handshake timed out — the host is reachable but not responding to SSH. Check that the IP and port are correct, that SSH is running on the host, and that no firewall is blocking port 22. Then test the connection above.')
                  : error}
              </span>
            </span>
            <button className="underline text-xs shrink-0" onClick={onRetry}>{t('Retry')}</button>
          </div>
        </div>
      )}
      {!loading && !error && items.length > 0 && (
        <div className="flex items-center justify-between mb-1">
          <span className="text-xs text-muted">{t('{size} of {length} selected', { size: selectedSet.size, length: items.length })}</span>
          <div className="flex gap-3">
            <button className="text-xs text-accent/70 hover:text-accent transition-colors"
              onClick={() => items.forEach(i => !selectedSet.has(i.vmid) && onToggle(i.vmid))} disabled={allSelected}>{t('Select all')}</button>
            <span className="text-border">·</span>
            <button className="text-xs text-accent/70 hover:text-accent transition-colors"
              onClick={() => items.filter(i => selectedSet.has(i.vmid)).forEach(i => onToggle(i.vmid))} disabled={selectedSet.size === 0}>{t('Deselect all')}</button>
          </div>
        </div>
      )}
      {!loading && !error && items.length === 0 && (
        <div className="text-center py-3"><p className="text-muted text-sm">{t('No {kind} found.', { kind: type === 'vm' ? t('VMs') : t('containers') })}</p><button className="text-xs text-accent underline mt-1" onClick={onRetry}>{t('Retry')}</button></div>
      )}
      <div className="space-y-2">
        {items.map(item => {
          const isSelected = selectedSet.has(item.vmid)
          return (
            <div key={item.vmid} className={`rounded-lg border ${isSelected ? 'bg-accent/10 border-accent/40 text-white' : 'bg-base-800 border-border text-muted'}`}>
            <button onClick={() => onToggle(item.vmid)} aria-pressed={isSelected}
              className="w-full flex items-center gap-3 p-3.5 text-left rounded-lg hover:text-white transition-colors">
              <div className={`w-4 h-4 rounded border flex items-center justify-center text-xs shrink-0 transition-all ${isSelected ? 'bg-accent border-accent text-white' : 'border-base-500'}`}>{isSelected && '✓'}</div>
              <img src={iconSrc} className="w-5 h-5 rounded shrink-0" alt="" />
              <span className="font-medium text-sm flex-1">{item.name}</span>
              <span className="text-xs text-muted">{prefix} {item.vmid}</span>
              <span className={`text-xs px-2 py-0.5 rounded-full border ${item.status === 'running' ? 'bg-success/10 text-success border-success/20' : 'bg-base-700 text-muted border-border'}`}>{t(item.status)}</span>
            </button>
            {isSelected && renderSettings && <div className="px-3.5 pb-3.5">{renderSettings(item)}</div>}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function SnapshotSettings({ siteId, guests, selected, onChange, keepDays, onKeepDays }) {
  const [support, setSupport] = useState({})
  const [error, setError] = useState(null)
  const query = guests.map(g => `${g.kind}:${g.vmid}`).join(',')

  useEffect(() => {
    if (!query) return
    let current = true
    setError(null)
    fetch(`/api/sites/${siteId}/snapshot-support?guests=${query}`)
      .then(async r => {
        const d = await r.json()
        if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`)
        if (current) setSupport(d.support || {})
      })
      .catch(e => { if (current) setError(e.message) })
    return () => { current = false }
  }, [siteId, query])

  if (!guests.length) return <p className="text-muted text-sm text-center py-3">{t('Tick containers or VMs above first.')}</p>

  const toggle = vmid => onChange(selected.includes(vmid) ? selected.filter(v => v !== vmid) : [...selected, vmid])

  return (
    <div className="space-y-2">
      {error && <p className="text-xs text-danger/80">{t('Could not ask Proxmox which guests support snapshots: {error}', { error: error })}</p>}
      {guests.map(g => {
        const on = selected.includes(g.vmid)
        const supported = support[g.vmid]
        return (
          <button key={g.vmid} onClick={() => toggle(g.vmid)} disabled={supported === false && !on}
            className={`w-full flex items-center gap-3 p-3 rounded-lg border text-left transition-all disabled:opacity-60 disabled:cursor-default ${on ? 'bg-accent/10 border-accent/40 text-white' : 'bg-base-800 border-border text-muted enabled:hover:border-base-500 enabled:hover:text-white'}`}>
            <div className={`w-4 h-4 rounded border flex items-center justify-center text-xs shrink-0 ${on ? 'bg-accent border-accent text-white' : 'border-base-500'}`}>{on && '✓'}</div>
            <img src={g.kind === 'vm' ? '/vm.svg' : '/lxc.svg'} className="w-5 h-5 rounded shrink-0" alt="" />
            <span className="flex-1 min-w-0">
              <span className="block font-medium text-sm">{g.name}</span>
              {supported === false && (
                <span className={`block text-xs mt-0.5 ${on ? 'text-danger' : 'text-muted'}`}>{t('Not possible: a folder or device from the host is mounted, or its storage has no snapshots.')}{on && ` ${t('Updates will not start until you untick it.')}`}
                </span>
              )}
            </span>
            <span className="text-xs text-muted shrink-0">{g.kind === 'vm' ? 'VM' : 'CT'} {g.vmid}</span>
          </button>
        )
      })}
      <label className="flex items-center justify-between gap-3 pt-2 text-sm text-white">
        {t('Keep snapshots for')}
        <select value={keepDays} onChange={e => onKeepDays(Number(e.target.value))}
          className="bg-base-700 border border-border rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-accent/60">
          {[...new Set([1, 3, 7, 14, 30, keepDays])].sort((a, b) => a - b).map(d => <option key={d} value={d}>{tn(d, '{d} day', '{d} days', { d: d })}</option>)}
        </select>
      </label>
    </div>
  )
}

function CopyLine({ children }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="flex items-center justify-between gap-2 font-mono text-xs bg-base-900 rounded px-3 py-2 border border-border">
      <span className="text-white/80 select-all flex-1">{children}</span>
      <button onClick={() => { navigator.clipboard.writeText(children); setCopied(true); setTimeout(() => setCopied(false), 1500) }}
        className={`shrink-0 text-[10px] px-2 py-0.5 rounded border transition-all ${copied ? 'border-success/40 text-success' : 'border-border text-muted hover:text-white hover:border-base-500'}`}>
        {copied ? '✓' : '⎘'}
      </button>
    </div>
  )
}

function OffboardModal({ site, onClose }) {
  const [status, setStatus] = useState('idle') // idle | running | success | fallback
  const [result, setResult] = useState(null)
  const username = site.ssh?.username || 'root'

  async function run() {
    setStatus('running')
    try {
      const r = await fetch(`/api/sites/${site.id}/offboard`, { method: 'POST' })
      const d = await r.json()
      setResult(d)
      setStatus(d.ok ? 'success' : 'fallback')
    } catch {
      setResult({ fallback: true, error: t('Network error'), username })
      setStatus('fallback')
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(8,8,10,0.88)', backdropFilter: 'blur(6px)' }}
      onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="slide-up w-full max-w-md card border-danger/30">
        <div className="flex items-center justify-between px-5 py-4 border-b border-border">
          <h3 className="text-white font-semibold text-sm">{t('Off-board Proxmox user')}</h3>
          <button onClick={onClose} className="text-muted hover:text-white text-sm transition-colors">✕</button>
        </div>

        <div className="p-5 space-y-4">
          {status === 'idle' && (
            <>
              <p className="text-sm text-muted">{tx('This will remove the {span} user and its sudoers rule from {span2} via SSH.', { span: <span className="font-mono text-white">{username}</span>, span2: <span className="text-white">{site.ssh?.host}</span> })}</p>
              <div className="p-3 rounded-lg bg-warning/5 border border-warning/20 text-xs text-warning/80 space-y-1">
                <div>{t('⚠ The SSH connection will be used to run the cleanup — the session may drop after the user is deleted.')}</div>
              </div>
            </>
          )}

          {status === 'running' && (
            <div className="flex items-center gap-3 py-4 justify-center">
              <span className="pulse-dot w-2 h-2 rounded-full bg-accent block" />
              <span className="text-sm text-muted">{t('Connecting and running cleanup...')}</span>
            </div>
          )}

          {status === 'success' && (
            <div className="space-y-3">
              <div className="flex items-start gap-2 text-success">
                <img src="/check.svg" className="w-6 h-6 shrink-0" alt="" />
                <div className="text-sm space-y-1">
                  {result.isRoot ? (
                    <>
                      <div className="font-medium">{t('Root user cleaned up.')}</div>
                      <div className="text-success/70 text-xs space-y-0.5">
                        {result.hasKey && <div>{t('• SSH key pair removed from /root/.ssh/')}</div>}
                        {result.hasKey && <div>{t('• Public key removed from authorized_keys')}</div>}
                        <div>{t('• sudo left installed (intentional)')}</div>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="font-medium">{t('User "{username}" fully removed.', { username: username })}</div>
                      <div className="text-success/70 text-xs space-y-0.5">
                        <div>{t('• User account and home directory deleted')}</div>
                        <div>{t('• /etc/sudoers.d/{username} removed', { username: username })}</div>
                        {result.hasKey && <div>{t('• SSH key pair removed from /root/.ssh/')}</div>}
                        <div>{t('• sudo left installed (intentional)')}</div>
                      </div>
                    </>
                  )}
                </div>
              </div>
              <p className="text-xs text-muted">{t('You can now delete this site from Proxmox Hive.')}</p>
            </div>
          )}

          {status === 'fallback' && (
            <div className="space-y-4">
              <div className="flex items-start gap-2 text-danger/80 text-sm">
                <img src="/cross.svg" className="w-5 h-5 shrink-0 mt-0.5" alt="" />
                <span>{t('Automatic cleanup failed')}{result?.error ? `: ${result.error}` : ''}. {t('Run these commands on your Proxmox host (Web UI → Node → Shell):')}</span>
              </div>
              <div className="space-y-2">
                <div className="text-[10px] text-muted uppercase tracking-wider mb-1">{t('Proxmox host — as root')}</div>
                {result?.isRoot ? (
                  <>
                    <p className="text-xs text-muted">{t('Remove the generated key from authorized_keys, then delete the key files:')}</p>
                    <CopyLine>{`PUBKEY=$(cat /root/.ssh/pvehive.pub); grep -vF "$PUBKEY" /root/.ssh/authorized_keys > /tmp/_ak && mv /tmp/_ak /root/.ssh/authorized_keys`}</CopyLine>
                    <CopyLine>rm -f /root/.ssh/pvehive /root/.ssh/pvehive.pub</CopyLine>
                  </>
                ) : (
                  <>
                    <CopyLine>deluser --remove-home {result?.username || username}</CopyLine>
                    <CopyLine>rm -f /etc/sudoers.d/{result?.username || username}</CopyLine>
                    <CopyLine>rm -f /root/.ssh/pvehive /root/.ssh/pvehive.pub</CopyLine>
                  </>
                )}
              </div>
              <p className="text-xs text-muted italic">{t('Note: sudo itself is intentionally left installed — removing it could break other things.')}</p>
            </div>
          )}
        </div>

        <div className="px-5 py-4 border-t border-border flex justify-end gap-2">
          <button className="btn-ghost text-xs" onClick={onClose}>
            {status === 'success' ? t('Close') : t('Cancel')}
          </button>
          {status === 'idle' && (
            <button className="btn-danger text-xs" onClick={run}>
              {t('Off-board user')}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

function SiteSettings({ site, onSaved, onDeleted }) {
  const [config, setConfig] = useState(null)
  const [lxcList, setLxcList] = useState([])
  const [lxcLoading, setLxcLoading] = useState(false)
  const [lxcError, setLxcError] = useState(null)
  const [vmList, setVmList] = useState([])
  const [vmLoading, setVmLoading] = useState(false)
  const [vmError, setVmError] = useState(null)
  const [platforms, setPlatforms] = useState([])
  const [detectingPlatforms, setDetectingPlatforms] = useState(false)
  const [detectionResult, setDetectionResult] = useState(null)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState(null)
  const [testingSSH, setTestingSSH] = useState(false)
  const [sshResult, setSSHResult] = useState(null)
  const [fixingSudo, setFixingSudo] = useState(false)
  const [sudoResult, setSudoResult] = useState(null)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [showResetConfirm, setShowResetConfirm] = useState(false)
  const [showOffboard, setShowOffboard] = useState(false)

  useEffect(() => {
    fetch('/api/vm-platforms').then(r => r.ok ? r.json() : null)
      .then(data => { if (data) setPlatforms(data.platforms || []) }).catch(() => {})
  }, [])

  useEffect(() => {
    setConfig({ ...site })
    fetchLXC()
    fetchVMs()
  }, [site.id])

  async function fetchLXC() {
    setLxcLoading(true); setLxcError(null)
    try {
      const r = await fetch(`/api/sites/${site.id}/lxc`)
      const d = await r.json()
      if (!r.ok || d.error) throw new Error(d.error || `HTTP ${r.status}`)
      setLxcList(d.lxc || [])
    } catch (e) { setLxcError(e.message) }
    setLxcLoading(false)
  }

  async function fetchVMs() {
    setVmLoading(true); setVmError(null)
    try {
      const r = await fetch(`/api/sites/${site.id}/vms`)
      const d = await r.json()
      if (!r.ok || d.error) throw new Error(d.error || `HTTP ${r.status}`)
      setVmList(d.vms || [])
    } catch (e) { setVmError(e.message) }
    setVmLoading(false)
  }

  function update(path, value) {
    setConfig(prev => {
      const next = JSON.parse(JSON.stringify(prev))
      const keys = path.split('.')
      let obj = next
      for (let i = 0; i < keys.length - 1; i++) {
        const key = keys[i]
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') return prev
        if (!obj[key]) obj[key] = {}
        obj = obj[key]
      }
      const last = keys[keys.length - 1]
      if (last === '__proto__' || last === 'constructor' || last === 'prototype') return prev
      obj[last] = value
      return next
    })
  }

  async function detectAllPlatforms() {
    setDetectingPlatforms(true)
    setDetectionResult(null)
    const running = vmList.filter(vm => vm.status === 'running')
    const results = []
    let failed = 0
    // Limit concurrent guest-agent requests on the Proxmox node.
    for (let i = 0; i < running.length; i += 3) {
      await Promise.all(running.slice(i, i + 3).map(async vm => {
        try {
          const r = await fetch(`/api/sites/${site.id}/vms/${vm.vmid}/detect-platform`, { method: 'POST' })
          const data = await r.json()
          if (!r.ok) throw new Error(data.error || 'Detection failed')
          if (data.type) results.push({ vmid: vm.vmid, ...data })
        } catch { failed++ }
      }))
    }
    setConfig(prev => {
      const vmPlatforms = { ...(prev.vmPlatforms || {}) }
      const monitored = new Set(prev.monitoredVMs || [])
      for (const result of results) {
        const previous = vmPlatforms[result.vmid]
        vmPlatforms[result.vmid] = {
          type: result.type,
          updateUrl: (previous?.type === result.type && previous.updateUrl) || result.updateUrl || ''
        }
        monitored.add(result.vmid)
      }
      return { ...prev, vmPlatforms, monitoredVMs: [...monitored] }
    })
    setDetectionResult({ detected: results.length, total: running.length, failed })
    setDetectingPlatforms(false)
  }

  async function fixSudo() {
    setFixingSudo(true); setSudoResult(null)
    try {
      const r = await fetch(`/api/sites/${site.id}/fix-sudo`, { method: 'POST' })
      setSudoResult(await r.json())
    } catch { setSudoResult({ ok: false, error: t('Request failed') }) }
    setFixingSudo(false)
  }

  async function testSSH() {
    setTestingSSH(true); setSSHResult(null)
    try {
      const r = await fetch('/api/setup/test-ssh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(config.ssh) })
      const d = await r.json()
      setSSHResult(d)
      if (d.ok) { fetchLXC(); fetchVMs() }
    } catch { setSSHResult({ ok: false, error: t('Connection error') }) }
    setTestingSSH(false)
  }

  const hasChanges = JSON.stringify(config) !== JSON.stringify(site)

  function showSaved() { setSaved(true); setTimeout(() => setSaved(false), 3000) }

  async function save() {
    if (!hasChanges) { showSaved(); return }
    setSaving(true); setSaved(false); setSaveError(null)
    try {
      const r = await fetch(`/api/sites/${site.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(config) })
      const d = await r.json()
      if (d.ok) { showSaved(); setConfig(d.site); onSaved(d.site) }
      else setSaveError(true)
    } catch { setSaveError(true) }
    setSaving(false)
  }

  async function deleteSite() {
    await fetch(`/api/sites/${site.id}`, { method: 'DELETE' })
    onDeleted(site.id)
  }

  async function resetEverything() {
    await fetch('/api/reset', { method: 'POST' })
    window.location.reload()
  }

  function toggleLXC(vmid) {
    const current = config.monitoredLXC || []
    update('monitoredLXC', current.includes(vmid) ? current.filter(v => v !== vmid) : [...current, vmid])
  }

  function toggleVM(vmid) {
    const current = config.monitoredVMs || []
    update('monitoredVMs', current.includes(vmid) ? current.filter(v => v !== vmid) : [...current, vmid])
  }

  if (!config) return null
  const lxcMonitoredSet = new Set(config.monitoredLXC || [])
  const vmMonitoredSet = new Set(config.monitoredVMs || [])

  return (
    <div className="space-y-5">
      {showOffboard && <OffboardModal site={site} onClose={() => setShowOffboard(false)} />}
      {/* Site name */}
      <Section title={t('Site')}>
        <div><label className="label">{t('Name')}</label>
          <input className="input" value={config.name || ''} onChange={e => update('name', e.target.value)} /></div>
      </Section>

      {/* SSH */}
      <Section title={t('SSH Connection')}>
        <div className="grid grid-cols-3 gap-3">
          <div className="col-span-2"><label className="label">{t('Host / IP')}</label><input className="input" value={config.ssh?.host || ''} onChange={e => update('ssh.host', e.target.value)} /></div>
          <div><label className="label">{t('Port')}</label><input className="input" value={config.ssh?.port || '22'} onChange={e => update('ssh.port', e.target.value)} /></div>
        </div>
        <div><label className="label">{t('Username')}</label><input className="input" placeholder={t('root or pvehive')} value={config.ssh?.username || ''} onChange={e => update('ssh.username', e.target.value)} /></div>
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="label mb-0">{tx('SSH Private Key {span}', { span: <span className="text-base-500 normal-case">{t('(leave empty to keep)')}</span> })}</label>
            <SSHHowButton />
          </div>
          <textarea className="input font-mono text-xs h-20 resize-none" placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
            value={config.ssh?.privateKey === '[set]' ? '' : (config.ssh?.privateKey || '')}
            onChange={e => update('ssh.privateKey', e.target.value)} />
          {config.ssh?.privateKey === '[set]' && <p className="text-xs text-success mt-1">{t('✓ Key configured')}</p>}
        </div>
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="label mb-0">{tx('Password {span}', { span: <span className="text-base-500 normal-case">{t('(alternative to key)')}</span> })}</label>
            <SSHHowButton />
          </div>
          <input className="input" type="password" placeholder={t('Leave empty to keep existing')} onChange={e => update('ssh.password', e.target.value)} />
        </div>
        <div className="flex items-center gap-3">
          <button className="btn-ghost text-xs" onClick={testSSH} disabled={testingSSH}>{testingSSH ? t('Testing...') : t('Test connection')}</button>
          {sshResult && <span className={`text-xs flex items-center gap-1.5 ${sshResult.ok ? 'text-success' : 'text-danger'}`}><img src={sshResult.ok ? '/check.svg' : '/cross.svg'} className="w-4 h-4 shrink-0" alt="" />{sshResult.ok ? t('Connected') : sshResult.error}</span>}
        </div>
      </Section>

      {/* LXC */}
      <Section title={t('Monitored LXC Containers')} description={t('Which containers are scanned for package and app updates.')}>
        <ContainerList
          items={lxcList}
          selectedSet={lxcMonitoredSet}
          onToggle={toggleLXC}
          onRetry={fetchLXC}
          loading={lxcLoading}
          error={lxcError}
          type="lxc"
        />
        <div className="mt-4 pt-4 border-t border-border">
          <Toggle
            value={!!config.autoMonitorLXC}
            onChange={v => update('autoMonitorLXC', v)}
            label={t('Monitor new containers automatically')}
            description={t('Containers created after you turn this on are added at the next check. Untick one to leave it out.')}
          />
        </div>
      </Section>

      {/* VMs */}
      <Section title={t('Monitored VMs')} description={t('QEMU VMs with the guest agent installed. Linux VMs are updated through it; Windows VMs are listed but not checked. Detect platforms for all running VMs at once, or select them manually. Detected appliances are selected for monitoring. Review and save your settings. Untick a VM to leave it out of update checks.')}>
        <div className="mb-3 space-y-2">
          <button type="button" className="btn-primary text-sm" disabled={detectingPlatforms || vmLoading || !vmList.some(vm => vm.status === 'running')}
            onClick={detectAllPlatforms}>{detectingPlatforms ? t('Detecting platforms…') : t('Detect all platforms')}</button>
          {detectionResult && (
            <p className="text-xs text-muted" role="status">
              {t('Detected {detected} of {total} running VMs.{failed} Review the fields and save settings.', {
                detected: detectionResult.detected,
                total: detectionResult.total,
                failed: detectionResult.failed ? ` ${t('{failed} could not be checked.', { failed: detectionResult.failed })}` : ''
              })}
            </p>
          )}
        </div>
        <ContainerList
          items={vmList}
          selectedSet={vmMonitoredSet}
          onToggle={toggleVM}
          onRetry={fetchVMs}
          loading={vmLoading}
          error={vmError}
          type="vm"
          renderSettings={item => {
            const vmid = item.vmid
            const setting = config.vmPlatforms?.[String(vmid)] || {}
            const platform = platforms.find(p => p.id === setting.type)
            return (
              <div className="space-y-2 border-t border-border pt-3">
                <label className="label" htmlFor={`vm-platform-${vmid}`}>{t('Update platform')}</label>
                <select id={`vm-platform-${vmid}`} className="input" value={setting.type || 'linux'} onChange={e => {
                  const type = e.target.value
                  const next = { ...(config.vmPlatforms || {}) }
                  if (type === 'linux') delete next[String(vmid)]
                  else next[String(vmid)] = { type, updateUrl: setting.updateUrl || '' }
                  update('vmPlatforms', next)
                }}>
                  <option value="linux">{t('Standard Linux')}</option>
                  {platforms.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
                {platform && (
                  <div>
                    <label className="label" htmlFor={`vm-url-${vmid}`}>{t('Update page URL (optional)')}</label>
                    <input id={`vm-url-${vmid}`} className="input" type="url" placeholder={`https://${platform.id}.example.com${platform.updatePath || ''}`}
                      value={setting.updateUrl || ''} onChange={e => update(`vmPlatforms.${vmid}.updateUrl`, e.target.value)} />
                  </div>
                )}
              </div>
            )
          }}
        />
        {vmError && /sudo|terminal|password/i.test(vmError) && (
          <div className="mt-3 space-y-2">
            <p className="text-xs text-warning/90">{t('Sudo permissions missing. Run on Proxmox host as root:')}</p>
            <div className="font-mono text-[10px] text-white/70 bg-base-800 rounded px-3 py-2 break-all select-all leading-relaxed">
              {`printf 'Defaults:${config.ssh?.username || 'pvehive'} !requiretty\\n${config.ssh?.username || 'pvehive'} ALL=(ALL) NOPASSWD: ALL\\n' > /etc/sudoers.d/${config.ssh?.username || 'pvehive'} && chmod 440 /etc/sudoers.d/${config.ssh?.username || 'pvehive'}`}
            </div>
          </div>
        )}
        {!vmLoading && !vmError && vmList.length > 0 && (
          <p className="text-xs text-muted mt-2">{tx('VMs need {span} installed and VM Options → QEMU Guest Agent enabled.', { span: <span className="font-mono text-white/70">qemu-guest-agent</span> })}</p>
        )}
      </Section>

      {/* Snapshots */}
      <Section title={t('Snapshots Before Updates')} description={t('Hive takes a Proxmox snapshot of the ticked guests before updating them, so an update can be rolled back from History. A snapshot takes up disk space, which grows until it is removed.')}>
        <SnapshotSettings
          siteId={site.id}
          guests={[
            ...(config.monitoredLXC || []).map(vmid => ({ kind: 'lxc', vmid, name: lxcList.find(l => l.vmid === vmid)?.name || `CT ${vmid}` })),
            ...(config.monitoredVMs || []).map(vmid => ({ kind: 'vm', vmid, name: vmList.find(v => v.vmid === vmid)?.name || `VM ${vmid}` })),
          ]}
          selected={config.snapshotTargets || []}
          onChange={targets => update('snapshotTargets', targets)}
          keepDays={config.snapshotKeepDays || 7}
          onKeepDays={days => update('snapshotKeepDays', days)}
        />
      </Section>

      {/* Check schedule */}
      <Section title={t('Check Schedule')}>
        <div className="flex gap-3">
          {(config.schedule?.times || ['08:00', '20:00']).map((time, i) => (
            <div key={i} className="flex-1">
              <label className="label">{t('Check {number}', { number: i + 1 })}</label>
              <TimeInput value={time} onChange={v => {
                const times = [...(config.schedule?.times || ['08:00', '20:00'])]
                times[i] = v; update('schedule.times', times)
              }} />
            </div>
          ))}
        </div>
        <div className="mt-3">
          <label className="label">{t('Timezone')}</label>
          <TimezoneSelect value={config.schedule?.timezone || ''} onChange={tz => update('schedule.timezone', tz)} />
        </div>
      </Section>

      {/* Auto-update */}
      <Section title={t('Auto-Update Groups')} description={t('Schedule automatic updates per group at different times.')}>
        <GroupEditor
          groups={config.autoUpdate?.groups || []}
          lxcList={lxcList}
          vmList={vmList}
          onChange={groups => update('autoUpdate.groups', groups)}
        />
      </Section>

      {/* Notifications */}
      <Section title={t('Notification Channels')} description={t('Discord, Slack, Teams, Gotify, ntfy, or any webhook. Configure which alerts each channel receives.')}>
        <NotificationChannels channels={config.notifications?.channels || []} onChange={channels => update('notifications.channels', channels)} />
      </Section>

      {/* Danger Zone */}
      <Section title={t('Danger Zone')} danger>
        <div className="space-y-4">
          {/* Off-board */}
          <div className="flex items-center justify-between gap-4 pb-4 border-b border-border">
            <div>
              <div className="text-sm text-white">{t('Off-board Proxmox user')}</div>
              <div className="text-xs text-muted mt-0.5">{tx('Remove the {span} user and its sudoers rule from {span2}.', { span: <span className="font-mono">{config.ssh?.username || 'root'}</span>, span2: <span className="font-mono">{config.ssh?.host}</span> })}</div>
            </div>
            <button className="btn-danger text-xs shrink-0" onClick={() => setShowOffboard(true)}>
              {t('Off-board')}
            </button>
          </div>

          <div className="flex items-center justify-between gap-4 pb-4 border-b border-border">
            <div>
              <div className="text-sm text-white">{t('Delete this site')}</div>
              <div className="text-xs text-muted mt-0.5">{tx('Removes {strong} from Proxmox Hive. Other sites are unaffected.', { strong: <strong>{site.name}</strong> })}</div>
            </div>
            {!showDeleteConfirm ? (
              <button className="btn-danger text-xs shrink-0" onClick={() => setShowDeleteConfirm(true)}>{t('Delete site')}</button>
            ) : (
              <div className="flex gap-2">
                <button className="btn-danger text-xs" onClick={deleteSite}>{t('Confirm delete')}</button>
                <button className="btn-ghost text-xs" onClick={() => setShowDeleteConfirm(false)}>{t('Cancel')}</button>
              </div>
            )}
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm text-white">{t('Reset everything')}</div>
              <div className="text-xs text-muted mt-0.5">{t('Deletes all sites and configuration. Returns to the setup wizard. Cannot be undone.')}</div>
            </div>
            {!showResetConfirm ? (
              <button className="btn-danger text-xs shrink-0" onClick={() => setShowResetConfirm(true)}>{t('Fresh reset')}</button>
            ) : (
              <div className="flex gap-2">
                <button className="btn-danger text-xs" onClick={resetEverything}>{t('Yes, reset all')}</button>
                <button className="btn-ghost text-xs" onClick={() => setShowResetConfirm(false)}>{t('Cancel')}</button>
              </div>
            )}
          </div>
        </div>
      </Section>

      <div className="flex items-center justify-end gap-3 pt-2 pb-8">
        {saved && <span className="text-sm text-success fade-up flex items-center gap-1.5 font-medium"><img src="/check.svg" className="w-4 h-4" alt="" />{t('Saved!')}</span>}
        {saveError && <span className="text-sm text-danger fade-up flex items-center gap-1.5 font-medium"><img src="/cross.svg" className="w-4 h-4" alt="" />{t('Save failed')}</span>}
        <button className="btn-primary" onClick={save} disabled={saving}>{saving ? t('Saving...') : t('Save changes')}</button>
      </div>
    </div>
  )
}

function ForceUpdateButton({ beta }) {
  const [state, setState] = useState('idle') // idle | checking | uptodate | applying | done-ok | done-fail
  const [logs, setLogs] = useState([])
  const logRef = useRef(null)

  useWebSocket((msg) => {
    if (msg.type === 'app_update_log') setLogs(prev => [...prev, msg.data])
    if (msg.type === 'app_update_done') {
      if (msg.success) {
        setState('done-ok')
        let wasDown = false
        const poll = setInterval(() => {
          fetch('/api/version').then(() => {
            if (wasDown) { clearInterval(poll); window.location.reload() }
          }).catch(() => { wasDown = true })
        }, 500)
        // Stop polling after 90s — server may not have restarted
        setTimeout(() => clearInterval(poll), 90000)
      } else {
        setState('done-fail')
      }
    }
  })

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [logs])

  async function handleForce() {
    setState('checking')
    setLogs([])
    try {
      const r = await fetch('/api/app-update?force=1')
      const d = await r.json()
      if (!d.updateAvailable) {
        setState('uptodate')
        return
      }
      setState('applying')
      await fetch('/api/app-update/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ beta: d.beta === true, latest: d.latest || null })
      })
    } catch {
      setState('done-fail')
    }
  }

  const busy = state === 'checking' || state === 'applying'

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-3">
        <button className="btn-ghost text-xs" onClick={handleForce} disabled={busy}>
          {state === 'checking'
            ? <><span className="pulse-dot w-1.5 h-1.5 rounded-full bg-accent inline-block mr-1.5" />{t('Checking…')}</>
            : state === 'applying'
            ? <><span className="pulse-dot w-1.5 h-1.5 rounded-full bg-accent inline-block mr-1.5" />{t('Updating…')}</>
            : t('↑ Force update now')}
        </button>
        {state === 'uptodate' && <span className="text-xs text-success flex items-center gap-1"><img src="/check.svg" className="w-3.5 h-3.5" alt="" />{t('Already up to date')}</span>}
        {state === 'idle' && <span className="text-[10px] text-muted">{beta ? t('Pulls latest dev image') : t('Pulls latest stable image')}</span>}
      </div>
      {(state === 'applying' || state === 'done-ok' || state === 'done-fail') && (
        <div>
          <div ref={logRef} className="bg-base-900 rounded font-mono text-xs text-muted p-3 max-h-48 overflow-y-auto whitespace-pre-wrap border border-border">
            {logs.join('') || t('Starting…')}
          </div>
          {state === 'done-ok' && <p className="text-xs text-muted mt-1">{t('Restarting — page will reload when server is back up…')}</p>}
          {state === 'done-fail' && <p className="text-xs text-danger mt-1">{t('Update failed — see error above.')}</p>}
        </div>
      )}
    </div>
  )
}

export default function Settings({ sites, activeSiteId, onBack, onSitesChanged, onReset, openAddSite, onAuthChanged }) {
  const [selectedSiteId, setSelectedSiteId] = useState(activeSiteId || sites[0]?.id)
  const [showAddSite, setShowAddSite] = useState(openAddSite || false)
  const [appSettings, setAppSettings] = useState({ betaUpdates: false })

  useEffect(() => {
    fetch('/api/app-settings').then(r => r.json()).then(setAppSettings).catch(() => {})
  }, [])

  async function patchAppSettings(patch) {
    const updated = { ...appSettings, ...patch }
    setAppSettings(updated)
    await fetch('/api/app-settings', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) })
  }

  const selectedSite = sites.find(s => s.id === selectedSiteId) || sites[0]

  if (showAddSite) {
    return <Setup onComplete={() => { onSitesChanged(); setShowAddSite(false) }} onCancel={() => setShowAddSite(false)} isAdding />
  }

  return (
    <div className="min-h-full flex flex-col">
      <header className="border-b border-border bg-base-900/80 backdrop-blur-md sticky top-0 z-10">
        <div className="max-w-2xl mx-auto px-5 h-14 flex items-center gap-4">
          <button onClick={onBack} className="text-muted hover:text-white transition-colors text-sm">{t('← Dashboard')}</button>
          <span className="text-border">|</span>
          <span className="text-white text-sm font-medium">{t('Settings')}</span>
        </div>
      </header>

      <main className="flex-1 max-w-2xl mx-auto w-full px-5 py-8 space-y-5">
        {/* Stays under the header, so the host being configured is always in view */}
        <div className="sticky top-[57px] z-10 -mx-5 -my-2 px-5 py-2 bg-base-900/95 backdrop-blur-md flex gap-2 flex-wrap items-center">
          {sites.map(s => (
            <button key={s.id} onClick={() => setSelectedSiteId(s.id)}
              className={`text-xs px-3 py-1.5 rounded-full border transition-all ${s.id === selectedSiteId ? 'bg-accent/20 border-accent/40 text-accent' : 'bg-base-800 border-border text-muted hover:text-white'}`}>
              {s.name}
            </button>
          ))}
          <button onClick={() => setShowAddSite(true)}
            className="text-xs px-3 py-1.5 rounded-full border border-dashed border-border text-muted hover:text-white hover:border-base-500 transition-all">
            {t('+ New site')}
          </button>
        </div>

        <Section title={t('Language')} description={t('The language of the interface, the dates and the notifications Hive sends.')}>
          <label className="flex items-center justify-between gap-3 text-sm text-white">
            {t('Language')}
            <select value={appSettings.language || getLanguage()}
              onChange={e => { setLanguage(e.target.value); patchAppSettings({ language: e.target.value }) }}
              className="bg-base-700 border border-border rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-accent/60">
              {LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.name}</option>)}
            </select>
          </label>
        </Section>

        <Section title={t('Proxmox Hive Updates')} description={t('Controls how Proxmox Hive checks for and applies its own updates.')}>
          <Toggle
            value={appSettings.betaUpdates || false}
            onChange={v => patchAppSettings({ betaUpdates: v })}
            label={t('Beta updates')}
            description={t('Always take the newest build, whether that is a stable release or the dev branch. Dev builds carry changes that have not been released yet and may be less stable.')}
          />
          <Toggle
            value={appSettings.showWhatsNew !== false}
            onChange={v => patchAppSettings({ showWhatsNew: v })}
            label={t('Show what\'s new')}
            description={t('Show the release notes once in the browser after an update that adds or changes something. Bug-fix releases stay silent.')}
          />
          <ForceUpdateButton beta={appSettings.betaUpdates || false} />
        </Section>

        <Section title={t('Release notes')} description={t('Review application changelogs before updating.')}>
          <Toggle
            value={appSettings.checkBreakingChanges === true}
            onChange={v => patchAppSettings({ checkBreakingChanges: v })}
            label={t('Warn about breaking changes')}
            description={t('Check GitHub release notes for possible breaking changes. Shows a marker on the update card and in the release notes, and asks for a confirmation before updating. Warnings are advisory. Off by default because GitHub limits requests without a token.')}
          />
        </Section>

        <Section title={t('Authentication')} description={t('Ask for a username and password before the dashboard, the API and the live terminal can be used.')}>
          <AuthSettings onChanged={onAuthChanged} />
        </Section>

        {selectedSite && (
          <SiteSettings
            key={selectedSite.id}
            site={selectedSite}
            onSaved={() => onSitesChanged()}
            onDeleted={id => { onSitesChanged(); if (sites.length <= 1) onReset() }}
          />
        )}
      </main>
    </div>
  )
}
