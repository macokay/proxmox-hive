import { Router } from 'express'
import {
  authEnabled, authForcedOff, getUsername, checkCredentials, checkPassword,
  validateNewCredentials, setCredentials, clearCredentials,
  createSession, isValidSession, destroySession, tokenFromRequest,
  setSessionCookie, clearSessionCookie,
  lockedForSeconds, recordFailure, recordSuccess,
  MAX_USERNAME, MAX_PASSWORD
} from '../services/auth.js'
import { dropUnauthorizedSockets } from '../broadcast.js'

const router = Router()

const clientIp = req => req.socket.remoteAddress || 'unknown'

// Refuses with 429 while this address is locked out. Returns true when it did.
function refuseIfLocked(req, res) {
  const wait = lockedForSeconds(clientIp(req))
  if (wait <= 0) return false
  res.set('Retry-After', String(wait))
  res.status(429).json({ error: `Too many wrong attempts. Try again in ${Math.ceil(wait / 60)} minute(s).` })
  return true
}

router.get('/status', (req, res) => {
  const enabled = authEnabled()
  const authenticated = !enabled || isValidSession(tokenFromRequest(req))
  res.json({
    enabled,
    authenticated,
    forcedOff: authForcedOff(),
    username: enabled && authenticated ? getUsername() : null
  })
})

router.post('/login', async (req, res) => {
  if (!authEnabled()) return res.status(409).json({ error: 'Login is not enabled' })
  if (refuseIfLocked(req, res)) return
  const { username, password } = req.body || {}
  if (typeof username !== 'string' || typeof password !== 'string' || username.length > MAX_USERNAME || password.length > MAX_PASSWORD) {
    return res.status(400).json({ error: 'Username and password are required' })
  }
  if (!await checkCredentials(username, password)) {
    recordFailure(clientIp(req))
    return res.status(401).json({ error: 'Invalid username or password' })
  }
  recordSuccess(clientIp(req))
  setSessionCookie(req, res, createSession())
  res.json({ ok: true })
})

router.post('/logout', (req, res) => {
  const token = tokenFromRequest(req)
  destroySession(token)
  dropUnauthorizedSockets()
  clearSessionCookie(req, res)
  res.json({ ok: true })
})

// The first credentials can be set by whoever can reach an instance that has no
// login yet, as they can already change everything else. Once a login exists,
// the gate lets only a signed-in session reach the routes below.
router.post('/enable', async (req, res) => {
  if (authForcedOff()) return res.status(409).json({ error: 'Login is switched off by HIVE_DISABLE_AUTH' })
  if (authEnabled()) return res.status(409).json({ error: 'Login is already enabled' })
  const { username, password } = req.body || {}
  const problem = validateNewCredentials(username, password)
  if (problem) return res.status(400).json({ error: problem })
  await setCredentials(username, password)
  dropUnauthorizedSockets()
  setSessionCookie(req, res, createSession())
  res.json({ ok: true })
})

router.post('/password', async (req, res) => {
  if (!authEnabled()) return res.status(409).json({ error: 'Login is not enabled' })
  if (refuseIfLocked(req, res)) return
  const { currentPassword, newPassword, username } = req.body || {}
  if (typeof currentPassword !== 'string' || currentPassword.length > MAX_PASSWORD || !await checkPassword(currentPassword)) {
    recordFailure(clientIp(req))
    return res.status(403).json({ error: 'The current password is wrong' })
  }
  recordSuccess(clientIp(req))
  const name = typeof username === 'string' && username.trim() ? username : getUsername()
  const problem = validateNewCredentials(name, newPassword)
  if (problem) return res.status(400).json({ error: problem })
  await setCredentials(name, newPassword)
  dropUnauthorizedSockets()
  setSessionCookie(req, res, createSession())
  res.json({ ok: true })
})

router.post('/disable', async (req, res) => {
  if (!authEnabled()) return res.status(409).json({ error: 'Login is not enabled' })
  if (refuseIfLocked(req, res)) return
  const { currentPassword } = req.body || {}
  if (typeof currentPassword !== 'string' || currentPassword.length > MAX_PASSWORD || !await checkPassword(currentPassword)) {
    recordFailure(clientIp(req))
    return res.status(403).json({ error: 'The current password is wrong' })
  }
  recordSuccess(clientIp(req))
  clearCredentials()
  clearSessionCookie(req, res)
  res.json({ ok: true })
})

export default router
