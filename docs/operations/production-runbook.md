# Production runbook — ERP & POS

One legal entity per install, one Node process, one SQLite database. This
runbook covers deployment, backup/restore, updates, rollback and the checks to
run before go-live. It does **not** replace the accountant/lawyer sign-off in
`docs/compliance/tn-2026-legal-register.md`.

> ## Current status — hardening pass 2026-11-24
>
> **Do not call an install production-ready or legally compliant yet.**
> The five audit stop-ship issues are fixed, plus the 2026-11-24 hardening
> pass: atomic offline outbox, frozen shop/customer/product snapshots, late
> offline sale/close with audit, ADMIN review-item void, device tokens,
> purchase void via a full `AVF` return, cancellation period guards,
> cashier-scoped avoir printing, restore blocked with open sessions, real
> readiness write probe, support bundle, CSP-safe theme bootstrap, versioned
> PWA cache and unique supplier invoices.
>
> **Still open:** accountant sign-off for the late-offline policy, cash
> rounding enablement, pagination/bundle splitting, broad accessibility,
> off-machine backup by default, installer/Windows and a production-signed
> Android release. Full evidence:
> `docs/audit-2026-11-23/00_SUMMARY.md`; progress:
> `docs/audit-2026-11-23/10_FIX_LOG.md`.
>
> **Safe operating mode until Gate 5/6:** one owner-operated PC,
> `HOST=127.0.0.1`, no untrusted LAN/tailnet exposure, no external clients, no
> official invoice/TEJ filing claim. See §3 for the upgrade mitigation and §10
> for the full limitation list.

## 1. Host prerequisites

- Linux x64 (the current deployment scripts assume Linux), Node.js 22 LTS, npm,
  and build tools for `better-sqlite3` (`python3`, `make`, `g++`). A Windows
  server is not supported by the current systemd/hardware scripts.
- `npm start` runs `tsx server/index.ts`; `tsx` is a **devDependency**. Install
  with full `npm ci`, not `npm ci --omit=dev`.
- A local disk with enough free space for the database plus at least two full
  backups.
- Timezone `Africa/Tunis` for business-date numbering and reports.
- Bound to loopback by default. Authentication is mandatory on every
  business write and hardware action (there is no unauthenticated mode);
  expose the server only over the shop's private network (Tailscale) or a
  trusted HTTPS reverse proxy, and remember that a proxy can make remote
  callers look loopback.
- No TLS is terminated by this app. A reverse proxy/Tailscale is required for
  HTTPS; plain HTTP on a shop LAN exposes bearer tokens and customer data.

Recommended environment:

```bash
export NODE_ENV=production
export HOST=127.0.0.1
export PORT=3000
export DATABASE_PATH=/var/lib/jazira-erp/erp.sqlite
export ALLOWED_ORIGINS=https://shop.example.tn
export TZ=Africa/Tunis
```

`ALLOWED_ORIGINS` only needs the browser origin when the SPA is served from a
different origin. Same-origin requests and the Capacitor
`https://localhost` client are handled separately.

## 2. Install / build

The commands below assume `DATABASE_PATH` and `BACKUP_DIR` from §1 are exported.

```bash
cd /opt/jazira-erp
git fetch origin
git checkout inventory-v2
git pull --ff-only
npm ci
npm run build
npm run ops:preflight -- --db "${DATABASE_PATH:?set DATABASE_PATH}" --backups "${BACKUP_DIR:?set BACKUP_DIR}"
```

The build writes `dist/` and `dist/build-id.txt`. The server serves `dist/` and
the API from the same process.

`npm ci` installs the dev dependencies because `npm start` uses `tsx`.
`npm run build` builds only the client; the server is executed from source.
There is no compiled server artifact yet. GitHub Actions CI is configured
(`.github/workflows/ci.yml`) but no recorded run gates this branch yet — keep
running the manual gate in §6.

### systemd unit

Ready-to-copy templates live in `deploy/` (`jazira-erp.service`,
`jazira-erp.logrotate`, `deploy/README.md`). Edit the user and paths before
installing.

```ini
[Unit]
Description=ERP & POS
After=network.target

[Service]
Type=simple
User=jazira
Group=jazira
WorkingDirectory=/opt/jazira-erp
Environment=NODE_ENV=production
Environment=HOST=127.0.0.1
Environment=PORT=3000
Environment=DATABASE_PATH=/var/lib/jazira-erp/erp.sqlite
Environment=BACKUP_DIR=/var/backups/jazira
Environment=TZ=Africa/Tunis
ExecStart=/usr/bin/npm start
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

Keep `WorkingDirectory` at the repo root: `BackupService` writes to
`cwd/backups` unless `BACKUP_DIR` is set, and `getRequiredTables()` reads
`server/db/schema.sql` from the same root.

## 3. First-run setup and the seeded-cashier mitigation

1. Open the app on the server host and run first-run setup: choose a register
   PIN (it becomes the first ADMIN cashier) and a master password. The server
   enforces a minimum of 8 characters and rejects common values — use 12+.
   Setup returns an ADMIN session. On a fresh install with no password set
   yet, a database restore requires the single-use recovery code written to
   a server-only file beside the database (`RESTORE_RECOVERY_CODE_FILE`
   overrides the path); on a configured install it requires the master
   password instead. See §4.
2. **Upgrade check only:** older databases created `Administrateur` (ADMIN, PIN
   `0000`) and `Caissier Principal` (CASHIER, PIN `1234`). Startup now disables
   only rows whose PIN still verifies against those defaults. Verify that
   `POST /api/auth/session {"pin":"0000"}` and `{"pin":"1234"}` both return
   `401`. If either still works, change/deactivate the cashier with the master
   password. A fresh install has no seeded cashiers; an empty table is valid.
3. Complete the business preset and enabled modules. Module onboarding always
   requires an ADMIN session; an existing install can use the in-wizard
   administrator login. `inventory` is core and cannot be disabled.
4. In **Paramètres → Fiscalité**, enter the shop legal profile, VAT/FODEC/
   timbre components and default sale/purchase profiles. All values start as
   `DRAFT`; do not mark them `VERIFIED` before the register is signed.
5. Enter opening stock through a purchase or an inventory adjustment dated in
   an open period.
6. Create the real cashier profiles and PINs; test the identity gate and a sale
   in a test session.
7. Confirm `GET /api/health` returns `{"status":"ok"}`.

API alternative for step 2 (requires `jq` and the master password):

```bash
TOKEN=$(curl -sS -X POST http://127.0.0.1:3000/api/auth/session \
  -H 'Content-Type: application/json' \
  -d '{"master_password":"YOUR_MASTER_PASSWORD"}' | jq -r .token)

curl -sS -X PUT http://127.0.0.1:3000/api/cashiers/cashier-admin \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"pin":"NEW_PRIVATE_ADMIN_PIN","master_password":"YOUR_MASTER_PASSWORD"}'

curl -sS -X PUT http://127.0.0.1:3000/api/cashiers/cashier-1 \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"pin":"NEW_PRIVATE_CASHIER_PIN","master_password":"YOUR_MASTER_PASSWORD"}'
```

Verify that `POST /api/auth/session {"pin":"0000"}` and
`POST /api/auth/session {"pin":"1234"}` both return `401` before you let anyone
else use the install.

## 4. Preflight and backup drill

Run this before every deployment and at least weekly in production:

```bash
npm run ops:preflight
# explicit paths:
npm run ops:preflight -- --db /var/lib/jazira-erp/erp.sqlite --backups /var/backups/jazira
```

It performs a **read-only** check of the live DB, creates an online snapshot in
the backup directory, validates the snapshot with `BackupService`, copies it to
a throwaway path, runs the normal schema/migration init on the copy, then
checks integrity, foreign keys, current tables/columns and core row counts. It
never restores over the live file.

Expected result for a ready install: `0 échec(s)` and `0 avertissement(s)`.
The check count can grow as new migrations are added; read the failure line, not
the total.

A `WARN` for authentication or modules means the install is not finished, not
that the backup is bad. A `FAIL` means stop and fix the host/database.

### What the preflight proves

- The live SQLite file passes `PRAGMA integrity_check` and
  `PRAGMA foreign_key_check`.
- The online backup is readable and restorable.
- The app's current schema/migrations run cleanly on a copy of the real data
  without losing core rows.
- The critical columns added by recent phases exist
  (`suppliers.credit_balance`, `withholding_certificates.tej_action`,
  `fiscal_periods`, `purchase_returns`, `tej_declarations`, etc.).

It does **not** prove the last restore swap on the live host. A disposable
end-to-end check is available as:

```bash
npm run ops:restore-drill
```

It creates a temporary seeded database, takes a backup, mutates it, restores
the backup, verifies the marker/product/supplier and deletes the drill. Do the
full host-level drill on a staging VM or a copied database with the server
stopped:

1. Stop the server.
2. Copy the production DB and `backups/` to the staging VM.
3. Start the server against the copy (`DATABASE_PATH=/tmp/erp-drill.sqlite`).
4. Restore a backup through **Paramètres → Sauvegardes** or
   `POST /api/backups/restore` (configured installs: master password; fresh
   unconfigured installs: the single-use recovery code file from §3).
5. Verify row counts, a recent sale, stock and the audit log head.
6. Destroy the drill copy.

`BackupService.restoreBackup()` already snapshots the current DB to
`backups/pre-restore-<timestamp>.sqlite`, validates the source, swaps
atomically and rolls back if the app cannot reopen the file. Never restore
without a pre-restore snapshot and never edit a backup by hand.

### Off-machine copy: target-PC handoff drill

A backup that only exists on the shop PC is not a backup. Before handoff, run
this on the target PC and record the evidence:

1. Mount the second location (USB disk or NAS/tailnet share) and confirm it is a
   real mount, not a folder on the same disk: `findmnt -T /mnt/erp-backup`.
2. Set `BACKUP_DIR` to the local backup folder in the systemd unit
   (`Environment=BACKUP_DIR=/var/backups/jazira`) and restart the service.
3. In **Paramètres → Sauvegardes**, set **Chemin du dossier externe** to a
   writable folder under the mount, click **Tester accès**, then save. Enable
   **copie externe à chaque clôture de caisse (Rapport Z)**.
4. Click **Sauvegarder immédiatement sur le disque**, then verify the file on the
   off-machine host:
   ```bash
   sha256sum /mnt/erp-backup/backup-external-*.sqlite
   sqlite3 /mnt/erp-backup/backup-external-*.sqlite \
     "PRAGMA integrity_check; SELECT COUNT(*) FROM sales; SELECT COUNT(*) FROM products;"
   ```
5. Copy that external file to a scratch path and start a second server against
   the copy (`DATABASE_PATH=/tmp/erp-handoff.sqlite PORT=3001 npm start`). Log in,
   open the last sale and a Z report, then delete the scratch copy. This proves
   the off-machine file is readable by the app without touching the live DB.
6. Record in the handoff log: date/time, host, backup filename, SHA-256,
   `sales`/`products` counts and operator. Repeat the drill after the shop's
   first real sale.

The external path is a server-side filesystem path. It must be writable by the
service user; do not point it at a browser download folder or a path that is
only mounted for the interactive desktop user.

## 5. Daily operations

- **Backups:** the service runs a startup check and a daily snapshot in
  `backups/`, pruning files older than 30 days. Configure an external copy
  (USB/NAS) in **Paramètres → Sauvegardes** and run a manual external backup
  after closing the month. A backup that only exists on the shop PC is not a
  backup.
- **Month close:** close every register session first, then lock the month in
  **Paramètres → Périodes fiscales**. Locking blocks new sales, refunds,
  purchases, expenses, supplier/customer payments, stock adjustments,
  commercial-paper events, register movements and withholding certificates in
  that month. Reopening requires a written reason and is audited.
- **TEJ:** generate the declaration, file it on the portal, then mark it
  `Déposée` and later `Acceptée` or `Rejetée` with the portal reference/reason.
  A rejected declaration returns its certificates to the modification queue.
- **Document numbering:** invoices are numbered only on A4 print; BLs and AVF
  supplier credit notes are atomic daily sequences. Never renumber or delete an
  issued document.
- **Audit:** admin writes and fiscal actions append to the hash-chained
  `audit_log`. Do not truncate it; anchor the head hash in the backup records.
  Inventory adjustments are reversed with a linked entry; never delete the
  original journal row.
- **Offline:** checkout works while the browser has cached data and the cashier
  session is valid (7 days). An offline close queues the counted cash and marks
  the local session closed; the official Z is produced after sync. Receipts use
  the permanent per-device sequence (`REC-<DEVICE>-YYYYMMDD-NNNN`); do not issue
  an A4 invoice offline.
- **Blind count:** the API redacts the expected cash and its components from
  open-session payloads; the interim X report is marked `blind`. Treat it as a
  separation-of-duties control, not a barrier against direct database access.

## 6. Update / rollback

Update:

```bash
# On the staging/build machine: run the release gate first.
cd /opt/jazira-erp
npm ci
npx tsc -b
npm test
npx playwright install chromium   # once per machine
npm run test:e2e                  # isolated ports 3012/5176 (E2E_SERVER_PORT overrides)
npm run build
npm run ops:preflight
# Then deploy the verified tree to the shop PC and run:
cd /opt/jazira-erp
npm ci                  # full install; tsx is a devDependency
npm run build
npm run ops:preflight
sudo systemctl restart jazira-erp
curl -fsS http://127.0.0.1:3000/api/health
OFFLINE_BASE_URL=http://127.0.0.1:3000 npm run ops:verify-offline-shell
```

`ops:verify-offline-shell` launches a fresh browser, installs the service
worker, checks the versioned cache contains `index.html`, the entry chunk and
`PosV2-*.js`, then reloads with the network disabled. Run it after every build:
a failure means an offline reload would request a chunk the cached shell does
not have. After deploying new hashed assets, each device must load the app
online once so the new service worker installs; `https://…/?nosw=1` clears an
old worker and its caches if a device is stuck.

GitHub Actions CI (`.github/workflows/ci.yml`) runs on pushes to `master`,
`inventory-v2` and `fix/**` plus pull requests: type-check, unit/integration
tests, build, Playwright, and a non-blocking runtime audit while the known
transitive findings via `@capacitor/cli` remain (see §10). Still run the
full gate manually on every release candidate and record the results in
`docs/STATUS.md`.

Then smoke-test: login, open a register, one sale, one refund/avoir, purchase
list, TEJ tab, fiscal periods. Check the browser console for errors.

Rollback:

1. Keep the previous commit hash and the pre-update backup filename.
2. `git checkout <previous-commit> && npm ci && npm run build`.
3. Restore the pre-update backup only if the database migration cannot be
   reversed; the schema init is additive and idempotent, so a code rollback
   usually does not need a DB rollback.
4. Restart and re-run the smoke test.

## 7. Monitoring and logs

- Health: `GET /api/health` every minute from the host or a tailnet monitor.
  `GET /api/health/ready` runs `PRAGMA quick_check`, a no-op write probe,
  directory write access, backup age and disk checks; `503` means DB/disk
  critical. Use `GET /api/support/bundle` (ADMIN) for a build/counts/integrity/
  audit-head snapshot without paths or secrets.
- Historical document snapshots: `npm run ops:backfill-snapshots` is a dry run;
  `npm run ops:backfill-snapshots -- --apply` writes `BACKFILL_CURRENT` on legacy
  rows. Production writes require `ALLOW_PRODUCTION_BACKFILL=1`.
- Disk: alert at 20% free; SQLite needs room for WAL, backups and the
  pre-restore snapshot.
- Backup age: the newest file in `backups/` must be < 24h old; the startup check
  logs a warning if not. `GET /api/health/ready` also reports `external_backup`
  as `ok`, `stale`, `missing`, `error` or `disabled` without exposing the mount
  path. A failed Z-close copy is returned in the close response and shown on the
  Z screen; the close still commits, but treat the warning as an incident and
  create a manual external backup.
- Logs: capture stdout/stderr with journald. If using a file, rotate daily and
  keep 14–30 days:

```conf
/var/log/jazira-erp/*.log {
  daily
  rotate 30
  compress
  missingok
  notifempty
  copytruncate
}
```

- Errors: the API returns generic messages for 500s and logs the details
  server-side. Correlate with the `audit_log` (admin/fiscal actions) and the
  backup timestamps.

## 8. Security checklist

- [ ] Server bound to `127.0.0.1` and exposed only over the shop private
      network (Tailscale) or a trusted HTTPS proxy. Authentication is
      mandatory on every write — there is no unauthenticated mode.
- [ ] Seeded cashiers `Administrateur` (`0000`) and `Caissier Principal` (`1234`)
      have been changed or deactivated; both default PINs return `401`.
- [ ] Master password is at least 12 characters and is not stored in a browser
      profile, shell history or shared document.
- [ ] `DATABASE_PATH` and `backups/` are owned by the service user, mode
      `600`/`700`.
- [ ] Admin/cashier sessions are understood: ADMIN/master 12h with a
      15-minute idle timeout; cashier bearer 7 days; cashier device token
      90 days sliding (`X-Device-Token`, a full cashier credential for
      whoever holds it, never ADMIN). Revoke device tokens in
      **Sécurité & journal**, by PIN rotation, or by restoring a database.
- [ ] `ALLOWED_ORIGINS` lists only the real UI origin.
- [ ] Backups are copied off the shop PC and access-controlled.
- [ ] No untrusted device can reach the server while a cash drawer or printer
      is attached: the hardware endpoints require a session, but a stolen
      cashier session can still kick the drawer.
- [ ] The legal register sign-off and TEJ portal acceptance are recorded before
      any official filing claim.

## 9. Go-live gate

Do not call the install production-ready or production-compliant until all of
these are true.

### 9.1 Safety and correctness (P0 from the 2026-11-23 audit)

- [ ] Fresh install no longer seeds `0000`/`1234`; the first ADMIN cashier is
      created from setup or created explicitly.
- [ ] Changing the master requires an ADMIN session and the current master.
- [ ] Every business **write** and the hardware endpoints require an
      authenticated session; catalog/stock/purchasing/accounting writes require
      ADMIN. Read authorization is implemented (Gate 1b).
- [ ] The blind-count API no longer returns cash components for an OPEN
      session, including `payments.cash_paid` and `cashiers[].cash_paid` in the
      interim X report.
- [ ] A cashier can sell after a multi-day offline period (7-day bearer plus a
      90-day device token), and a register can be closed offline.
- [ ] An ADMIN can void a stuck review item with a reason, and the late-offline
      report is reviewed before the accountant signs the policy.

### 9.2 Legal and accounting

- [ ] Accountant/lawyer signed the legal register rows and questionnaire.
- [ ] Tax values are `VERIFIED` and the first VAT/withholding returns reconcile.
- [ ] A TEJ sandbox/production upload was accepted; the declaration is marked
      `Acceptée` with the portal reference.
- [ ] Invoice/ticket/BL/avoir legal mentions are configured and the retention
      period is signed.
- [ ] Invoice/BL/product/customer/shop identity snapshots are fixed so a reprint
      is reproducible.
- [ ] Z-report and VAT/customer/register reports use the frozen tax breakdowns,
      not a hardcoded 19%/1.19.
- [ ] A TEJ/certification (NACEF) and TTN e-invoicing decision is recorded.

### 9.3 Operations

- [ ] `npm run ops:preflight` passes on a copy of the production DB.
- [ ] Full restore drill passed on a staging copy; restore refuses while a
      register session is open.
- [ ] Golden ticket, facture, BL, avoir and TEJ files are archived.
- [ ] `npm ci`, `npx tsc -b`, `npm test`, `npm run test:e2e` and `npm run build`
      are green on the exact release tree.
- [ ] The shop PC installs from a verified build, not an uncommitted working
      tree.
- [ ] Cashiers and admin are trained on the identity gate, refunds/avoirs,
      month close, offline limits and backup restore.
- [ ] A rollback path to the previous process/commit is documented and tested.

Until then the system may be used for a controlled pilot with `DRAFT` tax
values, but it must not file VAT/TEJ or be represented as legally certified.

## 10. Known limitations — safe operating mode (2026-11-23)

These are reproduced from `docs/audit-2026-11-23/00_SUMMARY.md`. They are
documentation-accurate as of this date; remove a limitation only when its fix
lands and a verification test is added.

| Area | Limitation | Safe workaround / decision |
|---|---|---|
| Bootstrap | Fixed in Gate 0: no seeded cashiers; setup creates the first ADMIN | Existing installs: verify `0000`/`1234` return 401 |
| Auth | Fixed in Gate 0: master change requires ADMIN + current master | Keep loopback until the release is signed off |
| Authorization | **Writes** require a session; catalog/stock/purchasing/accounting/manufacturing/commercial-paper writes and reads require ADMIN. Customer/sale/register/container/catalogue reads require a session; product and packaging costs are hidden from cashiers. Full customer statements are ADMIN | Cashier still reads operational customers and sales; do not treat cost fields as available in POS code |
| Blind count | Fixed: open-session cash components, `payments.cash_paid`, `cashiers[].cash_paid` and movements are redacted; interim X is `blind` | Do not expose raw JSON as a trusted audit |
| Offline | Cashier bearer 7 days plus a 90-day revocable device token; credit limit blocked at queue; inactive cashier syncs; atomic outbox; frozen snapshots; offline A4 invoice blocked; offline close queues counted cash; late sale/close accepted with audit. Official Z after sync | Review `GET /api/reports/late-offline`; do not print a Z before sync |
| Offline documents | Receipts use the device sequence `REC-<DEVICE>-…`; A4 invoices are blocked offline | Do not issue A4 invoices offline; reprint after sync |
| Sync | A completed offline sale keeps its frozen tax and identity snapshots; the tender/credit policy enforced at checkout is accepted with an audit entry. Rejected operations land in a review queue with the server reason: ADMIN can void with a reason, or the sale can be corrected (manager grant for cashiers) and resubmitted as a new linked record; the original is kept superseded. Late sale/close is marked and reported | Review the queue after reconnects; review the late-offline report |
| Legal documents | New sales freeze customer/product/shop identity; legacy sales without snapshots fall back to current data | Treat legacy reprints as reconstructed until reissued |
| Credits | A cashier can read/print the avoir they created; ADMIN can read any. A cash refund above the cash tendered (card/cheque/wallet sale) requires ADMIN | Refund non-cash sales to wallet/credit, or call an ADMIN for cash |
| Drawer | POS cash debt payments/wallet top-ups insert a linked register `CASH_IN` and count in the Z; back-office cash and POS non-cash only write the customer ledger | POS cash requires an OPEN session; back-office cash requires ADMIN; never add back-office cash to the drawer manually |
| Instruments | Cheque/traite is a customer debt ticket until `ENCAISSE`; a bounce leaves the debt open. Cash-flow counts the instrument at `clearance_date`. A debt repayment by cheque must be a RECEIVED paper, not a customer payment method | Deposit/clear the paper when the bank confirms; a bounce needs follow-up, not a new manual debt |
| Packaging | Explicit `packaging_role` drives the double-count guard; startup backfills English/French category synonyms and the material form can set it | Set the role when the category is custom; a legacy row with no role still falls back to its category |
| Approvals | Optional POS price/discount approval (`pos_price_approval_enabled`, default off). Cash refunds above the cash tendered require ADMIN | Enable the setting for multi-staff shops; review `SALE_PRICE_OVERRIDE` audit entries |
| Backups | Off-machine copy is optional; restore is refused while a register session is open (`409 OPEN_SESSIONS`) | Configure USB/NAS, enable Z copy; close every session before restore |
| CI/release | CI runs on `master`/`inventory-v2`/`fix/**` pushes and PRs (runtime audit is non-blocking while known transitive findings via `@capacitor/cli` remain); server runs via `tsx`; Android release signing is environment-configured but no production keystore has been issued; no installer exists (user manual and CSV import do) | Keep branches green and record gates in `docs/STATUS.md`; do not distribute debug APKs |
| Legal | Legal register unsigned; TEJ/TTN/certification open | Pilot only; no official filing/compliance claim |

The audit also lists the exact code locations and remediation tests. Do not
weaken a limitation in this table without adding the corresponding regression
test first.
