import { createElement, cloneElement, Fragment, isValidElement, useSyncExternalStore } from 'react'
import da from './da.js'
import es from './es.js'

// The English text is the key. A language without an entry for a text shows
// the English one, so a missing translation never leaves a gap.
export const LANGUAGES = [
  { code: 'en', name: 'English' },
  { code: 'da', name: 'Dansk' },
  { code: 'es', name: 'Español (España)' },
]
const DICTIONARIES = { da, es }
const STORAGE_KEY = 'hive.language'

const isLanguage = code => LANGUAGES.some(l => l.code === code)

function stored() {
  try { return localStorage.getItem(STORAGE_KEY) } catch { return null }
}

let language = isLanguage(stored()) ? stored() : 'en'
const listeners = new Set()

function apply() {
  if (typeof document !== 'undefined') document.documentElement.lang = language
}
apply()

export const getLanguage = () => language

// The server keeps the setting, the browser keeps a copy so the first paint
// already has the right language.
export function setLanguage(code) {
  if (!isLanguage(code) || code === language) return
  language = code
  try { localStorage.setItem(STORAGE_KEY, code) } catch { /* private mode */ }
  apply()
  listeners.forEach(listener => listener())
}

export function useLanguage() {
  return useSyncExternalStore(
    listener => { listeners.add(listener); return () => listeners.delete(listener) },
    getLanguage,
  )
}

function fill(text, vars) {
  return vars ? text.replace(/\{(\w+)\}/g, (match, name) => name in vars ? String(vars[name]) : match) : text
}

export function t(text, vars) {
  return fill(DICTIONARIES[language]?.[text] ?? text, vars)
}

// Marks a text that lives in a constant, so the check for missing translations sees it. Show it with t().
export const msg = text => text

// Like t(), for a text that holds elements: {b} is replaced by the element passed as b.
export function tx(text, parts = {}) {
  const pieces = (DICTIONARIES[language]?.[text] ?? text).split(/(\{\w+\})/)
  return createElement(Fragment, null, ...pieces.map((piece, i) => {
    const name = piece.match(/^\{(\w+)\}$/)?.[1]
    if (name && name in parts) {
      const value = parts[name]
      return isValidElement(value) ? cloneElement(value, { key: i }) : createElement(Fragment, { key: i }, value)
    }
    return createElement(Fragment, { key: i }, piece)
  }))
}

// Like tn(), for a text that holds elements.
export const txn = (n, singular, plural, parts) => tx(n === 1 ? singular : plural, { n, ...parts })

// Both the singular and the plural text are keys of their own, with {n} for the number.
export const tn = (n, singular, plural, vars) => t(n === 1 ? singular : plural, { n, ...vars })

// Dates and times follow the browser until a language other than English is chosen.
export const locale = () => language === 'da' ? 'da-DK' : language === 'es' ? 'es-ES' : undefined
