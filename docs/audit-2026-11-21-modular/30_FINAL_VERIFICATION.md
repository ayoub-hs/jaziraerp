# Final verification — modular ERP fixes

**Date:** 2026-11-21  
**Code HEAD:** `6292729` (`fix(currency): remove duplicated DT suffixes`), plus this documentation commit.  
**Tree:** clean except `docs/plans/multi-business-notes.md` (pre-existing user notes).

## Commands and results

| Check | Command | Result |
|---|---|---|
| Type-check + production build | `npm run build` | **PASS** |
| Full unit/integration suite | `npm test` | **PASS — 163 files / 1,230 tests**, 211.76 s |
| Playwright E2E | `npm run test:e2e` | **PASS — 12/12**, 35.1 s |
| Browser core-only smoke | seeded DB, `enabled_modules=[]`, port 3012 | Read-only Commandes banner, Archives Modules lists materials/batches/expenses, no crash |

### Build output (final)

```text
dist/assets/index-4URI8cX7.js        561.19 kB │ gzip: 160.54 kB
dist/assets/Backoffice-CDbxkiPN.js   852.99 kB │ gzip: 150.01 kB
dist/assets/DesktopPos-...js          75.62 kB │ gzip:  17.52 kB
dist/assets/MobileRegister-...js      50.35 kB │ gzip:  12.08 kB
```

The initial shell dropped from 360 kB gzip to 160 kB gzip after lazy-loading
the POS/mobile/back-office views. `Backoffice` remains a large secondary chunk
and still triggers Vite’s 500 kB warning; that is a remaining performance
watch item, not a correctness issue.

## Targeted coverage added

- `server/db/index.test.ts`, `server/routes/auth.test.ts` — legacy
  `configured_hash` cannot install PIN `1234`; setup repairs it.
- `src/components/shared/AppErrorBoundary.test.tsx` — fallback + reset key.
- `src/components/backoffice/PurchaseDetailModal.test.tsx` — TEJ action hidden
  when off.
- `src/components/backoffice/Backoffice.moduleGating.test.tsx` — read-only
  orders deep link.
- `src/components/desktop/countertopTypography.test.ts` — critical POS sizes.
- `src/hooks/useDialogA11y.test.tsx` — focus + Escape + Tab wrap.
- `src/components/shared/AuthCredentialsModal.test.tsx` — dialog role and
  non-dismissible first-run setup.
- `src/services/shopInfo.test.ts` — cross-tab storage refresh.
- `src/utils/apiError.test.ts` — module/session error mapping.
- `src/utils/currencyDisplay.test.ts` — no duplicated `DT` suffix.
- `server/routes/orders.auth.test.ts` — cashier operational flow vs ADMIN-only
  cancellation/zone writes.
- `src/components/backoffice/ShopSettingsPanel.test.tsx` — record-count warning
  before disabling a module.

## Browser smoke details

With a seeded DB and `enabled_modules=[]`:

- Back-office navigation showed `Commandes`, `Effets`, `TEJ & Retenues` and
  `Archives Modules` alongside core tabs.
- Commandes opened with the **« consultation seule »** banner; the write
  actions were hidden/disabled.
- Archives Modules rendered real materials, production batches and expenses
  tables in read-only mode.
- The earlier `0.080 DT DT` display was observed in the archives and fixed by
  the currency commit; the contract test now guards it.

## Remaining limitations / watch items

1. **M-12 modal migration is priority-scoped.** The shared `useDialogA11y`
   covers checkout, session close, refund and cash-movement; security and admin
   login already had dialog semantics. Other less-critical modals can adopt the
   hook incrementally; this is tracked as a UI follow-up, not a blocker.
2. **Back-office chunk size** remains 853 kB (150 kB gzip). Further splitting
   inside `Backoffice` would need a component-level refactor.
3. **Hardware** (ESC/POS print head, cash drawer solenoid, USB/BT scanner,
   Android SPP) was not physically tested; E2E and unit tests cover software
   dispatch.
4. **First-run reverse proxy** was tested with a minimal local proxy, not a
   real Caddy/Tailscale Serve deployment. The fix no longer trusts peer IP; it
   requires the ADMIN session returned by setup.
5. **Legal/fiscal** values remain subject to the accountant/lawyer sign-off
   register; no compliance claim is made here.
