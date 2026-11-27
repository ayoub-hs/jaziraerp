# Performance budgets (pilot)

Baseline measured on a throwaway 5,000-SKU / 20,000-sale database with
`npm run test:scale` (never touches `data/erp.sqlite`):

| Metric | Result | Budget |
|---|---|---|
| `GET /api/pos/bootstrap` raw | 3,248,906 bytes | target 2 MB (owner adjustment pending) |
| `GET /api/pos/bootstrap` gzip | 90,294 bytes | **< 300 KB: PASS** |
| `GET /api/sync/delta?since=` | ~2.9 s in the synthetic harness | record only |
| POS grid DOM cards | ≤ 100 per page (“Voir plus”) | **< 5,000: PASS** |
| POS search | 150 ms debounce + server-side exact barcode index | target < 150 ms after debounce |
| Back-office catalogue page | 50 products per request | **PASS** |

`scripts/verify-scale.ts` now fails the run when the POS bootstrap gzip exceeds
300 KB. The raw 2 MB target is recorded but not enforced: the authenticated
bootstrap still carries the full offline catalogue, and a compact wire format
would change the client contract. Do not claim the raw budget until the owner
accepts it or a compact/delta-first client lands.

Run:

```bash
npm run test:scale
```

The script seeds a temporary database, verifies stock/sales invariants, prints
the timings/bytes above and deletes the temporary database.
