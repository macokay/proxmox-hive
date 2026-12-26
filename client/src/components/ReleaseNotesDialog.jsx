import { useEffect, useRef, useState } from 'react'
import ReleaseNotesMarkdown, { safeNotesLink } from './ReleaseNotesMarkdown.jsx'
import './ReleaseNotesDialog.css'
import { t } from '../i18n/index.js'

export { safeNotesLink } from './ReleaseNotesMarkdown.jsx'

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
      if (!response.ok) throw new Error(result.error || t('Could not load release notes.'))
      setData(result)
    }).catch(err => { if (err.name !== 'AbortError') setError(err.message) })
    return () => controller.abort()
  }, [app, notes])

  return <dialog ref={dialog} onClose={onClose} className="rn-dialog" aria-labelledby="rn-title">
    <header className="rn-header">
      <div>
        <h2 id="rn-title">{t('Release notes · {name}', { name: app.displayName || app.name })}</h2>
        <p className="rn-version">{app.currentVersion} → {app.newVersion}</p>
      </div>
      <button className="rn-close" onClick={onClose} aria-label={t('Close')}>✕</button>
    </header>
    <div className="rn-body">
      {link && <p className="rn-message"><a href={link} target="_blank" rel="noopener noreferrer">{t('Open original release notes ↗')}</a></p>}
      {notes?.type === 'github' && !data && !error && <p className="rn-message">{t('Loading release notes…')}</p>}
      {error && <p className="rn-notice">{error}</p>}
      {data?.incomplete && <p className="rn-notice">{t('Some intermediate releases may be missing. Review the original changelog.')}</p>}
      {data?.releases.map(release => {
        const original = safeNotesLink(release.url)
        return <section key={release.tag} className="rn-release">
          <div className="rn-release-heading">
            <h3>{release.tag}</h3>
            {original && <a href={original} target="_blank" rel="noopener noreferrer">{t('Original ↗')}</a>}
          </div>
          {release.breaking && <p className="rn-notice">{t('Possible breaking changes in this release. Review them before updating.')}</p>}
          <ReleaseNotesMarkdown body={release.body} base={original || undefined} />
          {release.truncated && <p className="rn-notice">{t('Notes truncated. Open the original release.')}</p>}
        </section>
      })}
      {error && notes?.type === 'github' && /^[\w.-]+\/[\w.-]+$/.test(notes.repo || '') && <a href={'https://github.com/' + notes.repo + '/releases'} target="_blank" rel="noopener noreferrer">{t('Open GitHub releases ↗')}</a>}
    </div>
  </dialog>
}
