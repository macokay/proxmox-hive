import { lookup } from 'node:dns/promises'
import https from 'node:https'
import { isIP } from 'node:net'

const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Recognize a narrow, declarative catalog lookup used by Community Scripts.
// Never evaluate shell syntax or turn a shell-provided regex into executable code.
export function communityCatalogTarget(script) {
  const body = script.match(/function\s+update_script\s*\(\)\s*\{([\s\S]*?)\n\}/)?.[1]
  if (!body) return null
  const matches = [...body.matchAll(/([A-Za-z_][A-Za-z0-9_]*)=\$\(curl\s+-fsSL\s+(https:\/\/[^\s"'|;)]+)\s*\|\s*grep\s+-oE\s+"([^"\n]+)"\s*\|\s*head\s+-1\s*\)/g)]
  if (matches.length !== 1) return null
  const [, assetVar, url, pattern] = matches[0]
  const assetUrl = body.match(new RegExp(`^\\s*([A-Za-z_][A-Za-z0-9_]*)="(https:\\/\\/[^"\\n]+)\\/\\$\\{${assetVar}\\}"\\s*$`, 'm'))
  if (!assetUrl || assetUrl[2].replace(/\/+$/, '') !== url.replace(/\/+$/, '') ||
      !body.includes('fetch_and_deploy_from_url "${' + assetUrl[1] + '}"')) return null
  const version = body.match(new RegExp(`^\\s*([A-Za-z_][A-Za-z0-9_]*)=\\$\\(basename\\s+"\\$\\{${assetVar}\\}"\\s*\\|\\s*grep\\s+-oE\\s+'\\[0-9\\]\\+\\(\\\\\\.\\[0-9\\]\\+\\)\\+'\\s*\\)`, 'm'))
  if (!version) return null
  const markerRead = body.match(/\b[A-Za-z_][A-Za-z0-9_]*=\$\(cat\s+~\/\.([a-z0-9][a-z0-9._-]{0,62})(?:\s|\))/)
  // The marker ends up in a command inside the container: allow only plain file name characters.
  const marker = markerRead?.[1]
  if (!marker || !/^[a-z0-9][a-z0-9._-]{0,62}$/.test(marker)) return null
  if (!new RegExp(`echo\\s+"\\$\\{${version[1]}\\}"\\s*>~\\/\\.${escapeRegex(marker)}(?:\\s|$)`, 'm').test(body)) return null
  // Only accept literal path characters, escaped dots, one version slot and
  // the standard architecture helper. All other regex or shell syntax is rejected.
  let expression = '', slots = 0, arch = false
  for (let i = 0; i < pattern.length;) {
    if (pattern.startsWith('[0-9.]+', i)) {
      expression += '([0-9]+(?:\\.[0-9]+)+)'
      slots++; i += 7
    } else if (pattern.startsWith('$(arch_resolve)', i)) {
      if (arch) return null
      expression += '(__ARCH__)'; arch = true; i += 15
    } else if (pattern[i] === '\\') {
      while (pattern[i] === '\\') i++
      if (pattern[i] !== '.') return null
      expression += '\\.'; i++
    } else if (/[A-Za-z0-9/_-]/.test(pattern[i])) {
      expression += escapeRegex(pattern[i++])
    } else return null
  }
  if (slots !== 1) return null
  let parsed
  try { parsed = new URL(url) } catch { return null }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port || parsed.search || parsed.hash) return null
  return { url: parsed.href, marker, expression, needsArch: arch }
}

export function catalogVersion(html, target, architecture = '') {
  if (target.needsArch && !['amd64', 'arm64'].includes(architecture)) return { error: 'Unsupported catalog architecture.' }
  const expression = target.expression.replace('__ARCH__', architecture)
  const match = new RegExp(expression).exec(html)
  return match ? { version: match[1] } : { error: 'No matching asset was found in the release catalog.' }
}

// Only public IPv4 addresses are allowed. Pin the validated address in the
// HTTPS connection, reject redirects, and keep the original TLS hostname.
export function publicIPv4(address) {
  if (isIP(address) !== 4) return false
  const [a, b, c] = address.split('.').map(Number)
  return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113))
}

export async function fetchCommunityCatalog(value) {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || url.port || isIP(url.hostname)) throw new Error('Unsupported catalog URL.')
  const addresses = await lookup(url.hostname, { family: 4, all: true })
  if (!addresses.length || addresses.some(item => !publicIPv4(item.address))) throw new Error('Catalog host is not public.')
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      family: 4,
      lookup: (_host, _options, callback) => callback(null, addresses[0].address, 4),
      headers: { 'User-Agent': 'Proxmox-Hive', Accept: 'text/html' },
      signal: AbortSignal.timeout(15000)
    }, res => {
      if (res.statusCode !== 200) { res.resume(); reject(new Error(`Catalog returned HTTP ${res.statusCode}.`)); return }
      let size = 0
      const chunks = []
      res.on('data', chunk => {
        size += chunk.length
        if (size > 1024 * 1024) { res.destroy(new Error('Catalog exceeds size limit.')); return }
        chunks.push(chunk)
      })
      res.on('error', reject)
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    })
    req.on('error', reject)
  })
}
