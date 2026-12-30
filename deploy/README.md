# Jorin runtime and n8n deployment

<a id="jorin-rollout"></a>
## Jorin rollout

[Brand decision](../brand/JORIN.md) · Primary **https://jorin.arklyn.ir/** · Existing sessions **https://besrah.arklyn.ir/**.

1. Before promoting new links, back up the installed Nginx configuration, Core and app release, workflow/menu settings and account database consistently. Reconcile production-only changes with the release. Preserve the running data paths, secrets, bot identity, push keys, SMS templates' variable contract and enabled features.
2. Provision DNS and valid TLS for the new host while retaining the old certificate/host. Extend the working virtual host to serve both names over HTTPS with the same app, same Core and account DB. Preserve the original Host and forwarded host on proxy requests. Keep HTTPS redirects on the **same host**. Never redirect besrah.arklyn.ir to jorin.arklyn.ir. The legacy redirect snippet is for n8n.gastora.ir only.
3. The site template is a minimal bootstrap. Do **not** overwrite the installed TLS block with it. Mirror all installed endpoint snippets including account, trip, webpush, map, ask, intelligence, U12, Snapp/Tapsi and Snapp Pay. The generic /api/ location permits reads only. Verify nginx -t and compare the two hosts before publishing any links.
4. In any existing BESRAH_ALLOWED_ORIGINS setting include both exact origins, preserving other reviewed entries. For these two hosts alone use `BESRAH_ALLOWED_ORIGINS=https://jorin.arklyn.ir,https://besrah.arklyn.ir`. Explicit configuration overrides defaults. Do not widen cookie scope to arklyn.ir or enable wildcard CORS. Keep both origins under trusted administration.
5. On each host check the manifest, static modules, session endpoint, test-account sign-in, provider status, trial, saved services, search, route, food, shopping and notifications. Use staging fixtures without a real ride, order or charge. Reopen an existing PWA and upgrade an existing APK in place with the same signing certificate and a higher version code than the last distributed build. Check the original account and all three links. Test a fresh install and deep links for both hosts. Do not uninstall or clear site data.
6. Only after both hosts pass, promote the new bot menu / workflow URLs, external SMS label, notifications and APK. Read back the Telegram menu and check old buttons. Existing users opening the new site may see a guest session. The guest profile’s previous-session link reopens the old host in the same browser without transferring credentials. Telegram, standalone PWA and browsers may use separate storage. Use the original client for continuity.
7. Roll back on login loss, missing provider links, broken POST routes or certificate failures. Restore prior release/config and menu links, keep both hostnames reachable and preserve current databases and user state. Never restore a stale database over new user activity just to undo a display change. Retiring the old host requires a separate migration and validation.

## Metro timing core

Source workspace: `/root/projects/besrah`.
Runtime: `/srv/besrah`, compiled JavaScript and production dependencies only.
Service: `besrah-core.service`, running as a systemd dynamic user, not root.
Listener: `127.0.0.1:3080` only; no public port or reverse proxy is required for the local n8n integration.

Build and test before deployment:

```sh
cd /root/projects/besrah/packages/core
npm ci
npm test
npm run typecheck
npm run build
```

Preserve the runtime layout: `packages/core/dist/network.js` resolves `../../../data/network.json`. Copy `data/` to the runtime root, not beside `dist/`.

For an initial deployment, copy `dist/`, `package.json`, and `package-lock.json` into `/srv/besrah/packages/core/`, and copy `data/` into `/srv/besrah/data/`. Install production dependencies with `npm ci --omit=dev --ignore-scripts --no-audit --no-fund` in the runtime package. Do not copy `session/`, credentials, source history, or development dependencies.

Install the unit from this directory and start it:

```sh
install -m 0644 /root/projects/besrah/deploy/besrah-core.service /etc/systemd/system/besrah-core.service
systemd-analyze verify /etc/systemd/system/besrah-core.service
systemctl daemon-reload
systemctl enable --now besrah-core.service
curl --fail http://127.0.0.1:3080/health
systemctl show besrah-core -p ActiveState -p SubState -p NRestarts
```

For updates, gate replacement and restart on passing tests. Stage new runtime files first and preserve the previous release for rollback. Never modify raw field CSVs or replace observations with estimates.

## n8n isolation and backups

The local n8n process runs directly on the host and can reach the loopback timing API. Do not use Docker bridge addresses for this deployment.

Before importing Jorin, create a consistent SQLite backup using the SQLite backup API. Operational backups containing credentials live outside Git under `/var/backups/besrah/`, with directory mode 0700 and file mode 0600. Verify `PRAGMA integrity_check` on the backup. Record hashes of existing workflow nodes/connections and active flags to prove unrelated workflows did not change.

Import only the explicitly named Jorin workflow JSON files, never a directory containing unrelated workflows. Keep the production Telegram workflow inactive until a dedicated Telegram credential is configured on both its trigger and send nodes. Do not reuse another project's bot token, publish with a dummy credential, or restart the shared n8n service just to import an inactive workflow.

Manual smoke tests must stop before Telegram delivery and use clearly labeled synthetic update fixtures, not a real user's location. They exercise the real local core, not a simulated timing response. Running a one-off n8n CLI execution beside the existing server requires a separate task-runner broker port; do not steal the running instance's broker socket.

## Historical installation record (before rebrand)

- Product name: **بِسراه** / **Besrah**; Telegram handle `@Besrahbot`, bot ID `9195157620`.
- Core: `besrah-core.service`, enabled, `127.0.0.1:3080`, compiled runtime under `/srv/besrah`.
- Production workflow: `BesrahMetro01`, published with dedicated credential `BesrahTelegram01` on both Telegram nodes.
- Smoke workflow: `BesrahMetroSmoke01`, inactive/manual-only, nine synthetic cases, two real core queries, no Telegram sends.
- Acceptance: 27 core tests, 15 workflow unit tests, actual n8n smoke assertions, and five real Telegram round trips (start, station, station list, station-coordinate test fixture, unsupported line 2). The request-location keyboard was read back from Telegram.
- Source exports stay inactive and credential-free even when the installed runtime is published. Re-importing them is a deployment action and must be followed by explicitly binding the dedicated credential and publishing.

The bot token is stored outside Git in `/etc/besrah/telegram.env` (directory 0700, file 0600) and as an encrypted n8n credential. It was provided through a group conversation; rotate it in BotFather and update both protected locations. Never include a replacement token in source, workflow exports, a shell command line, or group chat.

## Mini App and bot menu

- Target public URL: `https://jorin.arklyn.ir/`. Keep `https://besrah.arklyn.ir/` serving the same product. The old `https://n8n.gastora.ir/besrah/...` mount only issues permanent redirects, so WebApp buttons in earlier bot messages keep working.
- Runtime: static files under `/srv/besrah/apps/miniapp`, served by the loopback-only core at `/app/`; nginx maps the host root to it.
- Nginx files (installed copies live outside the repo):
  - `deploy/nginx-besrah-rate-limit.conf` → `/etc/nginx/conf.d/besrah-rate-limit.conf` (zone `besrah_api`, 5 req/s per IP, burst 20);
  - `deploy/nginx-besrah-arklyn-site.conf` → `/etc/nginx/sites-available/besrah.arklyn.ir.conf` (symlinked into `sites-enabled`; certbot adds the TLS blocks), with gzip for css/js/json/svg (the stock config only compresses HTML);
  - `deploy/nginx-besrah-miniapp.conf` → `/etc/nginx/snippets/besrah-miniapp-root.conf` (`noindex`, `robots.txt`, `/api/` with the `at=` rejection and rate limit, everything else GET/HEAD only);
  - `deploy/nginx-besrah-legacy-redirect.conf` → `/etc/nginx/snippets/besrah-miniapp.conf`, included once in the `n8n.gastora.ir` TLS server.
- The public edge rejects any `at=` query; arbitrary-date timing queries stay available only on the private core.
- Bot commands: `/start`, `/app`, `/stations`, `/help`, `/about`, `/privacy`. The default menu button opens the Mini App. The reply keyboard carries a request-location button and a WebApp button.
- Telegram `setChatMenuButton` must be sent form-encoded with `menu_button` as a JSON string; the JSON-body form returned success but did not persist. Always read back `getChatMenuButton` without `chat_id`.
- Moving the public URL again means changing `appUrl` in `scripts/build-n8n-workflow.mjs`, the menu button, and the nginx site together; then regenerate and re-import the workflow.
- Rollback copies are in `/var/backups/besrah/` (private, mode 0700): runtime `dist`, previous Mini App tree, nginx site files, previous workflow, and Telegram profile/menu snapshots.

## Activation boundary

A healthy core and passing local/n8n tests do not prove Telegram delivery. Activation additionally requires:

1. A dedicated Jorin Telegram bot and its real token, entered directly into n8n credentials rather than committed or pasted into a group chat.
2. Read-only verification of the bot identity and existing webhook before changing it.
3. The same credential selected on the Jorin Telegram Trigger and Send nodes.
4. Publishing the production workflow, followed by a real private-chat test for `/start`, a station name, and a shared location.
5. Readback of webhook status and the actual delivered Telegram messages.

Keep Telegram group ingestion disabled for the initial release. Do not activate or overwrite a webhook belonging to an unrelated bot.
