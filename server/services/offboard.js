// The script that undoes Hive's setup on the Proxmox host. It prints
// __offboard_ok__ only when the removal is confirmed.

const USERNAME = /^[a-z_][a-z0-9_-]{0,31}$/i

// The directories are parameters so a test can point them into a temp folder.
export function offboardScript(username, { sshDir = '/root/.ssh', sudoersDir = '/etc/sudoers.d', homeDir = '/home' } = {}) {
  const keys = `${sshDir}/pvehive ${sshDir}/pvehive.pub`

  if (username === 'root') {
    const authorized = `${sshDir}/authorized_keys`
    const copy = `${sshDir}/.authorized_keys.hive`
    // grep exits 1 when no line is left, which is the normal result when Hive's
    // key was the only one. Only exit 2 (an error) must stop the rewrite. The
    // copy goes back with cat, so authorized_keys keeps its owner and mode.
    return [
      `if [ -f ${sshDir}/pvehive.pub ] && [ -f ${authorized} ]; then PUBKEY=$(cat ${sshDir}/pvehive.pub); grep -vF "$PUBKEY" ${authorized} > ${copy} 2>/dev/null; [ $? -le 1 ] && cat ${copy} > ${authorized}; rm -f ${copy}; fi`,
      `rm -f ${keys} 2>/dev/null`,
      `rm -f ${sudoersDir}/root 2>/dev/null`,
      `echo __offboard_ok__`,
    ].join('; ')
  }

  if (!USERNAME.test(username)) throw new Error('The SSH user name has characters Hive will not put in a shell command.')
  // This runs as the user being removed. Once the user or the sudoers file is
  // gone, sudo refuses, so every step runs in one sudo call, and nothing kills
  // the user's processes: that would end this script too.
  const steps = [
    `rm -f ${keys}`,
    `rm -f ${sudoersDir}/${username}`,
    `deluser --remove-home ${username} || userdel -rf ${username}`,
    `rm -rf ${homeDir}/${username}`,
  ].join('; ')
  return `sudo sh -c '${steps}' 2>/dev/null; if id -u ${username} >/dev/null 2>&1; then echo "User ${username} is still there"; else echo __offboard_ok__; fi`
}
