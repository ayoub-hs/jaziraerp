# Deployment artifacts

> **Current status (2026-11-23):** do not expose this server on a LAN/tailnet or
> represent it as legally compliant yet. A fresh database seeds known cashier
> PINs, most business APIs and the hardware endpoints are unauthenticated, and
> the offline session/close limits are open. See
> `docs/audit-2026-11-23/00_SUMMARY.md`. Keep `HOST=127.0.0.1` until the P0 fixes
> land.

These files are templates. Edit users and paths for the host before installing.

## systemd

```bash
sudo cp deploy/jazira-erp.service /etc/systemd/system/jazira-erp.service
sudo systemctl daemon-reload
sudo systemctl enable --now jazira-erp
sudo systemctl status jazira-erp --no-pager
```

The unit expects:

- code at `/opt/jazira-erp`
- service user/group `jazira`
- database at `/var/lib/jazira-erp/erp.sqlite`
- backups at `/var/backups/jazira` (`BACKUP_DIR` is honored by `BackupService`)
- `dist/` built with `npm run build`
- **full `npm ci`**, including dev dependencies: `npm start` runs the server with
  `tsx`, which is a devDependency. `npm ci --omit=dev` will break the service.

Create the directories and permissions once:

```bash
sudo install -d -o jazira -g jazira -m 700 /var/lib/jazira-erp /var/backups/jazira
```

## Logs

The unit logs to journald:

```bash
journalctl -u jazira-erp -f
```

`deploy/jazira-erp.logrotate` is only for a file-based log setup; install it as
`/etc/logrotate.d/jazira-erp` if you redirect stdout/stderr to a file.

## Preflight and readiness

Before starting or updating:

```bash
cd /opt/jazira-erp
npm run ops:preflight
```

Readiness endpoint:

```bash
curl -s http://127.0.0.1:3000/api/health/ready
```

It reports `db`, `backups` (ok/stale/missing) and `disk` (ok/low/critical)
without exposing host paths. `503` means the DB or disk is critical; a stale
backup is `degraded` but does not stop sales.

See `docs/operations/production-runbook.md` for the full deploy, backup,
restore and rollback procedure.
