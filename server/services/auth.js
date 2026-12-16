import crypto from 'crypto'
import fs from 'fs'
import { promisify } from 'util'

// Optional login for the dashboard, the API and the live terminal.
//
// Nothing here is enabled until someone sets a username and a password
// (Settings → Authentication). Credentials live in /data/auth.json, separate
// from the site config, with the password as a salted scrypt hash. A session is a
// random token in an HttpOnly cookie; only its SHA-256 is stored, so a copy of
// the file cannot be turned into a session.
//
// HIVE_DISABLE_AUTH=1 switches the login off at startup without touching the
// stored credentials. That is the way back in after a forgotten password.

const scrypt = promisify(crypto.scrypt)

const AUTH_PATH = '/data/auth.json'
const SESSION_MS = 14 * 24 * 60 * 60 * 1000
// N=2^14, r=8, p=5 is one of the equivalent minimum settings OWASP lists for scrypt (16 MiB).
const SCRYPT = { N: 16384, r: 8, p: 5 }
const KEY_LENGTH = 64

export const COOKIE_NAME = 'hive_session'
export const MAX_USERNAME = 64
export const MIN_PASSWORD = 8
export const MAX_PASSWORD = 256

// ─── Storage ──────────────────────────────────────────────────────────────────

function readAuth() {
  try {
    return JSON.parse(fs.readFileSync(AUTH_PATH, 'utf8'))
  } catch {
    return {}
  }
}

function writeAuth(data) {
  fs.mkdirSync('/data', { recursive: true })
  const tmp = `${AUTH_PATH}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 })
  fs.renameSync(tmp, AUTH_PATH)
}

export function authForcedOff() {
  return process.env.HIVE_DISABLE_AUTH === '1'
}

export function authEnabled() {
  if (authForcedOff()) return false
  const a = readAuth()
  return Boolean(a.username && a.passwordHash)
}

export function getUsername() {
  return readAuth().username || null
}

// ─── Passwords ────────────────────────────────────────────────────────────────

async function hashPassword(password) {
  const salt = crypto.randomBytes(16)
  const key = await scrypt(password, salt, KEY_LENGTH, SCRYPT)
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), key.toString('base64')].join('$')
}

async function verifyHash(password, stored) {
  try {
    const [alg, N, r, p, salt, key] = String(stored).split('$')
    if (alg !== 'scrypt') return false
    const expected = Buffer.from(key, 'base64')
    const actual = await scrypt(password, Buffer.from(salt, 'base64'), expected.length, { N: Number(N), r: Number(r), p: Number(p) })
    return crypto.timingSafeEqual(actual, expected)
  } catch {
    return false
  }
}

function sameString(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest()
  const hb = crypto.createHash('sha256').update(String(b)).digest()
  return crypto.timingSafeEqual(ha, hb)
}

// A wrong username takes as long as a wrong password: the hash is always checked.
export async function checkCredentials(username, password) {
  const a = readAuth()
  if (!a.passwordHash) return false
  const passwordOk = await verifyHash(password, a.passwordHash)
  const userOk = sameString(username, a.username)
  return passwordOk && userOk
}

export async function checkPassword(password) {
  const a = readAuth()
  if (!a.passwordHash) return false
  return verifyHash(password, a.passwordHash)
}

// Returns an error message, or null when both are acceptable.
export function validateNewCredentials(username, password) {
  if (typeof username !== 'string' || typeof password !== 'string') return 'Username and password are required'
  const name = username.trim()
  if (!name) return 'Username is required'
  if (name.length > MAX_USERNAME) return `Username can be at most ${MAX_USERNAME} characters`
  if (/[\u0000-\u001f\u007f]/.test(name)) return 'Username contains characters that are not allowed'
  if (password.length < MIN_PASSWORD) return `Password must be at least ${MIN_PASSWORD} characters`
  if (password.length > MAX_PASSWORD) return `Password can be at most ${MAX_PASSWORD} characters`
  return null
}

// Setting credentials ends every session, so an old session never outlives a password change.
export async function setCredentials(username, password) {
  writeAuth({ username: username.trim(), passwordHash: await hashPassword(password), sessions: {} })
}

export function clearCredentials() {
  writeAuth({ sessions: {} })
}

// ─── Sessions ─────────────────────────────────────────────────────────────────

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex')
}

export function createSession() {
  const token = crypto.randomBytes(32).toString('hex')
  const a = readAuth()
  const now = Date.now()
  const sessions = {}
  for (const [hash, expires] of Object.entries(a.sessions || {})) {
    if (expires > now) sessions[hash] = expires
  }
  sessions[sha256(token)] = now + SESSION_MS
  writeAuth({ ...a, sessions })
  return token
}

export function isValidSession(token) {
  if (typeof token !== 'string' || !token) return false
  const expires = readAuth().sessions?.[sha256(token)]
  return typeof expires === 'number' && expires > Date.now()
}

export function destroySession(token) {
  if (typeof token !== 'string' || !token) return
  const a = readAuth()
  if (!a.sessions) return
  delete a.sessions[sha256(token)]
  writeAuth(a)
}

// ─── Cookies ──────────────────────────────────────────────────────────────────

export function tokenFromCookieHeader(header) {
  if (typeof header !== 'string') return null
  for (const part of header.split(';')) {
    const i = part.indexOf('=')
    if (i < 0) continue
    if (part.slice(0, i).trim() === COOKIE_NAME) return part.slice(i + 1).trim()
  }
  return null
}

export function tokenFromRequest(req) {
  return tokenFromCookieHeader(req.headers.cookie)
}

function isHttps(req) {
  return Boolean(req.socket?.encrypted) || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https'
}

export function setSessionCookie(req, res, token) {
  res.setHeader('Set-Cookie',
    `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MS / 1000}${isHttps(req) ? '; Secure' : ''}`)
}

export function clearSessionCookie(req, res) {
  res.setHeader('Set-Cookie',
    `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${isHttps(req) ? '; Secure' : ''}`)
}

// ─── Brute-force throttle ─────────────────────────────────────────────────────
// Five wrong tries from one address lock that address out for fifteen minutes.

const MAX_FAILURES = 5
const WINDOW_MS = 15 * 60 * 1000
const attempts = new Map()

export function lockedForSeconds(ip) {
  const entry = attempts.get(ip)
  if (!entry) return 0
  const now = Date.now()
  if (entry.lockedUntil && entry.lockedUntil > now) return Math.ceil((entry.lockedUntil - now) / 1000)
  if (now - entry.first > WINDOW_MS) attempts.delete(ip)
  return 0
}

export function recordFailure(ip) {
  const now = Date.now()
  const entry = attempts.get(ip)
  if (!entry || now - entry.first > WINDOW_MS) {
    attempts.set(ip, { fails: 1, first: now, lockedUntil: 0 })
  } else {
    entry.fails += 1
    if (entry.fails >= MAX_FAILURES) entry.lockedUntil = now + WINDOW_MS
  }
  if (attempts.size > 1000) {
    for (const [key, e] of attempts) if (now - e.first > WINDOW_MS) attempts.delete(key)
  }
}

export function recordSuccess(ip) {
  attempts.delete(ip)
}

// ─── Gate ─────────────────────────────────────────────────────────────────────
// Mounted on /api before everything else. The version stays open because the
// container healthcheck uses it; the rest of /auth is open only where a person
// who is not signed in has to reach it.

const PUBLIC_PATHS = new Set(['/version', '/auth/status', '/auth/login'])

export function authGate(req, res, next) {
  if (!authEnabled()) return next()
  if (PUBLIC_PATHS.has(req.path)) return next()
  if (isValidSession(tokenFromRequest(req))) return next()
  res.status(401).json({ error: 'Authentication required' })
}
