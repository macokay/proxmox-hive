# Changelog

All notable changes to Proxmox Hive are documented here.

## [1.1.2.0] - 2026-12-27

### Added
- The installed version is shown in the About dialog. Requested by @hectorzin (#104).

### Changed
- In Settings, the list of hosts stays at the top while you scroll, so you can see which host you are configuring. Requested by @hectorzin (#105).

### Fixed
- Spanish writes "paquete" and "paquetes" in the update dialog instead of "paq.". Thanks to @hectorzin (#109).

## [1.1.1.0] - 2026-12-27

### Added
- Spanish (Spain) as a language in Settings. It covers the interface, dates and times, and the notifications Hive sends. Thanks to @hectorzin (#106).

### Fixed
- Texts that stayed in English in other languages: container and VM status in Settings and setup, Proxmox Node in the update dialog, history and terminal, the Generic Webhook channel type, and the notes about applications Hive does not update itself. Danish now says "1 pakke" for a single package in the update dialog.

## [1.1.0.0] - 2026-12-26

### Added
- Version notices for TrueNAS and Home Assistant OS VMs. Choose the platform per VM in Settings → Monitored VMs, or click **Detect all platforms** (also offered once during setup), and Hive shows the installed and the new version with a link to the platform's own update page. Hive never installs these updates. A VM with no platform chosen is checked with apt as before, and detection never runs during a normal check. Home Assistant covers Core and OS and is experimental. See [docs/vm-platforms.md](docs/vm-platforms.md). Thanks to @hectorzin (#79, #80, #87).

## [1.0.43.0] - 2026-12-26

### Added
- A language setting in Settings, with English as the default and Danish as the first additional language. It covers all interface text, the language of the page, dates and times in the history, and the notifications Hive sends to Discord, Slack, Teams, Gotify, ntfy and the channel test. Texts without a translation show in English. Webhook data and error messages that come from Proxmox or from the host stay as they are. See [docs/languages.md](docs/languages.md) (#85).

## [1.0.42.0] - 2026-12-26

### Added
- Custom updaters take one executable per application, in `/etc/proxmox-hive/updaters/` inside the LXC and named after the application. An updater replaces detection for its own application only. The old single file `/etc/proxmox-hive/hive-update` still works but is deprecated, and a later release will remove it, which will be a breaking change. Thanks to @hectorzin (#75).
- Standard update selection, which leaves out packages that require a full-upgrade. Hive finds and shows kept-back packages on Proxmox nodes and LXC containers, and asks for a confirmation before it applies them. Global Standard and All buttons show the number of packages, and a warning shows when full-upgrades are included. Thanks to @hectorzin (#81).
- Optional warning for possible breaking changes, read from the GitHub release notes. When it is on in Settings, the update card shows a marker, the release notes dialog shows a notice, notifications name the application, and updating a flagged application asks for one confirmation. It is off by default because GitHub limits requests without a token. Thanks to @hectorzin (#77).
- A "What's new" dialog opens once per browser after an update that adds or changes something (a change in A, B or C of `vA.B.C.D`), with the release notes of every version skipped, newest first. Bug-fix releases stay silent. A switch in Settings turns it off (#93).

### Fixed
- Removing a host from Hive (offboarding) now cleans up. For a non-root user, the script killed its own shell and did nothing, and after the user was deleted `sudo` refused the remaining steps, so the sudoers file and Hive's key pair stayed behind. For root, Hive's key stayed in `authorized_keys` when it was the only key. Both cases still reported success. The result is now only reported as done when the user is gone, and user names with unsafe characters are refused.

### Security
- Update axios to 1.23.0 (GHSA-6746-99mh-37fc) (#95).

## [1.0.41.1] - 2026-12-22

### Fixed
- Alpine, Fedora and Rocky containers were treated as Debian, so the check failed with "Could not list updates (exit 127)" and updates could not be applied. Hive now picks the right package manager (#91).
- Paperless-ngx no longer shows "Version unknown". Hive reads the release when a helper script deploys the same app more than once (a fixed version and latest) and when the repository name differs only in capital letters (#88).
- UrBackup Server is shown as managed by APT instead of "unknown" (#88).
- A helper script that does not use GitHub releases, such as Omada, shows that Hive cannot check it, instead of a failed check (#88).

## [1.0.41.0] - 2026-12-21

### Added
- The console of a new container created by `install.sh` shows the OS, hostname, IP address and the web address with port.

### Fixed
- The page declares its language as English. It said Danish, so browsers offered to translate the English interface. Thanks to @hectorzin for reporting it (#78).
- `install.sh` picks a storage that exists. It always chose `local-lvm`, so creating the container failed on hosts without it.

### Changed
- The custom updater documentation now says the protocol is experimental and can change in any release.

## [1.0.40.2] - 2026-12-20

### Fixed
- The summary at the top no longer says "Everything is up to date" when an app could not be checked. It reads "No updates found" with a line saying how many apps could not be checked. The same line shows under a count of updates, and the summary for all sites follows the same rule.

## [1.0.40.1] - 2026-12-20

### Fixed
- A container with nothing to update no longer shows the "managed by APT" row, so its card reads "Up to date" like the others. The row still shows next to a pending update or an unknown version, and "Manual" rows stay because Hive cannot check those apps.

## [1.0.40.0] - 2026-12-20

### Added
- Detect official Community Scripts helpers through the PATH-winning `update` command, statically reading its source and matching the application's `check_for_gh_release` and `fetch_and_deploy_gh_release` calls. Use each call's marker name, repo, pin, and channel; compare supported prefixed, four-part, and SemVer prerelease tags. Show current, pending, or unknown with a reason; unknown checks do not count as updates. A PATH-preferred custom updater is never attributed to a hidden Community Scripts helper. Manual updates retain per-app selection and invoke the resolved official helper.
- Keep the native *arr, Plex, and Jellyfin detectors authoritative where they apply. Detection reads local and official source text only; it never runs the updater or a downloaded script.
- Compare compound Community Scripts release labels component by component while retaining the original full tag for GitHub lookup and display. Mixed-direction or structurally ambiguous component changes remain unknown with a diagnostic reason.
- Tokenize Community Scripts helper calls without evaluating shell syntax, preserving nested quotes and command substitutions as single arguments. Read channel selectors only from the documented `check_for_gh_release` and `fetch_and_deploy_gh_release` argument positions.
- Detect Community Scripts updates from supported HTTPS release catalogs with static asset patterns and version markers, including architecture-specific downloads. Reject unsupported patterns and non-public catalog hosts.
- Show release notes for supported application updates, including intermediate GitHub releases and advisory migration keywords.
- Add an opt-in, versioned protocol for custom LXC update adapters, with separate read-only checks and explicit apply commands.
- Show helpers that update through APT or through the application's own interface as managed or manual, instead of unknown.
- A base OS container (Debian, Ubuntu, Alpine and the like) is shown as managed by its package list, not as an unknown version.
- Containers made with the old tteck scripts show "Version unknown" with the reason, instead of looking up to date.

### Fixed
- Verify Community Scripts updates using normalized application versions, retrying after the updater exits.
- Hide up-to-date helper rows while retaining pending and unknown results.
- Confirm a helper update by comparing versions, so `4.0.0` in the marker matches the `v4.0.0` release. Compare inside a release line such as `v5.`, and ignore pre-releases when picking the newest release.
- An unknown helper version shows on the card but does not send a "check failed" alert.
- Helper updates run unattended, so a script that wants an answer fails with a clear message instead of waiting.
- Updating Overseerr or Jellyseerr runs its Community Scripts helper. It used to restart the service and report success.

## [1.0.39.1] - 2026-12-16

### Fixed
- With beta updates on, Hive could update itself over and over and end up stopped. It compared the running build with the newest commit on `dev`, even when no image had been built for that commit. It now reads the version from the `dev` image itself, and only one update of Hive runs at a time
- A release left the `dev` branch without a matching `dev` image. The release now builds one
- Versions now have four numbers, and the version link at the bottom of the dashboard follows them

## [1.0.39] - 2026-12-16

### Added
- **Snapshots before updates, and restore.** Tick containers or VMs under Settings → Snapshots Before Updates, and Hive takes a Proxmox snapshot before it updates them. **History** then has a **Restore** button on that update, which rolls the guest back after you confirm. If the snapshot cannot be taken, the update is not started. Hive removes its own snapshots after the number of days you choose (7 by default) and never touches other snapshots. Guests with a folder or device mounted from the host cannot be snapshotted by Proxmox, and the Proxmox node itself is not covered

## [1.0.38] - 2026-12-16

### Fixed
- The **Check failed** alert is now sent. It was offered on every channel, but nothing ever sent it. You get one message per check, listing what could not be checked: the whole site, the container or VM list, or single containers and VMs
- The **All up to date** alert is now sent too, to the channels that have it ticked. It never was. A check in which something failed is not reported as up to date
- A container where Hive cannot run its commands, or cannot list updates, now shows **Check failed** with the reason. Before, it could show up to date, "Unsupported OS" or offline
- The dashboard no longer says "Everything is up to date" when part of the check failed. It says "Check incomplete"

## [1.0.37] - 2026-12-16

### Added
- **Monitor new containers automatically**, a switch per site under Settings → Monitored LXC Containers. A container created after you turn it on is added at the next check. Containers that already exist are left as they are, and one you untick stays unticked. It is off by default. New containers are only checked: auto-update groups still update just the targets you put in them
- Notification channels for **Gotify** and **ntfy**, with a title and a readable message. A failed update is sent with a higher priority. For a protected ntfy topic, put an access token in the URL: `https://:tk_yourtoken@ntfy.example.com/your-topic`

### Fixed
- Notifications about found updates now count VMs. Before, they left VM updates out, so a site where only VMs had updates reported "0 updates available"
- Settings saved while a check was running are no longer overwritten when the check finishes, and a site deleted during a check no longer comes back
- Opening Settings now loads the sites again, so it shows changes made since the dashboard was opened

## [1.0.36] - 2026-12-16

### Added
- Optional login with a username and a password (Settings → Authentication), like the forms login in Sonarr and Radarr. When it is on, the dashboard, the API and the live terminal need a signed-in session, and the header has a **Log out** button. It is off until you set it up, so existing installs are unchanged. The password is stored as a salted scrypt hash in `/data/auth.json`. You stay signed in for 14 days, also through a restart. Five wrong passwords lock an address out for 15 minutes. `HIVE_DISABLE_AUTH=1` switches the login off at startup, for a forgotten password. `/api/version` stays open for the container healthcheck

### Fixed
- The live connection from the dashboard no longer keeps trying to reconnect after the page that opened it is gone. This was harmless before, but with the login on it would have kept knocking on a connection that refuses it
- The README and the security policy named `/data/config.json` as the place where sites and SSH credentials are stored. It is `/data/sites.json`

## [1.0.35] - 2026-12-16

### Fixed
- After a partial update, a package that apt upgraded because a ticked package depends on it (`login` comes along with `passwd`) is now taken off the dashboard's list too. Before, it stayed listed as pending until the next check, although it was already installed. The list is now cleaned from what apt reports it upgraded, in one place, so an auto-update group clears it as well. Before, a group left the list unchanged until the next check

## [1.0.34] - 2026-12-16

### Security
- Webhook URLs must use http or https. A notification channel with another scheme, such as `file:` or `ftp:`, is refused when you test it and skipped when a notification is sent
- The update request refuses a package name that could be read as an `apt-get` option, such as `--allow-unauthenticated`, or as a removal (`name-`). Before, names were only stripped of shell characters, so a crafted request could pass options to `apt-get` on the Proxmox host. Hive has no login, so this was open to anyone who could reach port 3000. The commands that install packages leave such a name out too
- Saving a site rejects a monitored container or VM ID that is not a whole number, and checks skip such an entry if one was saved earlier. The checks already refused to run a command for an unknown ID, so this closes no known hole. It makes the settings consistent with the update request, which has refused bad IDs since 1.0.33

## [1.0.33] - 2026-12-15

### Security
- The dashboard build tool `vite` is updated from 8.2.1 to 8.4.4. This clears six advisories in its development server, including one high severity advisory in `launch-editor`. They affect the dev server only, and the built dashboard is unchanged
- The server dependency `ws` is updated from 8.21.3 to 8.23.0. This clears a high severity advisory: unbounded automatic pong responses could exhaust memory
- The update request (`POST /api/sites/:id/update`) now rejects a VMID that is not a whole number, and a target other than `node`, `lxc` or `vm`. The same check sits in the code that builds the `pct` and `qm` commands. Before, a crafted request could put extra shell commands in the VMID and run them on the Proxmox host over SSH. Hive has no login, so anyone who could reach port 3000 could send one. If Hive is reachable from a network you do not trust, update to the release that contains this
- The patterns that read apt output for the update history are length-bounded. A very long line could make the server slow for a while before
- The release and Docker publish workflows run with a read-only token by default. Only the release job can write

### Changed
- The SSH setup instructions in the README, the setup help and the project site no longer call the `pvehive` user restricted. The old sudo rule (`apt*,pct`) did not cover `qm`, `timeout` or `dpkg`, which Hive runs, so VM checks and node updates would have been refused with it. The instructions now create the user with passwordless sudo, the same rule the setup wizard has always used. Hive's behaviour is unchanged

## [1.0.32] - 2026-11-26

### Known issues
- A check has no overall time limit. Each command has its own timeout, but when several guests time out one after another, a check can run for well over 10 minutes with no new result. Once, a check ran for more than 10 minutes and its cause was not found. Starting the check again finished in about 100 seconds. Checks can overlap if one runs longer than the check interval, because there is no lock
- Windows detection through the guest agent (OS id `mswindows`) is tested on Windows 10 Pro only. Windows Server and other editions are not tested. Detection by the OS type set in Proxmox is tested

### Fixed
- Windows VMs are shown as "Not supported" instead of "QEMU guest agent not running". Hive checked the agent by running `bash` inside the guest, and Windows has no bash, so the check failed. The agent is now checked with `qm guest cmd <vmid> ping`. A VM whose OS type is set to Windows in Proxmox skips the Linux checks
- A VM update check whose apt command exits with an error, or does not finish, is shown on the VM card instead of "Up to date". Guests without apt, such as Fedora or Alpine, now show that error
- A guest that is too slow to finish its apt check is shown as "apt list did not finish" on the VM card, instead of 0 updates. Tested on Proxmox VE 9.2.41
- Major version updates for Sonarr, Radarr, Prowlarr, Lidarr and Readarr are installed. Hive asked the app to update, but the app declines major jumps (Prowlarr 2 to 3, Radarr 6 to 7) unless told to, so the update was reported as a success while nothing changed and the next check offered it again
- An *arr update is only reported as successful when the app's version actually changed

## [1.0.31] - 2026-10-29

### Security
- Server dependencies `body-parser` and `follow-redirects` are updated to clear two high severity advisories. No behaviour change

## [1.0.30] - 2026-10-29

### Fixed
- App updates for Prowlarr, Lidarr and Readarr are detected and installed. Hive asked them for updates on API v3, but they only serve v1, so the check got a 404 and reported that everything was up to date. Sonarr and Radarr were not affected

## [1.0.29] - 2026-10-15

### Changed
- The dashboard is built with Tailwind CSS 4 (Vite plugin) instead of version 3. This clears the high severity advisories in the old build toolchain and removes the PostCSS and autoprefixer dependencies. The rendered dashboard is unchanged

## [1.0.28] - 2026-10-15

### Fixed
- A failed self-update no longer leaves `docker-compose.yml` pinned to an image that was never pulled. The image is now pulled first and compose is pinned only once it is on disk, so the next restart of the host still starts Hive on the version it was running

## [1.0.27] - 2026-10-15

### Added
- Update history. A `History` button on the dashboard shows every update from the last 7, 14 or 30 days, grouped by day with the time, the target, whether it was run by hand or by an auto-update group, and the result. Each entry expands to the packages it touched with their old and new versions, read from the package manager's own output (apt and apk); dnf, yum and VMs with no output fall back to the list from the last check. Proxmox Hive's own updates are recorded on the next start, and an update cut off by a restart is marked `Interrupted` instead of vanishing. History is kept for 30 days in `/data/history.json`

### Fixed
- Installs on the beta channel now follow the dev branch on their own. The 15 minute update check applies a new dev build when no update job is running, and the daily auto-update group honours the beta setting instead of only looking at releases. Previously the check only told the dashboard that something was available
- Self-updates delete the previous image once the new container is running. Every update left one 350 MB image behind, and a long-lived install eventually filled its disk (CT 111 reached 100% with 83 stale images)
- Update terminals no longer spin forever after the server goes away mid-update. Job state lived only in the browser tab, so an update whose closing event never arrived — the server was restarted or killed while it ran — stayed "running" until a hard reload. The server now tracks running updates and sends the live set on every WebSocket connect; a tab reconciles against it and marks orphaned terminals `Interrupted`, which says the result is unknown rather than claiming success or failure
- Upgrading Docker inside the container that hosts Proxmox Hive now warns before it starts. dpkg restarts the Docker daemon, which stops Hive's own container mid-stream, so the log simply cut off with no explanation while the upgrade finished unattended on the target
- The terminal overlay header counted finished terminals as running ("2 updates running" with one of them already done). It now reports how many are actually still going, and says "finished" once they all are
- Beta updates now do what the toggle says. The check only entered the beta channel for installs that were *already* running a dev build, so turning the setting on from a stable release did nothing at all and no stable install ever saw a dev build. It now takes whichever build is newest — comparing the release tag against the dev branch decides which that is, so a fix landed straight on main still wins over an older dev branch

### Changed
- The update check lives in one function shared by the API and the background poll, instead of the same branching logic written twice in two files that could disagree

## [1.0.26] - 2026-08-11

### Fixed
- Stable installs can finally see updates. Before offering one, the app checked ghcr for an image tagged `v<version>`, but releases are published as `<version>` — that tag has never existed, so the update never appeared on the stable channel and only dev builds ever updated themselves. The check now asks for the tag that is actually published, and releases also publish a `v`-prefixed alias so installs on 1.0.25 and earlier, which still use the old check, are offered this one

## [1.0.25] - 2026-08-11

### Security
- Cleared 24 dependency advisories, 6 of them high: axios 1.19, express 4.22, ws 8.21, ssh2 1.17 and node-cron 4.6 on the server, vite 8, @vitejs/plugin-react 6, postcss 8.5 and autoprefixer 10.5 on the client. `npm audit` is clean in both workspaces
- The security audit workflow now runs on push, pull request and weekly instead of only on release, fails the build on high or critical findings, and scans the full git history for secrets with a pinned gitleaks image

### Fixed
- Updates no longer stall silently when a target cannot resolve its repository hosts. A DNS probe runs first and reports the unreachable host plus the `pct set --nameserver` fix, instead of letting every apt lookup block for ~40s (a container that inherits a host-only resolver such as Tailscale MagicDNS turned an upgrade into a multi-minute freeze with nothing on screen)
- apt, apk, dnf and yum now run under a timeout inside the target — 3 minutes for package lists, 30 minutes for the upgrade — so a stalled package manager is killed there instead of surviving as an orphaned `pct exec` after the SSH stream gives up
- SSH stream timeout raised from 5 to 35 minutes; large upgrades were abandoned mid-download while the remote apt kept running unsupervised
- App updates (Plex, Jellyfin, *arr) time out after 15 minutes instead of hanging indefinitely, and a Plex download that fails on name resolution now says so

### Changed
- Update terminals show numbered stage markers and `apt-get update` output (`-q` instead of `-qq`), so a slow phase no longer looks frozen
- A failing `apt-get update` is reported in the terminal instead of being swallowed silently
- Docker images build with `npm ci` on node 22 so they match the lockfiles exactly, and the container declares a `HEALTHCHECK`

## [1.0.24] - 2026-04-30

### Fixed
- Dev Docker builds always include commit SHA in app version — updating to a dev build no longer rolls back to a clean stable release version

## [1.0.22] - 2026-04-30

### Fixed
- Proxmox tag now uses `mac-o-kay` (hyphenated) instead of "Mac O Kay" — spaces caused Proxmox to split it into three separate tags
- Reduced Notes logo size from 96 to 64px
- "Buy us a coffee" corrected to "Buy me a coffee" in both Notes and about modal

## [1.0.21] - 2026-04-30

### Added
- install.sh now sets "Mac O Kay" tag and Notes panel (logo, buy us a coffee, GitHub, Issues) on the LXC automatically after creation

### Changed
- install.sh release version lookup now uses redirect URL instead of GitHub API to avoid rate limit errors
- Removed Discussions link from about modal (GitHub, Issues only)

## [1.0.20] - 2026-04-30

### Changed
- Revert footer Mac O Kay badge — about panel accessible via hive logo click in header only

## [1.0.19] - 2026-04-30

### Fixed
- Update check no longer uses GitHub REST API — uses the releases redirect URL instead, eliminating 403 rate limit errors

## [1.0.18] - 2026-04-30

### Added
- About panel with logo, Buy us a coffee, GitHub, Discussions and Issues links — open by clicking the hive logo in the header or the "Mac O Kay" badge in the footer
- "Mac O Kay" author badge in footer

## [1.0.17] - 2026-04-30

### Fixed
- "Update now" no longer triggers a GitHub API call — version already known from the banner is passed directly, preventing 403 rate limit errors during the update apply step

## [1.0.16] - 2026-04-30

### Fixed
- Dev update banner no longer appears when running a clean release — beta updates only offered when already on a dev build, breaking the infinite update loop

## [1.0.15] - 2026-04-30

### Fixed
- Client no longer bypasses server cache when polling for updates — removes direct GitHub API calls that caused 403 rate limit errors
- API cache TTL reduced to 10 minutes so update banner appears faster without hitting rate limits

## [1.0.14] - 2026-04-30

### Fixed
- Server now checks for updates every 5 minutes instead of hourly — banner appears much faster after a new release
- Update check logs result to Docker logs for easier debugging

## [1.0.13] - 2026-04-30

### Fixed
- Added 15-minute client-side polling as fallback — update banner now appears even when staying on the same tab without switching focus

## [1.0.12] - 2026-04-30

### Fixed
- "Update now" now installs the correct Docker image — previously beta mode would always pull the `dev` tag even when the banner was showing a stable release

## [1.0.11] - 2026-04-30

### Fixed
- Stable release now takes priority over dev build in beta mode — banner correctly shows "Proxmox Hive vX.Y.Z is available" instead of "New dev build available" when a release is pending
- After updating to a stable release in beta mode, the version number now reflects the release and the banner no longer reappears

## [1.0.10] - 2026-04-30

### Fixed
- Beta update check simplified — uses GHCR `dev` tag existence instead of GitHub Actions API, which was unreliable and caused update banners to never appear
- Release updates in beta mode now show immediately based on version number alone, without waiting for GHCR image verification

## [1.0.9] - 2026-04-30

### Fixed
- Beta update check now falls back to stable release detection — running a dev build no longer blocks the banner when a new stable release is available
- Docker image existence verified on GHCR before showing update banner — prevents prompting for an update before the build pipeline has finished publishing

## [1.0.8] - 2026-04-30

### Added
- Live relative-time ticker in dashboard header — "last checked X ago" updates every second without a page reload
- QEMU guest agent setup guide — a step-by-step modal explains how to install and enable the agent on VMs, with a reboot reminder; guide is generalized across distros
- App update banner now pushed to newly connected WebSocket clients — joining the dashboard mid-update still shows the notification
- Update check runs when the browser tab regains focus — no need to reload to see a new release banner

### Fixed
- Relative-time ticker resets immediately when a new check completes instead of waiting for the next tick
- Update banner for beta channel only shows after the dev Docker image is confirmed published on GHCR, preventing false positives

## [1.0.7] - 2026-04-19

### Added
- Beta updates toggle in Settings — enable to receive dev-branch builds instead of stable releases, useful for testing new features before they ship
- Docker socket warning banner — existing installs without socket access see a persistent yellow banner with a one-liner to re-run the installer and fix the missing volume mounts automatically
- Self-update banner shows commit SHA with link for dev builds, release name with link for stable builds

### Fixed
- Self-update now survives container restart — a short-lived detached helper container runs `docker compose up -d` independently so the process is not killed mid-execution when the current container stops
- `docker compose` subcommand now available inside container (`docker-cli-compose` added to image)
- `--force-recreate` ensures the new image is always used even when the compose tag has not changed
- Page auto-reloads after a successful self-update — polls `/api/version` until server goes down and comes back up, with a 60-second fallback
- Update failed banner shows "Update failed — see error above" instead of the restart message on error

## [1.0.6] - 2026-04-18

### Fixed
- Self-update now works: Docker socket and install directory are mounted into the container so the app can run docker commands and find the compose file
- Self-update check re-polls every 30 minutes (with cache bypass) so the banner appears after a release without requiring a page reload
- Error handler added to child process runner so missing `docker` binary gives a clear error instead of crashing silently

## [1.0.4] - 2026-04-07

### Added
- Timezone support for scheduled checks — set an IANA timezone per site (e.g. `Europe/Copenhagen`) in Settings → Check Schedule so checks run at local time instead of UTC
- Proxmox Hive self-update via auto-update groups — add "Proxmox Hive" as a target in an auto-update group to apply new releases on a schedule, the same as clicking "Update now"

### Fixed
- Version display always visible in footer — non-release builds show `1.0.4-abc1234` (tag + commit hash) so you always know exactly what is running
- Self-update banner no longer triggers on post-release commits — comparison now uses base semver so `1.0.4-abc1234` is not considered behind `1.0.4`
- Self-update apply now pins `docker-compose.yml` to the specific release tag before pulling — prevents future `docker compose pull` from drifting to untagged commits
- Install script resolves the latest release tag from the GitHub API — new installs always get the latest stable release instead of the latest commit
- CI now fetches full git history so `git describe` correctly finds the nearest version tag

## [1.0.3] - 2026-04-06

### Added
- Self-update notifications — a banner appears when a new GitHub release is available, with an "Update now" button that pulls the latest image and restarts the container with live log output
- Non-apt LXC support — containers running Alpine (apk), Fedora/CentOS (dnf/yum) are now detected and updated with the correct package manager; unsupported OS shows a badge instead of an error

## [1.0.2] - 2026-04-06

### Fixed
- App version now injected at build time from git tag and served via `/api/version` — footer always reflects the running release

## [1.0.1] - 2026-04-06

### Added
- CI workflow to build and publish Docker image to GHCR on every push to `main` and on version tags
- Install script now prompts whether to deploy into a new LXC container or directly on the current machine — when run on a Proxmox node, a `whiptail` menu offers both options; the LXC path auto-selects the next available CT ID, downloads a Debian 12 template if needed, upgrades all packages, and runs the install inside the container

### Fixed
- LXC console auto-login (no password prompt when opening the Proxmox web console)
- Suppressed apt and locale output during install — only progress messages are shown

## [1.0.0] - 2026-04-04

### Added
- Multi-site support — manage multiple Proxmox hosts from a single dashboard
- Node update tracking via `apt list --upgradable` over SSH
- LXC container update tracking via `pct exec`
- VM update tracking via QEMU guest agent
- Docker app update detection (Watchtower-compatible)
- Live terminal log during updates via WebSocket
- Automated checks at 08:00 and 20:00 (configurable)
- Notification channels: Discord, Slack, Microsoft Teams, generic webhook
- Per-channel alert configuration (updates found, success, failure, all clear)
- Setup wizard for first-time configuration
- SSH key authentication with guided setup instructions
