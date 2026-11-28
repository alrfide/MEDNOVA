# MEDNOVA — Milestone 33: Repository Layer Expansion

## Delivered
- Expanded PostgreSQL repositories for organizations, suppliers, customers, users, purchase orders, sales orders, invoices, payments, returns, warehouse transfers, batches, product prices, audit events, notifications, and inventory reads/movements.
- Added a fixed-table repository factory with explicit allowlisted fields, parameterized values, bounded pagination, and filter-column allowlisting.
- Inventory reads are scoped by both product and warehouse and include batch/expiry/reserved/available quantities.
- User listing/get-by-id intentionally excludes `password_hash`.
- Fixed malformed `PRIMARY PRIMARY KEY` syntax in the initial `auth_sessions` table definition.
- Added stage 33 regression tests.

## Important boundaries
- Repositories are persistence adapters; they do not by themselves implement complete workflows or authorization. Callers must enforce authorization and tenant/warehouse scope before invoking them.
- Create operations are limited to fields explicitly allowlisted by each repository. Some complex domains still need dedicated transactional commands (receiving, shipment, payment approval, returns, transfers) before production use.
- No live PostgreSQL server was available in this environment, so SQL was not executed against a database. No claim of live database integration is made.
