// Stands in for Discord, Slack, Gotify, ntfy and friends.
import http from 'node:http'
import { sleep } from './hive.js'

export async function receiver() {
  const requests = []
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', d => { body += d })
    req.on('end', () => {
      requests.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(body) })
      res.end('ok')
    })
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))

  return {
    base: `http://127.0.0.1:${server.address().port}`,
    port: server.address().port,
    requests,
    clear() { requests.length = 0 },
    // Notifications are sent after the check is announced: wait until none arrive
    async settle(quiet = 500) {
      let seen = -1
      while (seen !== requests.length) {
        seen = requests.length
        await sleep(quiet)
      }
    },
    body: url => requests.find(r => r.url === url)?.body,
    types: url => requests.filter(r => r.url === url).map(r => r.body.type),
    close: () => new Promise(r => { server.closeAllConnections(); server.close(r) }),
  }
}
