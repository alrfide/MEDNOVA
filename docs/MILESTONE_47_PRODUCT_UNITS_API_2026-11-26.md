# MEDNOVA — Milestone 47: database-backed medical catalog and unit foundation

Date: 2026-11-26

## Changes
- Extended the PostgreSQL product listing to return medical-family fields, technical/regulatory metadata, and configured product units.
- Extended the authenticated admin product-create endpoint schema for medicine/consumable/device fields and unit definitions.
- Product creation now writes the product and its units in one PostgreSQL transaction; exactly one base unit is required and the base conversion factor must equal 1.
- Added server-domain validation for product-unit definitions and conversion of entered quantities into canonical stock-base quantities.
- Added migration 006 to preserve selected unit, entered quantity, and conversion-factor snapshots on purchase and sales lines. Existing transaction quantities are backfilled as base-unit quantities, preserving current stock semantics.

## Verification
- `node --test tests/*.test.mjs`: 250 passed, 0 failed.
- PostgreSQL migrations were not executed because no database connection is configured in this workspace.
- Full TypeScript/Vite build was not run; workspace dependencies are not installed in this execution environment.

## Remaining work (do not treat as completed)
- Purchase-order and sales-order line write flows still need to resolve and validate `product_unit_id` server-side, snapshot the factor, and calculate the canonical `quantity` in the same transaction.
- The existing UI product form needs to submit the expanded API contract; its current demo/localStorage mode is not an authoritative shared catalog.
- Need live PostgreSQL integration tests, role/organization scoping review, and UI end-to-end tests before production use.
