# Milestone 27 — Database architecture & persistence groundwork

This milestone introduces a normalized PostgreSQL v2 schema and a small persistence boundary helper module. It does **not** connect the application to PostgreSQL yet.


## Deliverables
- `docs/schema_v2.sql`: fresh-database schema for identity, organizations, user/warehouse scope, catalog, prices, batch inventory, reservations, movements, purchasing, sales, invoices, payments, transfers, returns, audit, sessions, idempotency and notifications.
- `apps/web/src/domain/persistence.mjs`: idempotency record validation/replay resolution and transaction-plan validation/execution through an injected transaction adapter.
- SQL constraints for statuses, non-negative amounts/quantities, reservation <= stock, positive line quantities, valid transfer destinations, payment/invoice bounds, and session expiry.
- Indexes for expiry, movement traceability, buyer orders, invoice status, active sessions and audit history.


## Applying the schema
`schema_v2.sql` is for a **fresh PostgreSQL database only**. It is not a migration from `schema_v1.sql`. Existing data needs a reviewed migration plan, backup, mapping and reconciliation. The schema has not been applied to a running PostgreSQL instance in this environment; tests inspect required SQL constructs and exercise pure persistence helpers only.


## Transaction and retry guidance
Business mutations that span stock, order state, invoice and audit should execute in one server-side database transaction. The idempotency table should be used for retry-safe request handling with unique keys scoped to an operation. Never execute a client-provided transaction plan directly; the API must define trusted operations and authorization.


## Remaining before production persistence
- API database adapter and migrations tool.
- PostgreSQL installation/configuration, migration application and schema verification.
- Server-enforced tenant/customer and warehouse access.
- Transaction integration for stock reservation/fulfillment, purchase receiving, transfers, returns and accounting.
- Backups, restore drills, monitoring and connection-pool configuration.
