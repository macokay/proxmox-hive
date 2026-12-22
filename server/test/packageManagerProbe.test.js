import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, chmodSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PACKAGE_MANAGER_PROBE } from '../services/scheduler.js'

// The probe runs inside the container, so run the real script against a PATH
// that holds only the commands of one distro (the host's own apt must not leak in).
let root
before(() => { root = mkdtempSync(join(tmpdir(), 'hive-pm-')) })
after(() => rmSync(root, { recursive: true, force: true }))

function probe(...commands) {
  const dir = join(root, commands.join('-') || 'none')
  mkdirSync(dir)
  symlinkSync('/bin/sh', join(dir, 'sh'))
  for (const c of commands) {
    writeFileSync(join(dir, c), '#!/bin/sh\nexit 0\n')
    chmodSync(join(dir, c), 0o755)
  }
  return execFileSync('/bin/sh', ['-c', PACKAGE_MANAGER_PROBE], { env: { PATH: dir }, encoding: 'utf8' }).split('\n').filter(Boolean)
}

describe('LXC package manager probe', () => {
  it('prints exactly one line per distro', () => {
    assert.deepEqual(probe('apk'), ['apk'])
    assert.deepEqual(probe('dnf', 'yum'), ['dnf'])
    assert.deepEqual(probe('yum'), ['yum'])
    assert.deepEqual(probe('apt-get'), ['apt'])
    assert.deepEqual(probe(), ['unknown'])
  })
})
