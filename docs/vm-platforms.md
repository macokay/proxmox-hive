# VM platform adapters

Hive is designed for Linux and Proxmox. Appliance VMs receive read-only
version notices and an optional link to their own update interface. Hive
never installs appliance updates or reboots these VMs.

Standard Linux is the default and uses the existing apt workflow. During
initial setup, the optional one-time scan selects and monitors supported
appliances found in running VMs. In Settings, **Detect all platforms** scans running VMs in one action. It
selects detected appliances for monitoring and suggests an editable update URL
using the guest Ethernet address when available. Existing URLs for the same
platform are preserved. Save settings to keep the results. Normal checks and
updates do not run platform detection. If detection fails, the existing
selection remains unchanged.

Enable the QEMU Guest Agent and ensure it responds. Configure the platform
under **Settings → Monitored VMs** and optionally enter the full URL of its
update page. Hive does not need separate appliance credentials.

## TrueNAS

The adapter queries midclt call system.version and midclt call update.status.
The latter may use cached middleware information. Install updates in the
TrueNAS interface.

## Home Assistant OS (experimental)

The adapter queries the local ha CLI for Core, OS and installed apps.
Individual pending components are reported. This has been tested on one
Home Assistant OS installation; CLI output may differ across versions.
Install updates in the Home Assistant interface.

## Adding a platform

Add an adapter in server/services/vmPlatforms/ and register it explicitly
in index.js. An adapter exports id, label, an optional updatePath,
a read-only probe(exec) returning a boolean, and a read-only check(exec)
returning status, currentVersion and newVersion. The exec function
runs fixed commands through the QEMU Guest Agent. Throw on query errors.
Never interpolate guest or user input into commands. Optional release-note
URLs are restricted to HTTP and HTTPS without embedded credentials.
