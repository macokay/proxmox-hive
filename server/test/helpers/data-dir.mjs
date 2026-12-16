// Preloaded into the server under test, which must never touch a real /data.
// Every synchronous fs call on a path under /data goes to HIVE_TEST_DATA.
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'

const dir = process.env.HIVE_TEST_DATA
if (!dir) throw new Error('HIVE_TEST_DATA is not set')

const map = p => typeof p === 'string' && (p === '/data' || p.startsWith('/data/')) ? dir + p.slice(5) : p
const twoPaths = new Set(['renameSync', 'copyFileSync', 'linkSync', 'cpSync'])

for (const name of Object.keys(fs).filter(n => n.endsWith('Sync'))) {
  const original = fs[name]
  if (typeof original !== 'function') continue
  fs[name] = Object.assign((first, ...rest) => {
    if (twoPaths.has(name)) rest[0] = map(rest[0])
    return original(map(first), ...rest)
  }, original)
}
syncBuiltinESMExports()
