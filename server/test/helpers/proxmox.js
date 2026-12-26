// A scripted Proxmox host that speaks SSH. Change `state` to change what it
// answers; every command it receives is kept in `commands`.
import ssh2 from 'ssh2'

const { Server, utils } = ssh2
const packageList = names => ['Listing...', ...names.map(n => `${n}/stable 2.0 amd64`)].join('\n') + '\n'

// ssh2 cannot read about 3 in 1,000 of the ed25519 keys it generates itself
// ("Malformed OpenSSH private key"), which failed a test run now and then.
export function hostKey(generate = () => utils.generateKeyPairSync('ed25519').private) {
  for (;;) {
    const key = generate()
    if (!(utils.parseKey(key) instanceof Error)) return key
  }
}

export async function fakeProxmox() {
  const commands = []
  const fresh = () => ({ cts: [101, 102], vms: [], nodePackages: [], vmPackages: [], ctPackages: [], fail: {}, upgrade: { out: '', code: 0 }, onNodeList: null, guestStatus: 'running', hostnames: {}, vmPlatforms: {}, noSnapshot: [], onSnapshot: null, custom: {}, helper: {} })
  const state = fresh()

  async function reply(cmd) {
    const { fail } = state
    if (/apt-get install --only-upgrade|apt-get dist-upgrade/.test(cmd)) return state.upgrade

    if (/pvesh get/.test(cmd)) {
      const guests = cmd.match(/for g in ([^;]+);/)[1].split(' ')
      return { out: guests.map(g => `${g} {"hasFeature":${state.noSnapshot.includes(Number(g.split('/')[1])) ? 0 : 1}}`).join('\n') + '\n' }
    }
    if (/(pct|qm) snapshot /.test(cmd)) {
      if (state.onSnapshot) await state.onSnapshot()
      return fail.snapshot ? { err: 'snapshot feature is not available\n', code: 255 } : {}
    }
    if (/(pct|qm) rollback /.test(cmd)) return fail.rollback ? { err: fail.rollback + '\n', code: 255 } : {}
    if (/(pct|qm) delsnapshot /.test(cmd)) return fail.remove ? { err: fail.remove + '\n', code: 255 } : {}
    if (/(pct|qm) status /.test(cmd)) return { out: `status: ${state.guestStatus}\n` }
    const host = cmd.match(/pct exec (\d+) -- hostname$/)
    if (host) return { out: `${state.hostnames[host[1]] || `ct${host[1]}`}\n` }

    if (/^(sudo )?pct list/.test(cmd)) {
      if (fail.pct) return { code: 1 }
      if (!state.cts.length) return {}
      return { out: ['VMID Status Lock Name', ...state.cts.map(id => `${id} running ct${id}`)].join('\n') + '\n' }
    }
    if (/^(sudo )?qm list/.test(cmd)) {
      if (fail.qm) return { code: 1 }
      if (fail.sudo && cmd.startsWith('sudo ')) return { code: 127 }
      if (!state.vms.length) return {}
      return { out: ['VMID NAME STATUS', ...state.vms.map(id => `${id} vm${id} running`)].join('\n') + '\n' }
    }
    if (/qm config/.test(cmd)) return { out: 'ostype: l26\n' }
    if (/get-osinfo/.test(cmd)) return { out: '{"id":"debian"}' }
    if (/qm guest exec/.test(cmd)) {
      const id = cmd.match(/qm guest exec (\d+)/)?.[1]
      const platform = state.vmPlatforms[id]
      const result = (exitcode, output = '') => ({ out: JSON.stringify({ exitcode, exited: 1, 'out-data': output }) })
      if (cmd.includes('test -x /usr/bin/ha')) return result(platform?.type === 'homeassistant' ? 0 : 1)
      if (cmd.includes('command -v midclt')) return result(platform ? 0 : 1)
      if (cmd.includes('midclt call system.version')) return result(0, JSON.stringify(platform?.version || '25.10.3'))
      if (cmd.includes('midclt call update.status')) return platform?.fail
        ? result(1) : result(0, JSON.stringify({ code: 'NORMAL', status: { new_version: platform?.next ? { version: platform.next } : null } }))
      return result(fail.vmApt ? 100 : 0, packageList(state.vmPackages))
    }

    const ct = Number(cmd.match(/pct exec (\d+)/)?.[1])
    if (ct) {
      if (fail.ct === ct) return null
      if (/pct exec \d+ -- LC_ALL=C/.test(cmd)) return { code: 127 }
      if (/apt-get -s upgrade/.test(cmd)) return fail.ctDryRun ? { code: 100 } : { out: state.ctDryRun || '' }
      if (cmd.includes('/etc/proxmox-hive')) {
        const raw = state.custom[ct]
        const adapters = !raw ? [] : Array.isArray(raw) ? raw : [raw]
        if (cmd.includes('for f in') && cmd.includes('stat -c') && cmd.includes('LC ')) {
          const out = ['D 0 755 directory', 'D 0 755 directory',
            adapters.length ? 'U 0 755 directory' : 'U absent', 'L absent']
          for (const adapter of adapters) {
            out.push(`F ${adapter.id} 0 755 regular file`)
            const b64 = Buffer.from(JSON.stringify({ schema: 1, updates: [adapter] })).toString('base64')
            out.push(`C ${adapter.id} 0 ${b64}`)
          }
          return { out: out.join('\n') + '\n' }
        }
        if (cmd.includes('for f in') && cmd.includes('stat -c')) {
          return { out: adapters.length
            ? 'D 0 755 directory\n'.repeat(3) + adapters.map(a => `F ${a.id} 0 755 regular file\n`).join('')
            : 'absent\n' }
        }
        const id = cmd.match(/proxmox-hive\/updaters\/([a-z0-9._-]+)/)?.[1]
        const adapter = adapters.find(a => a.id === id)
        if (!adapter) return { code: 1 }
        if (cmd.includes('stat -c')) return { out: '0 755 regular file\n' }
        if (cmd.includes('--apply')) {
          if (adapter.fail) return { code: 1 }
          adapter.currentVersion = adapter.newVersion
          adapter.status = 'current'
          return {}
        }
        if (cmd.includes('--check')) return { out: JSON.stringify({ schema: 1, updates: [adapter] }) }
        return { code: 1 }
      }
      // A container with a Community Scripts helper: `update` text, a version
      // marker, and an apply that moves the marker to `writes` (or leaves it).
      const h = state.helper[ct]
      if (h) {
        if (/command -v update/.test(cmd)) return { out: `${h.path || '/usr/bin/update'}\n${h.update}` }
        const marker = cmd.match(/cat -- \/root\/\.(\S+)/)
        if (marker) return marker[1] === h.marker && h.value ? { out: `${h.value}\n` } : { code: 1 }
        if (/env PHS_SILENT=1 /.test(cmd)) {
          if (h.failApply) return { out: 'update failed\n', code: 1 }
          if (h.writes) h.value = h.writes
          return { out: 'updated\n' }
        }
        if (/systemctl list-units/.test(cmd)) return { out: (h.services || []).map(s => `${s}.service loaded active running`).join('\n') + '\n' }
      }
      if (/command -v apk/.test(cmd)) return { out: `${state.pm || 'apt'}\n` }
      if (/apt list --upgradable/.test(cmd)) return fail.ctApt === ct ? { code: 100 } : { out: packageList(state.ctPackages) }
      return {}
    }
    if (/apt-get -s upgrade/.test(cmd)) return fail.nodeDryRun ? { code: 100 } : { out: state.nodeDryRun || '' }
    if (/^apt list --upgradable/.test(cmd)) {
      if (state.onNodeList) {
        const hook = state.onNodeList
        state.onNodeList = null
        await hook()
      }
      return fail.nodeApt ? { code: 100 } : { out: packageList(state.nodePackages) }
    }
    return {}
  }

  const server = new Server({ hostKeys: [hostKey()] }, client => {
    client.on('error', () => {})
    client.on('authentication', ctx => ctx.accept())
    client.on('ready', () => client.on('session', accept => accept().on('exec', async (acceptExec, reject, info) => {
      commands.push(info.command)
      const answer = await reply(info.command)
      if (!answer) return reject()
      const stream = acceptExec()
      if (answer.out) stream.write(answer.out)
      if (answer.err) stream.stderr.write(answer.err)
      stream.exit(answer.code || 0)
      stream.end()
    })))
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))

  return {
    port: server.address().port,
    commands,
    state,
    reset() { Object.assign(state, fresh(), { pm: undefined }); commands.length = 0 },
    close: () => new Promise(r => server.close(r)),
  }
}
