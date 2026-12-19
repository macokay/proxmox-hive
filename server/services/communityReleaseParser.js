function shellArgs(text) {
  const args = []
  let token = ''
  let tokenStarted = false
  let quote = null
  const substitutions = []
  const outerQuotes = []
  const push = () => {
    if (tokenStarted) args.push(token)
    token = ''
    tokenStarted = false
  }

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    const next = text[i + 1]

    if (substitutions.length > 0) {
      const current = substitutions.at(-1)
      token += ch
      tokenStarted = true
      if (ch === '\\' && i + 1 < text.length) {
        token += text[++i]
      } else if (current.quote) {
        if (ch === current.quote) current.quote = null
        else if (current.quote === '"' && ch === '$' && next === '(') {
          token += text[++i]
          substitutions.push({ depth: 1, quote: null })
        }
      } else if (ch === '"' || ch === "'") {
        current.quote = ch
      } else if (ch === '$' && next === '(') {
        token += text[++i]
        substitutions.push({ depth: 1, quote: null })
      } else if (ch === '(') {
        current.depth++
      } else if (ch === ')') {
        current.depth--
        if (current.depth === 0) {
          substitutions.pop()
          if (substitutions.length === 0) quote = outerQuotes.pop() ?? null
        }
      }
      continue
    }

    if (ch === '\\' && quote !== "'" && i + 1 < text.length) {
      token += text[++i]
      tokenStarted = true
      continue
    }
    if (quote) {
      if (ch === quote) {
        quote = null
      } else if (quote === '"' && ch === '$' && next === '(') {
        token += ch + next
        tokenStarted = true
        i++
        outerQuotes.push(quote)
        substitutions.push({ depth: 1, quote: null })
      } else {
        token += ch
        tokenStarted = true
      }
      continue
    }
    if (/\s/.test(ch)) {
      push()
    } else if (ch === '"' || ch === "'") {
      quote = ch
      tokenStarted = true
    } else if (ch === '$' && next === '(') {
      token += ch + next
      tokenStarted = true
      i++
      outerQuotes.push(null)
      substitutions.push({ depth: 1, quote: null })
    } else {
      token += ch
      tokenStarted = true
    }
  }
  if (quote || substitutions.length > 0) return null
  push()
  return args
}

function extractStaticCalls(script, functionName) {
  const calls = []
  const re = new RegExp(`\\b${functionName}\\s+([^\\n]*(?:\\\\\\r?\\n[ \\t]*[^\\n]*)*)`, 'g')
  for (const match of script.matchAll(re)) {
    const line = match[1].replace(/\\\r?\n/g, ' ').replace(/\s+#.*$/, '').replace(/\s*;\s*(?:then)?\s*$/, '')
    calls.push(shellArgs(line) || [])
  }
  return calls
}

function resolveStaticArgument(arg, script) {
  if (arg == null) return { value: '' }
  if (arg.includes('$(') || arg.includes('`') || /\$(?!\{?[A-Za-z_][A-Za-z0-9_]*\}?)/.test(arg)) {
    return { error: 'Argument contains a shell substitution that cannot be evaluated statically.' }
  }
  const direct = arg.match(/^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/)
  if (!direct) return arg.includes('$')
    ? { error: 'Argument contains a dynamic shell expansion that cannot be evaluated statically.' }
    : { value: arg }
  const variable = direct[1]
  const escaped = variable.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const assignments = [...script.matchAll(new RegExp(`^\\s*(?:export\\s+)?${escaped}=(.*)$`, 'gm'))]
    .map(m => shellArgs(m[1].trim())?.[0])
  if (assignments.length === 1 && !assignments[0]?.includes('$')) return { value: assignments[0] }
  if (assignments.length > 1 && new Set(assignments).size === 1 && !assignments[0]?.includes('$')) return { value: assignments[0] }
  return { error: `Variable ${variable} is not a single static value in update_script.` }
}

function markerName(app) {
  if (!app || !/^[A-Za-z0-9._ -]+$/.test(app)) return null
  return app.toLowerCase().replace(/\s+/g, '')
}

export function communityReleaseTarget(script, slug = '') {
  const updateBody = script.match(/function\s+update_script\s*\(\)\s*\{([\s\S]*?)\n\}/)?.[1] || script
  const appAssignment = script.match(/^\s*(?:export\s+)?APP=(.*)$/m)?.[1]
  const scriptApp = appAssignment ? resolveStaticArgument(shellArgs(appAssignment.trim())?.[0], script).value : ''
  const appIdentities = new Set([markerName(scriptApp), markerName(slug)].filter(Boolean))
  const checks = extractStaticCalls(updateBody, 'check_for_gh_release')
  const deploys = extractStaticCalls(updateBody, 'fetch_and_deploy_gh_release')
  const pairs = []
  for (const check of checks) {
    const checkApp = resolveStaticArgument(check[0], script)
    const checkRepo = resolveStaticArgument(check[1], script)
    if (checkApp.error || checkRepo.error || !checkRepo.value?.includes('/')) continue
    const appKey = markerName(checkApp.value)
    if (!appKey) continue
    const candidates = deploys.filter(deploy => {
      const deployApp = resolveStaticArgument(deploy[0], script)
      const deployRepo = resolveStaticArgument(deploy[1], script)
      return !deployApp.error && !deployRepo.error && markerName(deployApp.value) === appKey && deployRepo.value === checkRepo.value
    })
    if (candidates.length !== 1) continue
    const deploy = candidates[0]
    const pin = resolveStaticArgument(check[2], script)
    const deployVersion = /^\$\{?CHECK_UPDATE_RELEASE\}?$/.test(deploy[3] || '')
      ? { value: 'latest' }
      : resolveStaticArgument(deploy[3], script)
    // Function signatures: check(app, repo, pin, reason, tag_prefix);
    // deploy(app, repo, mode, version, target, asset_pattern, tag_prefix).
    const checkPrefix = resolveStaticArgument(check[4], script)
    const deployPrefix = resolveStaticArgument(deploy[6], script)
    if ([pin, deployVersion, checkPrefix, deployPrefix].some(v => v.error)) {
      pairs.push({ app: checkApp.value, marker: appKey, score: appIdentities.has(appKey) ? 3 : 0, error: [pin, deployVersion, checkPrefix, deployPrefix].find(v => v.error).error })
      continue
    }
    const pinned = pin.value || (deployVersion.value && deployVersion.value !== 'latest' ? deployVersion.value : '')
    if (pin.value && deployVersion.value && deployVersion.value !== 'latest' && pin.value !== deployVersion.value) {
      pairs.push({ app: checkApp.value, marker: appKey, score: appIdentities.has(appKey) ? 3 : 0, error: 'The check and deploy calls pin different versions.' })
      continue
    }
    if (checkPrefix.value && deployPrefix.value && checkPrefix.value !== deployPrefix.value) {
      pairs.push({ app: checkApp.value, marker: appKey, score: appIdentities.has(appKey) ? 3 : 0, error: 'The check and deploy calls use different tag channels.' })
      continue
    }
    const repoParts = checkRepo.value.split('/').map(markerName)
    const score = appIdentities.has(appKey) ? 3 : [...appIdentities].some(identity =>
      repoParts.some(part => part && (part === identity || part.includes(identity) || identity.includes(part)))
    ) ? 2 : 0
    pairs.push({ app: checkApp.value, marker: appKey, repo: checkRepo.value, pinned, tagPrefix: checkPrefix.value || deployPrefix.value || '', score })
  }
  if (!pairs.length) return { error: 'No matching check_for_gh_release and fetch_and_deploy_gh_release calls were found in update_script.' }
  const topScore = Math.max(...pairs.map(pair => pair.score))
  const best = pairs.filter(pair => pair.score === topScore)
  if (best.length !== 1 || (topScore === 0 && pairs.length !== 1)) return { error: 'Application marker cannot be distinguished from other release calls in update_script.' }
  return best[0]
}
