# MEDNOVA Milestone 23 — Returns Workflow (Hardened)

Domain engine for sales and purchase returns, with validated creation, state transitions, source-party and source-quantity validation, batch-specific returns, purchase-return stock reductions, sales-return quarantine by default, optional restock only for explicitly sellable condition, accounting draft generation, and summary reporting.

## Return statuses
`draft -> reviewed -> approved -> processed`; rejection is available before processing. Helpers validate transitions and approval gates.

## Inventory safeguards
- Both sales and purchase returns require a batch identifier.
- Sales returns are quarantined by default; sellable restock requires `allowRestock=true` and a `sellable` condition.
- Purchase returns reduce the selected active batch and require sufficient stock.
- Repeated lines for the same product/batch are aggregated before source-quantity or stock validation.
- Return processing is idempotent per return ID: batch records `processedReturnIds` and rejects reprocessing.
- Source validation aggregates duplicate return lines and includes prior processed returns when checking the source quantity.

## Accounting
The module creates accounting drafts only for approved returns. Drafts still require review and integration with the posting engine; account mapping and refund method require production review.

## Limitations
This is a domain engine and tests, not UI/database integration. Processing operates on arrays and does not provide database transactions, concurrent locking, or persistent audit guarantees. The idempotency marker is in-memory/domain data and must be persisted atomically by a backend in production.
