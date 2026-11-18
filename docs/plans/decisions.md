# Approved decisions

- 2026-10-19 — D5 withdrawn: customer and supplier debt payments are collected outside the store and **must not** create register cash movements. F5, its register reference columns, and its diagnostic are removed from the plan.
- 2026-11-18 — Sessions are **bearer tokens** stored on the device (owner choice), with server-side `auth_sessions`; admin areas come first (settings, cashiers, backups). Admin actions require the server to be online. Audit entries are hash-chained; cashier writes still use the client-supplied cashier identity until the full permission matrix. Restore should revoke all sessions.
