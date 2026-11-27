# MEDNOVA migrations

`001_initial.sql` is the initial normalized PostgreSQL schema (fresh database only).

Run migrations through the API only when `DATABASE_URL` is configured and both
`AUTO_MIGRATE=true` (startup) or `ALLOW_API_MIGRATIONS=true` (admin endpoint)
are explicitly enabled. The migration runner records versions in `schema_migrations`.
Review the schema before applying it to an existing/production database. Back up first.

## Migration 006 — transaction unit snapshots

Adds the selected product unit, entered quantity, and conversion-factor snapshot to purchase and sales lines. The existing `quantity` column remains the stock-base quantity, so stock, FEFO allocation, valuation, and legacy reports continue to operate in one canonical unit. Existing rows are backfilled as base-unit transactions (`factor = 1`). New transaction writers must calculate `quantity = entered_quantity * conversion_factor` server-side and must not trust a client-supplied converted quantity.

## Migration runner coverage

The API migration registry includes migrations `001` through `006`, including the medical catalog/unit schema (`005`) and transaction unit snapshots (`006`). The runner applies them in version order and records each applied version in `schema_migrations`.

## Commercial-unit line writer

`src/services/orderLineUnits.mjs` is the shared transaction-safe line insertion primitive for purchase and sale workflows. It resolves the selected unit from `product_units`, enforces `allow_purchase` / `allow_sale`, computes stock-base `quantity` on the server, and snapshots the selected unit, entered quantity, and conversion factor. `unit_cost` / `unit_price` are treated as amounts per entered commercial unit. This helper is not yet wired to public purchase/sales creation routes; those routes do not currently exist in the API and must call it inside the same database transaction that creates the order header.
