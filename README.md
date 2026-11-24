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
> **Still open before a general sale:** a `MANAGER` role, accountant sign-off for
> the late-offline policy, cash rounding, pagination/bundle splitting, broad
> accessibility cleanup, off-machine backup by default, installer/Windows,
> release-signed Android, user manual/import, LICENSE, the first GitHub CI run
> and legal sign-off. The product must not be presented as compliant or
> certified.
>
> Full evidence, impact and fixes: [`docs/audit-2026-11-23/00_SUMMARY.md`](docs/audit-2026-11-23/00_SUMMARY.md).
>
> **Safe operating mode until those are fixed:** one owner-operated PC, server
> bound to `127.0.0.1`, no LAN/Tailscale exposure, no external users, and no
> claim of legal compliance. If you must use a tablet, keep the server loopback
> and reach it through a trusted tunnel only after the P0 fixes.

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
- `npm run seed` loads the **development** catalogue and known dev credentials
  (`1234` / `admin123`). `npm run seed:realistic` loads a realistic catalogue
  without touching the auth hashes. Never run either against a production
  database.
- The first-run wizard creates the master password and global register PIN.
  After setup, immediately change or deactivate the seeded cashiers described in
  “First-run security mitigation” below.

---

## Production install (current code)

```bash
cd /opt/jazira-erp
git fetch origin
git checkout master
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

Keep `HOST=127.0.0.1` until the P0 authentication fixes land. The current API
does not authenticate most business writes and the hardware endpoints; exposing
`0.0.0.0` on a shop LAN or tailnet lets any reachable device change prices,
create cash refunds, adjust stock, or open the cash drawer.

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

Use a master password of at least 12 characters even though the current setup
form accepts 4. The master password can restore the database.

---

## Tests and verification

```bash
npm test                     # Vitest: 200 files / 1,370 tests, ~10–20 min
npm run test:invariants      # 5-seed randomized invariant harness
npx playwright install chromium   # once per machine
npm run test:e2e             # Playwright: 14 tests, isolated ports 3002/5176
npx tsc -b                   # type-check
npm run build                # production client build
npm run ops:preflight        # live DB read-only + backup/migration preflight
npm run ops:restore-drill    # disposable backup → mutate → restore check
```

There is currently **no CI configuration** in the repository. Run the full gate
manually on every release candidate. `npm run test:cypress` exists but Playwright
is the maintained end-to-end suite.

---

## Backups and restore

- Daily snapshots go to `BACKUP_DIR` (default `cwd/backups`) and are pruned after
  30 days.
- An **off-machine copy is not configured by default**. Configure a USB/NAS path
  in **Paramètres → Sauvegardes**, test it, and enable the Z-report copy before
  go-live. A backup that only exists on the shop PC is not a backup.
- `POST /api/backups/restore` requires the master password and validates the
  source, snapshots the current DB to `pre-restore-<timestamp>.sqlite`, swaps
  atomically, and rolls back if the app cannot reopen the file.
- Close every register session before restoring. The current restore path does
  not stop in-flight sales.
- Full procedure: [`docs/operations/production-runbook.md`](docs/operations/production-runbook.md).

---

## Offline / PWA

After one online visit the app shell works offline. A new deploy shows an
“update available — reload” banner. `/?nosw=1` unregisters the service worker and
clears its caches.

Important current limitations:

- Cashier sessions last **7 days**; ADMIN/master sessions last **12 hours**. If
  the server is unreachable for longer, the POS blocks the cashier until they
  can log in again.
- An offline close queues the counted cash; the official Z report is produced
  after sync.
- Receipts use a permanent per-device sequence (`REC-<DEVICE>-YYYYMMDD-NNNN`)
  shared by online and offline sales. Do **not** print an A4 invoice for an
  offline/temporary sale; wait for sync and issue the real invoice.
- `localhost` and a `*.ts.net` URL are separate browser origins with separate
  IndexedDB databases and offline queues. A sale queued on one origin does not
  appear on the other until each origin syncs.
- Pending offline operations that fail server validation are moved to a review
  queue and retried; there is no “edit/void/force post” action yet.

---

## Android client (Capacitor)

The native shell wraps the same React UI and talks to the shop server over
HTTPS. First launch asks for the server URL, saved on-device. Bluetooth printing
uses the Capgo BLE shim, so the WebBluetooth ESC/POS path works with the tested
MPT-II.

Prerequisites: Android SDK + NDK, JDK 21, Gradle 8.13 (use the project’s expected
version; do not use `/usr/bin/gradle` 4.x).

```bash
npm run build
npx cap sync android
cd android
JAVA_HOME=~/jdk-21 ~/gradle/gradle-8.13/bin/gradle assembleDebug
```

APK: `android/app/build/outputs/apk/debug/app-debug.apk`.

**This is a debug-signed APK.** There is no release signing configuration, AAB,
or update channel. Do not distribute it as a product until that is added.

The server must be reachable from the phone. `HOST=0.0.0.0` is unsafe until the
P0 authentication fixes land; prefer a private tunnel/reverse proxy with HTTPS.
The `https://localhost` app origin is already allowlisted in CORS.

---

## Hardware

- Browser paths: WebUSB / WebSerial / WebBluetooth ESC/POS.
- Server-side paths: serial cash drawer and USB printer (`/dev/ttyUSB*`,
  `/dev/usb/lp*`, libusb Python helper).
- **Current security gap:** the server-side drawer-kick and printer endpoints are
  unauthenticated. Do not expose the server to a LAN/tailnet while a drawer or
  printer is attached; any reachable client could open the drawer or print.
- Physical printer models, paper width, drawer pinout and Android BLE behaviour
  still require a physical handoff test.

---

## Documentation map

| Document | Purpose |
|---|---|
| [`docs/audit-2026-11-23/00_SUMMARY.md`](docs/audit-2026-11-23/00_SUMMARY.md) | Current deep audit, P0/P1/P2, decision review, roadmap |
| [`docs/audit-2026-11-23/10_FIX_LOG.md`](docs/audit-2026-11-23/10_FIX_LOG.md) | Commits, status and verification for the remediation |
| [`docs/plans/remediation-2026-11-23.md`](docs/plans/remediation-2026-11-23.md) | Executable remediation plan, gates, tests, migrations and rollout |
| [`docs/operations/production-runbook.md`](docs/operations/production-runbook.md) | Deploy, backup, restore, update, security and go-live gates |
| [`docs/operations/handoff-decisions.md`](docs/operations/handoff-decisions.md) | Agreed product/engineering decisions and known deviations |
| [`docs/operations/module-gate-matrix.md`](docs/operations/module-gate-matrix.md) | Which module gates which API/UI surface |
| [`docs/compliance/tn-2026-legal-register.md`](docs/compliance/tn-2026-legal-register.md) | Tunisian tax/legal verification register — **currently unsigned** |
| [`docs/erp-spec.md`](docs/erp-spec.md) | Original product scope (historical; current code has roles/sessions) |
| [`AGENTS.md`](AGENTS.md) | Engineering rules and current known deviations |

---

## License

No `LICENSE` or EULA is present yet. Add one, plus third-party notices, before
selling or distributing the software.
