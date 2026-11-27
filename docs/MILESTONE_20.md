# MEDNOVA Milestone 20 — Pharmaceutical Batch Inventory & FEFO

## Delivered domain module
`apps/web/src/domain/pharmaInventory.mjs`

- Validates batch/lot intake fields and duplicate lot per product.
- Tracks received and remaining quantity, received date, expiry date, and active/recall status.
- Calculates lot stock while excluding recalled lots.
- Reports near-expiry and expired remaining batches, sorted by expiry.
- Allocates issue quantities using FEFO (First Expired, First Out), skipping expired/inactive lots and failing atomically when eligible stock is insufficient.
- Applies allocation quantities to lots.
- Traces lots to transactions that reference lot IDs or lot numbers in allocations.
- Supports recalling a lot and blocking it from allocation.
- Supports validated returns into active batches.
- Provides inventory health summary.


## Tests
`tests/pharmaInventory.test.mjs` covers validation/duplicates, stock totals, expiry reporting, FEFO, insufficient stock, allocation decrement, traceability, recalls, returns, and health counters.


## Limitations
This is a pure domain module and test suite. It is not yet connected to the React UI, backend database, authentication/permissions, barcode scanner, or live sale/transfer workflows. Returned stock should only be added to a lot after quality review; the current return helper is a demonstration of quantity validation and does not enforce quarantine/inspection. Dates are normalized as UTC calendar dates. Production deployment requires server-side validation, durable transaction locking, audit trails, and validation against local pharmaceutical regulations.
