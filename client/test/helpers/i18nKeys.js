import fs from 'node:fs'
import path from 'node:path'

// Finds the texts the interface passes to t(), tx(), tn(), txn() and msg().
// Only plain string literals count: a text built at run time cannot be checked.
function readString(src, i) {
  const quote = src[i]
  if (quote !== "'" && quote !== '"') return null
  let value = ''
  for (let j = i + 1; j < src.length; j++) {
    const c = src[j]
    if (c === '\\') {
      const next = src[++j]
      value += next === 'n' ? '\n' : next === 't' ? '\t' : next
    } else if (c === quote) return [value, j + 1]
    else value += c
  }
  return null
}

const skipSpace = (src, i) => { while (/\s/.test(src[i])) i++; return i }

// Moves past one argument, up to the comma that ends it
function skipArgument(src, i) {
  let depth = 0
  for (; i < src.length; i++) {
    const c = src[i]
    if (c === "'" || c === '"' || c === '`') {
      const end = c === '`' ? src.indexOf('`', i + 1) : readString(src, i)?.[1] - 1
      if (!(end >= i)) return -1
      i = end
    } else if ('([{'.includes(c)) depth++
    else if (')]}'.includes(c)) { if (depth === 0) return i; depth-- }
    else if (c === ',' && depth === 0) return i
  }
  return -1
}

export function keysInSource(src) {
  const keys = []
  for (const match of src.matchAll(/(?<![\w.$])(t|tx|msg|tn|txn)\(/g)) {
    let i = skipSpace(src, match.index + match[0].length)
    if (match[1] === 'tn' || match[1] === 'txn') {
      i = skipArgument(src, i)
      if (i < 0 || src[i] !== ',') continue
      i = skipSpace(src, i + 1)
      const singular = readString(src, i)
      if (!singular) continue
      keys.push(singular[0])
      i = skipSpace(src, singular[1])
      if (src[i] !== ',') continue
      const plural = readString(src, skipSpace(src, i + 1))
      if (plural) keys.push(plural[0])
    } else {
      const text = readString(src, i)
      if (text) keys.push(text[0])
    }
  }
  return keys
}

export function keysInDirectory(dir) {
  const found = new Set()
  const walk = d => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name)
      if (entry.isDirectory()) { if (entry.name !== 'i18n') walk(full) }
      else if (/\.jsx?$/.test(entry.name)) keysInSource(fs.readFileSync(full, 'utf8')).forEach(k => found.add(k))
    }
  }
  walk(dir)
  return found
}
