import { Client } from 'ssh2'
import fs from 'fs'

const CONFIG_PATH = '/data/config.json'

// A VMID is put into shell commands that run on the Proxmox host, so it must be
// a whole number and nothing else.
export function toVmid(value) {
  const id = Number(value)
  if (!Number.isInteger(id) || id < 1) throw new Error(`Invalid VMID: ${String(value).slice(0, 20)}`)
  return id
}

// A list of VMIDs from a request or from the stored config. Strict: the request
// is refused when any entry is not a whole number.
export function toVmidList(value) {
  if (value == null) return []
  if (!Array.isArray(value)) throw new Error('Expected a list of VMIDs')
  return value.map(toVmid)
}

// The same list read from the stored config. Lenient: an entry that is not a
// whole number is skipped, so a bad value saved earlier never reaches a command.
export function validVmids(value) {
  if (!Array.isArray(value)) return []
  return value.flatMap(v => { try { return [toVmid(v)] } catch { return [] } })
}

// A package name goes onto an apt-get command line as root. It must start with a
// letter or digit, so it can never be read as an option (--allow-…), and must not
// end with '-', which apt reads as "remove this package".
const PACKAGE_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9+._:~-]{0,198}[A-Za-z0-9+._:~])?$/

export function isPackageName(name) {
  return typeof name === 'string' && PACKAGE_NAME.test(name)
}

// Strict, for a request: any name that fails refuses the request. null stays null.
export function toPackageNames(value) {
  if (value == null) return null
  if (!Array.isArray(value)) throw new Error('Expected a list of package names')
  for (const name of value) {
    if (!isPackageName(name)) throw new Error(`Invalid package name: ${String(name).slice(0, 40)}`)
  }
  return value
}

// Lenient, where the command is built: a name that fails is left out.
export function validPackageNames(value) {
  const names = []
  if (!Array.isArray(value)) return names
  for (const name of value) {
    if (typeof name === 'string' && PACKAGE_NAME.test(name)) names.push(name)
  }
  return names
}

export function getConfig() {
  if (!fs.existsSync(CONFIG_PATH)) return null
  return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'))
}

export function saveConfig(config) {
  fs.mkdirSync('/data', { recursive: true })
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2))
}

export function isConfigured() {
  return fs.existsSync(CONFIG_PATH)
}

function buildConnectConfig(sshConfig) {
  const cfg = {
    host: sshConfig.host,
    port: sshConfig.port || 22,
    username: sshConfig.username,
    readyTimeout: 10000,
  }
  if (sshConfig.privateKey) {
    cfg.privateKey = sshConfig.privateKey
  } else if (sshConfig.password) {
    cfg.password = sshConfig.password
  }
  return cfg
}

export function createSSHConnection(sshConfig) {
  return new Promise((resolve, reject) => {
    const conn = new Client()
    const timeout = setTimeout(() => {
      try { conn.end() } catch (_) {}
      reject(new Error('SSH connection timed out'))
    }, 12000)

    conn.on('ready', () => {
      clearTimeout(timeout)
      resolve(conn)
    })
    conn.on('error', (err) => {
      clearTimeout(timeout)
      reject(err)
    })
    conn.connect(buildConnectConfig(sshConfig))
  })
}

export async function execCommand(cmd) {
  const config = getConfig()
  if (!config) throw new Error('Not configured')
  const conn = await createSSHConnection(config.ssh)
  return new Promise((resolve, reject) => {
    let stdout = ''
    let stderr = ''
    conn.exec(cmd, (err, stream) => {
      if (err) { conn.end(); return reject(err) }
      stream.on('data', d => { stdout += d.toString() })
      stream.stderr.on('data', d => { stderr += d.toString() })
      stream.on('close', (code) => {
        conn.end()
        resolve({ stdout, stderr, code })
      })
    })
  })
}

export async function execStream(cmd, onData, onDone) {
  const config = getConfig()
  if (!config) throw new Error('Not configured')
  const conn = await createSSHConnection(config.ssh)
  return new Promise((resolve, reject) => {
    conn.exec(cmd, (err, stream) => {
      if (err) { conn.end(); return reject(err) }
      stream.on('data', d => onData(d.toString(), 'stdout'))
      stream.stderr.on('data', d => onData(d.toString(), 'stderr'))
      stream.on('close', (code) => {
        conn.end()
        onDone(code)
        resolve(code)
      })
    })
  })
}

export async function testConnection(sshConfig) {
  const conn = await createSSHConnection(sshConfig)
  return new Promise((resolve, reject) => {
    conn.exec('echo ok', (err, stream) => {
      if (err) { conn.end(); return reject(err) }
      let out = ''
      stream.on('data', d => { out += d.toString() })
      stream.on('close', () => {
        conn.end()
        if (out.trim() === 'ok') resolve(true)
        else reject(new Error('Unexpected response'))
      })
    })
  })
}

export function parseAptOutput(output) {
  return output
    .split('\n')
    .filter(line => line.includes('/') && !line.startsWith('Listing') && line.trim())
    .map(line => {
      const parts = line.split(/\s+/)
      const namePart = parts[0] || ''
      const name = namePart.split('/')[0]
      const newVersion = parts[1] || ''
      const arch = parts[2] || ''
      return { name, newVersion, arch }
    })
    .filter(p => p.name)
}
