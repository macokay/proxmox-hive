import express from 'express'
import { createServer } from 'http'
import { WebSocketServer } from 'ws'
import path from 'path'
import { fileURLToPath } from 'url'
import fs from 'fs'
import apiRouter from './routes/api.js'
import authRouter from './routes/auth.js'
import { authGate, authEnabled, authForcedOff, isValidSession, tokenFromCookieHeader } from './services/auth.js'
import { wsClients, broadcast, sendToClient, getActiveJobs, dropUnauthorizedSockets } from './broadcast.js'
import { initScheduler } from './services/scheduler.js'
import { isConfigured, getAppSettings } from './services/config.js'
import { getCurrentVersion, resolveUpdate, applySelfUpdate } from './services/selfUpdate.js'
import { markInterrupted, recordSelfUpdateIfChanged } from './services/history.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const app = express()
const server = createServer(app)
const wss = new WebSocketServer({ noServer: true })

// An upgrade request never passes through Express, so the login is checked here.
server.on('upgrade', (req, socket, head) => {
  const pathname = new URL(req.url, 'http://localhost').pathname
  if (pathname !== '/ws') return socket.destroy()
  const token = tokenFromCookieHeader(req.headers.cookie)
  if (authEnabled() && !isValidSession(token)) {
    socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
    return socket.destroy()
  }
  wss.handleUpgrade(req, socket, head, ws => {
    ws.sessionToken = token
    wss.emit('connection', ws, req)
  })
})

// A session that runs out while a tab stays open must end its socket too.
setInterval(dropUnauthorizedSockets, 60 * 1000)

// The gate comes first, so a request without a session is refused before its body is read.
app.use('/api', authGate)
app.use('/api/auth', express.json({ limit: '10kb' }), authRouter)
app.use(express.json({ limit: '10mb' }))
app.use('/api', apiRouter)

const staticPath = path.join(__dirname, 'public')
if (fs.existsSync(staticPath)) {
  app.use(express.static(staticPath))
  app.get('*', (req, res) => res.sendFile(path.join(staticPath, 'index.html')))
}

let pendingUpdate = null

wss.on('connection', (ws) => {
  wsClients.add(ws)
  ws.on('close', () => wsClients.delete(ws))
  ws.on('error', () => wsClients.delete(ws))
  // A tab that was open through a server restart still shows the updates that
  // were running then, spinning forever because their closing event died with
  // the process. Send the truth on every connect and let it reconcile.
  sendToClient(ws, { type: 'active_jobs', keys: getActiveJobs() })
  if (pendingUpdate) sendToClient(ws, { type: 'app_update_available', ...pendingUpdate })
})

try {
  markInterrupted()
  recordSelfUpdateIfChanged(getCurrentVersion())
} catch (e) { console.error('History init failed:', e.message) }

if (isConfigured()) {
  try { initScheduler(); console.log('Scheduler initialized') }
  catch (e) { console.error('Scheduler init failed:', e.message) }
}

async function checkAndBroadcastUpdate() {
  const current = getCurrentVersion()
  if (current === 'dev') return
  try {
    const { betaUpdates } = getAppSettings()
    const result = await resolveUpdate(betaUpdates)
    console.log(`[update check] current=${current} latest=${result.latest} updateAvailable=${result.updateAvailable} beta=${result.beta}`)
    if (result.updateAvailable) {
      pendingUpdate = result
      broadcast({ type: 'app_update_available', ...result })
      // Beta installs opted into the newest build, dev or release, so apply it here
      // instead of waiting for the daily group. Never mid-job: the restart would orphan its report.
      if (betaUpdates && getActiveJobs().length === 0) {
        console.log(`[update check] applying ${result.beta ? `dev build ${result.latestSha}` : `release ${result.latest}`}`)
        await applySelfUpdate(data => broadcast({ type: 'app_update_log', data }), result.beta, result.beta ? null : result.latest)
      }
    } else {
      pendingUpdate = null
    }
  } catch (e) {
    console.error('[update check] failed:', e.message)
  }
}

// Check on startup and every 15 minutes
checkAndBroadcastUpdate()
setInterval(checkAndBroadcastUpdate, 15 * 60 * 1000)

const PORT = process.env.PORT || 3000
server.listen(PORT, () => {
  console.log(`Proxmox Hive running on http://localhost:${PORT}`)
  console.log(`Login: ${authEnabled() ? 'required' : authForcedOff() ? 'switched off by HIVE_DISABLE_AUTH' : 'not set up'}`)
})
