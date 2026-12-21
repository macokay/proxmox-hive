# VM platform adapters

Hive checks standard Linux VMs using its existing apt workflow. Appliances
can instead use read-only platform adapters in
`server/services/vmPlatforms/`. TrueNAS is the first adapter.

## TrueNAS

Enable QEMU Guest Agent on the VM and ensure it responds. In
**Settings → VM update platforms**, select TrueNAS for the VM and optionally
enter the full URL of its update page, for example
`https://nas.example/ui/system/update`. Save and run a check.

The adapter queries `midclt call system.version` and
`midclt call update.status` through the guest agent. The status reflects
TrueNAS's available update information and configured profile. A status
query may reflect cached middleware information; it does not force a refresh
or change the update profile. Updates must be installed from the TrueNAS UI.
Hive does not run apt or install packages on a detected or configured
TrueNAS VM. A failed middleware query is reported as an error.

Automatic detection asks each adapter's probe. The TrueNAS probe checks for
`midclt`; explicit selection is recommended if detection is ambiguous. A
configured URL is optional and is opened in the user's browser. Hive does
not fetch that URL or store TrueNAS credentials.

## Adding a platform

Add a JavaScript file next to `truenas.js` exporting a default object with:

- `id` and `label` for identification and the settings UI.
- `updatePath`, an optional suggested path for the settings URL.
- `probe(exec)`, an optional read-only identification function returning a boolean.
- `check(exec)`, a read-only function returning `status` (`pending` or
  `current`), `currentVersion` and `newVersion`.

The controller loads modules shipped in that directory at startup. The
`exec` function runs a fixed command through the VM's QEMU Guest Agent and
returns stdout, stderr, exitcode and exited. Never interpolate untrusted
configuration into commands. Throw on errors so Hive does not fall back to
apt for an identified platform. Adapters only report updates and optionally
link to the configured update page. They cannot install or reboot a VM.
