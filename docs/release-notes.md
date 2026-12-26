# Release notes

Pending applications can include a `releaseNotes` descriptor. Community
Scripts with a recognized GitHub release repository supply it automatically.
Other detectors may supply it when they know the correct source.

GitHub example

```json
{"type":"github","repo":"blakeblackshear/frigate","tagPrefix":"v"}
```

The optional prefix is used to locate the target tag when the displayed
version omits it. Tags must use a supported, comparable version format.
A link-only source can use `{"type":"link","url":"https://example.org/changelog"}`.
Links are opened in a new tab. Hive never fetches arbitrary link URLs.

The GitHub viewer requests the target and up to three pages of releases,
shows up to ten matching releases and warns when results may be incomplete.
It uses plain text for release bodies.

## Breaking change warnings

Settings has a switch, "Warn about breaking changes", which is off by default.
When it is on, each check reads the GitHub release notes of every pending
application and looks for the words "breaking change", "backwards-incompatible"
or "incompatible change". Lines such as "Breaking changes: none" are ignored.

- The update card shows an orange "Breaking changes" marker, and the release
  notes dialog shows a notice on the releases that matched.
- Updating a flagged application asks for one extra confirmation. The warning
  never blocks an update.
- Notifications name the flagged applications.
- With the switch off, neither the card nor the dialog shows a warning.

The check is advisory and cannot establish that an update is safe. GitHub
allows 60 requests an hour without a token, and an application costs up to
four. Each version is looked up once and the result is kept for six hours. If
GitHub stops answering, the card says the changelog could not be checked.
Applications without a GitHub release source are not checked and show nothing.

## What's new dialog

After an update that adds or changes something, Hive shows the release notes
once in the browser. It opens when one of the first three numbers of the
version changed since the last version dismissed in that browser (A, B or C in
`vA.B.C.D`). A bug-fix bump of the fourth number stays silent.

- Someone who skipped several updates sees all of them in one dialog, newest
  first, back to the last version they dismissed. Bug-fix releases in between
  are left out.
- The last dismissed version is stored in the browser, so each browser sees the
  dialog once. A browser that has never opened Hive shows only the current
  release, and only when it is a feature release.
- Settings has a switch, "Show what's new", on by default.
- Dev builds and other versions that are not a plain `A.B.C.D` number never
  show it.

The notes come from the GitHub releases of Proxmox Hive and are fetched only
when the dialog is about to open. If GitHub does not answer, nothing is shown
and nothing is remembered, so the next page load tries again.

