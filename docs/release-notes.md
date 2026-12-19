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
It uses plain text for release bodies. Keyword warnings are informational and
cannot establish that an update is safe. GitHub API rate limits may apply.
