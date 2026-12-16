// Snapshots Hive takes before an update, so the update can be rolled back.
// Hive keeps its own list of them and never touches any other snapshot.
import fs from 'fs'

const SNAPSHOTS_PATH = '/data/snapshots.json'
export const DEFAULT_KEEP_DAYS = 7
export const MAX_KEEP_DAYS = 30

export const snapshotName = (date = new Date()) => {
  const digits = date.toISOString().replace(/\D/g, '')
  return `hive_${digits.slice(0, 8)}_${digits.slice(8, 14)}`
}

export const isKeepDays = value => Number.isInteger(value) && value >= 1 && value <= MAX_KEEP_DAYS
export const keepDays = value => isKeepDays(value) ? value : DEFAULT_KEEP_DAYS

// The Proxmox commands for one guest. `kind` is 'lxc' or 'vm'.
export function guestCommands(kind, vmid, isRoot) {
  const sudo = isRoot ? '' : 'sudo '
  const tool = `${sudo}${kind === 'vm' ? 'qm' : 'pct'}`
  return {
    create: name => `${tool} snapshot ${vmid} ${name} --description 'Before update by Proxmox Hive'`,
    rollback: (name, start) => `${tool} rollback ${vmid} ${name}${start ? ' --start 1' : ''}`,
    remove: name => `${tool} delsnapshot ${vmid} ${name}`,
    status: `${tool} status ${vmid}`,
  }
}

// Asks Proxmox which of these guests can be snapshotted, in one command. A guest
// with a folder or device mounted from the host cannot.
export function supportCommand(guests, isRoot) {
  const list = guests.map(g => `${g.kind === 'vm' ? 'qemu' : 'lxc'}/${g.vmid}`).join(' ')
  const pvesh = `${isRoot ? '' : 'sudo '}pvesh`
  return `N=$(hostname); for g in ${list}; do echo "$g $(${pvesh} get /nodes/$N/$g/feature --feature snapshot --output-format json 2>/dev/null)"; done`
}

// { vmid: true | false | null }, null when Proxmox gave no answer
export function parseSupport(output) {
  const support = {}
  for (const line of output.split('\n')) {
    const match = line.match(/^(?:qemu|lxc)\/(\d+) ?(.*)$/)
    if (!match) continue
    try { support[match[1]] = !!JSON.parse(match[2]).hasFeature } catch { support[match[1]] = null }
  }
  return support
}

// ─── Hive's own list ──────────────────────────────────────────────────────────

function read() {
  try { return JSON.parse(fs.readFileSync(SNAPSHOTS_PATH, 'utf8')).snapshots || [] } catch { return [] }
}

function write(snapshots) {
  fs.mkdirSync('/data', { recursive: true })
  const tmp = `${SNAPSHOTS_PATH}.tmp`
  fs.writeFileSync(tmp, JSON.stringify({ snapshots }, null, 2))
  fs.renameSync(tmp, SNAPSHOTS_PATH)
}

const same = (a, siteId, vmid, name) => a.siteId === siteId && a.vmid === vmid && a.name === name

export const listSnapshots = siteId => read().filter(s => !siteId || s.siteId === siteId)
export const hasSnapshot = (siteId, vmid, name) => read().some(s => same(s, siteId, vmid, name))
export const addSnapshot = snapshot => write([...read(), { ...snapshot, createdAt: new Date().toISOString() }])
export const removeSnapshot = (siteId, vmid, name) => write(read().filter(s => !same(s, siteId, vmid, name)))
