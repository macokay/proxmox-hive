import { useState } from 'react'
import { t } from '../i18n/index.js'

export default function Login({ onLoggedIn }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      })
      if (res.ok) { onLoggedIn(); return }
      const data = await res.json().catch(() => ({}))
      setError(data.error || t('Could not sign in'))
    } catch {
      setError(t('Could not reach the server'))
    }
    setBusy(false)
  }

  return (
    <div className="h-full flex items-center justify-center px-5">
      <form onSubmit={submit} className="card p-8 w-full max-w-sm space-y-5">
        <div className="flex flex-col items-center gap-3 text-center">
          <img src="/hive.svg" alt="" className="w-12 h-12" />
          <div>
            <h1 className="text-white text-lg font-semibold">Proxmox Hive</h1>
            <p className="text-xs text-muted mt-0.5">{t('Sign in to continue')}</p>
          </div>
        </div>

        <div>
          <label className="label" htmlFor="hive-username">{t('Username')}</label>
          <input id="hive-username" className="input" autoComplete="username" autoFocus
            value={username} onChange={e => setUsername(e.target.value)} />
        </div>

        <div>
          <label className="label" htmlFor="hive-password">{t('Password')}</label>
          <input id="hive-password" className="input" type="password" autoComplete="current-password"
            value={password} onChange={e => setPassword(e.target.value)} />
        </div>

        {error && <p role="alert" className="text-xs text-danger">{error}</p>}

        <button type="submit" className="btn-primary w-full justify-center" disabled={busy || !username || !password}>
          {busy ? t('Signing in…') : t('Sign in')}
        </button>
      </form>
    </div>
  )
}
