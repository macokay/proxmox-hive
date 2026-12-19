import { useEffect, useRef, useState } from 'react'

export function safeNotesLink(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null
  } catch { return null }
}

export default function ReleaseNotesDialog({ app, onClose }) {
  const dialog = useRef(null)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const notes = app.releaseNotes
  const link = notes?.type === 'link' ? safeNotesLink(notes.url) : null

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => { if (element.open) element.close() }
  }, [])

  useEffect(() => {
    if (notes?.type !== 'github') return
    const controller = new AbortController()
    fetch('/api/release-notes', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repo: notes.repo, from: app.currentVersion, to: app.newVersion, tagPrefix: notes.tagPrefix || '' }),
      signal: controller.signal
    }).then(async response => {
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not load release notes.')
      setData(result)
    }).catch(err => { if (err.name !== 'AbortError') setError(err.message) })
    return () => controller.abort()
  }, [app, notes])

  return <dialog ref={dialog} onClose={onClose} className="card text-white bg-base-900 border border-border rounded-xl p-5 w-[min(90vw,760px)] max-h-[85vh] overflow-auto backdrop:bg-black/70">
    <div className="flex items-start justify-between gap-3 mb-4">
      <div>
        <h2 className="text-lg font-semibold">Release notes · {app.name}</h2>
        <p className="text-xs text-muted">{app.currentVersion} → {app.newVersion}</p>
      </div>
      <button className="text-muted hover:text-white" onClick={onClose} aria-label="Close">✕</button>
    </div>
    {link && <a className="text-accent underline" href={link} target="_blank" rel="noopener noreferrer">Open original release notes ↗</a>}
    {notes?.type === 'github' && !data && !error && <p className="text-muted">Loading release notes…</p>}
    {error && <p className="text-warning">{error}</p>}
    {data?.incomplete && <p className="text-warning text-sm mb-3">Some intermediate releases may be missing. Review the original changelog.</p>}
    {data?.releases.map(release => <section key={release.tag} className="border-t border-border pt-3 mt-3">
      <div className="flex justify-between gap-2">
        <h3 className="font-semibold">{release.tag}</h3>
        <a className="text-accent text-xs underline" href={release.url} target="_blank" rel="noopener noreferrer">Original ↗</a>
      </div>
      {release.warnings.length > 0 && <p className="text-warning text-sm mt-2">Review possible changes · {release.warnings.join(', ')}</p>}
      <pre className="whitespace-pre-wrap break-words text-sm text-muted mt-2 font-sans">{release.body || 'No release notes provided.'}</pre>
      {release.truncated && <p className="text-warning text-xs">Notes truncated. Open the original release.</p>}
    </section>)}
    {error && notes?.type === 'github' && <a className="text-accent text-sm underline" href={'https://github.com/' + notes.repo + '/releases'} target="_blank" rel="noopener noreferrer">Open GitHub releases ↗</a>}
  </dialog>
}
