import axios from 'axios'
import { tr, trn } from './i18n.js'
import { getAppSettings } from './config.js'

// ─── Channel type definitions ─────────────────────────────────────────────────

const CHANNEL_TYPES = {
  discord: { name: 'Discord', placeholder: 'https://discord.com/api/webhooks/...' },
  slack:   { name: 'Slack',   placeholder: 'https://hooks.slack.com/services/...' },
  teams:   { name: 'Microsoft Teams', placeholder: 'https://your-org.webhook.office.com/...' },
  gotify:  { name: 'Gotify',  placeholder: 'https://gotify.example.com/message?token=...' },
  ntfy:    { name: 'ntfy',    placeholder: 'https://ntfy.sh/your-topic' },
  webhook: { name: 'Generic Webhook', placeholder: 'https://your-server.com/webhook' },
}

export { CHANNEL_TYPES }

// ─── Build payloads per type ──────────────────────────────────────────────────

const guests = data => [
  ...(data.lxcUpdates || []).map(g => ({ ...g, kind: 'CT' })),
  ...(data.vmUpdates || []).map(g => ({ ...g, kind: 'VM' })),
]

const isPendingPlatform = vm => vm.platformUpdate?.status === 'pending'
const pendingPlatformComponents = vm => isPendingPlatform(vm)
  ? (vm.platformUpdate.components || []).filter(c => c.status === 'pending')
  : []
const guestUpdates = g => isPendingPlatform(g)
  ? Math.max(g.updates || 0, pendingPlatformComponents(g).length || 1)
  : (g.updates || 0)
const updateTotal = data => data.nodeUpdates + guests(data).reduce((a, g) => a + guestUpdates(g), 0)

function platformSummary(g) {
  const platform = g.platformUpdate
  const pending = pendingPlatformComponents(g)
  const details = pending.length
    ? pending.map(c => `${c.label}: ${c.currentVersion} → ${c.newVersion}`).join(', ')
    : `${platform.currentVersion || ''} → ${platform.newVersion || ''}`
  return [platform.label, details].filter(Boolean).join(': ')
}

const platformLine = (g, lang) => tr(lang, '{name} ({kind} {vmid}): {components}', {
  name: g.name,
  kind: g.kind,
  vmid: g.vmid,
  components: tr(lang, 'Pending components: {components}', { components: platformSummary(g) }),
})

const platformLines = (data, lang) => guests(data).filter(isPendingPlatform).map(g => platformLine(g, lang))

// The first ten things a check could not do, each cut to a readable length
function errorLines(errors = [], lang) {
  const lines = errors.slice(0, 10).map(e => (e.length > 200 ? `${e.slice(0, 199)}…` : e))
  if (errors.length > 10) lines.push(tr(lang, 'and {n} more', { n: errors.length - 10 }))
  return lines
}

const breakingNotice = (data, lang) => {
  const names = (data.breakingChanges || []).slice(0, 10).map(a => a.name)
  return names.length ? tr(lang, 'Possible breaking changes: {names}', { names: names.join(', ') }) : ''
}

// Title and text for services that show plain notifications (Gotify, ntfy)
function plainMessage(type, data, lang) {
  const site = data.siteName || 'Proxmox'
  if (type === 'updates_found') {
    const total = updateTotal(data)
    const lines = []
    if (data.nodeUpdates > 0) lines.push(tr(lang, 'Proxmox node: {n}', { n: data.nodeUpdates }))
    for (const g of guests(data)) {
      if (isPendingPlatform(g)) lines.push(platformLine(g, lang))
      else if (g.updates > 0) lines.push(`${g.name} (${g.kind} ${g.vmid}): ${g.updates}`)
    }
    return { title: trn(lang, total, '{site}: {n} update available', '{site}: {n} updates available', { site }), message: [...lines, breakingNotice(data, lang)].filter(Boolean).join('\n') }
  }
  if (type === 'check_failed') {
    return { title: tr(lang, '{site}: check failed', { site }), message: errorLines(data.errors, lang).join('\n'), failed: true }
  }
  if (type === 'update_complete') {
    return { title: tr(lang, data.success ? '{site}: update complete' : '{site}: update failed', { site }), message: String(data.target), failed: !data.success }
  }
  return { title: tr(lang, '{site}: all up to date', { site }), message: tr(lang, 'Nothing to update.') }
}

const gotifyPayload = ({ title, message, failed }) => ({ title, message, priority: failed ? 8 : 5 })

// ntfy takes JSON on the server root, with the topic in the body. The other form
// puts the title in an HTTP header, which cannot carry every character.
function ntfyRequest(value, { title, message, failed }) {
  const url = new URL(webhookUrl(value))
  const path = url.pathname.split('/').filter(Boolean)
  const topic = path.pop()
  if (!topic) throw new Error('ntfy URL must end with a topic, such as https://ntfy.sh/your-topic')
  url.pathname = `/${path.join('/')}`
  return { url: url.href, payload: { topic: decodeURIComponent(topic), title, message, priority: failed ? 4 : 3 } }
}

function discordPayload(type, data, lang) {
  const embeds = []
  if (type === 'updates_found') {
    const total = updateTotal(data)
    const fields = []
    if (data.nodeUpdates > 0) fields.push({ name: '🖥️ Proxmox Node', value: trn(lang, data.nodeUpdates, '{n} package', '{n} packages'), inline: true })
    guests(data).forEach(g => {
      if (isPendingPlatform(g)) {
        fields.push({ name: `🔄 ${g.name} (${g.kind} ${g.vmid})`, value: tr(lang, 'Pending components: {components}', { components: platformSummary(g) }), inline: false })
      } else if (g.updates > 0) {
        fields.push({ name: `📦 ${g.name} (${g.kind} ${g.vmid})`, value: trn(lang, g.updates, '{n} package', '{n} packages'), inline: true })
      }
    })
    embeds.push({ title: trn(lang, total, '🔄 {n} update available', '🔄 {n} updates available'), description: [tr(lang, '**{site}** has updates ready.', { site: data.siteName || 'Proxmox' }), breakingNotice(data, lang)].filter(Boolean).join('\n'), color: 0x3b82f6, fields, footer: { text: 'Proxmox Hive' }, timestamp: new Date().toISOString() })
  } else if (type === 'update_complete') {
    embeds.push({ title: tr(lang, data.success ? '✅ Update complete' : '❌ Update failed'), description: `**${data.siteName || ''}** — **${data.target}**`, color: data.success ? 0x10b981 : 0xef4444, footer: { text: 'Proxmox Hive' }, timestamp: new Date().toISOString() })
  } else if (type === 'check_failed') {
    embeds.push({ title: tr(lang, '❌ Check failed'), description: [`**${data.siteName || 'Proxmox'}**`, ...errorLines(data.errors, lang)].join('\n'), color: 0xef4444, footer: { text: 'Proxmox Hive' }, timestamp: new Date().toISOString() })
  } else if (type === 'check_complete_no_updates') {
    embeds.push({ title: tr(lang, '✅ All up to date'), description: tr(lang, '**{site}** — nothing to update.', { site: data.siteName || 'Proxmox' }), color: 0x10b981, footer: { text: 'Proxmox Hive' }, timestamp: new Date().toISOString() })
  }
  return { embeds }
}

function slackPayload(type, data, lang) {
  let text = ''
  if (type === 'updates_found') {
    const total = updateTotal(data)
    text = [trn(lang, total, '🔄 *{site}*: {n} update available', '🔄 *{site}*: {n} updates available', { site: data.siteName || 'Proxmox' }), ...platformLines(data, lang), breakingNotice(data, lang)].filter(Boolean).join('\n')
  } else if (type === 'update_complete') {
    text = `${data.success ? '✅' : '❌'} *${data.siteName || ''}* — ${data.target}: ${tr(lang, data.success ? 'updated successfully' : 'update failed')}`
  } else if (type === 'check_failed') {
    text = [tr(lang, '❌ *{site}*: check failed', { site: data.siteName || 'Proxmox' }), ...errorLines(data.errors, lang)].join('\n')
  } else if (type === 'check_complete_no_updates') {
    text = tr(lang, '✅ *{site}*: All up to date', { site: data.siteName || 'Proxmox' })
  }
  return { text }
}

function teamsPayload(type, data, lang) {
  let text = ''
  if (type === 'updates_found') {
    const total = updateTotal(data)
    text = [trn(lang, total, '**{site}**: {n} update available', '**{site}**: {n} updates available', { site: data.siteName || 'Proxmox' }), ...platformLines(data, lang), breakingNotice(data, lang)].filter(Boolean).join('\n')
  } else if (type === 'update_complete') {
    text = `**${data.siteName || ''}** — ${data.target}: ${tr(lang, data.success ? 'updated successfully ✅' : 'update failed ❌')}`
  } else if (type === 'check_failed') {
    text = [tr(lang, '**{site}**: check failed ❌', { site: data.siteName || 'Proxmox' }), ...errorLines(data.errors, lang)].join('\n\n')
  } else if (type === 'check_complete_no_updates') {
    text = tr(lang, '**{site}**: All up to date ✅', { site: data.siteName || 'Proxmox' })
  }
  return { type: 'message', attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', content: { type: 'AdaptiveCard', body: [{ type: 'TextBlock', text, wrap: true }] } }] }
}

function webhookPayload(type, data) {
  return { type, timestamp: new Date().toISOString(), ...data }
}

function buildRequest(channel, type, data, lang) {
  if (channel.type === 'ntfy') return ntfyRequest(channel.url, plainMessage(type, data, lang))
  const url = webhookUrl(channel.url)
  switch (channel.type) {
    case 'discord': return { url, payload: discordPayload(type, data, lang) }
    case 'slack':   return { url, payload: slackPayload(type, data, lang) }
    case 'teams':   return { url, payload: teamsPayload(type, data, lang) }
    case 'gotify':  return { url, payload: gotifyPayload(plainMessage(type, data, lang)) }
    default:        return { url, payload: webhookPayload(type, data) }
  }
}

// ─── Send to all channels of a site ──────────────────────────────────────────

// Map event type to alert key
const ALERT_KEY_MAP = {
  'updates_found':              'onUpdatesFound',
  'update_complete_success':    'onUpdateSuccess',
  'update_complete_failure':    'onUpdateFailed',
  'check_failed':               'onCheckFailed',
  'check_complete_no_updates':  'onNoUpdates',
}

// A webhook is an http or https URL. Anything else (file:, ftp:, data:) is refused.
function webhookUrl(value) {
  let url
  try { url = new URL(value) } catch { throw new Error('Webhook URL is not valid') }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Webhook URL must use http or https')
  return url.href
}

export async function notify(site, type, data, language = getAppSettings().language) {
  const channels = site?.notifications?.channels || []
  const enriched = { ...data, siteName: site?.name }

  // Handle update_complete split by success flag
  let alertType = type
  if (type === 'update_complete') {
    alertType = data.success ? 'update_complete_success' : 'update_complete_failure'
  }
  const alertKey = ALERT_KEY_MAP[alertType] || alertType

  for (const channel of channels) {
    if (!channel.enabled || !channel.url) continue

    // Check per-channel alert preferences
    const alerts = channel.alerts
    if (alerts) {
      if (!alerts[alertKey]) continue
    } else {
      // Legacy: use notifyNoUpdates for backwards compat
      if (alertType === 'check_complete_no_updates' && !channel.notifyNoUpdates) continue
    }

    try {
      const { url, payload } = buildRequest(channel, type, enriched, language)
      await axios.post(url, payload, { timeout: 5000 })
    } catch (e) {
      console.error(`Notification failed [${channel.name}]:`, e.message)
    }
  }
}

// ─── Test a single channel ────────────────────────────────────────────────────

export async function testChannel(channel, language = getAppSettings().language) {
  const hello = { title: tr(language, 'Proxmox Hive connected'), message: tr(language, 'Channel {name} is working.', { name: channel.name }) }
  let url = channel.url
  let testPayload
  if (channel.type === 'ntfy') {
    ({ url, payload: testPayload } = ntfyRequest(channel.url, hello))
  } else if (channel.type === 'discord') {
    testPayload = { embeds: [{ title: tr(language, '✅ Proxmox Hive connected'), description: tr(language, 'Channel **{name}** is working.', { name: channel.name }), color: 0x10b981, timestamp: new Date().toISOString() }] }
  } else if (channel.type === 'slack') {
    testPayload = { text: tr(language, '✅ Proxmox Hive — channel *{name}* is connected.', { name: channel.name }) }
  } else if (channel.type === 'teams') {
    testPayload = { type: 'message', attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', content: { type: 'AdaptiveCard', body: [{ type: 'TextBlock', text: tr(language, '✅ Proxmox Hive — {name} is connected.', { name: channel.name }), wrap: true }] } }] }
  } else if (channel.type === 'gotify') {
    testPayload = gotifyPayload(hello)
  } else {
    testPayload = { test: true, channel: channel.name, timestamp: new Date().toISOString() }
  }
  await axios.post(webhookUrl(url), testPayload, { timeout: 5000 })
}
