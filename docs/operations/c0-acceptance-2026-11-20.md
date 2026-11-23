# C0 acceptance — 2026-11-20

> **Historical acceptance, not a production go-live sign-off (2026-11-23).**
> The current status and stop-ship list are in
> `docs/audit-2026-11-23/00_SUMMARY.md`. This file records the engineering
> acceptance run for B8/Phase B; legal sign-off, TEJ acceptance and the current
> P0 findings remain open.

**Scope:** close the engineering part of B8 / Phase B before go-live.

## Completed

- Live DB migration applied (additive columns and `supplier_withholding_allocations`).
- Live service restarted on the current build; `/api/health` OK.
- Fiscal identity set to declarant `1819647Q` / `PM`.
- Supplier TEJ profile complete for SODEMAP (`1168830P/A/M/000` → `1168830P`, PM, `RS7_000002`).
- Purchase invoice `20262803` recorded: HT 2,600.000, TVA 494.000, timbre 1.000, total 3,095.000, payment date 10/11/2026.
- RS certificate `20262803` generated and linked to the purchase.
- Supplier debt reduced by the RS retention: 3,095.000 − 30.940 = **3,064.060** (RS net 3,063.060 + timbre 1.000).
- Supplier statement reconciled with a `WITHHOLDING` credit.
- Existing-certificate click returns the certificate instead of a duplicate error.
- Cancelling/reactivating the certificate reverses/reapplies the retention.
- Browser smoke: purchase detail shows RS retention and net debt; existing certificate is displayed; no console errors.
- `npm test`: 147 files / 1,164 tests passed.
- `npm run test:e2e`: 12/12 passed.
- `npm run ops:preflight`: 13 checks, 0 failures, 62 tables, no row loss.
- `npm run ops:restore-drill`: backup → mutate → restore passed.
- Production build successful.
- Customer and supplier aging golden fixtures frozen and asserted exactly.
- Supplier credit now carries forward automatically when the requested amount exceeds open debt; a no-debt request is a successful no-op and the balance stays available.

## TEJ evidence

The real SODEMAP `20262803` PM XML was accepted by the TEJ platform (user-confirmed). Accepted file:

```text
1819647Q-2026-11-0.xml
SHA-256 c4b3a2d086dd81e17ed5ebca9b1afbb3c5280c80af5f6e8dcb93814b1e52fcf2
```

No formal portal reference/receipt was recorded. The acceptance is recorded as user-confirmed, not as a machine-captured portal response.

## Still open (B8 gate)

- Accountant/lawyer sign-off of `docs/compliance/tn-2026-legal-register.md`.
- Formal TEJ portal receipt/reference for the accepted declaration.
- Statutory VAT/withholding report layouts and filing rules.
