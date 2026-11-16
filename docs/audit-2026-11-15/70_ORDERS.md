# 70 — Phase 7: Orders, delivery and containers

**Date:** 2026-11-16
**Scope:** `server/routes/clientOrders.ts` (create, edit, status, cancel, convert), `deliveryZones.ts`, delivery notes, container actions performed during conversion.
**Method:** probe script against an isolated database (`probe-orders.mts`). Production data untouched.
**Baseline:** 121 files / 1004 tests green before probing.

---

## 1. What holds

| # | Invariant | Evidence |
| --- | --- | --- |
| 1 | Order prices are computed server-side from the catalog, never trusted from the client | Item sent with `unit_price_ttc: 0.001` stored at **10.000** (catalog), line 20.000 |
| 2 | Zone minimum and fee enforced on create | 20 DT order against a 30 DT minimum → **400** with the zone's limit |
| 3 | Zone change on edit re-validates the minimum | 20 DT order moved to a 50 DT zone → **400** |
| 4 | Status machine | NEW→CONFIRMED→PREPARING→OUT_FOR_DELIVERY all **200**; DELIVERED via PATCH → **409** (must convert); CANCELLED requires a reason; editing a CANCELLED order → **409** |
| 5 | Conversion needs an OPEN `Livraison` session | none open → **409** "Aucune session de caisse ouverte pour le comptoir Livraison." (counter is seeded in `db/index.ts`) |
| 6 | Delivered quantity cannot exceed ordered | 3 delivered on 2 ordered → **400** (French message) |
| 7 | Exactly one sale and one delivery note per conversion | partial conversion → 1 sale (15 DT = 1×10 + 5 fee), 1 note `BL-20261116-0001`, order `DELIVERED` with `sale_id`; second convert → **409** "déjà convertie" |
| 8 | Container actions are atomic with the sale | GIVE 2 during conversion → container stock 10→8, customer owes 2, order `DELIVERED`; RETURN 3 when 0 owed → **400**, no sale, no note, no container row, order still `CONFIRMED` |
| 9 | Guest rules | guest + credit order → **400** at creation; guest + containers → **400** at conversion |
| 10 | Credit limit applies at conversion | debt 90 + order 25 against a 100 limit → **400** "Plafond de crédit dépassé" |
| 11 | Idempotency | order creation and conversion require `client_request_id`; replay returns the stored response |

---

## 2. Findings

### O-01 `[High]`
`server/routes/clientOrders.ts:226` and `:150-198` | **Order item data is not available to the UI.** `GET /api/orders/:id` always returns 500 — the query selects `ps.name as pack_size_name`, but `product_pack_sizes` has `pack_label` (probe 06: `detail_status: 500`, log `SqliteError: no such column: ps.name`). The list endpoint (`GET /api/orders`) does not return items at all (only `item_count`), and no UI component fetches the detail | `OrdersTab.tsx:149` builds the edit form from `order.items` (undefined from the list) → the edit modal opens with zero items and saving fails "La commande doit contenir au moins un article". `OrderConversionModal` renders from `order.items` (nothing to show) and sends `delivered_items: []`, which the server interprets as "deliver everything" — so a partial delivery cannot be expressed from the UI | Fix the column name (`ps.pack_label`) **and** attach items to the list response (one `WHERE order_id IN (…)` query grouped in memory), so both the edit modal and the conversion modal get real data.

### O-02 `[Low]`
`server/routes/clientOrders.ts:159, 204, 385-391` | `access_token` is generated for every order and returned by the list and detail queries (`o.*`), but no route consumes it (map observation #20) | The list payload includes a 64-hex `access_token`; the field is intended for a future customer portal that does not exist | Stop selecting/returning it (destructure it out of the response) until a portal exists; keeping an unused bearer secret in every list response is unnecessary exposure.

### O-03 `[Info — policy]`
`server/routes/clientOrders.ts:912-927` | A conversion where every line delivers 0 still creates a sale consisting only of the delivery fee and marks the order `DELIVERED` | Probe 12: delivered 0 of 2, fee 5 → sale **5.000 DT**, order `DELIVERED`, stock untouched | Decide whether a refused delivery should still bill the fee (with a "refused" flag) or be blocked/zero-rated.

### O-04 `[Info — policy]`
`server/routes/clientOrders.ts:471-484` | Cancellation is allowed from `OUT_FOR_DELIVERY` | Probe 04: OUT_FOR_DELIVERY → CANCELLED **200** | If goods have left, cancelling erases the trip from the audit. Decide whether cancellation from OUT_FOR_DELIVERY should require a reason/role or be blocked in favour of a "returned undelivered" state.

### O-05 `[Medium — business gap]`
`server/routes/clientOrders.ts:891-1040` | Partial delivery closes the order: `status = DELIVERED` and `sale_id` set, with `delivered_quantity < ordered_quantity` on the remainder. The undelivered quantity cannot be delivered later (PUT is blocked once DELIVERED, conversion is one-shot) | Probe 06: 1 of 2 units delivered, order `DELIVERED`, no backorder record | Either document that partial delivery cancels the remainder, or add a `PARTIALLY_DELIVERED` state with a second conversion for the remainder. Reports comparing ordered vs sold will otherwise show an unexplained gap.

### O-09 `[High — found during remediation]`
`server/routes/clientOrders.ts:263-330` vs `src/components/backoffice/OrdersTab.tsx:221-240` | **The backoffice and the API disagree on the order payload**, so every order created from the UI fails. The UI sends `guest_name`, `phone`, `expected_delivery_date` and `containers_requested`; the API required `customer_name`/`customer_phone` and ignored the rest. `expected_delivery_date` had no column at all, so the preparation slip could never show a date. | Probe with the exact UI payload: registered customer → **400 "Le nom du client est obligatoire."**, guest → **400**, 0 orders written | Accept both shapes (`customer_name || guest_name`, `customer_phone || phone`), derive the name/phone from the customer record when only `customer_id` is sent, add the `expected_delivery_date` column, and sum `containers_requested` into `loan_containers_requested`.

### O-06 `[Info]`
`server/routes/clientOrders.ts:1006-1030` | A container RETURN above the customer's owed count aborts the whole conversion | Probe 09 (atomic rollback confirmed) | Intentional and consistent with Y-05; the operator must record a container correction first. Worth a UI hint in the conversion modal.

### O-07 `[Info]`
`server/routes/clientOrders.ts:1037` | `delivered_by` is free text from the request and never validated | Stored as-is | Fine for now; a staff selector would make delivery attribution usable.

### O-08 `[Info]`
`server/routes/clientOrders.ts:773-793` | The delivery counter name `Livraison` is hard-coded | Counter is seeded idempotently, so it works; renaming it would break conversion | Acceptable; note it if counters ever become configurable.

---

## 3. Decisions required

1. **O-03** — is a delivery fee still billable when nothing is delivered?
2. **O-04** — should OUT_FOR_DELIVERY orders be cancellable?
3. **O-05** — does a partial delivery cancel the remainder (current) or should the remainder stay deliverable?

O-01 and O-02 have no policy fork and can be fixed immediately; O-01 is the priority because it breaks order editing and partial delivery from the UI.

---

## 4. Limits

- Single-process, synchronous SQLite; concurrent conversion is serialised, so the `sale_id` guard was not raced.
- Delivery-note printing and the UI conversion modal were inspected in code, not exercised in a browser.
- Supplier/purchase deliveries are out of scope (Phase 8).
- Container **correction** during conversion is not offered by the UI and was tested through the service in Phase 6.

---

## 5. Remediation status (applied 2026-11-16)

| Finding | Status | Implementation |
| --- | --- | --- |
| O-01 order items unavailable | **Fixed** | detail query uses `ps.pack_label`; the list embeds each order's items in one grouped query (product, pack label, container name), so the edit and conversion modals receive real lines |
| O-02 access_token exposed | **Fixed** | stripped from both the list and detail responses (still generated for a future portal) |
| O-03 fee-only refused delivery | **Fixed** | when every line delivers 0, `refusal_reason` is mandatory; the order is flagged `delivery_refused = 1` and its notes get `[Livraison refusée] …` |
| O-04 cancel from OUT_FOR_DELIVERY | **No change** | decision: keep allowed (reason already mandatory) |
| O-05 partial delivery gap | **Fixed** | new `client_order_deliveries` table records every delivery leg (order, sale, note, date, delivered_by). A leg that leaves a remainder keeps the order `OUT_FOR_DELIVERY` with `partially_delivered = 1`; the next conversion works from the **remaining** quantity, charges the delivery fee only on the first leg, and the final leg closes the order as `DELIVERED` with a `Reliquat livré` note. The UI badge shows "Partielle", the button becomes "Livrer le reliquat", the modal starts from remaining quantities and hides the fee |
| O-09 UI/API contract | **Fixed** | aliases accepted, customer name/phone derived from the account, `expected_delivery_date` column added (schema + migration) and written on create/update, `containers_requested` summed into `loan_containers_requested` |

**Tests:** `server/routes/orders.contract.test.ts` (9 cases: registered UI payload, guest UI payload, list/detail items without access_token, partial leg keeps the order open, two-leg remainder delivery with a single fee, over-remaining rejection, refused order not convertible again, refusal reason required + flagged, full delivery flags at zero).
