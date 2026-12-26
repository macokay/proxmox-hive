// The English text is the key, as in the interface. A language without an entry
// for a text gets the English one.
export const LANGUAGES = ['en', 'da']
export const isLanguage = code => LANGUAGES.includes(code)

const da = {
  'Possible breaking changes: {names}': 'Mulige ændringer, der kan give problemer: {names}',
  'Pending components: {components}': 'Afventende komponenter: {components}',
  '{name} ({kind} {vmid}): {components}': '{name} ({kind} {vmid}): {components}',
  'Proxmox node: {n}': 'Proxmox-node: {n}',
  'and {n} more': 'og {n} flere',
  '{site}: {n} update available': '{site}: {n} opdatering tilgængelig',
  '{site}: {n} updates available': '{site}: {n} opdateringer tilgængelige',
  '{site}: check failed': '{site}: tjekket mislykkedes',
  '{site}: update complete': '{site}: opdateringen er færdig',
  '{site}: update failed': '{site}: opdateringen mislykkedes',
  '{site}: all up to date': '{site}: alt er opdateret',
  'Nothing to update.': 'Der er intet at opdatere.',
  '{n} package': '{n} pakke',
  '{n} packages': '{n} pakker',
  '🔄 {n} update available': '🔄 {n} opdatering tilgængelig',
  '🔄 {n} updates available': '🔄 {n} opdateringer tilgængelige',
  '**{site}** has updates ready.': '**{site}** har opdateringer klar.',
  '✅ Update complete': '✅ Opdateringen er færdig',
  '❌ Update failed': '❌ Opdateringen mislykkedes',
  '❌ Check failed': '❌ Tjekket mislykkedes',
  '✅ All up to date': '✅ Alt er opdateret',
  '**{site}** — nothing to update.': '**{site}** — intet at opdatere.',
  '🔄 *{site}*: {n} update available': '🔄 *{site}*: {n} opdatering tilgængelig',
  '🔄 *{site}*: {n} updates available': '🔄 *{site}*: {n} opdateringer tilgængelige',
  'updated successfully': 'opdateret',
  'update failed': 'opdateringen mislykkedes',
  '❌ *{site}*: check failed': '❌ *{site}*: tjekket mislykkedes',
  '✅ *{site}*: All up to date': '✅ *{site}*: Alt er opdateret',
  '**{site}**: {n} update available': '**{site}**: {n} opdatering tilgængelig',
  '**{site}**: {n} updates available': '**{site}**: {n} opdateringer tilgængelige',
  'updated successfully ✅': 'opdateret ✅',
  'update failed ❌': 'opdateringen mislykkedes ❌',
  '**{site}**: check failed ❌': '**{site}**: tjekket mislykkedes ❌',
  '**{site}**: All up to date ✅': '**{site}**: Alt er opdateret ✅',
  'Proxmox Hive connected': 'Proxmox Hive er forbundet',
  'Channel {name} is working.': 'Kanalen {name} virker.',
  '✅ Proxmox Hive connected': '✅ Proxmox Hive er forbundet',
  'Channel **{name}** is working.': 'Kanalen **{name}** virker.',
  '✅ Proxmox Hive — channel *{name}* is connected.': '✅ Proxmox Hive — kanalen *{name}* er forbundet.',
  '✅ Proxmox Hive — {name} is connected.': '✅ Proxmox Hive — {name} er forbundet.',
}
const DICTIONARIES = { da }

export const dictionary = code => DICTIONARIES[code] || {}

const fill = (text, vars) => vars ? text.replace(/\{(\w+)\}/g, (match, name) => name in vars ? String(vars[name]) : match) : text

export function tr(language, text, vars) {
  return fill(DICTIONARIES[language]?.[text] ?? text, vars)
}

// Both the singular and the plural text are keys, with {n} for the number.
export const trn = (language, n, singular, plural, vars) => tr(language, n === 1 ? singular : plural, { n, ...vars })
