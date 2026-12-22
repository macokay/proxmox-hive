import axios from 'axios'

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

const updateTotal = data => data.nodeUpdates + guests(data).reduce((a, g) => a + (g.updates || 0), 0)

// The first ten things a check could not do, each cut to a readable length
function errorLines(errors = []) {
  const lines = errors.slice(0, 10).map(e => (e.length > 200 ? `${e.slice(0, 199)}…` : e))
  if (errors.length > 10) lines.push(`and ${errors.length - 10} more`)
  return lines
}

const breakingNotice = data => {
  const names = (data.breakingChanges || []).slice(0, 10).map(a => a.name)
  return names.length ? 'Possible breaking changes: ' + names.join(', ') : ''
}

// Title and text for services that show plain notifications (Gotify, ntfy)
function plainMessage(type, data) {
  const site = data.siteName || 'Proxmox'
  if (type === 'updates_found') {
    const total = updateTotal(data)
    const lines = []
    if (data.nodeUpdates > 0) lines.push(`Proxmox node: ${data.nodeUpdates}`)
    for (const g of guests(data)) {
      if (g.updates > 0) lines.push(`${g.name} (${g.kind} ${g.vmid}): ${g.updates}`)
    }
    return { title: `${site}: ${total} update${total !== 1 ? 's' : ''} available`, message: [...lines, breakingNotice(data)].filter(Boolean).join('\n') }
  }
  if (type === 'check_failed') {
    return { title: `${site}: check failed`, message: errorLines(data.errors).join('\n'), failed: true }
  }
  if (type === 'update_complete') {
    return { title: `${site}: update ${data.success ? 'complete' : 'failed'}`, message: String(data.target), failed: !data.success }
  }
  return { title: `${site}: all up to date`, message: 'Nothing to update.' }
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

function discordPayload(type, data) {
  const embeds = []
  if (type === 'updates_found') {
    const total = updateTotal(data)
    const fields = []
    if (data.nodeUpdates > 0) fields.push({ name: '🖥️ Proxmox Node', value: `${data.nodeUpdates} package${data.nodeUpdates !== 1 ? 's' : ''}`, inline: true })
    guests(data).forEach(g => {
      if (g.updates > 0) fields.push({ name: `📦 ${g.name} (${g.kind} ${g.vmid})`, value: `${g.updates} package${g.updates !== 1 ? 's' : ''}`, inline: true })
    })
    embeds.push({ title: `🔄 ${total} update${total !== 1 ? 's' : ''} available`, description: [`**${data.siteName || 'Proxmox'}** has updates ready.`, breakingNotice(data)].filter(Boolean).join('\n'), color: 0x3b82f6, fields, footer: { text: 'Proxmox Hive' }, timestamp: new Date().toISOString() })
  } else if (type === 'update_complete') {
    embeds.push({ title: data.success ? '✅ Update complete' : '❌ Update failed', description: `**${data.siteName || ''}** — **${data.target}**`, color: data.success ? 0x10b981 : 0xef4444, footer: { text: 'Proxmox Hive' }, timestamp: new Date().toISOString() })
  } else if (type === 'check_failed') {
    embeds.push({ title: '❌ Check failed', description: [`**${data.siteName || 'Proxmox'}**`, ...errorLines(data.errors)].join('\n'), color: 0xef4444, footer: { text: 'Proxmox Hive' }, timestamp: new Date().toISOString() })
  } else if (type === 'check_complete_no_updates') {
    embeds.push({ title: '✅ All up to date', description: `**${data.siteName || 'Proxmox'}** — nothing to update.`, color: 0x10b981, footer: { text: 'Proxmox Hive' }, timestamp: new Date().toISOString() })
  }
  return { embeds }
}

function slackPayload(type, data) {
  let text = ''
  if (type === 'updates_found') {
    const total = updateTotal(data)
    text = [`🔄 *${data.siteName || 'Proxmox'}*: ${total} update${total !== 1 ? 's' : ''} available`, breakingNotice(data)].filter(Boolean).join('\n')
  } else if (type === 'update_complete') {
    text = `${data.success ? '✅' : '❌'} *${data.siteName || ''}* — ${data.target}: ${data.success ? 'updated successfully' : 'update failed'}`
  } else if (type === 'check_failed') {
    text = [`❌ *${data.siteName || 'Proxmox'}*: check failed`, ...errorLines(data.errors)].join('\n')
  } else if (type === 'check_complete_no_updates') {
    text = `✅ *${data.siteName || 'Proxmox'}*: All up to date`
  }
  return { text }
}

function teamsPayload(type, data) {
  let text = ''
  if (type === 'updates_found') {
    const total = updateTotal(data)
    text = [`**${data.siteName || 'Proxmox'}**: ${total} update${total !== 1 ? 's' : ''} available`, breakingNotice(data)].filter(Boolean).join('\n')
  } else if (type === 'update_complete') {
    text = `**${data.siteName || ''}** — ${data.target}: ${data.success ? 'updated successfully ✅' : 'update failed ❌'}`
  } else if (type === 'check_failed') {
    text = [`**${data.siteName || 'Proxmox'}**: check failed ❌`, ...errorLines(data.errors)].join('\n\n')
  } else if (type === 'check_complete_no_updates') {
    text = `**${data.siteName || 'Proxmox'}**: All up to date ✅`
  }
  return { type: 'message', attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', content: { type: 'AdaptiveCard', body: [{ type: 'TextBlock', text, wrap: true }] } }] }
}

function webhookPayload(type, data) {
  return { type, timestamp: new Date().toISOString(), ...data }
}

function buildRequest(channel, type, data) {
  if (channel.type === 'ntfy') return ntfyRequest(channel.url, plainMessage(type, data))
  const url = webhookUrl(channel.url)
  switch (channel.type) {
    case 'discord': return { url, payload: discordPayload(type, data) }
    case 'slack':   return { url, payload: slackPayload(type, data) }
    case 'teams':   return { url, payload: teamsPayload(type, data) }
    case 'gotify':  return { url, payload: gotifyPayload(plainMessage(type, data)) }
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

export async function notify(site, type, data) {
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
      const { url, payload } = buildRequest(channel, type, enriched)
      await axios.post(url, payload, { timeout: 5000 })
    } catch (e) {
      console.error(`Notification failed [${channel.name}]:`, e.message)
    }
  }
}

// ─── Test a single channel ────────────────────────────────────────────────────

export async function testChannel(channel) {
  const hello = { title: 'Proxmox Hive connected', message: `Channel ${channel.name} is working.` }
  let url = channel.url
  let testPayload
  if (channel.type === 'ntfy') {
    ({ url, payload: testPayload } = ntfyRequest(channel.url, hello))
  } else if (channel.type === 'discord') {
    testPayload = { embeds: [{ title: '✅ Proxmox Hive connected', description: `Channel **${channel.name}** is working.`, color: 0x10b981, timestamp: new Date().toISOString() }] }
  } else if (channel.type === 'slack') {
    testPayload = { text: `✅ Proxmox Hive — channel *${channel.name}* is connected.` }
  } else if (channel.type === 'teams') {
    testPayload = { type: 'message', attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', content: { type: 'AdaptiveCard', body: [{ type: 'TextBlock', text: `✅ Proxmox Hive — ${channel.name} is connected.`, wrap: true }] } }] }
  } else if (channel.type === 'gotify') {
    testPayload = gotifyPayload(hello)
  } else {
    testPayload = { test: true, channel: channel.name, timestamp: new Date().toISOString() }
  }
  await axios.post(webhookUrl(url), testPayload, { timeout: 5000 })
}
