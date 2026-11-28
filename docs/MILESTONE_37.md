# MEDNOVA — Milestone 37: Executive Dashboard

## Delivered
- Added an executive dashboard workspace to the admin home screen with sales, order count, purchase value, recorded collections, estimated receivables, and gross-profit availability.
- Added a warehouse selector for the demo stock distribution table.
- Added top-selling products and stock distribution views.
- Added a PostgreSQL-backed endpoint: `GET /api/db/reports/executive-dashboard?from=YYYY-MM-DD&to=YYYY-MM-DD`.
- The endpoint is restricted to authenticated `admin` and `accountant` roles and uses validated date ranges.
- Server-side dashboard aggregates include sales and purchase invoice totals/counts, outstanding receivables/payables as of the selected end date, pending/delivered orders, active product count, stock units, expired/near-expiry batches, daily sales trend, top products, and stock per warehouse.
- SQL uses bound parameters; top-product result count is capped at 20.
- Added a pure data-normalization module for executive dashboard payloads.

## Data integrity boundaries
- The visible browser dashboard still uses locally stored demo orders, purchases, and stock. It labels these values as demo data; it does not imply that the current UI is already connected to the PostgreSQL endpoint.
- The PostgreSQL endpoint is available for the authenticated integration path. A live browser-to-API session/token integration is still required before replacing the demo view with live figures.
- Receivables/payables are open invoice balances through the selected `to` date, not only invoices created within the selected period. Sales and purchase totals/trends are limited to the selected date range.
- The current schema has no reorder threshold; therefore the dashboard does not fabricate low-stock counts. It reports total stock units and expiry counts instead.
- The stock total is a physical quantity sum across batches/warehouses, not a monetary valuation. Use the stage 36 inventory valuation report for monetary stock value.
- Gross profit in the browser demo is only available when product costs exist in the local demo data; it is not an accounting statement.

## Verification
- `npm test`: 198 passed, 0 failed.
- Four new tests cover payload normalization, malformed/missing data handling, API access/date wiring, and parameterized SQL constraints.
- No live PostgreSQL database was available, so SQL execution and real-data correctness remain to be verified in a configured deployment.
- The frontend build was not confirmed in this runtime; dependency availability must be checked separately.
