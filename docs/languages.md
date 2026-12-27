# Languages

Choose the language in **Settings → Language**. English is the default; Danish and Spanish (Spain, `es-ES`) are also supported.

The language is stored on the server, so every browser shows the same one. It applies to:

- all text in the interface and the `lang` attribute of the page
- dates and times in the history, using the selected language's locale
- the notifications Hive sends to Discord, Slack, Teams, Gotify and ntfy, and the channel test

It does not translate data and messages that come from somewhere else: the JSON a generic webhook receives, error messages from Proxmox, SSH or GitHub, release notes, and the output of updates.

## How it works

The English text is the key. A text without a translation shows in English, so a missing translation never leaves a gap.

- Interface: `client/src/i18n/da.js` and `client/src/i18n/es.js` map English texts to Danish and Spanish. In the code, a text is written `t('Check now')`. A text with a number uses `tn(n, '{n} update', '{n} updates')`, and a text that holds an element uses `tx('Run {code} first', { code: <code>sudo</code> })`. A text in a constant is marked with `msg('...')` and shown with `t(...)`.
- Notifications: `server/services/i18n.js` has equivalent dictionaries for the texts the server sends.

`{name}` marks a value that the code fills in. A translation keeps the same placeholders as the English text.

Do not give a variable or a callback parameter the name `t` in a component that calls `t()`. It hides the function.

## Add a language

1. Add the language to `LANGUAGES` in `client/src/i18n/index.js` and in `server/services/i18n.js`, and add a file next to `da.js` with every text.
2. Register the file in `DICTIONARIES` in both places, and set the date format in `locale()`.
3. Run `npm test` in `client`. The test lists every text that has no translation and every translation that no longer has a text, and checks that the placeholders match.

When you add or change an English text in the interface, add it to each supported client dictionary. The test fails until you do.
