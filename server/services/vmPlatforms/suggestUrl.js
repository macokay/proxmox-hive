import { isIP } from 'node:net'

// Only suggest addresses on guest Ethernet interfaces. Never use guest text as a command.
export function suggestUpdateUrl(interfaces, platform) {
  if (!Array.isArray(interfaces) || !platform?.updatePath) return ''
  const ethernet = interfaces.filter(i => typeof i?.name === 'string' && /^(eth|ens|eno|enp|enx)/i.test(i.name))
  for (const iface of ethernet) {
    for (const address of iface['ip-addresses'] || []) {
      const ip = address['ip-address']
      if (typeof ip !== 'string' || isIP(ip) !== 4 || /^(0|127|169\.254)\./.test(ip)) continue
      const port = platform.updatePort && platform.updatePort !== 80 ? `:${platform.updatePort}` : ''
      return `http://${ip}${port}${platform.updatePath}`
    }
  }
  return ''
}
