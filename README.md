# ERP & POS

Offline-capable ERP & point-of-sale for a single Tunisian shop / legal entity
(Node.js + React + SQLite). One install, one database, TND with three decimals,
French UI, optional manufacturing, bookshop, reseller, commercial-paper,
reporting, TEJ and online-ordering modules.

> ## Production status — read this first (2026-11-23)
>
> **This repository is not production-ready for a LAN/tablet/multi-staff shop,
> and it must not be presented as a legally compliant or certified till.**
>
> The 2026-11-23 audit found five stop-ship issues. They are now fixed, and the
> 2026-11-24 hardening pass closed the remaining P1 money/offline/document gaps:
>
> 1. ~~A fresh database seeds cashier PINs `0000`/`1234`.~~ Removed; setup
>    creates the first ADMIN from the chosen PIN.
> 2. ~~The 4-digit register PIN can reset the ADMIN master password.~~ Master
>    changes require an ADMIN session and the current master; the master is at
>    least 8 characters and ADMIN sessions idle out after 15 minutes.
> 3. ~~Core money APIs and the cash-drawer/printer endpoints are
>    unauthenticated.~~ All business writes and hardware require a session;
>    catalog/stock/purchasing/accounting writes require ADMIN. Cashier device
>    tokens are long-lived, revocable and cashier-only.
> 4. ~~The blind cash count API returns the expected-cash inputs.~~ Every
>    open-session payload, including the interim X report, redacts cash sales,
>    refunds, movements, per-tender cash and per-cashier cash.
> 5. ~~A register cannot be closed offline.~~ A cashier device keeps a 7-day
>    session plus a 90-day device token; an offline close queues the counted
>    cash and the official Z is produced after sync.
>
> Also fixed: atomic offline outbox, shop/customer/product snapshots at offline
> checkout, late offline sale/close with audit and `GET /api/reports/late-offline`,
> ADMIN review-item void, purchase void via a full `AVF` return, unique supplier
> invoice numbers, cancellation period guards, cashier-scoped avoir printing,
> restore blocked with open sessions, real readiness write probe, support bundle,
> CSP-safe theme bootstrap, versioned PWA cache, supplier/customer credit limits,
> cheque/traite receivables, channel-aware wallet/debt cash, packaging role
> guard, inventory reversal and the `ops:backfill-snapshots` command.
>
> **Still open before a general sale:** accountant sign-off for the
> late-offline policy, the MANAGER back-office surface (the role exists; most
> tabs are still ADMIN), cash-rounding enablement, pagination/bundle
> splitting, broad accessibility cleanup, off-machine backup by default,
> installer/Windows, a production-signed Android release, and legal
> sign-off. The product must not
> be presented as compliant or certified.
>
> Full evidence, impact and fixes: [`docs/audit-2026-11-23/00_SUMMARY.md`](docs/audit-2026-11-23/00_SUMMARY.md).
>
> **Safe operating mode until those are fixed:** one owner-operated PC, server
> bound to `127.0.0.1` by default and reachable only over the shop's private
> network (Tailscale-only is the supported remote path), no external users,
> and no claim of legal compliance. Authentication is mandatory on every
> business write (there is no unauthenticated mode), but a loopback server
> can still be exposed by a reverse proxy — treat network reachability as a
> trust boundary.

---

## Requirements

- **Server:** Linux x64. Node.js **22 LTS**, npm, and build tools for
  `better-sqlite3` (`python3`, `make`, `g++`). A Windows server is not supported
  by the current deployment scripts.
- **Client:** a modern Chromium browser, or the Android Capacitor shell.
- **Timezone:** `Africa/Tunis` for business-date numbering and reports.
- **Dependencies:** `npm start` runs TypeScript through `tsx`, which is a
  **devDependency**. Install with `npm ci` (including dev dependencies). Do not
  use `npm ci --omit=dev` for the current server.
- **No license/EULA is included yet.** Add one before distributing the product.

---

## Quick start — development

```bash
npm ci

# terminal 1 — API + database on http://127.0.0.1:3000
npm run dev:server

# terminal 2 — Vite UI on http://localhost:5174 (proxies /api to :3000)
npm run dev:client
```

Open `http://localhost:5174`.

- `npm run dev` starts only the Vite client; it expects the API on port 3000.
- `npm run seed` loads the **development** catalogue, including the dev-only
  ADMIN cashier `cashier-admin` with PIN `0000`. `npm run seed:realistic`
  loads a realistic catalogue without touching the auth hashes. Never run
  either against a production database.
- On a fresh database, first-run setup asks for a register PIN and a master
  password (at least 8 characters, common values rejected): the PIN becomes
  the first ADMIN cashier and setup returns an ADMIN session. The server
  itself seeds no cashier.

---

## Production install (current code)

```bash
cd /opt/jazira-erp
git fetch origin
git checkout inventory-v2
git pull --ff-only

npm ci                 # full install: tsx is required at runtime
npm run build          # builds the client into dist/ and writes dist/build-id.txt

export NODE_ENV=production
export HOST=127.0.0.1
export PORT=3000
export DATABASE_PATH=/var/lib/jazira-erp/erp.sqlite
export BACKUP_DIR=/var/backups/jazira
export TZ=Africa/Tunis

npm run ops:preflight  # read-only DB/backup/schema check on DATABASE_PATH
npm start
```

The server serves the built SPA and the API from the same process. Open
`http://127.0.0.1:3000`.

Create `/var/lib/jazira-erp` and `/var/backups/jazira` with the service user and
`700` permissions first; the systemd template and exact commands are in
`docs/operations/production-runbook.md`.

Authentication is mandatory: first-run setup creates the ADMIN, and every
business write and hardware action requires a session (there is no
unauthenticated mode). Keep `HOST=127.0.0.1` by default and expose the server
only over the shop's private network (Tailscale) or a trusted reverse proxy
with HTTPS. Remember that a proxy can make remote callers look loopback —
network reachability is part of the trust boundary.

### systemd

Ready-to-copy templates are in `deploy/` (`jazira-erp.service`,
`jazira-erp.logrotate`, `deploy/README.md`). Edit the user and paths, then:

```bash
sudo cp deploy/jazira-erp.service /etc/systemd/system/jazira-erp.service
sudo systemctl daemon-reload
sudo systemctl enable --now jazira-erp
sudo systemctl status jazira-erp --no-pager
```

Keep `WorkingDirectory` at the repository root: `BackupService` writes to
`$BACKUP_DIR` or `cwd/backups`, and the preflight reads `server/db/schema.sql`
from that root.

---

## Upgrade security check (older databases)

Older builds created two cashiers with public PINs:

- `Administrateur` — role `ADMIN`, PIN `0000`
- `Caissier Principal` — role `CASHIER`, PIN `1234`

Fresh installs no longer seed them; `POST /api/auth/setup` creates the first
ADMIN from the PIN you choose. Startup now disables only rows whose PIN still
verifies against those defaults. Verify an upgraded install immediately:

1. Log in to the back-office with the **master password**.
2. Open **Caissiers**.
3. Confirm `POST /api/auth/session {"pin":"0000"}` and
   `{"pin":"1234"}` both return `401`. If either still works, change the PIN of
   `Administrateur` and change or deactivate `Caissier Principal`.
4. An empty cashier table is valid; it is no longer re-seeded.
5. Keep the server loopback-only until the release is signed off.

API alternative (requires `jq`):

```bash
TOKEN=$(curl -sS -X POST http://127.0.0.1:3000/api/auth/session \
  -H 'Content-Type: application/json' \
  -d '{"master_password":"YOUR_MASTER_PASSWORD"}' | jq -r .token)

# Change the seeded ADMIN cashier PIN
curl -sS -X PUT http://127.0.0.1:3000/api/cashiers/cashier-admin \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"pin":"NEW_PRIVATE_PIN","master_password":"YOUR_MASTER_PASSWORD"}'

# Change or deactivate the seeded CASHIER
curl -sS -X PUT http://127.0.0.1:3000/api/cashiers/cashier-1 \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"pin":"ANOTHER_PRIVATE_PIN","master_password":"YOUR_MASTER_PASSWORD"}'
```

Use a master password of at least 12 characters (the server enforces a
minimum of 8 and rejects common values). On a configured install the master
password is required to restore a database; on a fresh install with no
password set yet, restore instead requires the single-use recovery code
written to a server-only file beside the database (see the runbook).

---

## Tests and verification

```bash
npm test                     # Vitest: 340 files / 2,048 tests, ~11 min
npm run test:invariants      # 20-seed × 300-step randomized invariant harness
npx playwright install chromium   # once per machine
npm run test:e2e             # Playwright: 91 tests, own seeded DB (port 3012) + Vite 5176
npx tsc -b                   # type-check
npm run build                # production client build
npm run ops:preflight        # live DB read-only + backup/migration preflight
npm run ops:restore-drill    # disposable backup → mutate → restore check
```

GitHub Actions CI is configured in `.github/workflows/ci.yml` (type-check,
unit/integration tests, build, runtime audit, then Playwright), but no
recorded run gates this branch yet — run the full gate manually on every
release candidate and record the results. Playwright is the maintained
end-to-end suite.

---

## Backups and restore

- Daily snapshots go to `BACKUP_DIR` (default `cwd/backups`) and are pruned after
  30 days.
- An **off-machine copy is not configured by default**. Configure a USB/NAS path
  in **Paramètres → Sauvegardes**, test it, and enable the Z-report copy before
  go-live. A backup that only exists on the shop PC is not a backup.
- `POST /api/backups/restore` requires the master password on a configured
  install (on a fresh install with no password set, a single-use recovery
  code from the server-only file beside the database is required instead),
  validates the source, snapshots the current DB to
  `pre-restore-<timestamp>.sqlite`, swaps atomically, and rolls back if the
  app cannot reopen the file.
- Close every register session before restoring. The current restore path does
  not stop in-flight sales.
- Full procedure: [`docs/operations/production-runbook.md`](docs/operations/production-runbook.md).

---

## Offline / PWA

After one online visit the app shell works offline. A new deploy shows an
“update available — reload” banner. `/?nosw=1` unregisters the service worker and
clears its caches.

Important current limitations:

- Cashier bearer sessions last **7 days**; ADMIN/master sessions last
  **12 hours** with a 15-minute idle timeout. A cashier device that supplies
  a `device_id` at sign-in also receives a **90-day sliding device token**
  (send it as `X-Device-Token`): it is a full cashier credential for whoever
  holds it (sales, own-sale refunds/reprints within cashier scope), it never
  satisfies an ADMIN check, and each use extends its 90-day window. Revoke
  it in **Sécurité & journal** (ADMIN, `POST /api/security/device-tokens/:id/revoke`),
  by rotating the cashier's PIN, or by restoring a database. If the server
  is unreachable for longer than the bearer/token, the POS blocks the
  cashier until they can log in again.
- An offline close queues the counted cash; the official Z report is produced
  after sync.
- Receipts use a permanent per-device sequence (`REC-<DEVICE>-YYYYMMDD-NNNN`)
  shared by online and offline sales. Do **not** print an A4 invoice for an
  offline/temporary sale; wait for sync and issue the real invoice.
- `localhost` and a `*.ts.net` URL are separate browser origins with separate
  IndexedDB databases and offline queues. A sale queued on one origin does not
  appear on the other until each origin syncs.
- Pending offline operations that fail server validation stay in a review
  queue with the server reason: an ADMIN can void them with a reason, and a
  rejected sale can be corrected (lines/tenders) and resubmitted as a new
  linked record — cashiers need a manager grant for the correction.

---

## Android client (Capacitor)

The native shell wraps the same React UI and talks to the shop server over
HTTPS. First launch asks for the server URL, saved on-device. Bluetooth printing
uses the Capgo BLE shim, so the WebBluetooth ESC/POS path works with the shop's
POS58 thermal printer (58 mm).

Prerequisites: Android SDK + NDK and JDK 21. Use the checked-in Gradle
wrapper (`./gradlew`, Gradle 8.14.3) — do not use an older system Gradle.

```bash
npm run build
npx cap sync android
cd android
export JAVA_HOME=~/jdk-21
./gradlew assembleDebug
```

APK: `android/app/build/outputs/apk/debug/app-debug.apk` (debug-signed, for
development devices only).

**Release builds** are signed only from environment variables — no keystore
or password is committed (`*.jks`/`*.keystore` are git-ignored). Generate
your keystore once and keep it, with its passwords, offline somewhere safe;
losing it means you can never update the installed app:

```bash
keytool -genkeypair -keystore ~/jazira-release.jks -storetype JKS \
  -alias jazira -keyalg RSA -keysize 2048 -validity 10000 \
  -dname "CN=Jazira ERP, OU=Shop, O=Jazira, L=Tunis, ST=Tunis, C=TN"

export JAZIRA_KEYSTORE_PATH=~/jazira-release.jks
export JAZIRA_KEYSTORE_PASSWORD='choisie'
export JAZIRA_KEY_ALIAS=jazira
export JAZIRA_KEY_PASSWORD='choisie'
cd android && ./gradlew assembleRelease   # or bundleRelease for an AAB
```

Outputs: `android/app/build/outputs/apk/release/app-release.apk` (signed when
`JAZIRA_KEYSTORE_PATH` is set, otherwise `app-release-unsigned.apk`) and
`android/app/build/outputs/bundle/release/app-release.aab`. Verify a build
with `apksigner verify --print-certs`. Note: with the JDK-default PKCS12
keystore type the key password must equal the store password; `-storetype JKS`
allows distinct passwords. There is still no update channel — distribute
signed builds directly and reinstall to update.

The server must be reachable from the phone. Authentication is mandatory,
but prefer a private tunnel/reverse proxy (Tailscale-only) with HTTPS over
binding `HOST=0.0.0.0` on a shop LAN.
The `https://localhost` app origin is already allowlisted in CORS.

---

## Hardware

- Browser paths: WebUSB / WebSerial / WebBluetooth ESC/POS.
- Server-side paths: serial cash drawer and USB printer (`/dev/ttyUSB*`,
  `/dev/usb/lp*`, libusb Python helper).
- Server-side drawer-kick and printer endpoints require a session like
  every other business write; a stolen cashier session can still kick the
  drawer, so keep the server unreachable from untrusted devices while
  hardware is attached.
- Physical printer models, paper width, drawer pinout and Android BLE behaviour
  still require a physical handoff test.

---

## Documentation map

| Document | Purpose |
|---|---|
| [`docs/STATUS.md`](docs/STATUS.md) | **Start here** — branch, HEAD, tests, gates, open items |
| [`docs/README.md`](docs/README.md) | Documentation index: current vs historical |
| [`docs/compliance/tn-2026-legal-register.md`](docs/compliance/tn-2026-legal-register.md) | Tunisian tax/legal verification register — **currently unsigned** |
| [`docs/operations/production-runbook.md`](docs/operations/production-runbook.md) | Deploy, backup, restore, update, security and go-live gates |
| [`docs/operations/guide-installation.md`](docs/operations/guide-installation.md) | Step-by-step installation guide (French) |
| [`docs/manuel-utilisateur.md`](docs/manuel-utilisateur.md) | Short French user manual for shop staff |
| [`docs/operations/handoff-decisions.md`](docs/operations/handoff-decisions.md) | Agreed product/engineering decisions and known deviations |
| [`docs/operations/module-gate-matrix.md`](docs/operations/module-gate-matrix.md) | Which module gates which API/UI surface |
| [`docs/audit-2026-11-23/00_SUMMARY.md`](docs/audit-2026-11-23/00_SUMMARY.md) | Historical deep audit (2026-11-23), not current status |
| [`docs/erp-spec.md`](docs/erp-spec.md) | Original product scope (historical; current code has roles/sessions) |
| [`AGENTS.md`](AGENTS.md) | Engineering rules and current known deviations |

---

## License

MIT — see [`LICENSE`](LICENSE). Third-party notices for bundled dependencies
have not been compiled yet; add them before wider distribution.
