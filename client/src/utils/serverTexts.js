import { t, msg } from '../i18n/index.js'

// Fixed texts the server sends as data. They are listed here so they get
// translated; a text that is not listed is shown as it arrives.
export const SERVER_TEXTS = [
  msg('Proxmox Node'),
  msg('This is a base OS container. Its updates are in the package list.'),
  msg('The helper directs application updates through the user interface.'),
  msg('This package is managed by APT. Available upgrades appear in the package list.'),
  msg('This application is managed by APT. Available upgrades appear in the package list.'),
  msg('Hive cannot check updates for this script. Run update in the container to update the application.'),
  msg('This container was made with the old tteck script, which leaves no version Hive can read. Recreate it with the current Community Scripts to get update checks.'),
]

// Only listed texts are looked up, so a container that happens to be named
// like a text in the dictionary keeps its name.
export const serverText = text => SERVER_TEXTS.includes(text) ? t(text) : text
