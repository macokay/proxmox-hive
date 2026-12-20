// Preloaded into the server under test to stand in for GitHub. Community Scripts
// helper text and release lists come from the JSON file named by HIVE_TEST_GITHUB,
// read on every call so a test can change them while the server runs:
//   { "scripts": { "<name>": "<ct/<name>.sh text>" },
//     "releases": { "<owner>/<repo>": [ { "tag_name": "v1.0.0", "prerelease": false }, ... newest first ] } }
// Anything else goes to the real fetch.
import fs from 'node:fs'

const file = process.env.HIVE_TEST_GITHUB
if (!file) throw new Error('HIVE_TEST_GITHUB is not set')
const real = globalThis.fetch
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

globalThis.fetch = async (input, init) => {
  const url = String(input?.url ?? input)
  const data = JSON.parse(fs.readFileSync(file, 'utf8'))
  const script = url.match(/^https:\/\/raw\.githubusercontent\.com\/community-scripts\/[^/]+\/[^/]+\/ct\/([^/]+)\.sh$/)
  if (script) return data.scripts?.[script[1]] != null ? new Response(data.scripts[script[1]]) : new Response('Not Found', { status: 404 })
  const api = url.match(/^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)\/releases(?:\/(latest)|\/tags\/([^/?]+)|\?.*)?$/)
  if (api) {
    const releases = data.releases?.[api[1]]
    if (!releases) return json({ message: 'Not Found' }, 404)
    if (api[2]) {
      const latest = releases.find(r => !r.draft && !r.prerelease)
      return latest ? json(latest) : json({ message: 'Not Found' }, 404)
    }
    if (api[3]) {
      const tag = releases.find(r => r.tag_name === decodeURIComponent(api[3]))
      return tag ? json(tag) : json({ message: 'Not Found' }, 404)
    }
    return json(releases)
  }
  return real(input, init)
}
