# Custom LXC updaters

> **Experimental.** The custom updater protocol can change in any release,
> including in ways that need changes to your adapter. Do not depend on it
> staying as it is. A redesign is planned.

Hive supports an optional, local adapter at `/etc/proxmox-hive/hive-update` in
each LXC. Install one only when you trust the adapter and everything it calls.
Hive runs it as root during checks and updates. It takes precedence over
Community Scripts and native application detection in that LXC. OS package
checks remain separate.

## Enable an adapter

1. Review the adapter and the updater it calls. Hive executes the adapter as
   root, including during scheduled checks. Keep its dependencies root-owned
   and protected from modification by other users.
2. Place the reviewed adapter inside the target LXC at
   `/etc/proxmox-hive/hive-update`. Create the parent directory as root.
3. Run `--check` inside the LXC to verify the JSON response. Then run **Check
   now** in Hive. Installing the adapter does not apply an update.

For example, after copying a reviewed adapter to
`/root/reviewed-hive-update`, run this block as root **inside the LXC**:

```bash
clear
set -e
test -f /root/reviewed-hive-update
test ! -e /etc/proxmox-hive/hive-update
test ! -L /etc/proxmox-hive/hive-update
install -d -o root -g root -m 755 /etc/proxmox-hive
install -o root -g root -m 755 /root/reviewed-hive-update /etc/proxmox-hive/hive-update
/etc/proxmox-hive/hive-update --check
```

The example refuses to replace an existing adapter. Use a separate reviewed
adapter per LXC; one adapter can report multiple update IDs. Removing the
adapter restores normal application detection on the next check. Hive's
package updates remain available separately. A custom updater can still
change OS packages if its own implementation does so, so review its commands.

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
