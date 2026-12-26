import { useEffect, useRef, useState } from 'react'
import ReleaseNotesMarkdown, { safeNotesLink } from './ReleaseNotesMarkdown.jsx'
import './ReleaseNotesDialog.css'
import { t } from '../i18n/index.js'

const KEY = 'hive.whatsNew.seen'

function remember(version) {
  try { localStorage.setItem(KEY, version) } catch { /* private mode: the dialog may show again */ }
}

// Opens once per browser after an update that adds or changes something. The
// server decides when (first three version numbers changed) and returns the
// notes of every release the user has not seen.
export default function WhatsNewDialog() {
  const dialog = useRef(null)
  const [data, setData] = useState(null)

  useEffect(() => {
    const controller = new AbortController()
    let since = ''
    try { since = localStorage.getItem(KEY) || '' } catch { /* no storage */ }
    fetch('/api/whats-new?since=' + encodeURIComponent(since), { signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(result => {
        if (!result) return
        if (result.show) setData(result)
        else if (result.current) remember(result.current)
      })
      .catch(() => {})
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (data && dialog.current && !dialog.current.open) dialog.current.showModal()
  }, [data])

  if (!data) return null

  function close() {
    remember(data.current)
    setData(null)
  }

  return <dialog ref={dialog} onClose={close} className="rn-dialog" aria-labelledby="wn-title">
    <header className="rn-header">
      <div>
        <h2 id="wn-title">{t('What\'s new in Proxmox Hive')}</h2>
        <p className="rn-version">{t('Version {current}', { current: data.current })}</p>
      </div>
      <button className="rn-close" onClick={() => dialog.current.close()} aria-label={t('Close')}>✕</button>
    </header>
    <div className="rn-body">
      {data.releases.map(release => {
        const original = safeNotesLink(release.url)
        return <section key={release.tag} className="rn-release">
          <div className="rn-release-heading">
            <h3>{release.tag}</h3>
            {original && <a href={original} target="_blank" rel="noopener noreferrer">{t('Original ↗')}</a>}
          </div>
          <ReleaseNotesMarkdown body={release.body} base={original || undefined} />
          {release.truncated && <p className="rn-notice">{t('Notes truncated. Open the original release.')}</p>}
        </section>
      })}
      {data.incomplete && <p className="rn-notice">{t('Some releases may be missing. See all releases on GitHub.')}</p>}
    </div>
    <footer className="rn-footer">
      <button className="btn-primary" onClick={() => dialog.current.close()}>{t('Got it')}</button>
    </footer>
  </dialog>
}
