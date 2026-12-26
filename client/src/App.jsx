import { useState, useEffect, useRef, useCallback } from 'react'
import Setup from './pages/Setup.jsx'
import Dashboard from './pages/Dashboard.jsx'
import Settings from './pages/Settings.jsx'
import Login from './pages/Login.jsx'
import { useWebSocket } from './hooks/useWebSocket.js'
import WhatsNewDialog from './components/WhatsNewDialog.jsx'
import { t, tx, useLanguage, setLanguage } from './i18n/index.js'

function UpdateBanner({ info, onDismiss }) {
  const [applying, setApplying] = useState(false)
  const [logs, setLogs] = useState([])
  const [done, setDone] = useState(false)
  const [success, setSuccess] = useState(null)
  const logRef = useRef(null)

  useWebSocket((msg) => {
    if (msg.type === 'app_update_log') {
      setLogs(prev => [...prev, msg.data])
    }
    if (msg.type === 'app_update_done') {
      setDone(true)
      setSuccess(msg.success)
      if (msg.success) {
        // Wait for restart to begin, then poll until server is back up
        setTimeout(() => {
          let wasDown = false
          const poll = setInterval(() => {
            fetch('/api/version').then(() => {
              if (wasDown) { clearInterval(poll); window.location.reload() }
            }).catch(() => { wasDown = true })
          }, 500)
          // Fallback: reload after 60s regardless
          setTimeout(() => { clearInterval(poll); window.location.reload() }, 60000)
        }, 5000)
      }
    }
  })

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [logs])

  async function handleApply() {
    setApplying(true)
    setLogs([])
    setDone(false)
    setSuccess(null)
    await fetch('/api/app-update/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ beta: info.beta === true, latest: info.latest || null })
    })
  }

  return (
    <div className="border-b border-accent/30 bg-accent/5 px-5 py-2.5 flex flex-col gap-2">
      <div className="flex items-center justify-between gap-4">
        <span className="text-sm text-accent font-medium">
          {info.beta
            ? <>{tx('New dev build available {a} {span}', { a: <a href={`https://github.com/macokay/proxmox-hive/commit/${info.latestSha}`} target="_blank" rel="noreferrer" className="underline underline-offset-2 font-mono text-xs">{info.latestSha}</a>, span: <span className="text-xs bg-accent/20 text-accent px-1.5 py-0.5 rounded ml-1">{t('beta')}</span> })}
              </>
            : <>
                {tx('{a} is available', { a: <a href={`https://github.com/macokay/proxmox-hive/releases/tag/v${info.latest}`} target="_blank" rel="noreferrer" className="underline underline-offset-2">{t('Proxmox Hive v{latest}', { latest: info.latest })}
                </a> })}</>
          }
          <span className="text-muted font-normal ml-2">{t('(current: v{current})', { current: info.current })}</span>
        </span>
        <div className="flex items-center gap-2">
          {!applying && (
            <button
              onClick={handleApply}
              className="btn-primary text-xs px-3 py-1"
            >
              {t('Update now')}
            </button>
          )}
          {!applying && (
            <button onClick={onDismiss} className="text-muted hover:text-white text-xs transition-colors">
              {t('Dismiss')}
            </button>
          )}
        </div>
      </div>
      {applying && (
        <div>
          <div
            ref={logRef}
            className="bg-base-900 rounded font-mono text-xs text-muted p-3 max-h-40 overflow-y-auto whitespace-pre-wrap"
          >
            {logs.join('') || t('Starting update…')}
          </div>
          {done && success && (
            <p className="text-xs text-muted mt-1">{t('Restarting — page will reload shortly…')}</p>
          )}
          {done && !success && (
            <p className="text-xs text-red-400 mt-1">{t('Update failed — see error above.')}</p>
          )}
        </div>
      )}
    </div>
  )
}

function DockerSocketBanner() {
  const [open, setOpen] = useState(false)
  return (
    <div className="border-b border-yellow-500/30 bg-yellow-500/5 px-5 py-2.5 flex flex-col gap-2">
      <div className="flex items-center justify-between gap-4">
        <span className="text-sm text-yellow-400 font-medium">
          {t('Self-update unavailable — Docker socket not mounted')}
        </span>
        <button onClick={() => setOpen(o => !o)} className="text-muted hover:text-white text-xs transition-colors">
          {open ? t('Hide') : t('How to fix')}
        </button>
      </div>
      {open && (
        <div className="bg-base-900 rounded font-mono text-xs text-muted p-3 whitespace-pre">
          {'Re-run the installer on your host — it will patch the compose file automatically:\n\n  bash <(curl -fsSL https://raw.githubusercontent.com/macokay/proxmox-hive/main/install.sh)'}
        </div>
      )}
    </div>
  )
}

function Hive({ auth, onAuthChanged, onLogout }) {
  const [configured, setConfigured] = useState(null)
  const [sites, setSites] = useState([])
  const [activeSiteId, setActiveSiteId] = useState(null)
  const [page, setPage] = useState('dashboard') // 'dashboard' | 'settings'
  const [openAddSite, setOpenAddSite] = useState(false)
  const [updateInfo, setUpdateInfo] = useState(null)
  const [bannerDismissed, setBannerDismissed] = useState(false)
  const [dockerSocketMissing, setDockerSocketMissing] = useState(false)

  async function loadSites() {
    const [status, sitesRes] = await Promise.all([
      fetch('/api/config/status').then(r => r.json()),
      fetch('/api/sites').then(r => r.json()).catch(() => ({ sites: [] }))
    ])
    setConfigured(status.configured)
    const s = sitesRes.sites || []
    setSites(s)
    if (s.length > 0 && !activeSiteId) setActiveSiteId(s[0].id)
  }

  useWebSocket(useCallback((msg) => {
    if (msg.type === 'app_update_available') setUpdateInfo(msg)
  }, []))

  useEffect(() => {
    loadSites()

    // The server keeps the language, so every browser shows the same one.
    fetch('/api/app-settings').then(r => r.json()).then(s => { if (s.language) setLanguage(s.language) }).catch(() => {})

    fetch('/api/diagnostics').then(r => r.json()).then(d => {
      if (!d.dockerSocket) setDockerSocketMissing(true)
    }).catch(() => {})

    function checkUpdate() {
      fetch('/api/app-update').then(r => r.json()).then(d => {
        if (d.updateAvailable) setUpdateInfo(d)
      }).catch(() => {})
    }

    checkUpdate()

    function onVisibilityChange() {
      if (document.visibilityState === 'visible') checkUpdate()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    const interval = setInterval(checkUpdate, 15 * 60 * 1000)
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      clearInterval(interval)
    }
  }, [])

  if (configured === null) return (
    <div className="h-full flex items-center justify-center">
      <span className="pulse-dot w-2 h-2 rounded-full bg-accent block" />
    </div>
  )

  if (!configured || sites.length === 0) {
    return <Setup onComplete={() => { loadSites() }} />
  }

  const showBanner = updateInfo && !bannerDismissed

  if (page === 'settings') {
    return (
      <>
        {dockerSocketMissing && <DockerSocketBanner />}
        {showBanner && (
          <UpdateBanner info={updateInfo} onDismiss={() => setBannerDismissed(true)} />
        )}
        <Settings
          sites={sites}
          activeSiteId={activeSiteId}
          onBack={async () => { await loadSites(); setPage('dashboard'); setOpenAddSite(false) }}
          onSitesChanged={loadSites}
          onReset={() => { setConfigured(false); setSites([]); setActiveSiteId(null) }}
          openAddSite={openAddSite}
          onAuthChanged={onAuthChanged}
        />
      </>
    )
  }

  return (
    <>
      {dockerSocketMissing && <DockerSocketBanner />}
      {showBanner && (
        <UpdateBanner info={updateInfo} onDismiss={() => setBannerDismissed(true)} />
      )}
      <WhatsNewDialog />
      <Dashboard
        sites={sites}
        activeSiteId={activeSiteId || sites[0]?.id}
        onSiteChange={setActiveSiteId}
        onSettings={async () => { await loadSites().catch(() => {}); setOpenAddSite(false); setPage('settings') }}
        onAddSite={() => { setOpenAddSite(true); setPage('settings') }}
        auth={auth}
        onLogout={onLogout}
      />
    </>
  )
}

// Decides what to show before the dashboard: the login when one is set and the
// browser has no session, otherwise the dashboard itself.
export default function App() {
  useLanguage() // render again when the language changes
  const [auth, setAuth] = useState(null) // null while loading, then { enabled, authenticated, username, forcedOff }

  const loadAuth = useCallback(() => {
    return fetch('/api/auth/status').then(r => r.json()).then(setAuth)
      .catch(() => setAuth({ enabled: false, authenticated: true }))
  }, [])

  useEffect(() => { loadAuth() }, [loadAuth])

  useEffect(() => {
    const onUnauthorized = () => setAuth(a => ({ ...a, enabled: true, authenticated: false }))
    window.addEventListener('hive:unauthorized', onUnauthorized)
    return () => window.removeEventListener('hive:unauthorized', onUnauthorized)
  }, [])

  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' })
    loadAuth()
  }

  if (auth === null) return (
    <div className="h-full flex items-center justify-center">
      <span className="pulse-dot w-2 h-2 rounded-full bg-accent block" />
    </div>
  )

  if (!auth.authenticated) return <Login onLoggedIn={loadAuth} />

  return <Hive auth={auth} onAuthChanged={loadAuth} onLogout={logout} />
}
