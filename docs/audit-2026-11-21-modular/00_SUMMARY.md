# Modular ERP — UX/UI & Production Readiness Audit

> **Correction (2026-11-23):** this audit is historical. The 2026-11-23 audit
> supersedes its production-readiness conclusion and corrects one security claim
> below: a clean install does seed known cashier PINs (`0000`/`1234`), and the
> blind-count API still exposes the components needed to compute expected cash.
> See `docs/audit-2026-11-23/00_SUMMARY.md`.

> **Post-fix status (2026-11-21):** every finding below has a remediation commit.
> See `20_FIX_LOG.md` and `30_FINAL_VERIFICATION.md`. The findings and verdict
> in this file describe the pre-fix audit snapshot.

**Date:** 2026-11-21  
**Audited code:** `07beb20` (`test(modules): document data-path contract and lock UI gating`); production code is identical to `e83175a` (the last commit changed only docs, tests and AGENTS.md).  
**Scope:** per-install module/preset refactor, module-gated UX, first-run onboarding, production robustness, and the residual UI ergonomics/accessibility that affect counter operation.  
**Not in scope:** accounting/legal correctness sign-off, TEJ portal acceptance, hardware print quality, real Android device testing, or a security penetration test.

**No source code was modified for this audit.** `docs/plans/multi-business-notes.md` was already untracked and was not touched.

---

## 1. Verdict

The **core POS/sales/stock path and the server-side module model are in good shape**. The modular hardening series fixed the largest surface leaks (online orders, delivery zones, bookshop copy/pack controls, stale preset provenance, fail-closed module reads) and added useful tests. Core-only installs (`enabled_modules=[]`) render a clean navigation and all documented historical read APIs still return `200`.

The product is **not yet ready to be handed to a non-technical installer for an arbitrary preset or deployment topology**:

- **P0:** first-run module setup cannot be completed from a normal LAN client, while a same-host reverse proxy lets any remote client perform it. This is both a deployment blocker and a guard bypass.
- **P1:** the TEJ “Certificat RS” action remains visible when the TEJ module is off, and the request fails with a 403.
- **P1:** there is no React error boundary; a render exception blanks the whole POS.
- **P1:** disabling a `WRITES` module hides its entire UI even though the documented contract and AGENTS invariant say historical/legal reads remain available. TEJ is the legal-sensitive case.
- **P1 (security):** a legacy `pin_hash='configured_hash'` database is silently upgraded to the known dev credentials PIN `1234` / master `admin123` at startup (M-04b).
- **P1 (countertop ergonomics):** the October 2026 acceptance targets are not met on the desktop cart (12 px product/qty text, 16–18 px cash input, 20–24 px checkout header total). The grand total is 30 px and passes.

**Recommendation:** do not call the modular install “production-ready” for LAN/tablet onboarding until P0 is resolved. For a loopback/localhost install, the core POS is credible; fix P1 items before signing off. P2 items are suitable for a short hardening sprint, not a rewrite.

---

## 2. Readiness scorecard

| Area | Result | Evidence |
|---|---|---|
| Server module gates (`WRITES`, empty core-only, fail-closed) | **PASS** | `moduleGuard`, `coreOnlyRoutes`, `modules.*` tests |
| Module preset model and provenance | **PASS** | `tests/modules.registry.test.ts`, settings tests |
| TEJ compliance lock | **PASS** | `withholding_agent=1` forces TEJ; tested |
| Module UI surface hiding | **MOSTLY PASS** | Orders/deep link, delivery zones, bookshop desktop/mobile/hotkeys, commercial/accounting/TEJ tabs |
| First-run onboarding | **FAIL** | direct LAN → `401`; local reverse proxy → `200`; wizard shows a misleading “server inaccessible” error |
| Historical/legal read UX | **PARTIAL** | APIs return `200`; UI has no read-only archive; TEJ certificates hidden |
| TEJ action gating | **FAIL** | “Certificat RS” still rendered in purchase modals; click → `403` |
| Error resilience | **FAIL** | no top-level or per-view error boundary |
| Credential defaults | **FAIL (legacy DB)** | `configured_hash` auto-heals to PIN 1234 / master admin123 (M-04b) |
| UI ergonomics vs 2026-10 targets | **PARTIAL** | 57 rendered <12 px leaves on POS; desktop cart 12 px; grand total 30 px passes |
| Accessibility of modal dialogs | **PARTIAL** | 69 fixed overlays, only 2 with `role="dialog"`/`aria-modal`; security modal is a hardcoded white card |
| Build / type-check | **PASS** | `npm run build` (includes `tsc -b`) on `e83175a` |
| Unit/integration tests | **PASS with generated asset** | 154 files / 1,196 tests; a clean archive fails one branding test because it reads a gitignored Capacitor file |
| Playwright E2E | **PASS** | 12/12 on the audited production code |
| Print isolation / currency | **PASS (spot check)** | printable classes present; `formatMoney` paths unchanged |
| PWA / initial bundle | **PARTIAL** | 1.66 MB main JS (360 kB gzip); manifest is portrait/light against a dark app |
| Test isolation | **FAIL (CI/dev)** | fixed `/tmp/erp-test.sqlite`; two concurrent runs corrupt each other |

---

## 3. Module surface matrix (current behavior)

| Module | Server gate | UI when disabled | Historical read API | Verdict |
|---|---|---|---|---|
| `manufacturing` | writes only | Materials, Production, Consignes tabs removed; POS production action removed | `200` | Historical UI inaccessible |
| `bookshop` | none (UI-only) | Copy/print button, F6, packs/F7, settings prices, product bookshop fields removed | n/a | Copy surfaces good; persisted packs become hidden (see M-06) |
| `reseller` | none (UI-only) | New RESELLER option and reseller price row hidden; existing discounts still applied by `cart.ts`; wholesale price still editable | n/a | Partial/inconsistent (M-06) |
| `commercial_paper` | writes only | Effets tab removed; cheque/traite tender remains in checkout (by contract) | `200` | Portfolio/history inaccessible; core may still write papers |
| `management_reporting` | writes only | Grand Livre tab removed | `200` | Ledger/expenses inaccessible |
| `tej_withholding` | writes only; compliance-locked when agent | TEJ tab removed; “Certificat RS” still visible in purchase modals | `200` | Legal read UI missing; action leak (M-02, M-04) |
| `online_ordering` | writes only (now) | Commandes nav and `/backoffice/orders` deep link guarded; delivery zones hidden in settings | `200` (admin) | Good, but admin-only role decision (M-08) |

Cross-checks performed against a core-only database (`enabled_modules=[]`):

- UI nav: `Ventes, Catalogue, Clients, Fournisseurs, Caissiers, Clôtures, Rapports, Sauvegardes, Paramètres` only.
- Server GETs: `/api/materials`, `/api/formulations`, `/api/production/batches`, `/api/containers`, `/api/commercial-paper`, `/api/accounting/cash-flow`, `/api/withholding`, `/api/orders`, `/api/delivery-zones` all returned `200` with an ADMIN bearer session.
- `GET /api/settings/shop` returned `enabled_modules="[]"`, `modules_configured="1"`.

That is the documented “reads stay available” behavior at the API level. The gap is that the operator has no UI path to those reads.

---

## 4. Findings

### P0 — Blockers

#### M-01. First-run module setup is unusable on LAN and bypassable through a local reverse proxy

**Where:** `server/routes/settings.ts:314-345` (`isLoopbackAddress`, `isLoopbackRequest`, `requireAdminOrModuleOnboarding`), `src/components/shared/BusinessPresetWizard.tsx`, `src/App.tsx:604-611`, `docs/operations/production-runbook.md:83-89`.

**Observed** on a fresh database with `modules_configured=0` and auth already configured:

| Request path | Result |
|---|---|
| `PUT /api/settings/shop` from `127.0.0.1` (loopback) | `200` |
| `PUT /api/settings/shop` from `192.168.1.120` (same host LAN IP) | `401 AUTH_REQUIRED` |
| `PUT /api/settings/shop` from LAN through a localhost reverse proxy | `200` |

The UI path is worse than the status code: clicking a preset shows
`Impossible d'enregistrer la configuration. Vérifiez que le serveur est accessible, puis réessayez.`
which points the user at the wrong cause. The wizard has no close/skip path, so the user is stuck.

**Why it matters**

- A shop PC is often headless; the owner configures it from a tablet/laptop on the LAN. That is exactly the blocked case.
- The deploy service binds `127.0.0.1`; LAN access normally goes through a same-host reverse proxy (Caddy, `tailscale serve`, nginx). In that topology every request arrives with `req.ip === 127.0.0.1`, so the guard accepts any remote client. The guard therefore fails closed only for the least likely topology (direct `HOST=0.0.0.0` access).
- The new runbook documents “from the server host (loopback)”, but the in-app wizard does not tell the user that, and there is no local browser on a headless server.

**Recommendation (pick one)**

1. **Preferred:** make auth setup return/create an ADMIN session, then let the wizard save under `requireAdmin`; this works from LAN and is protected by the master password.
2. Or issue a one-time onboarding token at startup (console/log/env), require it on the onboarding PUT, and let any client use it.
3. Or keep loopback-only but detect non-loopback in the UI and show “Ouvrez cette page sur le serveur (localhost) pour la configuration initiale”, with a copyable local URL. Also enable `trust proxy` only for configured proxies so the guard is not trivially bypassed.
4. Never show “server inaccessible” for a `401`/`403`; show the server error and the required next step.

---

### P1 — Must fix before production sign-off

#### M-02. TEJ “Certificat RS” action remains visible when the TEJ module is disabled

**Where:** `src/components/backoffice/PurchaseDetailModal.tsx:222-227`, `src/components/backoffice/CreatePurchaseModal.tsx:608-613`. Neither imports or checks `isModuleEnabled('tej_withholding')`.

**Observed** with `enabled_modules=[]`:

1. Open **Fournisseurs & Achats → ACH-202610-001**.
2. The modal renders **Certificat RS**.
3. Clicking it sends `POST /api/withholding/from-purchase/pur-1` → `403 MODULE_DISABLED` and displays `Module TEJ & Retenues à la Source désactivé.`

This is a dead action that looks available, and it exposes a legal/TEJ workflow in a core-only install. Gate both buttons (and the explanatory copy), or render a disabled state with “Activez TEJ dans Paramètres → Modules”.

#### M-03. No application error boundary

**Where:** `src/main.tsx:46-50` renders `<App />` directly. No `componentDidCatch` / `getDerivedStateFromError` exists in `src/`.

**Impact:** any render exception in POS, checkout, backoffice, or a print modal unmounts the entire React tree. The cashier loses the visible cart and session context; the queued sale may survive in IndexedDB, but the operator has no recovery path. For a countertop POS this is a production-blocking resilience gap.

**Recommendation:** add a top-level boundary with a French recovery screen (shop name, “Recharger”, “Sauvegardes”, pending-queue count) and per-view boundaries around `Backoffice`, print modals, and checkout. Do not clear IndexedDB or the offline queue on recovery.

#### M-04. Disabled `WRITES` modules have no read-only UI; TEJ history is legally sensitive

**Where:** `src/components/backoffice/Backoffice.tsx:1013-1090` hides optional nav tabs; `docs/operations/module-gate-matrix.md` says “historical reads stay available”; `AGENTS.md` says legal obligations are never module-gated.

**Observed:** with core-only modules, the navigation has no Effets, TEJ, Grand Livre, Matières, Production or Consignes tabs, while every corresponding GET returns `200` (see §3). There is no “consulter l'historique” link.

**Impact**

- A shop that disables manufacturing cannot view its production batches/materials.
- A shop that disables commercial paper can still take a cheque/traite tender at the POS (the contract keeps the tender core) but cannot manage the issued paper until it re-enables the module.
- A former withholding agent can disable TEJ (when `withholding_agent=0`) and lose the UI path to historical certificates/declarations, even though TEJ documents are legal records. This conflicts with the “legal obligations are never module-gated” invariant.
- Online orders are now `WRITES`, so historical orders remain readable by API, but the UI hides them.

**Recommendation:** keep a read-only archive surface for disabled modules (a tab or a “Historique (lecture seule)” entry in Settings) with a banner “Module désactivé — consultation seule”. At minimum, keep TEJ and commercial-paper history reachable for ADMIN users regardless of module state. If the product decision is “hiding is intentional”, document that the matrix’s “reads stay available” means API only, and remove the legal-obligation claim or scope it.

#### M-04b. Legacy placeholder auto-heal installs known dev credentials

**Where:** `server/db/index.ts:612-630` (`cleanupOldSettings`). When `settings.pin_hash === 'configured_hash'`, startup writes a scrypt hash of **`1234`** as the cashier PIN and **`admin123`** as the master password, sets `is_auth_configured='true'`, and unlocks the register.

**Observed:** copied a database, set `pin_hash='configured_hash'`, `master_password_hash=''`, `is_auth_configured='false'`, started the server, then:

```text
POST /api/auth/unlock {"pin":"1234"} → 200
{"success":true,"unlocked":true,"locked":false,...}
```

After startup the settings table contained a valid scrypt hash for `1234` and `admin123`.

**Why it matters:** `configured_hash` is a legacy placeholder from old `seed_dev`/scratch databases. A shop that restores such a backup, or installs from a dev-seeded database, is silently given public dev credentials instead of being forced through first-run setup. This contradicts the “no default production credentials” invariant and the auth route’s own treatment of `configured_hash` as unconfigured.

**Recommendation:** delete the auto-heal. Leave `configured_hash` as unconfigured and let `POST /api/auth/setup` establish credentials. If a dev convenience is required, gate it behind `NODE_ENV !== 'production'` and log a loud warning; never enable it in a production build.

#### M-05. Desktop countertop ergonomics are below the existing 2026-10 acceptance targets

**Where:** `src/components/desktop/DesktopPos.tsx:1715` (cart product name `text-xs`), `:1763` (quantity `text-xs`), `src/components/shared/CheckoutModal.tsx:982` (cash input `text-base sm:text-lg`), `:622` (checkout total header `text-xl sm:text-2xl`).

**Measured in the running app** (1600×900, one cart line):

| Element | Current | 2026-10 target | Result |
|---|---|---|---|
| Cart product name | 12 px / 700 | ≥ 16 px | FAIL |
| Cart quantity | 12 px / 700 | ≥ 18 px bold | FAIL |
| Cart grand total | 30 px / 800 | ≥ 28 px bold | PASS |
| Checkout cash input | 16–18 px | ≥ 20 px bold | FAIL |
| Checkout header total | 20–24 px | ≥ 28 px | FAIL |
| Rendered text < 12 px on POS | 57 leaf nodes | zero | FAIL |

A grep of the tree finds **434** `text-[9px]`/`text-[10px]`/`text-[11px]` occurrences across **41** `.tsx` files. The module settings screen alone renders **70** <12 px leaf nodes. The mobile register is better: it uses `text-pos-name` (16 px) and 44 px steppers, so the desktop path is the inconsistent one.

**Recommendation:** use the existing tokens (`text-pos-name`, `text-pos-qty`, `text-pos-input`, `text-pos-total`) on the desktop cart/checkout; raise the cash input and checkout header total; remove arbitrary 9/10/11 px metadata where it carries sale-critical information. Re-run the October measurement harness or the browser check in `10_EVIDENCE.md` as the acceptance gate.

---

### P2 — Should fix before broad rollout

#### M-06. Reseller gating is partial and internally inconsistent

**Where:** `src/components/backoffice/CreateCustomerModal.tsx:30,204` (hides new RESELLER type), `src/components/shared/QuickPriceLookupModal.tsx:57,322,339` (hides reseller rows), `src/utils/cart.ts:37-80` (still applies reseller discount), `src/components/desktop/DesktopPos.tsx:1568` (still displays the customer type/discount).

With `reseller` off:

- A new customer cannot be created as RESELLER (good).
- An existing RESELLER customer still gets the 15% discount at checkout because `getProductPriceForCustomer` has no module check.
- The Quick Price Lookup hides the applied reseller price, so the operator sees a discount in the cart but not in the price check.
- `CreateProductModal` still exposes `wholesale_price`, and the customer form still shows a disabled “Remise Revendeur %” field for new retail customers.

**Recommendation:** decide that `reseller` gates *new enrollment and marketing tiers*, not existing data. In that case always show the applied reseller price for an existing RESELLER customer and keep the discount logic visible. Hide the disabled “Remise Revendeur %” field when the module is off. Otherwise document that the module is cosmetic for existing customers.

#### M-07. `bookshop` off hides persisted product bundles

**Where:** `src/components/desktop/DesktopPos.tsx:609,1287,2273` and `src/components/mobile/MobileRegister.tsx:869,1950` gate F7 and `SchoolBundleModal` behind `bookshop`; `product_bundles` is persisted and `/api/bundles` is core (no module gate).

If a shop has promotional packs or school lists and disables `bookshop`, the packs disappear from the POS. The module matrix says UI-only modules must not make existing data unreadable. If packs are intentionally bookshop-only, document that and offer a read/export path; otherwise keep the Packs action core and gate only the bookshop-specific copy/ISBN surfaces.

#### M-08. Online order management is now ADMIN-only

**Where:** `server/routes/clientOrders.ts:137,151,241,508,576,592,833` adds `requireAdmin` to pending-count, list, detail, status, cancel, edit and conversion; `Backoffice.tsx:992,1172` hides the nav for non-admins.

This is a role regression from the previous cashier-visible orders tab. If a cashier or order preparer is expected to confirm/prepare/convert orders, they now cannot. Confirm the intended role model; if cashiers need operational order handling, add a dedicated permission/role or allow cashier reads + preparation transitions while keeping destructive/admin actions admin-only.

#### M-09. No consistent `MODULE_DISABLED` error handling in the client

**Where:** `OrdersTab.tsx:89-96` and `DeliveryZonesSettings.tsx:32-40` discard the response body and show generic “Erreur lors du chargement…”; `src/` has no handler for `code === 'MODULE_DISABLED'`.

With the new hidden surfaces this is less visible, but stale tabs/devices, deep links and direct API clients still produce opaque errors. Add a shared API error helper that surfaces the server message and, for admins, a “Paramètres → Modules” action. The TEJ modal already surfaces the server message; use that pattern.

#### M-10. Only online ordering has a data-aware disable warning

**Where:** `ShopSettingsPanel.tsx:180-200` warns before disabling online ordering when orders are pending. Disabling manufacturing, commercial paper, management reporting or TEJ has no warning or count.

A mis-click can hide production history, cheque/traite portfolios, the ledger or TEJ certificates. Add a generic “this module has N existing records; they will be hidden but not deleted” confirmation using per-module counts, or reuse the read-only archive from M-04.

#### M-11. Authentication modal breaks the Lumina token invariant and lacks dialog semantics

**Where:** `src/components/shared/AuthCredentialsModal.tsx:164` uses a hardcoded `bg-white` card and light `slate` palette; the modal has no `role="dialog"`, `aria-modal`, labelled title, focus trap or initial focus. Measured background: `rgb(255, 255, 255)` on the dark app.

This directly violates the AGENTS invariant “Never hardcode white backgrounds for modal dialogs.” The test file currently asserts `bg-white`, so the violation is locked in. Rebuild the modal with `bg-surface-container`, `text-on-surface`, `border-surface-container-highest/60`; add dialog semantics and focus management; update the test to assert tokens instead of white.

#### M-12. Modal accessibility is inconsistent across the app

69 `fixed inset-0` overlays exist; only `BusinessPresetWizard` and `AdminLoginModal` expose `role="dialog"`/`aria-modal`. Most do not trap focus or restore it, and some do not label their close button. This is a systemic accessibility gap, not a module-specific one. A shared `Modal` primitive (dialog role, title id, initial focus, Escape, focus trap, body scroll lock) would remove most of it. Prioritize checkout, session close, refund, and security modals.

#### M-13. Tests are not hermetic: shared DB path and a gitignored Android file

**Where:** `vite.config.ts:61-66` sets `DATABASE_PATH` to a fixed `os.tmpdir()/erp-test.sqlite`; several tests also use fixed `/tmp` files. `tests/branding.contract.test.ts:14` reads `android/app/src/main/assets/capacitor.config.json`, which is generated by `npx cap sync` and is **not tracked** (`android/.gitignore:99`).

During this audit, two `vitest` processes ran at once and the full suite produced 8 failures (`no such table`, `UNIQUE constraint failed: settings.key`). A clean `git archive` snapshot also failed the branding test with `ENOENT`; copying the generated file made the suite green. A clean clone/CI job will hit the same `ENOENT` unless it runs `cap sync` first.

**Recommendation:** derive the DB path from `process.pid`/a random suffix and delete it in global teardown; do the same for `seed_dev.test` and any fixed E2E DB/ports. Make the branding test read only tracked files (it already checks `capacitor.config.ts`), or skip the generated JSON when absent.

#### M-14. One failed catalog endpoint falls back to stale local data for everything

**Where:** `src/App.tsx:179-245` (`loadAllData`). The second `Promise.all` includes products, families, customers and containers; any rejection enters the catch and replaces all four with Dexie cache values, discarding successful fresh responses.

A transient `/api/containers` failure can make the POS show stale products/prices even though `/api/products` succeeded. Use `Promise.allSettled`/per-resource catches, keep fresh results, and surface a non-blocking “données partielles” warning.

---

### P3 — Watch list

- **Initial bundle:** the production build emits a 1,658.51 kB main JS chunk (360.39 kB gzip) and Vite warns. All backoffice/print code loads before the POS. Dynamic imports for `Backoffice`, print modals and reports would improve first paint on low-end counter tablets.
- **PWA manifest:** `public/manifest.webmanifest` declares `orientation: "portrait"`, `background_color: "#f8fafc"` and `theme_color: "#16a34a"` while the app is dark (`#0b1326`, `#4edea3`). Installed PWA splash/orientation can differ from the actual POS.
- **Cross-tab module state:** `shopInfo` is refreshed on mount/save but there is no `storage`/BroadcastChannel listener. A module change in another tab/device leaves stale surfaces until reload; the server then returns 403. Add a refresh or a version check.
- **Residual bilingual UI:** “POS SUITE”, “Back-Office ERP”, “STABLE”, “SCAN: DISPO”, etc., remain in an otherwise French UI (the 2026-10 audit’s #10). Low priority, but it affects training consistency.

---

## 5. What is confirmed solid

- **Server-side module contract:** empty selection is core-only; missing/invalid fails closed after explicit configuration; planned/unknown ids are rejected; TEJ is compliance-locked when `withholding_agent=1`; presets round-trip.
- **Write gates:** every shipped non-UI module has a mount guard; `online_ordering` is now `WRITES`; TEJ export is `POST` only; core-only write attempts return `403 MODULE_DISABLED`; all historical GETs return `200`.
- **UI gating that now works:** online orders nav/deep link, delivery zones, bookshop copy/print and mobile buttons, F6/F7 hotkeys, module settings auto-save serialization, preset provenance, fail-closed cache handling.
- **Security/roles:** admin-gated legal reads/reports, admin-gated settings/backups, origin/lock guards, no-store API responses. **Corrected 2026-11-23:** the claim “no default production credentials on a clean install” is false — a fresh DB seeds `0000`/`1234`; see `docs/audit-2026-11-23/00_SUMMARY.md`.
- **Print/currency invariants:** printable classes are present on receipt, A4 invoice, delivery note, statement, preparation slip, barcode sheet, Z-report, credit note, purchase return and TEJ certificate; `formatMoney`/TND 3-decimal paths are unchanged in the audited surface.
- **Branding:** no user-visible “Al Jazira” fallback remains outside internal storage keys; `shared/branding.ts` is the fallback source. The internal Dexie database name is intentionally retained.

---

## 6. Verification

| Check | Command | Result |
|---|---|---|
| Build + type-check | `npm run build` | **PASS**, 1,658.51 kB main chunk (warning) |
| Full unit/integration suite | `vitest run` with an isolated DB | **PASS**, see `10_EVIDENCE.md` |
| Playwright E2E | `playwright test` (isolated ports 3004/5178) | **PASS**, 12/12 |
| Module API matrix | curl with ADMIN bearer, core-only DB | **PASS**, all reads 200; writes 403 |
| First-run loopback/LAN/proxy | 3 curl probes + wizard click | **FAIL** (M-01) |
| TEJ action with module off | browser click on purchase detail | **FAIL** (M-02), `403` |
| Desktop cart typography | computed styles in browser | **FAIL** (M-05), 12 px name/qty |
| Settings rendered sub-12px | browser DOM count | **FAIL**, 70 leaves |
| Auth modal background/role | computed style + DOM | **FAIL** (M-11), white, no dialog role |

The exact commands, raw status codes and browser measurements are in `10_EVIDENCE.md`.

---

## 7. Recommended order of work

1. **P0/M-01 — onboarding:** auth-first onboarding (ADMIN session) or one-time token; fix the error message; decide proxy trust. This unblocks LAN/tablet installs.
2. **P1/M-04b — security hotfix:** remove the `configured_hash` auto-heal before any deployment or restored backup is used.
3. **P1/M-02 — TEJ action:** gate the two purchase-modal buttons behind `tej_withholding`; add a test.
4. **P1/M-03 — error boundary:** top-level recovery screen + per-view boundaries, preserving IndexedDB/offline queue.
5. **P1/M-04 — read-only history:** settle the product policy and expose historical/legal reads when a module is off. TEJ and commercial paper first.
6. **P1/M-05 — countertop ergonomics:** desktop cart/checkout typography to the existing tokens; re-run the measurement harness.
7. **P2 decisions:** orders role, reseller semantics, bundles scope, disable warnings, 403 helper, auth modal tokens/a11y.
8. **P2/P3 robustness:** hermetic tests (per-process DB, tracked/generated asset handling), partial `loadAllData`, bundle splitting, PWA manifest, cross-tab refresh.
9. **Release gate:** add the missing module-surface tests (TEJ buttons, reseller price consistency, bookshop packs, first-run LAN/proxy) and record the accepted policy in `docs/operations/module-gate-matrix.md`.

---

## 8. Open questions / assumptions

1. **Orders:** should a cashier/order preparer manage online orders, or is ADMIN-only intentional? The code now enforces ADMIN for every order read/write except public creation.
2. **Reads:** does “historical reads stay available” mean API-only, or must the operator have a UI archive? If API-only, TEJ’s legal invariant needs an explicit exception or a read-only TEJ tab.
3. **Bundles:** are `product_bundles` strictly bookshop/school lists, or generic promotional packs? This decides whether M-07 is a bug or a documentation task.
4. **Reseller:** is the module intended to gate new reseller enrollment/pricing tiers only, or to disable reseller pricing entirely? The current code does neither consistently.
5. **First-run topology:** is a headless/LAN-only install in scope? If yes, M-01 is a release blocker. If loopback-only is accepted, the wizard still needs a clear local-only message and the reverse-proxy trust issue must be closed.
6. **Typography:** is the 2026-10 countertop target still the acceptance bar after the Lumina redesign? If not, record the new target; if yes, M-05 is a P1 regression.
