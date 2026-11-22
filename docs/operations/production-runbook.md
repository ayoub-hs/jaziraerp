# Production runbook — ERP & POS

One legal entity per install, one Node process, one SQLite database. This
runbook covers deployment, backup/restore, updates, rollback and the checks to
run before go-live. It does **not** replace the accountant/lawyer sign-off in
`docs/compliance/tn-2026-legal-register.md`.

## 1. Host prerequisites

- Linux x64 (or the shop PC), Node.js 22 LTS, npm, build tools for
  `better-sqlite3` (`python3`, `make`, `g++`).
- A local disk with enough free space for the database plus at least two full
  backups.
- Timezone `Africa/Tunis` for business-date numbering and reports.
- Bound to loopback by default. Expose it on the LAN/tailnet deliberately
  (`HOST=0.0.0.0` plus a firewall rule), never directly to the internet.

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

```bash
cd /opt/jazira-erp
git fetch origin
git checkout master
git pull --ff-only
npm ci
npm run build
npm run ops:preflight
```

The build writes `dist/` and `dist/build-id.txt`. The server serves `dist/` and
the API from the same process.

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

## 3. First-run setup

1. Open the app, create the master password and PIN. There are no default
   production credentials. Setup returns an ADMIN session, so the next step can
   be completed from a LAN client or the server host.
2. Complete the business preset and enabled modules. Module onboarding always
   requires an ADMIN session; an existing install can use the in-wizard
   administrator login. `inventory` is core and cannot be disabled.
3. In **Paramètres → Fiscalité**, enter the shop legal profile, VAT/FODEC/
   timbre components and default sale/purchase profiles. All values start as
   `DRAFT`; do not mark them `VERIFIED` before the register is signed.
4. Enter opening stock through a purchase or an inventory adjustment dated in
   an open period.
5. Create cashier profiles and PINs; test the identity gate and a sale in a
   test session.
6. Confirm `GET /api/health` returns `{"status":"ok"}`.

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

Expected result for a ready install:

```text
13 contrôles · 0 échec(s) · 0 avertissement(s)
```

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
   `POST /api/backups/restore` with the master password.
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

## 6. Update / rollback

Update:

```bash
cd /opt/jazira-erp
npm run ops:preflight
git fetch origin && git pull --ff-only
npm ci
npm run build
npm run ops:preflight
sudo systemctl restart jazira-erp
curl -fsS http://127.0.0.1:3000/api/health
```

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
  `GET /api/health/ready` adds DB writability, backup age and disk checks;
  `503` means DB/disk critical.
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

- [ ] Server bound to loopback or a private tailnet; no public port.
- [ ] OS firewall allows only the shop LAN/VPN and the reverse proxy.
- [ ] `DATABASE_PATH` and `backups/` owned by the service user, mode `600`/`700`.
- [ ] Master password and cashier PINs set; no default credentials.
- [ ] Admin session tokens are short-lived and revoked on restore.
- [ ] `ALLOWED_ORIGINS` lists only the real UI origin.
- [ ] Backups copied off the shop PC and access-controlled.
- [ ] The legal register sign-off and TEJ portal acceptance are recorded before
      any official filing claim.

## 9. Go-live gate

Do not call the install production-compliant until all of these are true:

- [ ] Accountant/lawyer signed the legal register rows and questionnaire.
- [ ] Tax values are `VERIFIED` and the first VAT/withholding returns reconcile.
- [ ] A TEJ sandbox/production upload was accepted; the declaration is marked
      `Acceptée` with the portal reference.
- [ ] `npm run ops:preflight` passes on a copy of the production DB.
- [ ] Full restore drill passed on a staging copy.
- [ ] Golden ticket, facture, BL, avoir and TEJ files are archived.
- [ ] Cashiers and admin are trained on the identity gate, refunds/avoirs,
      month close and backup restore.
- [ ] A rollback path to the previous process/commit is documented and tested.

Until then the system may be used for a controlled pilot with `DRAFT` tax
values, but it must not file VAT/TEJ or be represented as legally certified.
