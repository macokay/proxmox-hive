import { useState, useEffect, useId } from 'react'
import { t, tx } from '../i18n/index.js'

async function post(path, body) {
  const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const data = await res.json().catch(() => ({}))
  return { ok: res.ok, error: data.error || t('Something went wrong') }
}

function Field({ label, type = 'text', value, onChange, autoComplete }) {
  const id = useId()
  return (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      <input id={id} className="input" type={type} value={value} autoComplete={autoComplete} onChange={e => onChange(e.target.value)} />
    </div>
  )
}

// The content of the Authentication section in Settings.
export default function AuthSettings({ onChanged }) {
  const [status, setStatus] = useState(null)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [current, setCurrent] = useState('')
  const [currentOff, setCurrentOff] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null) // { ok, text }

  function load() {
    fetch('/api/auth/status').then(r => r.json()).then(setStatus).catch(() => {})
  }
  useEffect(load, [])

  function reset(text) {
    setPassword(''); setConfirm(''); setCurrent(''); setCurrentOff('')
    setMessage(text ? { ok: true, text } : null)
    load()
    onChanged?.()
  }

  async function run(path, body, doneText) {
    setBusy(true); setMessage(null)
    const result = await post(path, body)
    setBusy(false)
    if (result.ok) reset(doneText)
    else setMessage({ ok: false, text: result.error })
  }

  function enable() {
    if (password !== confirm) return setMessage({ ok: false, text: t('The two passwords do not match') })
    run('/api/auth/enable', { username, password }, t('Login is on. You are signed in.'))
  }

  function change() {
    if (password !== confirm) return setMessage({ ok: false, text: t('The two passwords do not match') })
    run('/api/auth/password', { currentPassword: current, newPassword: password }, t('Password changed. Other sessions were signed out.'))
  }

  if (!status) return <p className="text-xs text-muted">{t('Loading…')}</p>

  if (status.forcedOff) {
    return (
      <p className="text-xs text-muted">{tx('Login is switched off by the {span} environment variable. Remove it and restart Hive to use the login again.', { span: <span className="font-mono text-white">HIVE_DISABLE_AUTH</span> })}</p>
    )
  }

  const note = message && (
    <p role="status" className={`text-xs ${message.ok ? 'text-success' : 'text-danger'}`}>{message.text}</p>
  )

  if (!status.enabled) {
    return (
      <div className="space-y-4">
        <p className="text-xs text-muted">
          {t('Right now anyone who can reach this page can use it. Set a username and a password to ask for a login first. It covers the dashboard, the API and the live terminal.')}
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('Username')} value={username} onChange={setUsername} autoComplete="username" />
          <div />
          <Field label={t('Password')} type="password" value={password} onChange={setPassword} autoComplete="new-password" />
          <Field label={t('Repeat password')} type="password" value={confirm} onChange={setConfirm} autoComplete="new-password" />
        </div>
        <p className="text-xs text-muted">{tx('At least 8 characters. Forgot it later? Start Hive once with {span}.', { span: <span className="font-mono text-white">HIVE_DISABLE_AUTH=1</span> })}</p>
        {note}
        <button className="btn-primary text-xs" disabled={busy || !username || !password} onClick={enable}>{t('Enable login')}</button>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <p className="text-xs text-muted">{tx('Login is on. Signed in as {span}.', { span: <span className="text-white">{status.username}</span> })}</p>

      <div className="space-y-4">
        <div className="text-sm text-white">{t('Change password')}</div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('Current password')} type="password" value={current} onChange={setCurrent} autoComplete="current-password" />
          <div />
          <Field label={t('New password')} type="password" value={password} onChange={setPassword} autoComplete="new-password" />
          <Field label={t('Repeat new password')} type="password" value={confirm} onChange={setConfirm} autoComplete="new-password" />
        </div>
        <button className="btn-primary text-xs" disabled={busy || !current || !password} onClick={change}>{t('Change password')}</button>
      </div>

      <div className="border-t border-border pt-5 space-y-3">
        <div className="text-sm text-white">{t('Turn the login off')}</div>
        <p className="text-xs text-muted">{t('Enter your current password. Anyone who can reach this page can use it again.')}</p>
        <Field label={t('Current password')} type="password" value={currentOff} onChange={setCurrentOff} autoComplete="current-password" />
        <button className="btn-danger text-xs" disabled={busy || !currentOff}
          onClick={() => run('/api/auth/disable', { currentPassword: currentOff }, t('Login is off.'))}>{t('Disable login')}</button>
      </div>
      {note}
    </div>
  )
}
