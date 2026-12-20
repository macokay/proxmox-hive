// Starts the real server on a free port with its own data folder.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import WebSocket from 'ws'

const helpers = path.dirname(fileURLToPath(import.meta.url))
const serverDir = path.resolve(helpers, '../..')
const preload = pathToFileURL(path.join(helpers, 'data-dir.mjs')).href

export const sleep = ms => new Promise(r => setTimeout(r, ms))

const freePort = () => new Promise(resolve => {
  const s = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = s.address()
    s.close(() => resolve(port))
  })
})

export async function startHive(env = {}) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-test-'))
  const port = await freePort()
  let child
  let output = ''

  const hive = {
    url: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}/ws`,
    log: () => output,

    async start(env = {}) {
      output = ''
      child = spawn(process.execPath, ['--import', preload, 'server.js'], {
        cwd: serverDir,
        env: { ...process.env, PORT: String(port), APP_VERSION: 'dev', HIVE_DISABLE_AUTH: '', HIVE_TEST_DATA: data, ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      child.stdout.on('data', d => { output += d })
      child.stderr.on('data', d => { output += d })
      for (let i = 0; !output.includes('Login:'); i++) {
        if (i > 200 || child.exitCode !== null) throw new Error(`Server did not start:\n${output}`)
        await sleep(50)
      }
    },
    async halt() {
      if (!child || child.exitCode !== null) return
      await new Promise(r => { child.once('exit', r); child.kill() })
    },
    async stop() {
      await hive.halt()
      fs.rmSync(data, { recursive: true, force: true })
    },

    async api(method, url, { body, cookie, headers = {} } = {}) {
      const res = await fetch(hive.url + url, {
        method,
        redirect: 'manual',
        headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...(cookie && { Cookie: cookie }), ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const json = await res.json().catch(() => null)
      return { status: res.status, json, setCookie: res.headers.get('set-cookie'), retryAfter: res.headers.get('retry-after') }
    },

    file: name => path.join(data, name),
    read: name => JSON.parse(fs.readFileSync(path.join(data, name), 'utf8')),
    sites: () => hive.read('sites.json').sites,
    site: () => hive.sites()[0],
    writeSite(sshPort, extra = {}) {
      const site = {
        id: 'site-t', name: 'Lab',
        ssh: { host: '127.0.0.1', port: sshPort, username: 'root', password: 'x' },
        notifications: { channels: [] }, schedule: { times: ['08:00'] },
        monitoredLXC: [], monitoredVMs: [], autoUpdate: { groups: [] }, lastCheck: null, ...extra,
      }
      fs.writeFileSync(path.join(data, 'sites.json'), JSON.stringify({ sites: [site] }))
    },

    // Resolves with the next live message of this type. Await the outer promise
    // first: the socket is then open and nothing can be missed.
    async listen(type) {
      const ws = new WebSocket(hive.wsUrl)
      const message = new Promise((resolve, reject) => {
        const timer = setTimeout(() => { ws.close(); reject(new Error(`No ${type} message`)) }, 20000)
        ws.on('message', raw => {
          const msg = JSON.parse(raw)
          if (msg.type !== type) return
          clearTimeout(timer)
          ws.close()
          resolve(msg)
        })
      })
      await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject) })
      return { message }
    },
    async check() {
      const { message } = await hive.listen('check_complete')
      await hive.api('POST', '/api/sites/site-t/check')
      return (await message).data
    },
    async update(body) {
      const { message } = await hive.listen('update_done')
      const res = await hive.api('POST', '/api/sites/site-t/update', { body })
      if (res.status !== 200) throw new Error(`Update refused: ${res.status} ${res.json?.error}`)
      return message
    },
  }

  await hive.start(env)
  return hive
}
