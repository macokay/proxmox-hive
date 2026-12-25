import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { offboardScript } from '../services/offboard.js'

// Runs the real script with sh. The folders point into a temp dir, and the
// commands that need root (sudo, deluser, id) are small stand-ins that act like
// the real ones where it matters: once the user is gone, sudo refuses.
const SUDO = `#!/bin/sh
echo sudo >> "$LOG"
[ -e "$STATE/user-gone" ] && { echo "sudo: you do not exist in the passwd database" >&2; exit 1; }
[ -e "$STATE/no-sudoers" ] && exit 1
exec "$@"
`
const DELUSER = `#!/bin/sh
echo deluser >> "$LOG"
touch "$STATE/user-gone"
`
const ID = `#!/bin/sh
[ -e "$STATE/user-gone" ] && exit 1
exit 0
`
const PKILL = `#!/bin/sh
echo pkill >> "$LOG"
`

describe('offboard script (real shell)', () => {
  let root, dirs, env
  const file = (...p) => path.join(root, ...p)

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-offboard-'))
    for (const d of ['bin', 'state', 'ssh', 'sudoers', 'home']) fs.mkdirSync(file(d))
    for (const [name, body] of Object.entries({ sudo: SUDO, deluser: DELUSER, userdel: DELUSER, id: ID, pkill: PKILL })) {
      fs.writeFileSync(file('bin', name), body, { mode: 0o755 })
    }
    dirs = { sshDir: file('ssh'), sudoersDir: file('sudoers'), homeDir: file('home') }
    env = { ...process.env, PATH: `${file('bin')}:${process.env.PATH}`, LOG: file('log'), STATE: file('state') }
  })
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

  const run = script => spawnSync('sh', ['-c', script], { encoding: 'utf8', env })
  const calls = () => fs.existsSync(file('log')) ? fs.readFileSync(file('log'), 'utf8').trim().split('\n') : []

  describe('root', () => {
    const hive = 'ssh-ed25519 AAAAHIVE hive'
    const setup = authorized => {
      fs.writeFileSync(file('ssh/pvehive'), 'private')
      fs.writeFileSync(file('ssh/pvehive.pub'), hive + '\n')
      fs.writeFileSync(file('ssh/authorized_keys'), authorized, { mode: 0o600 })
    }

    it('removes the key when it is the only one in authorized_keys', () => {
      setup(hive + '\n')
      const result = run(offboardScript('root', dirs))
      assert.match(result.stdout, /__offboard_ok__/)
      assert.equal(fs.readFileSync(file('ssh/authorized_keys'), 'utf8'), '')
      assert.equal(fs.existsSync(file('ssh/pvehive')), false)
      assert.equal(fs.existsSync(file('ssh/pvehive.pub')), false)
    })

    it('keeps the other keys and the file mode', () => {
      setup('ssh-ed25519 AAAAOTHER me\n' + hive + '\n')
      run(offboardScript('root', dirs))
      assert.equal(fs.readFileSync(file('ssh/authorized_keys'), 'utf8'), 'ssh-ed25519 AAAAOTHER me\n')
      assert.equal(fs.statSync(file('ssh/authorized_keys')).mode & 0o777, 0o600)
      assert.deepEqual(fs.readdirSync(file('ssh')), ['authorized_keys'])
    })
  })

  describe('another user', () => {
    const name = 'hiveuser'
    const setup = () => {
      fs.writeFileSync(file('ssh/pvehive'), 'private')
      fs.writeFileSync(file('ssh/pvehive.pub'), 'public')
      fs.writeFileSync(file('sudoers', name), 'rule')
      fs.mkdirSync(file('home', name))
      fs.writeFileSync(file('home', name, 'file'), 'x')
    }

    it('removes keys, sudoers rule and home before the user stops being able to sudo', () => {
      setup()
      const result = run(offboardScript(name, dirs))
      assert.match(result.stdout, /__offboard_ok__/)
      assert.equal(fs.existsSync(file('ssh/pvehive')), false)
      assert.equal(fs.existsSync(file('ssh/pvehive.pub')), false)
      assert.equal(fs.existsSync(file('sudoers', name)), false)
      assert.equal(fs.existsSync(file('home', name)), false)
    })

    it('never kills the user\'s processes, which would end the script itself', () => {
      setup()
      run(offboardScript(name, dirs))
      assert.equal(calls().includes('pkill'), false)
    })

    it('does not report success when sudo refuses', () => {
      setup()
      fs.writeFileSync(file('state/no-sudoers'), '')
      const result = run(offboardScript(name, dirs))
      assert.doesNotMatch(result.stdout, /__offboard_ok__/)
      assert.equal(fs.existsSync(file('sudoers', name)), true)
    })

    it('refuses a user name that is not safe in a shell command', () => {
      for (const bad of ['a;b', 'a b', '../x', '$(x)', '', '-rf']) {
        assert.throws(() => offboardScript(bad, dirs), /user name/)
      }
    })
  })
})
