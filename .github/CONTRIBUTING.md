# Contributing

Thanks for helping. Hive runs commands on people's Proxmox hosts, so changes are made carefully.

## Ground rules

- **Commands need care.** Anything that changes, stops or updates a guest must be explicit and must report failure honestly, never as success.
- **No secrets or personal data** in code, logs, issues or screenshots. Use placeholders such as `192.0.2.10`.
- **Say what you tested.** State your Proxmox VE version and the guest OS.

## Workflow

1. Fork, then branch from `main`: `type/short-description` (for example `fix/lxc-timeout`).
2. Make the smallest change that solves the problem.
3. Run it locally:
   ```
   cd server && npm ci && npm run dev
   cd client && npm ci && npm run dev
   ```
   and build the dashboard with `npm run build` in `client`.
4. Run `npm audit --omit=dev` in `server` and `client`. It must report no high or critical findings.
5. Update `CHANGELOG.md` under `[Unreleased]`.
6. Open a pull request. Squash merge is used. Keep one logical change per pull request.

## Commits

Conventional Commits: `feat`, `fix`, `docs`, `refactor`, `test`, `chore`. Imperative, lowercase subject.

## Releases

Maintainers set the version in `server/package.json`, `client/package.json` and `CHANGELOG.md` in a pull request, merge it, then tag `vA.B.C.D` on `main` (always four numbers). The release workflow checks that the tag matches those files, runs `npm audit`, and creates the GitHub release with the zip. The Docker image is built from the same tag.

## License

By contributing you agree that your contribution is licensed under the MIT License, the license of this project.
