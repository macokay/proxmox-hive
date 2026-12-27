// The English text is the key, as in the interface. A language without an entry
// for a text gets the English one.
export const LANGUAGES = ['en', 'da', 'es']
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
const es = {
  'Possible breaking changes: {names}': 'Posibles cambios incompatibles: {names}',
  'Pending components: {components}': 'Componentes pendientes: {components}',
  '{name} ({kind} {vmid}): {components}': '{name} ({kind} {vmid}): {components}',
  'Proxmox node: {n}': 'Nodo de Proxmox: {n}',
  'and {n} more': 'y {n} más',
  '{site}: {n} update available': '{site}: hay {n} actualización disponible',
  '{site}: {n} updates available': '{site}: hay {n} actualizaciones disponibles',
  '{site}: check failed': '{site}: error al buscar actualizaciones',
  '{site}: update complete': '{site}: actualización completada',
  '{site}: update failed': '{site}: error al actualizar',
  '{site}: all up to date': '{site}: todo está actualizado',
  'Nothing to update.': 'No hay nada que actualizar.',
  '{n} package': '{n} paquete',
  '{n} packages': '{n} paquetes',
  '🔄 {n} update available': '🔄 {n} actualización disponible',
  '🔄 {n} updates available': '🔄 {n} actualizaciones disponibles',
  '**{site}** has updates ready.': '**{site}** tiene actualizaciones disponibles.',
  '✅ Update complete': '✅ Actualización completada',
  '❌ Update failed': '❌ Error al actualizar',
  '❌ Check failed': '❌ Error al buscar actualizaciones',
  '✅ All up to date': '✅ Todo está actualizado',
  '**{site}** — nothing to update.': '**{site}** — no hay nada que actualizar.',
  '🔄 *{site}*: {n} update available': '🔄 *{site}*: {n} actualización disponible',
  '🔄 *{site}*: {n} updates available': '🔄 *{site}*: {n} actualizaciones disponibles',
  'updated successfully': 'actualizado correctamente',
  'update failed': 'error al actualizar',
  '❌ *{site}*: check failed': '❌ *{site}*: error al buscar actualizaciones',
  '✅ *{site}*: All up to date': '✅ *{site}*: todo está actualizado',
  '**{site}**: {n} update available': '**{site}**: {n} actualización disponible',
  '**{site}**: {n} updates available': '**{site}**: {n} actualizaciones disponibles',
  'updated successfully ✅': 'actualizado correctamente ✅',
  'update failed ❌': 'error al actualizar ❌',
  '**{site}**: check failed ❌': '**{site}**: error al buscar actualizaciones ❌',
  '**{site}**: All up to date ✅': '**{site}**: todo está actualizado ✅',
  'Proxmox Hive connected': 'Proxmox Hive conectado',
  'Channel {name} is working.': 'El canal {name} funciona.',
  '✅ Proxmox Hive connected': '✅ Proxmox Hive conectado',
  'Channel **{name}** is working.': 'El canal **{name}** funciona.',
  '✅ Proxmox Hive — channel *{name}* is connected.': '✅ Proxmox Hive — el canal *{name}* está conectado.',
  '✅ Proxmox Hive — {name} is connected.': '✅ Proxmox Hive — {name} está conectado.',
}
const DICTIONARIES = { da, es }

export const dictionary = code => DICTIONARIES[code] || {}

const fill = (text, vars) => vars ? text.replace(/\{(\w+)\}/g, (match, name) => name in vars ? String(vars[name]) : match) : text

export function tr(language, text, vars) {
  return fill(DICTIONARIES[language]?.[text] ?? text, vars)
}

// Both the singular and the plural text are keys, with {n} for the number.
export const trn = (language, n, singular, plural, vars) => tr(language, n === 1 ? singular : plural, { n, ...vars })
