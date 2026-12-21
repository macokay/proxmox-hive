# Custom LXC updaters

> **Experimental.** The protocol may change. Review each updater and its
> dependencies before installing it. Hive executes checks and updates as root.

Place one executable per application in
`/etc/proxmox-hive/` inside the LXC. The filename is the application
ID, for example `example-app`. Hive discovers files automatically. Installing
one explicitly enables it; removing it restores normal detection on the next
check. The old `/etc/proxmox-hive/hive-update` dispatcher is no longer used.
Migrate each application to its own file before removing the old dispatcher.
Keep backups and helper scripts outside this directory. Hive attempts to
discover every eligible filename in it as an updater.

A custom updater takes precedence over native and Community Scripts detection
for the matching application ID only. Other applications and OS packages remain
available independently. Use the same ID as the detected application (for
example the Community Scripts slug) to replace its updater.

## Protocol

Optional `currentDisplayVersion` and `newDisplayVersion` strings provide
human-readable labels. Hive keeps `currentVersion` and `newVersion` for
verification. Set `rebuild: true` to indicate a new build of the same version.
Without display labels, Hive shows the original version values. For example,
a Docker adapter can keep image digests in the version fields and put the
release numbers in the display fields. The labels do not change update checks.

- `example-app --check` must be read-only and finish within 25 seconds.
  Print one JSON object to stdout and diagnostics to stderr. Return exit code
  zero for a valid response, including an explicit `unknown` result.
- `example-app --apply` updates only that application. Handle backups, locking
  and rollback as appropriate, and exit nonzero on failure. Hive rechecks the
  requested versions before invoking it and verifies the installed version
  afterwards.
- The file must be a regular executable owned by root. The file, `/etc`,
  `/etc/proxmox-hive` must be root-owned
  and not writable by group or others. Symlinks are rejected. Protect any
  scripts and configuration called by the updater as well.

Example response

```json
{
  "schema": 1,
  "updates": [
    {
      "id": "example-app",
      "name": "Example App",
      "currentVersion": "1.0",
      "newVersion": "1.1",
      "status": "pending"
    }
  ]
}
```

Return exactly one entry whose ID matches the filename. IDs start with a
lowercase letter or digit and may contain lowercase letters, digits, dots,
underscores and hyphens, up to 63 characters. For `current`, both versions must
match. For `unknown`, include a short `reason` if possible. Each response is
limited to 64 KiB.

## Install an adapter

The example in `examples/custom-updaters/example-app` wraps an existing local
updater. Set `UPDATER` to its absolute path. Its `--check` must print JSON with
`currentVersion`, `newVersion` and `status` (`current` or `pending`). Running it
without arguments must perform the update. Adapt these two calls to your
application before installing the example. After copying the reviewed file to
`/root/example-app` inside the LXC, run as root

```bash
set -e
test -f /root/example-app
install -d -o root -g root -m 755 /etc/proxmox-hive
test ! -e /etc/proxmox-hive/example-app
test ! -L /etc/proxmox-hive/example-app
install -o root -g root -m 755 /root/example-app /etc/proxmox-hive/example-app
/etc/proxmox-hive/example-app --check
```

Then run **Check now** in Hive. Installing the adapter does not apply an update.

## Optional release notes

An update entry may include a GitHub source for the release notes viewer

```json
{"releaseNotes":{"type":"github","repo":"blakeblackshear/frigate","tagPrefix":"v"}}
```

Alternatively use `{"type":"link","url":"https://example.org/changelog"}`
as the value of `releaseNotes` for an external HTTPS link. Hive validates
these fields and never fetches an arbitrary link. Invalid metadata is ignored.
The viewer requires the separate release notes feature.
