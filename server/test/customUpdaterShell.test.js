import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { detectCustomUpdates } from '../services/customUpdater.js'

// Runs the real discovery script with `sh`. The fake Proxmox helper answers
// with finished output lines, so it cannot catch mistakes in the script itself.
// `stat` is stubbed to report root ownership; `timeout` just runs the command.
const STAT = `#!/usr/bin/env node
const fs = require('node:fs')
const target = process.argv[process.argv.length - 1]
const st = fs.lstatSync(target)
const type = st.isSymbolicLink() ? 'symbolic link' : st.isDirectory() ? 'directory' : 'regular file'
console.log('0 ' + (st.mode & 0o7777).toString(8) + ' ' + type)
`
const TIMEOUT = '#!/bin/sh\nshift 3\nexec "$@"\n'

const entry = (id, extra = {}) => JSON.stringify({ schema: 1, updates: [{
  id, name: id, currentVersion: '1.0', newVersion: '1.1', status: 'pending', ...extra }] })

describe('custom updater discovery script (real shell)', () => {
  let root, bin, updaters
  before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-updaters-'))
    bin = path.join(root, 'bin')
    updaters = path.join(root, 'etc/proxmox-hive/updaters')
    fs.mkdirSync(bin)
    fs.mkdirSync(updaters, { recursive: true })
    fs.writeFileSync(path.join(bin, 'stat'), STAT, { mode: 0o755 })
    fs.writeFileSync(path.join(bin, 'timeout'), TIMEOUT, { mode: 0o755 })
    for (const dir of [path.join(root, 'etc'), path.join(root, 'etc/proxmox-hive'), updaters]) fs.chmodSync(dir, 0o755)
  })
  after(() => fs.rmSync(root, { recursive: true, force: true }))

  const write = (name, body, mode) => {
    const file = path.join(updaters, name)
    fs.writeFileSync(file, body)
    fs.chmodSync(file, mode)
  }
  // Same command Hive sends, but every /etc path points into the temp dir.
  const run = () => detectCustomUpdates({}, 1, async (_ssh, _vmid, command) => {
    const result = spawnSync('sh', ['-c', command.replaceAll('/etc', path.join(root, 'etc'))], {
      encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    })
    return { code: result.status, stdout: result.stdout }
  })

  it('runs a trusted updater and refuses unsafe ones without running them', async () => {
    const marker = path.join(root, 'ran-unsafe')
    write('example-app', `#!/bin/sh\necho '${entry('example-app')}'\n`, 0o755)
    write('writable', `#!/bin/sh\ntouch ${marker}\necho '${entry('writable')}'\n`, 0o777)
    write('notexec', `#!/bin/sh\ntouch ${marker}\n`, 0o644)
    const result = await run()
    const ok = result.statuses.find(s => s.id === 'example-app')
    assert.equal(ok.status, 'pending')
    assert.equal(ok.newVersion, '1.1')
    for (const id of ['writable', 'notexec']) {
      assert.equal(result.statuses.find(s => s.id === id)?.status, 'unknown')
    }
    assert.equal(fs.existsSync(marker), false)
  })

  it('reports a failing updater as unknown and keeps the others', async () => {
    write('broken', '#!/bin/sh\nexit 3\n', 0o755)
    const result = await run()
    assert.equal(result.statuses.find(s => s.id === 'broken').status, 'unknown')
    assert.equal(result.statuses.find(s => s.id === 'example-app').status, 'pending')
  })
})
