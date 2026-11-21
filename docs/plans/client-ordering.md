# Client ordering portal — separate-node design

**Status:** Approved topology. The ERP ingest boundary and token administration
are implemented; the customer-facing portal itself lives in its own repository
and node.

This document replaces the earlier “publicApp on the shop PC” plan. That plan
shared one Node process and one SQLite file with the POS, so a slow public
request or a public-side crash could stop the register. It is rejected.

## 1. Topology

```
Customer browser ──HTTPS──> Portal node (own host / Tailscale tag)
                                   │
                                   │  HTTPS + X-Portal-Token
                                   │  (server-to-server, outbound only)
                                   v
                          ERP & POS (shop PC)
                          POST /api/portal/orders
                          SQLite/data/erp.sqlite
```

- The portal is a **separate frontend + backend + data store**. It never mounts
  the ERP SQLite file, never imports ERP server modules and never shares the
  ERP process.
- The ERP exposes exactly one machine-to-machine **write** boundary for orders.
  Admin APIs, backups, sales, stock and customer credentials are not reachable
  from the portal.
- The portal node is on the tailnet or a private network. Only its own public
  ingress is exposed; the ERP is not exposed to the portal's public visitors.
- A portal outage or retry storm must not affect the POS. The ERP processes
  ingest requests in its normal request path and leaves stock/money untouched.

## 2. Responsibility split

| Concern | ERP / POS | Portal node |
| :--- | :--- | :--- |
| Catalog, prices, VAT, zones, minimums | **Source of truth** | Cached display copy only |
| Customer account/password/OTP | Not stored for portal users | **Owned by the portal** |
| Order inbox, confirmation, preparation, conversion | **Owned by the ERP** | Displays acknowledgement only |
| Stock deduction, register cash, sale, BL | **Owned by the ERP** | Never touches |
| Order ingest authentication | Token hash + rotation | Holds the plaintext token in env/file |
| Backups | ERP DB + `backups/` | Portal's own store + backups |

The ERP re-prices every line at ingest from its own catalog. A stale or
tampered portal display cannot set the price; only the ERP snapshot is stored.

## 3. Ingest contract

`POST /api/portal/orders`

Headers:

- `X-Portal-Token: <token>` (or `Authorization: Bearer <token>`)
- `Content-Type: application/json`

Body:

```json
{
  "client_request_id": "7f1c2f5e-...",
  "source": "PUBLIC_WEB",
  "customer_id": null,
  "customer_name": "Client Exemple",
  "customer_phone": "98 123 456",
  "delivery_address": "El May, Djerba",
  "delivery_zone_id": "zone-uuid",
  "payment_preference": "CASH_ON_DELIVERY",
  "loan_containers_requested": 0,
  "expected_delivery_date": "2026-11-24",
  "notes": "Sonner avant d'arriver",
  "items": [
    { "product_id": "prod-uuid", "pack_size_id": null, "quantity": 2 }
  ]
}
```

Rules:

- `client_request_id` is **required** and is the idempotency key. The ERP
  namespaces it as `portal:<id>` internally; the portal must reuse the same id
  on every retry of the same order.
- `source` is `PUBLIC_WEB` or `RESELLER_PORTAL`. A registered `customer_id`
  selects the customer tier (wholesale/reseller) for pricing. Credit orders
  require a registered customer.
- `delivery_zone_id` must be an active zone; its minimum and delivery fee are
  enforced server-side.
- 1–100 lines, notes ≤ 2000 characters, address ≤ 500 characters.
- The response is `201` with the order, its `order_number`, `status: "NEW"`,
  `access_token`, and the priced lines. A replay of the same id/payload returns
  the original response; the same id with different content returns `409`.
- Missing/invalid/disabled token returns `401 PORTAL_UNAUTHORIZED`. A disabled
  `online_ordering` module returns `403 MODULE_DISABLED`; historical admin
  reads remain available.

The endpoint never deducts stock and never creates a sale. The owner confirms
and converts the order in the back-office, where the existing order→sale path
owns stock, cash, the delivery note and the receipt number.

## 4. Token administration

Back-office → Commandes → **Portail de commandes — nœud séparé**:

- `GET /api/orders/portal-token` — status only (`configured`, `enabled`,
  `rotated_at`); never the token or its hash.
- `POST /api/orders/portal-token/rotate` — ADMIN only. Issues a new 256-bit
  token, stores only its SHA-256, enables ingest, and shows the plaintext once.
  Rotating invalidates the previous token immediately.
- `POST /api/orders/portal-token/disable` — ADMIN only. Stops all ingest until a
  new token is generated.

The plaintext token belongs in the portal node's environment/file, never in the
ERP database, a ticket, a screenshot or a git commit. Both actions append to the
hash-chained audit log without the secret.

## 5. Order lifecycle and money

The existing `client_orders` state machine is unchanged:

`NEW → CONFIRMED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`
with `CANCELLED` from any non-terminal state.

- Ingest creates `NEW` only.
- The owner calls the customer, confirms, prepares and delivers.
- Conversion is a single ERP transaction: delivered lines become a sale via the
  shared `createSale` core, stock is deducted, the delivery note is issued and
  the sale is attributed to the delivery register session.
- Refused lines use `delivered_quantity = 0` and are omitted from the sale;
  partially delivered lines keep the ordered quantity for audit.
- The price quoted at order time is stored in `client_order_items.unit_price_ttc`
  and honored at conversion; the current catalog price is captured separately
  as `catalog_unit_price_snapshot` so the existing deviation badge can flag it.
- Delivery fees are a dedicated quick-add service line in the sale, not a stock
  item, and remain non-refundable.

`createSale` is the single sale persistence path; there is no third order-only
sale insert.

## 6. Delivery zones and register reconciliation

- Zones, minimums, fees and optional delivery days are configured in the ERP.
  Defaults are `0.000 DT` until the owner sets them.
- The owner opens a **“Livraison”** register session before the round.
- Doorstep cash is recorded on that session by the conversion sale.
- At close, expected cash = opening float + delivery cash + cash in − cash out.
  Physical cash is transferred to the countertop drawer with a `CASH_IN`
  movement, so the countertop drawer stays independently auditable.
- Container loans/returns on delivered lines use the existing container service
  and customer loan ledger.

## 7. Portal deployment checklist

- [ ] Portal runs on its own node/tailnet tag, not on the shop PC.
- [ ] Outbound HTTPS to the ERP only; the ERP has no public ingress for this.
- [ ] Token stored in an env var/root-only file with restricted permissions.
- [ ] TLS on the portal's public ingress; rate limiting and request-size limits
      at that edge (the portal is the internet-facing surface).
- [ ] Token rotation tested: old token gets `401`, new token gets `201`.
- [ ] Retry loop reuses `client_request_id`, backs off exponentially and treats
      `409` as a manual-review terminal state (do not spin).
- [ ] Order acknowledgement shows the ERP `order_number` only after a `201`/`200`.
- [ ] Portal database/outbox backed up separately from the ERP.
- [ ] A portal outage leaves the POS fully usable.

## 8. Out of scope for v1

These are deliberate follow-ups, not hidden assumptions:

- The customer-facing portal UI and its authentication (activation codes,
  passwords, sessions) live in the portal repo. The ERP stores no portal
  passwords.
- A read-only token-authenticated catalog/status feed for the portal. Until it
  exists, the portal must present a curated catalog and treat the ERP response
  as the authoritative price/confirmation. The order's `access_token` is
  returned for a future tracking endpoint; no such endpoint is implemented yet.
- Per-product “online orderable” visibility. If the portal gets a catalog feed,
  add an explicit flag then; do not infer visibility from `active` alone.
- Delivery-driver accounts and a cash-handover ledger. The schema keeps
  `delivered_by` as an unused hook.

## 9. Verification

- `server/routes/portalIngest.test.ts`: token issue/rotate/disable, no plaintext
  at rest, `NEW` order creation, server-side pricing and zone fee, normalized
  phone, idempotent replay, payload conflict, missing/invalid token, credit and
  minimum guards, reseller tier pricing, and module-gate behavior.
- `server/middleware/moduleGateAudit.test.ts`: `/api/portal` is mounted with the
  `online_ordering` write gate.
- `server/routes/clientOrders.test.ts` and `clientOrderConversion.test.ts`: the
  back-office order path and conversion remain unchanged after extracting the
  shared `createClientOrder` core.
