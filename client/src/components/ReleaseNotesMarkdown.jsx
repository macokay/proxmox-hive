import React from 'react'
import { t } from '../i18n/index.js'

export function safeNotesLink(value, base) {
  try {
    const url = new URL(value, base)
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null
  } catch { return null }
}

function inline(text, base) {
  const pattern = /\[([^\]\n]+)\]\(([^\s)]+)\)|`([^`\n]+)`|\*\*([^*\n]+)\*\*|https:\/\/[^\s<>]+/g
  const result = []
  let last = 0
  for (const match of text.matchAll(pattern)) {
    if (match.index > last) result.push(text.slice(last, match.index))
    const key = match.index
    if (match[1]) {
      const href = safeNotesLink(match[2], base)
      result.push(href ? <a key={key} href={href} target="_blank" rel="noopener noreferrer">{match[1]}</a> : match[1])
    } else if (match[3]) result.push(<code key={key}>{match[3]}</code>)
    else if (match[4]) result.push(<strong key={key}>{match[4]}</strong>)
    else {
      const url = match[0].replace(/[.,;:!?]+$/, '')
      const href = safeNotesLink(url)
      result.push(href ? <a key={key} href={href} target="_blank" rel="noopener noreferrer">{url}</a> : url)
      result.push(match[0].slice(url.length))
    }
    last = match.index + match[0].length
  }
  if (last < text.length) result.push(text.slice(last))
  return result
}

// Render a small, safe Markdown subset. HTML is always treated as text.
export default function ReleaseNotesMarkdown({ body, base }) {
  const lines = (body || '').replace(/\r/g, '').split('\n')
  const blocks = []
  for (let i = 0; i < lines.length;) {
    const line = lines[i]
    if (!line.trim()) { i++; continue }
    if (/^\s*\x60\x60\x60/.test(line)) {
      const start = i++
      const code = []
      while (i < lines.length && !/^\s*\x60\x60\x60/.test(lines[i])) code.push(lines[i++])
      if (i < lines.length) i++
      blocks.push(<pre key={start}><code>{code.join('\n')}</code></pre>)
      continue
    }
    const heading = line.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/)
    if (heading) {
      blocks.push(<h4 key={i}>{inline(heading[1], base)}</h4>)
      i++
      continue
    }
    const list = line.match(/^\s*(?:[-*+] |\d+\. )(.+)$/)
    if (list) {
      const start = i
      const items = []
      while (i < lines.length) {
        const item = lines[i].match(/^\s*(?:[-*+] |\d+\. )(.+)$/)
        if (!item) break
        items.push(<li key={i}>{inline(item[1], base)}</li>)
        i++
      }
      blocks.push(<ul key={start}>{items}</ul>)
      continue
    }
    const start = i++
    const paragraph = [line.trim().replace(/^>\s?/, '')]
    while (i < lines.length && lines[i].trim() && !/^\s*(?:#{1,6}\s|[-*+] |\d+\. |\x60\x60\x60)/.test(lines[i])) {
      paragraph.push(lines[i++].trim())
    }
    blocks.push(<p key={start}>{inline(paragraph.join(' '), base)}</p>)
  }
  return <div className="rn-markdown">{blocks.length ? blocks : <p>{t('No release notes provided.')}</p>}</div>
}
