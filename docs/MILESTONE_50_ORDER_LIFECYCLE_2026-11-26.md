# MEDNOVA ERP — Milestone 50: Order Lifecycle APIs

## Implemented
- Added authenticated purchase approval endpoint: `POST /api/db/purchase-orders/:id/approve` (admin/buyer).
- Added purchase receipt endpoint: `POST /api/db/purchase-orders/:id/receive` (admin/warehouse).
- Added sales confirmation endpoint: `POST /api/db/sales-orders/:id/confirm` (admin/sales).
- Added sales fulfillment endpoint: `POST /api/db/sales-orders/:id/fulfill` (admin/warehouse).
- Reused the transactional workflow service and PostgreSQL adapter so inventory, stock movements, order state, and audit events participate in one transaction.
- Purchase receipt references a specific purchase-order line, supporting repeated products on separate lines. The locked line supplies the authoritative purchase cost; the client cannot set receipt cost.
- Sales fulfillment continues to allocate eligible batches by FEFO and rolls back the whole operation if stock is insufficient.

## API contract notes
- Purchase receipt `quantity` is expressed in the product's stock-base unit, matching the canonical `quantity` stored on the purchase order line. `orderLineId` identifies the exact line.
- A purchase order must be approved before receipt.
- A sales order must be confirmed before fulfillment.
- Approval/confirmation are explicit transitions; creating an order does not move stock.

## Validation
- Ran `node --test tests/*.test.mjs` after implementation.
- Result: 258 passed, 0 failed.
- No live PostgreSQL database was configured, so SQL routes, migrations, row locks, and end-to-end HTTP flows were not integration-tested against a running database.
- TypeScript production build was not run because project dependencies are not installed in this execution environment.

## Remaining work
- Implement sales invoice and accounting posting rules for shipped orders, with explicit tax/discount/currency policy.
- Add idempotency keys to receipt and fulfillment endpoints to protect against client retries after network timeouts.
- Add integration tests against PostgreSQL and wire the lifecycle endpoints into the web UI.
