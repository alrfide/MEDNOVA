# Milestone 34 — Transactional Business Workflows

## Delivered
- Added `TransactionalWorkflowService` for purchase receiving, sales fulfillment, warehouse transfers, payment approval, and returns.
- Added PostgreSQL adapter in `apps/api/src/db/transactionalAdapter.ts`; operations use the transaction client supplied by `withTransaction`.
- Added row-level locks (`FOR UPDATE`) for orders, order lines, stock rows, transfers, payments, invoices, and returns.
- Stock deductions are guarded by `quantity - reserved >= requested`; failure throws and the surrounding transaction rolls back.
- Sales fulfillment allocates eligible lots in FEFO order (earliest expiry first; expired lots excluded).
- Every stock mutation writes a matching movement record and an audit event is written within the same transaction.
- Payment approval locks the invoice and prevents the paid total from exceeding the invoice total.
- Return processing only restocks lines explicitly marked `restock`; quarantine/discard lines are not added to sellable stock.

## Important implementation notes
- These workflows are implemented as an injectable service plus a PostgreSQL adapter. They are not yet exposed as production HTTP endpoints or wired into all existing controllers.
- The PostgreSQL adapter has not been exercised against a live PostgreSQL server in this environment. Unit tests use a deterministic in-memory adapter and inspect SQL safety invariants.
- `processReturn` requires the caller to supply the receiving warehouse when any line is marked `restock`.
- The current purchase receiving operation expects each supplied product line to resolve to a matching purchase-order line. If purchase orders allow multiple separate lines for the same product, the line-selection strategy should be refined to use purchase-order-line IDs.
- This milestone does not create accounting journal entries for every stock workflow; accounting posting remains a separate integration task.

## Validation
- `npm test`: 179 passed, 0 failed.
- Added 8 milestone-specific tests covering receipt, over-receipt rollback, FEFO allocation, insufficient stock rollback, transfer movements, payment balance, return restocking, and adapter SQL invariants.
- Docker/PostgreSQL runtime integration was not run; do not interpret unit tests as live database validation.
