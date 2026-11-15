# 01 — Phase 0: Access boundary and destructive surface

**Date:** 2026-11-15
**Status:** findings reproduced against a copy of `data/erp.sqlite`; production data untouched.
**Scope:** `server/index.ts`, `auth.ts`, `settings.ts`, `backup.ts`, `hardware.ts`, `cashiers.ts`, `backupService.ts`, CORS/CSRF behaviour.

---

## 1. Deployment threat model (confirmed by operator)

| Surface | Reachability | Trust anchor |
| --- | --- | --- |
| Desktop browser | `http://127.0.0.1:3000` (default `HOST=127.0.0.1`) | local OS user |
| Remote / phone | `tailscale serve` → `https://<host>.<tailnet>.ts.net` → `127.0.0.1:3000` | **Tailscale device identity only** |
| Android app | `HOST=0.0.0.0` or Tailscale IP, origin `https://localhost` | network reachability |

`README.md:8` and `README.md:36-37` confirm this layout. Consequences:

- There is **no user identity** in the request path. Tailscale authenticates *devices*, not *people*; every tailnet peer that can reach the URL is functionally an administrator.
- Any process on the POS machine can reach the API; so can any device on the shop Wi-Fi when `HOST=0.0.0.0` is used for the phone.
- The UI lock (`is_locked`) is therefore the only thing separating "cashier at the till" from "full admin", and it is not enforced server-side (§F-04).

**Verdict:** the boundary is network reachability. Every finding below is conditioned on that: `Critical` where it grants or completes takeover from a tailnet peer, `High` where it grants it from a local process, `Medium`/`Low` otherwise.

---

## 2. Reachability matrix (proven, not inferred)

All probes ran against `/tmp/opencode/audit-phase0/erp-copy.sqlite` (byte copy of `data/erp.sqlite` incl. WAL) on port 3111, with `HARDWARE_DISABLED=1`.

| # | Request | Credential | Locked | Result |
| --- | --- | --- | --- | --- |
| 01 | `GET /api/settings` | none | no | **200**, returns `pin_hash` (128 hex), `master_password_hash`, `install_salt`, `is_auth_configured` |
| 03 | `GET /api/products` | none | no | **200**, full catalog |
| 04 | `POST /api/auth/lock` | none | no | **200** `{locked:true}` |
| 06 | `GET /api/products` | none | **yes** | **200**, still served |
| 07 | `POST /api/customers` | none | **yes** | **201**, row created |
| 08 | `POST /api/settings {"is_auth_configured":"false"}` | none | yes | **200** |
| 10 | `POST /api/auth/setup {pin:"9999",…}` | none | yes | **200**, credentials replaced |
| 11 | `POST /api/auth/unlock {pin:"9999"}` | attacker PIN | yes | **200**, `shop_name` = attacker value |
| 14 | `POST /api/cashiers/set-pin {cashier_id:"cashier-admin",pin:"0000"}` | none | yes | **200**, admin PIN replaced without old PIN |
| 15 | `POST /api/cashiers/verify-pin` with new PIN | none | yes | **200** `role:ADMIN` |
| 16 | 15× `verify-pin` with wrong PIN | none | yes | **15× 401**, no 429, no lockout |
| 18 | `POST /api/auth/lock`, `Origin: https://evil.example`, `Content-Type: text/plain` | none | no | **200** `{locked:true}` (simple request, no preflight) |
| 20 | `POST /api/backups/restore {filename:"backup-2026-11-15_08-58-14.sqlite"}` | none | no | **200** "Database restored successfully" |
| 21 | `POST /api/backups/test-path {path:"/etc"}` | none | no | **200** `EACCES … '/etc/.probe-….tmp'` |
| 22 | `POST /api/backups/test-path {path:"/tmp/…"}` | none | no | **200** `writable:true`, `free_bytes: 23962570752` |
| 23 | `GET /api/backups/download/..%2F..%2Fdata%2Ferp.sqlite` | none | no | **404** (traversal guard works) |
| 24 | `POST /api/hardware/drawer/kick` | none | no | **500** "Serial port /dev/ttyUSB0 not found" (reached the handler) |
| 25 | `POST /api/hardware/printer/print {rawBytes:[27,64]}` | none | no | **503** "Printer device not found" (reached the handler) |

Structural confirmation: `grep -rnE "authorization|Bearer|requireAuth" server/**/*.ts` returns **zero matches**, and `server/index.ts:41-104` mounts all 28 routers with no gate.

---

## 3. Findings

House format: `[SEV] file:line | problem | evidence | fix`.

### F-01 `[Critical]`
`server/routes/settings.ts:93` | `GET /api/settings` returns every key in the `settings` table, including `pin_hash`, `master_password_hash`, `install_salt` and `is_auth_configured`; the same response is returned by the POST/PUT handlers at `:122-127` | probe 01: `pin_hash_len:128`, `exposes_install_salt:true` | Return only whitelisted display keys from `GENERAL_SETTINGS_DEFAULTS` + `WHITELIST_KEYS`; never expose `*_hash`, `install_salt`, `is_auth_configured`, `is_locked`, `auth_failed_attempts`, `auth_locked_until`.

**Why Critical:** the scrypt hash and its salt are both public, so a 4-digit PIN (10 000 candidates, tens of milliseconds each with Node's default scrypt cost) is recoverable in minutes on one core. Combined with F-02 it is moot — F-02 needs no cracking at all.

### F-02 `[Critical]`
`server/routes/settings.ts:102-131` | `POST|PUT /api/settings` upserts **any** key from the request body with no whitelist, unauthenticated; `is_auth_configured`, `pin_hash`, `install_salt` and `is_locked` are all writable | probes 08→10→11: reset guard → `POST /api/auth/setup` returns 200 → `unlock` with attacker PIN returns 200 and the shop name becomes the attacker's value | Reject any key outside `WHITELIST_KEYS` + the explicit general-settings allowlist; move auth keys to a table/routes that only the auth module can write.

**Reproduction (copy DB only):**
```
POST /api/settings   {"is_auth_configured":"false"}
POST /api/auth/setup {"pin":"9999","password":"x","shop_name":"PWNED"}
POST /api/auth/unlock {"pin":"9999"}         → 200 {unlocked:true}
```
The `/setup` guard added since `AUDIT.md` (which required `is_auth_configured`) is correct in isolation but bypassable through this route, so the earlier Critical is **not** closed.

### F-03 `[Critical]`
`server/routes/backup.ts:54-72` + `server/services/backupService.ts:235-269` | `POST /api/backups/restore` is unauthenticated and accepts a caller-supplied base64 SQLite file; validation only checks `PRAGMA integrity_check`, `PRAGMA foreign_key_check` and the **names** of 7 tables (`CORE_RESTORE_TABLES`) | probe 20: restoring an existing backup over the live DB returned **200** with no credential. Second probe: a 7-table file authored by the auditor (`settings.pin_hash = 'ATTACKER-CONTROLLED'`, `sales = [('forged-sale','FAKE REVENUE')]`) was **installed**; the API then returned **500 `no such column: barcode`** while the swap had already happened, leaving the DB attacker-controlled and half-migrated | Require an authenticated, local-only restore (loopback-only middleware + explicit confirm token), validate the full schema/column set, and perform the swap in a temp copy with the app's own migration before replacing the live file; never report failure after a successful swap.

**Why Critical:** on the tailnet this is unauthenticated total data replacement (erase sales, install forged revenue, install own credentials) and a one-request denial of service. The 500-after-swap detail means even a careless legitimate restore leaves the shop without a working database while telling the operator it failed.

### F-04 `[High]`
`server/routes/auth.ts:255-265` + `server/index.ts:41-104` | `is_locked` is written by `/api/auth/lock` and read only by `/api/auth/status`; no middleware or route consults it | probe 04 sets `locked:true`, probe 05 confirms `{"locked":true}`, probes 06/07 still read the catalog and create a customer (**201**) | Either enforce the lock in one middleware over all `/api` writes (with an explicit allowlist: `auth/*`, `health`, read-only status) or delete the flag and document that it is a UI-only convenience.

**Why High:** the register shows a lock screen while the API remains fully writable from the same browser tab, another tab, the phone, or any tailnet peer. Cashier attribution (`sales.cashier_id` is client-supplied) loses its last vestige of meaning.

### F-05 `[High]`
`server/routes/cashiers.ts:165-200` (also `:119-155` via `PUT /api/cashiers/:id`) | `POST /api/cashiers/set-pin` resets any cashier's 4-digit PIN, including `role:ADMIN`, with no authentication and no verification of the current PIN | probe 14 reset `cashier-admin` to `0000` → probe 15 authenticated as `Administrateur:ADMIN` | Require the current PIN (or master credential) to change a PIN, restrict cross-cashier changes to `role=ADMIN` with an authenticated session, and store `scrypt(pin, per-cashier salt)` instead of plaintext.

**Why High:** it is an impersonation primitive for every shift/audit report and it turns the PIN from a credential into a label.

### F-06 `[High]`
`server/routes/cashiers.ts:202-266` | `verify-pin` compares plaintext (`cashier.pin !== pinStr`) with no attempt counter, delay or lockout; the PIN space is 10 000 | probe 16: 15 consecutive wrong PINs → 15× `401`, zero `429` | Reuse the `checkAuthLockout`/`recordAuthFailure` helpers already used by `/api/auth/unlock`, keyed per cashier, and hash the stored PIN.

### F-07 `[Medium]`
`server/routes/backup.ts:78-87` + `server/services/backupService.ts:60-80` | `POST /api/backups/test-path` probes an arbitrary absolute path and returns writability plus free space, and creates/removes a temp file in the target directory | probe 21: `/etc` → `EACCES: permission denied, open '/etc/.probe-1794745508133-luwl.tmp'` (leaks exact path and errno); probe 22: `/tmp/…` → `writable:true`, `free_bytes:23962570752` | Only allow paths already stored in `external_backup_path` / a fixed allowlist of mount points; never echo raw filesystem errors; drop `free_bytes` from the response.

### F-08 `[Medium]`
`server/index.ts:48-56` + `server/routes/auth.ts:255` | CORS blocks cross-origin *reads* (no `Access-Control-Allow-Origin` for unknown origins, confirmed by probe 17), but there is no `Origin` check on writes, and `/api/auth/lock` needs no body, so a plain HTML form POST with `Content-Type: text/plain` executes it | probe 18: `Origin: https://evil.example` + `text/plain` → **200** `{"success":true,"locked":true}` | Reject state-changing requests whose `Origin` is present and not allowlisted (or require `application/json` + a custom header on all mutating routes); this also protects the bodyless endpoints that cannot rely on preflight.

**Note:** the impact here is "any website the cashier visits can lock the till", not data loss. The same primitive applies to any future bodyless write.

### F-09 `[Medium]`
`server/routes/hardware.ts:516-578` | `POST /api/hardware/printer/print` accepts `rawBytes` (an arbitrary byte array) and writes it straight to the printer device; `POST /api/hardware/drawer/kick` fires the drawer | probes 24/25 reached the handlers with no credential (500/503 only because no device is attached) | Require the same authorization as the register, build bytes server-side from a `sale_id` only, and drop the `rawBytes` path (or gate it behind `NODE_ENV !== 'production'`).

**Why Medium:** paper/thermal-head wear and drawer-opening are physical effects an unauthenticated tailnet peer can trigger at will. The old `AUDIT.md` Critical (arbitrary file truncation through the port parameter) **is fixed**: `hardware.ts:30` now validates `/^\/dev\/(ttyUSB|ttyACM|ttyS)\d+$/` and opens with `O_WRONLY|O_NOCTTY`.

### F-10 `[Low]`
`server/routes/backup.ts:11-18` | `GET /api/backups` lists all 23 rolling snapshots with sizes and timestamps, and `GET /api/backups/download/:filename` serves them; combined with F-03 this is the rollback menu | probe 19: full list returned unauthenticated | Same authorization gate as F-03.

### F-11 `[Low]`
`server/index.ts:59-64` | Security headers are minimal; no `Cache-Control: no-store` on API JSON, no `Content-Security-Policy`, no `helmet` | `grep -rn "Cache-Control\|Content-Security-Policy\|helmet" server/` → only `index.ts:125,131` (static assets, `no-cache`) | Add `res.setHeader('Cache-Control','no-store')` for `/api`, and a CSP for the SPA shell.

---

## 4. Regression checks against `AUDIT.md` (2026-10-05)

| Previous finding | Status now | Evidence |
| --- | --- | --- |
| `hardware.ts` arbitrary file truncation via serial port parameter | **Fixed** | `hardware.ts:30` regex allowlist; `O_WRONLY` without `O_TRUNC` |
| `/api/auth/setup` allows unauthenticated takeover | **Still exploitable**, via a different route | guard at `auth.ts:104-108` is correct, but F-02 resets it |
| Backup download path traversal | **Fixed** | `backupService.ts:187` `path.basename` + `.sqlite` suffix; probe 23 → 404 |
| `is_locked` not enforced | **Still open** | F-04 |

---

## 5. Smallest coherent remediation set for Phase 0

1. One `requireLocalOrToken` middleware mounted before the routers, with an explicit allowlist (`/api/health`, `/api/auth/status|unlock|setup`, static shell). Everything else requires a server-issued session token (httpOnly cookie) established by `/api/auth/unlock`.
2. Whitelist settings writes (F-02) and filter settings reads (F-01). These two are independent of the middleware and worth doing even if the token flow slips.
3. Move `/api/backups/restore` behind local-only + a confirmation value, and validate schema columns, not just table names (F-03).
4. Decide the fate of `is_locked`: enforce it or remove it (F-04). Enforcement without a token is theatre.
5. Hash cashier PINs with a per-cashier salt and add lockout (F-05, F-06).

Items 1–3 are prerequisites for trusting **any** conclusion from Phases 1–8: today, every money-path invariant can be bypassed by writing directly to `/api/sales` or by replacing the database.

---

## 6. Remediation status (applied 2026-11-15)

All verified findings were fixed and each fix carries tests.

| Finding | Status | Commit |
| --- | --- | --- |
| F-01 settings read leaks credential material | **Fixed** — reads filtered to general + whitelist keys | `da4ce2f` |
| F-02 settings write upserts any key | **Fixed** — unknown keys reject the whole payload | `da4ce2f` |
| F-03 unauthenticated restore / stub DB accepted | **Fixed** — master password required, required-columns validation, rollback on post-swap failure | `51c4f48` |
| F-04 `is_locked` not enforced | **Fixed** — writes return 423 while locked; auth/health/restore exempt | `58649ba` |
| F-05 PIN reset without authority | **Fixed** — current PIN or master password required; first-time setup still open | `2d12d49` |
| F-06 plaintext PINs, no brute-force limit | **Fixed** — scrypt `scrypt$salt$hash`, per-cashier and anonymous lockout | `2d12d49` |
| F-07 `test-path` filesystem oracle | **Fixed** — no path/errno/free-space echo, no directory creation | `51c4f48` |
| F-08 cross-site bodyless writes | **Fixed** — Origin + `Sec-Fetch-Site` check on mutating methods | `58649ba` |
| F-09 hardware accepts `rawBytes` | **Fixed** — `rawBytes` rejected; `sale_id` always reads the stored sale | `43751bf` |
| F-10 backup history enumerable | **Fixed** — backup router requires an unlocked register | `51c4f48` |
| F-11 missing CSP / cache headers | **Fixed** — `Cache-Control: no-store` on `/api`, CSP on all responses | `58649ba`, `43751bf` |

Residual risk after these fixes: the API still has **no per-user identity**. Any tailnet peer that can reach the URL and knows the master password — or that finds the register unlocked — is an administrator. Closing that requires the session-token design described in §5, item 1, which is deliberately out of scope of this remediation.

---

## 7. Limits of this phase

- Probes ran with `HARDWARE_DISABLED=1`, so success paths for drawer/printer were not exercised (their reachability was).
- CSRF via `text/plain` was proven at the HTTP layer; whether a given browser blocks it via Private Network Access was **not** tested in a browser.
- The attacker-DB probe proved installation and post-swap breakage; it did not attempt to craft a file that also survives migration cleanly (which would make the takeover fully silent).
- `/api-docs` (Swagger) is also reachable and stale — noted in `00_MAP.md`, not re-audited here.
- Evidence artefacts: `/tmp/opencode/audit-phase0/probe-out.json`, `probe.mts`, `probe-restore.mts`, `evil.sqlite`.
