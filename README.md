<p align="center">
  <img src="client/public/hive.svg" width="96" alt="Proxmox Hive" />
</p>

<h1 align="center">Proxmox Hive</h1>

<p align="center">
  A self-hosted dashboard for monitoring and applying updates across your Proxmox infrastructure — nodes, LXC containers, and VMs — from a single interface.
</p>

<p align="center">
  <a href="https://github.com/macokay/proxmox-hive/releases">
    <img src="https://img.shields.io/github/v/release/macokay/proxmox-hive" alt="GitHub release" />
  </a>
  <img src="https://img.shields.io/badge/React-61DAFB?logo=react&logoColor=black" alt="React" />
  <img src="https://img.shields.io/badge/Node.js-339933?logo=node.js&logoColor=white" alt="Node.js" />
  <img src="https://img.shields.io/badge/Docker-2496ED?logo=docker&logoColor=white" alt="Docker" />
  <a href="https://github.com/macokay/proxmox-hive/blob/main/LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License" />
  </a>
</p>

<p align="center">
  <a href="https://www.buymeacoffee.com/macokay">
    <img src="https://img.shields.io/badge/Buy%20Me%20A%20Coffee-%23FFDD00.svg?logo=buy-me-a-coffee&logoColor=black" alt="Buy Me A Coffee" />
  </a>
</p>

---

## Features

- **Multi-site** — manage multiple Proxmox hosts from one dashboard
- **Node updates** — detects available apt packages on the Proxmox host
- **LXC updates** — tracks package updates inside containers via `pct exec` (apt, apk, dnf/yum supported)
- **VM updates** — detects packages via QEMU guest agent
- **App updates** — detects new versions of Plex, Jellyfin, Sonarr, Radarr, and more
- **Custom LXC updaters** — opt-in adapters for locally maintained applications, with independent checks and updates. See the [custom updater guide](docs/custom-updaters.md).
- **English, Danish and Spanish** — choose the language in Settings. It covers the interface, dates and the notifications Hive sends. See [how languages work](docs/languages.md).
- **Appliance VMs** — version notices for TrueNAS and Home Assistant OS VMs, with a link to their own update page. Hive never installs these updates. See [VM platforms](docs/vm-platforms.md).
- **Scheduled checks** — automatic checks at 08:00 and 20:00 (configurable per site, with timezone support)
- **Live terminal** — real-time log output during updates via WebSocket
- **Update history** — the History button lists every update from the last 7, 14 or 30 days, grouped by day, with the target, the result and whether it ran by hand or from an auto-update group
- **Notifications** — Discord, Slack, Microsoft Teams, Gotify, ntfy, and generic webhooks
- **Self-update** — update banner in the dashboard with one-click update; supports stable and beta channels
- **Setup wizard** — guided first-time configuration
- **Optional login** — a username and password for the dashboard, the API and the live terminal, switched on in Settings

---

## Requirements

| Requirement | Details |
|---|---|
| Server | Any host that can run Docker |
| Proxmox | Reachable via SSH from the Docker host |
| SSH access | Key-based or password auth (key recommended) |

---

## Installation

### Automatic (recommended)

Run the following on your **Proxmox node**:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/macokay/proxmox-hive/main/install.sh)"
```

When run on a Proxmox node the script prompts you to choose between:

- **New LXC container** — creates a dedicated Debian 12 container, upgrades it, installs Docker and Proxmox Hive inside it, and configures console auto-login. The console shows the IP address and the web address with port. Recommended.
- **This machine** — installs Docker and Proxmox Hive directly on the node.

When run on any other Debian/Ubuntu host (e.g. an existing LXC or VM) it installs directly without prompting.

After installation open `http://<ip>:3000` and follow the setup wizard.

### Manual

```bash
git clone https://github.com/macokay/proxmox-hive.git
cd proxmox-hive
docker compose up -d
```

Open `http://<your-server>:3000` and follow the setup wizard.

---

## Configuration

### SSH access to Proxmox

Proxmox Hive connects to your Proxmox host over SSH. Run all commands in the Proxmox **Shell** tab or via `ssh root@PROXMOX-IP`.

---

#### Option A — Dedicated user + SSH key ✓ Recommended

Creates a dedicated user with its own SSH key and no password, so Hive never logs in as root and you can revoke its access by removing one key. The user has passwordless sudo, because Hive runs `qm`, `pct`, `apt-get`, `dpkg` and `timeout` on the host, and each of them can run commands as root. A narrower sudo rule would not add real protection, and the `apt*,pct` rule shown here before did not work: the `qm` commands were refused. Treat the Hive key like a root key.

```bash
# Step 1 — Create user + sudo access
apt install sudo -y
adduser pvehive --disabled-password --gecos ""
printf 'Defaults:pvehive !requiretty\npvehive ALL=(ALL) NOPASSWD: ALL\n' > /etc/sudoers.d/pvehive
chmod 440 /etc/sudoers.d/pvehive

# Step 2 — Generate & install SSH key
ssh-keygen -t ed25519 -f ~/.ssh/pvehive -N ""
mkdir -p /home/pvehive/.ssh
cat ~/.ssh/pvehive.pub >> /home/pvehive/.ssh/authorized_keys
chmod 700 /home/pvehive/.ssh && chmod 600 /home/pvehive/.ssh/authorized_keys
chown -R pvehive:pvehive /home/pvehive/.ssh

# Step 3 — Print private key (copy output → paste into Proxmox Hive)
cat ~/.ssh/pvehive
```

In the setup wizard: username `pvehive`, paste the private key (not the `.pub` file).

---

#### Option B — Root + SSH key

No extra user needed. Simpler, but the SSH key has full root access to the host.

```bash
# Step 1 — Allow root SSH key login
sed -i 's/^#*PermitRootLogin.*/PermitRootLogin prohibit-password/' /etc/ssh/sshd_config
systemctl reload sshd

# Step 2 — Generate & install SSH key
ssh-keygen -t ed25519 -f ~/.ssh/pvehive -N ""
cat ~/.ssh/pvehive.pub >> ~/.ssh/authorized_keys
chmod 600 ~/.ssh/authorized_keys

# Step 3 — Print private key (copy output → paste into Proxmox Hive)
cat ~/.ssh/pvehive
```

In the setup wizard: username `root`, paste the private key.

---

#### Option C — Password auth ✗ Not recommended

Uses password authentication instead of SSH keys. Less secure — switch to Option A when possible.

```bash
# Step 1 — Create user with password
apt install sudo -y
adduser pvehive --gecos ""
printf 'Defaults:pvehive !requiretty\npvehive ALL=(ALL) NOPASSWD: ALL\n' > /etc/sudoers.d/pvehive
chmod 440 /etc/sudoers.d/pvehive
passwd pvehive

# Step 2 — Enable password authentication
sed -i 's/^#*PasswordAuthentication.*/PasswordAuthentication yes/' /etc/ssh/sshd_config
systemctl reload sshd
```

In the setup wizard: username `pvehive`, select **Password** auth and enter the password set above.

---

### VM setup (QEMU guest agent)

VM package detection requires the QEMU guest agent running inside each VM. Without it the VM shows a warning and packages cannot be checked.

**1. Enable in Proxmox**

VM → Options → QEMU Guest Agent → Enable ✓ → OK

**2. Configure network (Cloud-Init VMs)**

If the VM was created from a Cloud-Init template and has no network: VM → Cloud-Init → IP Config → Edit → set to DHCP → Regenerate Image → reboot.

**3. Install the agent inside the VM**

```bash
sudo apt update && sudo apt install -y qemu-guest-agent
```

**4. Reboot the VM**

The agent starts automatically on boot.

---

### Login (optional)

Hive has no login until you ask for one. Open **Settings → Authentication**, choose a username and a password (at least 8 characters) and press **Enable login**. From then on the dashboard, the API and the live terminal need a signed-in session, and a **Log out** button appears in the header.

- You stay signed in for 14 days, also through a restart or a self-update.
- Five wrong passwords from one address lock that address out for 15 minutes. Behind a reverse proxy every visitor shares the proxy's address, so the lockout is shared too.
- The login page works over plain http. Behind an https reverse proxy that sends `X-Forwarded-Proto: https`, the session cookie is marked `Secure`.
- `/api/version` stays open, because the container healthcheck uses it.
- **Forgot the password?** Add `HIVE_DISABLE_AUTH=1` under `environment:` in `docker-compose.yml`, run `docker compose up -d`, and open Settings → Authentication to set a new password. Then remove the line again. While it is set, the login is off and the stored credentials stay as they were.
- The password is stored as a salted scrypt hash in `/data/auth.json`. Changing it signs every other session out.

### Snapshots and restore (optional)

Tick containers or VMs under **Settings → Snapshots Before Updates**. Hive then takes a snapshot before each update of them, and the update is not started if that fails. **History** offers **Restore** on the update for as long as the snapshot is kept (7 days by default).

Restoring stops the guest, rolls it back and starts it again if it was running. Everything written since the snapshot is lost.

- The storage must support snapshots (for example LVM-thin, ZFS or Ceph). Containers with a folder or device mounted from the host cannot be snapshotted.
- On ZFS, Proxmox can only roll back to the newest snapshot of a guest.
- The Proxmox node itself cannot be snapshotted.
- Hive cannot restore the guest it runs in. Do that from Proxmox.
- Deleting a site leaves its snapshots on the host.
- Anyone who can reach Hive can restore. Turn on the [login](#login-optional) if others can reach it.

### Data

Sites, SSH credentials and settings are stored in a Docker volume (`proxmox-hive-data`) at `/data/sites.json` inside the container. The login is kept next to it in `/data/auth.json`.

---

## Updating

### Using the built-in self-update

When a new release is available, a banner appears at the top of the dashboard with an **Update now** button. Clicking it pulls the new release image and restarts the container automatically — no terminal needed.

You can also include **Proxmox Hive** as a target in an auto-update group (Settings → Auto-Update Groups). When the group runs at its scheduled time it checks GitHub for a new release and applies it the same way as the banner button.

### Manual update to latest release

```bash
TAG=$(curl -fsSL -o /dev/null -w '%{url_effective}' https://github.com/macokay/proxmox-hive/releases/latest | grep -o '[^/]*$' | sed 's/^v//') && [ -n "$TAG" ] && sed -i "s|image: .*proxmox-hive:.*|image: ghcr.io/macokay/proxmox-hive:${TAG}|" /opt/proxmox-hive/docker-compose.yml && docker compose -f /opt/proxmox-hive/docker-compose.yml pull && docker compose -f /opt/proxmox-hive/docker-compose.yml up -d
```

### Update to latest commit (pre-release)

> ⚠ The `latest` tag tracks the `main` branch and may include unreleased or unstable changes.

```bash
sed -i "s|image: .*proxmox-hive:.*|image: ghcr.io/macokay/proxmox-hive:latest|" /opt/proxmox-hive/docker-compose.yml && docker compose -f /opt/proxmox-hive/docker-compose.yml pull && docker compose -f /opt/proxmox-hive/docker-compose.yml up -d
```

---

## Tests

```bash
cd server
npm ci
npm test
```

The tests start the real server against a scripted SSH host and local notification receivers. They need no Proxmox host and never touch `/data`.

## Known Limitations

- LXC containers must be **running** to have their packages checked or updated.
- VM package detection requires the **QEMU guest agent** to be installed and running.
- One Proxmox node per site.
- LXC containers running an unrecognised OS show an "Unsupported OS" badge and are skipped during updates.
- Windows VMs are shown as "Not supported". VM checks use apt.
- The login is off until you set it up (Settings → Authentication). Without it, run Hive on a trusted network or behind a reverse proxy that handles authentication: anyone who can reach port 3000 can use the dashboard.

---

## Credits

Built by [Mac O Kay](https://github.com/macokay).

---

## Thanks

Thanks to [@hectorzin](https://github.com/hectorzin) for contributing to Hive:

- Community Scripts app detection and release notes (1.0.40.0)
- One custom updater per app (1.0.42.0)
- Update selection with full-upgrades off by default, and the warning for possible breaking changes (1.0.42.0)
- Version notices for appliance VMs such as TrueNAS and Home Assistant OS (1.1.0.0)
- Spanish (Spain) translation (1.1.1.0)
- The ideas of showing the version in About and keeping the host list in view in Settings (1.1.2.0)

---

## License

[MIT](LICENSE) &copy; 2026 Mac O Kay
