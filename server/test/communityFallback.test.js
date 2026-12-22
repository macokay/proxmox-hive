import test from 'node:test'
import assert from 'node:assert/strict'
import { helperManagementMode, communityFallback } from '../services/communityFallback.js'

test('recognizes explicit update mechanisms', () => {
  assert.equal(helperManagementMode('apt upgrade -y'), 'apt')
  assert.equal(helperManagementMode('apt-get -y upgrade'), 'apt')
  assert.equal(helperManagementMode('can only be updated via the user interface'), 'manual')
  assert.equal(helperManagementMode('echo hello'), null)
})
test('reads the installed package without executing helper', async () => {
  const commands = []
  const result = await communityFallback('apt upgrade -y', 'wireguard', async command => {
    commands.push(command)
    return command.includes('-- wireguard-tools ') ? { code: 0, stdout: 'installed 1.0.20210914-1+b1' } : { code: 1 }
  })
  assert.equal(result.status, 'managed')
  assert.equal(result.currentVersion, '1.0.20210914-1+b1')
  assert.equal(commands.length, 2)
  assert.ok(commands.every(c => c.startsWith('dpkg-query ')))
})
test('manual probe is read only and never offers an update', async () => {
  const result = await communityFallback('can only be updated via the user interface', 'adguard', async () => ({ code: 0, stdout: 'AdGuard Home, version v0.107.78' }))
  assert.equal(result.currentVersion, '0.107.78')
  assert.equal(result.status, 'manual')
})
test('rejects unsafe slugs and missing packages', async () => {
  assert.equal(await communityFallback('apt upgrade', 'x;id', () => { throw Error() }), null)
  assert.equal(await communityFallback('apt upgrade', 'example', async () => ({ code: 1 })), null)
})
test('a base OS container is managed by its package list, without probing anything', async () => {
  const result = await communityFallback('apt -y upgrade', 'debian', () => { throw Error('must not probe') })
  assert.equal(result.status, 'managed')
  assert.equal(await communityFallback('apt -y upgrade', 'crafty-controller', async () => ({ code: 1 })), null)
})

// Trimmed from community-scripts ct/urbackupserver.sh: the package is called
// urbackup-server, the slug is urbackupserver.
const urbackup = `APP="UrBackup Server"
function update_script() {
  header_info
  msg_info "Updating \${APP} LXC"
  apt_update_safe
  $STD apt upgrade -y
  msg_ok "Updated successfully!"
  exit
}`

// Trimmed from ct/omada.sh: scrapes a download page, no GitHub release.
const omada = `APP="Omada"
function update_script() {
  header_info
  JAVA_VERSION="21" setup_java
  OMADA_URL=$(curl -fsSL "https://support.omadanetworks.com/en/download/software/omada-controller/" | grep -o 'linux_x64[^"]*\\.deb')
  CURRENT_VERSION=$(cat $HOME/.omada 2>/dev/null || echo "0")
  if dpkg --compare-versions "\${VERSION}" gt "\${CURRENT_VERSION}"; then
    $STD apt-get install -y ./\${OMADA_PKG}
  fi
  exit
}`

test('an apt-only update_script is managed even when the package has another name', async () => {
  const result = await communityFallback(urbackup, 'urbackupserver', async () => ({ code: 1 }))
  assert.equal(result.status, 'managed')
})

test('a script that mixes apt with other install steps is not claimed as apt-managed', async () => {
  const mixed = urbackup.replace('$STD apt upgrade -y', '$STD apt upgrade -y\n  git clone https://example.com/x.git /opt/x')
  const result = await communityFallback(mixed, 'urbackupserver', async () => ({ code: 1 }))
  assert.equal(result.status, 'manual')
})

test('a script without any GitHub release says Hive cannot check it, not that the check failed', async () => {
  const result = await communityFallback(omada, 'omada', () => { throw Error('must not probe') })
  assert.equal(result.status, 'manual')
  assert.match(result.reason, /cannot check/)
})

test('a script with release calls Hive could not resolve stays unresolved', async () => {
  const stalwart = 'function update_script() {\n  check_for_gh_release "stalwart" "$REPO"\n}'
  assert.equal(await communityFallback(stalwart, 'stalwart', async () => ({ code: 1 })), null)
})
