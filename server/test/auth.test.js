import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import WebSocket from 'ws'
import { startHive, sleep } from './helpers/hive.js'

let hive
before(async () => { hive = await startHive() })
after(async () => { await hive.stop() })

const req = (method, url, options) => hive.api(method, url, options)
const cookieOf = res => (res.setCookie || '').split(';')[0]
const login = async (password, extra) => req('POST', '/api/auth/login', { body: { username: 'admin', password }, ...extra })

// Opens the live connection; resolves with the socket or the refusing status
const socket = cookie => new Promise(resolve => {
  const ws = new WebSocket(hive.wsUrl, { headers: cookie ? { Cookie: cookie } : {} })
  const closed = new Promise(r => ws.on('close', r))
  ws.once('message', raw => resolve({ ws, closed, first: JSON.parse(raw).type }))
  ws.on('unexpected-response', (_q, res) => resolve({ status: res.statusCode }))
  ws.on('error', () => {})
})
const closeCode = s => Promise.race([s.closed, sleep(3000).then(() => 'still open')])

describe('login', () => {
  let first, second

  it('is off until set up', async () => {
    assert.match(hive.log(), /Login: not set up/)
    assert.equal((await req('GET', '/api/auth/status')).json.enabled, false)
    assert.equal((await req('GET', '/api/sites')).status, 200)
  })

  it('refuses weak or malformed credentials', async () => {
    const bad = [
      { username: 'admin', password: 'short' },
      { username: '', password: 'longenough1' },
      { username: 'x'.repeat(65), password: 'longenough1' },
      { username: 'a\nb', password: 'longenough1' },
      { username: 'admin', password: 'p'.repeat(257) },
      { username: {}, password: [] },
      [1, 2],
    ]
    for (const body of bad) assert.equal((await req('POST', '/api/auth/enable', { body })).status, 400, JSON.stringify(body).slice(0, 60))
    assert.equal((await req('GET', '/api/auth/status')).json.enabled, false)
  })

  it('turning it on signs the caller in and drops sockets opened before', async () => {
    const open = await socket()
    assert.equal(open.first, 'active_jobs')
    const res = await req('POST', '/api/auth/enable', { body: { username: 'admin', password: 'correct horse' } })
    assert.equal(res.status, 200)
    assert.match(res.setCookie, /hive_session=[0-9a-f]{64}/)
    assert.match(res.setCookie, /HttpOnly/)
    assert.match(res.setCookie, /SameSite=Strict/)
    assert.doesNotMatch(res.setCookie, /Secure/)
    first = cookieOf(res)
    assert.equal(await closeCode(open), 4401)
  })

  it('stores a salted hash, never the password or the token', () => {
    const stored = fs.readFileSync(hive.file('auth.json'), 'utf8')
    assert.equal(fs.statSync(hive.file('auth.json')).mode & 0o777, 0o600)
    assert.ok(!stored.includes('correct horse'))
    assert.ok(!stored.includes(first.split('=')[1]))
    assert.match(stored, /"passwordHash":"scrypt\$16384\$8\$5\$/)
  })

  it('cannot be set up a second time', async () => {
    const body = { username: 'other', password: 'longenough1' }
    assert.equal((await req('POST', '/api/auth/enable', { body })).status, 401)
    assert.equal((await req('POST', '/api/auth/enable', { body, cookie: first })).status, 409)
  })

  it('guards the API', async () => {
    for (const [method, url] of [['GET', '/api/sites'], ['POST', '/api/sites/x/check'], ['POST', '/api/reset'], ['GET', '/api/app-settings']]) {
      assert.equal((await req(method, url)).status, 401, url)
    }
    for (const url of ['/API/sites', '/api//sites', '/api/version/../sites', '/api/%2e/sites']) {
      assert.ok([401, 404].includes((await req('GET', url)).status), url)
    }
    for (const cookie of [`hive_session=${'a'.repeat(64)}`, 'hive_session=']) {
      assert.equal((await req('GET', '/api/sites', { cookie })).status, 401)
    }
    assert.equal((await req('GET', '/api/sites', { cookie: first })).status, 200)
  })

  it('keeps the healthcheck and the status open', async () => {
    assert.equal((await req('GET', '/api/version')).status, 200)
    const status = (await req('GET', '/api/auth/status')).json
    assert.deepEqual([status.enabled, status.authenticated, status.username], [true, false, null])
  })

  it('guards the live connection', async () => {
    assert.equal((await socket()).status, 401)
    assert.equal((await socket(`hive_session=${'b'.repeat(64)}`)).status, 401)
    const open = await socket(first)
    assert.equal(open.first, 'active_jobs')
    open.ws.close()
  })

  it('answers a wrong user and a wrong password alike', async () => {
    const timed = async body => {
      const start = process.hrtime.bigint()
      const res = await req('POST', '/api/auth/login', { body })
      return { res, ms: Number(process.hrtime.bigint() - start) / 1e6 }
    }
    const password = await timed({ username: 'admin', password: 'wrong password' })
    const user = await timed({ username: 'nobody', password: 'wrong password' })
    assert.equal(password.res.status, 401)
    assert.deepEqual(user.res.json, password.res.json)
    // The hash is computed for an unknown user too
    assert.ok(user.ms > password.ms / 3, `${user.ms} ms vs ${password.ms} ms`)
  })

  it('refuses malformed logins before hashing', async () => {
    for (const body of [{ username: 'admin' }, { username: 'admin', password: 'x'.repeat(5000) }, { username: ['admin'], password: 'correct horse' }]) {
      assert.equal((await req('POST', '/api/auth/login', { body })).status, 400)
    }
  })

  it('signs in with a new token and marks the cookie Secure behind https', async () => {
    const res = await login('correct horse')
    assert.equal(res.status, 200)
    second = cookieOf(res)
    assert.notEqual(second, first)
    assert.match((await login('correct horse', { headers: { 'X-Forwarded-Proto': 'https' } })).setCookie, /Secure/)
  })

  it('logging out ends that session and its socket, not the others', async () => {
    const mine = await socket(second)
    const other = await socket(first)
    const res = await req('POST', '/api/auth/logout', { cookie: second })
    assert.match(res.setCookie, /Max-Age=0/)
    assert.equal((await req('GET', '/api/sites', { cookie: second })).status, 401)
    assert.equal(await closeCode(mine), 4401)
    assert.equal(other.ws.readyState, WebSocket.OPEN)
    other.ws.close()
    assert.equal((await req('GET', '/api/sites', { cookie: first })).status, 200)
  })

  it('changing the password ends every other session', async () => {
    const change = (currentPassword, newPassword) => req('POST', '/api/auth/password', { cookie: first, body: { currentPassword, newPassword } })
    assert.equal((await change('wrong', 'brand new pass')).status, 403)
    assert.equal((await change('correct horse', 'short')).status, 400)
    const elsewhere = cookieOf(await login('correct horse'))
    const open = await socket(elsewhere)
    const res = await change('correct horse', 'brand new pass')
    assert.equal(res.status, 200)
    assert.equal(await closeCode(open), 4401)
    for (const cookie of [first, elsewhere]) assert.equal((await req('GET', '/api/sites', { cookie })).status, 401)
    first = cookieOf(res)
    assert.equal((await req('GET', '/api/sites', { cookie: first })).status, 200)
    assert.equal((await login('correct horse')).status, 401)
    assert.equal((await login('brand new pass')).status, 200)
  })

  it('survives a restart', async () => {
    await hive.halt()
    await hive.start()
    assert.match(hive.log(), /Login: required/)
    assert.equal((await req('GET', '/api/sites', { cookie: first })).status, 200)
    assert.equal((await req('GET', '/api/sites')).status, 401)
  })

  it('HIVE_DISABLE_AUTH switches it off without touching the credentials', async () => {
    await hive.halt()
    await hive.start({ HIVE_DISABLE_AUTH: '1' })
    assert.equal((await req('GET', '/api/sites')).status, 200)
    assert.equal((await req('GET', '/api/auth/status')).json.forcedOff, true)
    assert.equal((await req('POST', '/api/auth/enable', { body: { username: 'other', password: 'longenough1' } })).status, 409)
    assert.equal(hive.read('auth.json').username, 'admin')
    await hive.halt()
    await hive.start()
    assert.equal((await req('GET', '/api/sites')).status, 401)
  })

  it('locks an address out after five wrong passwords, keeping sessions', async () => {
    for (let i = 0; i < 5; i++) assert.equal((await login(`wrong wrong ${i}`)).status, 401)
    const locked = await login('brand new pass')
    assert.equal(locked.status, 429)
    assert.ok(Number(locked.retryAfter) > 800)
    const change = await req('POST', '/api/auth/password', { cookie: first, body: { currentPassword: 'brand new pass', newPassword: 'another one 1' } })
    assert.equal(change.status, 429)
    assert.equal((await req('GET', '/api/sites', { cookie: first })).status, 200)
  })

  it('can be turned off with the password', async () => {
    await hive.halt()
    await hive.start() // a new process has a clean lockout counter
    const disable = (currentPassword, cookie) => req('POST', '/api/auth/disable', { cookie, body: { currentPassword } })
    assert.equal((await disable('wrong', first)).status, 403)
    assert.equal((await disable('brand new pass')).status, 401)
    assert.equal((await disable('brand new pass', first)).status, 200)
    assert.equal((await req('GET', '/api/sites')).status, 200)
    const left = hive.read('auth.json')
    assert.ok(!left.username && !left.passwordHash)
    assert.equal(Object.keys(left.sessions || {}).length, 0)
    assert.equal((await login('brand new pass')).status, 409)
  })
})
