# MEDNOVA Milestone 22 — Sales Order Lifecycle

Implemented a pure domain workflow module at `apps/web/src/domain/orderWorkflow.mjs`.

- Validates order identity, customer, warehouse, line items, quantities, and unit prices.
- Computes line totals and order totals.
- Defines allowed lifecycle transitions: draft → submitted → reviewed → reserved → preparing → fulfilled → delivered, with cancellation allowed before fulfillment.
- Keeps a transition history with actor, timestamp, and optional note.
- Checks available stock before reservation (caller supplies availability snapshot).
- Attaches active reservations only to reviewed matching orders.
- Creates invoice data only after fulfillment/delivery and blocks duplicate invoice generation when order already references an invoice.
- Summarizes order pipeline by status.


## Scope and limitation
This is a tested domain engine, not yet wired into the React UI, warehouse state, API, or database. Reservation creation and persistence remain caller responsibilities. Local demo workflows are not production transaction-safe.
