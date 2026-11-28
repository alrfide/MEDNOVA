# MEDNOVA — Milestone 48: commercial-unit order-line writer

## Implemented
- Added `insertOrderLines` in `apps/api/src/services/orderLineUnits.mjs` for purchase and sales order lines.
- The writer reads the conversion factor from `product_units`; client-supplied factors and converted quantities are not accepted as authority.
- Enforces purchase/sale permissions on the selected product unit.
- Persists `product_unit_id`, `entered_quantity`, and `conversion_factor` snapshots while storing `quantity` in the stock base unit.
- Defines `unit_cost` / `unit_price` as the price per entered commercial unit, avoiding silent multiplication or division of prices.
- Registered migrations `005_medical_catalog_and_units.sql` and `006_transaction_unit_snapshots.sql` in the API migration runner. Previously these files existed but were absent from the runner's version list.
- Added four tests covering purchase conversion, sale conversion, disabled unit permissions, and missing configuration/invalid price.

## Verification
- Command: `node --test tests/*.test.mjs`
- Result: **254 passed, 0 failed**.

## Not yet verified / remaining integration
- The API currently has no purchase-order or sales-order creation endpoints. The new writer is a reusable service and is not yet reachable from an HTTP workflow.
- No live PostgreSQL database was available here; migrations were not executed against a database.
- TypeScript/Vite production build was not run because project dependencies are not installed in this environment.
- Existing reporting queries that calculate sales revenue from `quantity * unit_price` need review before exposing entered-unit prices in a live workflow. Since `quantity` is now stock-base quantity and `unit_price` is per entered unit, revenue aggregation must use `entered_quantity * unit_price` for new unit-aware rows, with a compatibility policy for older rows.
- UI purchase/sales forms still need to expose selectable product units and submit the entered quantity and price.

## Safe next step
Add authenticated purchase/sales order creation routes that call this helper inside `withTransaction`, add integration tests against PostgreSQL, and update revenue reporting to use the entered commercial quantity.
