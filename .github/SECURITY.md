# Security

## Reporting a vulnerability

Please report privately: [open a private advisory](https://github.com/macokay/proxmox-hive/security/advisories/new). Do not open a public issue.

- Expect a first answer within 7 days.
- A confirmed vulnerability is fixed in a new release as soon as possible, normally within 30 days.
- Please keep the vulnerability private until the fix is released, or for 90 days at most. The disclosure is then published as a GitHub security advisory, with credit to you if you want it.

## Supported versions

Only the latest release receives fixes.

## Security model

- The login is optional and off by default (Settings → Authentication). Without it, run Hive on a trusted network, or behind a reverse proxy that handles authentication: anyone who can reach port 3000 can use the dashboard.
- With the login on, the dashboard, the API and the live terminal need a session. The password is a salted scrypt hash in `/data/auth.json`. A session is a random token in an `HttpOnly`, `SameSite=Strict` cookie, and only its SHA-256 is stored. Five wrong tries lock an address out for 15 minutes. `/api/version` stays open for the container healthcheck. `HIVE_DISABLE_AUTH=1` switches the login off at startup, for a forgotten password.
- Hive connects to your Proxmox host over SSH and runs update commands there. Use the dedicated user with an SSH key, as described in the README. That user has passwordless sudo, so treat its key like a root key. Password authentication is supported but not recommended.
- SSH keys and passwords are stored in `/data/sites.json` in the `proxmox-hive-data` volume. The API never returns them to the browser. It only reports that they are set.
- The container mounts `/var/run/docker.sock` so it can update itself, and runs as root for that reason. The socket is root-equivalent on the Docker host, so treat access to Hive the same way.
- Nothing is sent outside your network, except the notification channels you configure (Discord, Slack, Microsoft Teams, generic webhooks) and the update checks against container registries.

## Supply chain

- Runtime dependencies: `axios`, `express`, `node-cron`, `ssh2` and `ws` on the server, `react` and `react-dom` in the dashboard.
- A weekly `npm audit` and a secret scan run in GitHub Actions. High and critical findings fail the build.
- Actions are pinned to commit SHAs.
