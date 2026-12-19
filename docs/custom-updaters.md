# Custom LXC updaters

Hive supports an optional, local adapter at `/etc/proxmox-hive/hive-update` in
each LXC. Install one only when you trust the adapter and everything it calls.
Hive runs it as root during checks and updates. It takes precedence over
Community Scripts and native application detection in that LXC. OS package
checks remain separate.

## Protocol

- `hive-update --check` must be read-only and finish within 30 seconds. Write
  one JSON object to stdout, with diagnostics on stderr. Return exit code zero
  for a valid response, including an explicit `unknown` result.
- `hive-update --apply ID` performs only the requested update. It should make
  backups, handle locking and rollback, and exit nonzero on failure. Hive
  rechecks the requested versions before invoking it and checks the reported
  installed version afterwards. An exit code alone is not proof of success.
- The file must be a regular executable owned by root. The file,
  `/etc` and `/etc/proxmox-hive` must be owned by root and not writable by
  group or others. Symlinks are rejected. Keep the adapter's dependencies
  protected as well.

Example response:

```json
{
  "schema": 1,
  "updates": [
    {
      "id": "amule",
      "name": "aMule",
      "currentVersion": "2.3.3",
      "newVersion": "2.3.4",
      "status": "pending"
    }
  ]
}
```

IDs contain lowercase letters, digits, dots, underscores or hyphens, and
must start with a letter or digit. IDs must be unique within the response.
For `current`, both versions must match. For `unknown`, include a short
`reason` if possible. Return an empty updates array when there is nothing to
report. Up to 32 entries and 64 KiB of JSON are supported.

## Optional release notes

An update entry may include a GitHub source for the viewer in PR #68

```json
{"releaseNotes":{"type":"github","repo":"blakeblackshear/frigate","tagPrefix":"v"}}
```

Alternatively use `{"type":"link","url":"https://example.org/changelog"}`
as the value of `releaseNotes` for an external HTTPS link. Hive validates
these fields and never fetches an arbitrary link. Invalid metadata is ignored.
The viewer requires the separate release notes feature.

## Examples

The Python examples in `examples/custom-updaters/` wrap existing local
updaters. Review and adapt them to the container before installing one as
`/etc/proxmox-hive/hive-update`. They are not installed automatically.

The aMule example expects the existing `/usr/local/bin/update-amule --check`
output format. The Frigate example expects a pinned NVIDIA image named
`frigate` and calls `/usr/bin/update` for apply. That existing script may
also upgrade and remove OS packages, and its behavior must be reviewed before
enabling the adapter. A GitHub release does not guarantee that the matching
container image is available. The example is not a replacement for a tested
rollback procedure.
