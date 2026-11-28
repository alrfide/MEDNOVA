# Milestone 24 — Procurement Lifecycle Engine

Implemented a pure-domain purchase workflow module in `apps/web/src/domain/procurement.mjs`.

- Validates purchase order identity, supplier, warehouse, line items, costs, and duplicate product lines.
- Calculates order totals and guards status transitions.
- Supports partial and full receipt, receipt IDs, quantities, batch numbers, expiry validation, and over-receipt prevention.
- Matches supplier invoice only after full receiving and reconciles the invoice total against received quantities and agreed unit costs.
- Records supplier payments against a matched invoice and guards against duplicate payment IDs and overpayment.
- Aggregates procurement KPIs: orders, order value, received value, paid, outstanding, and status counts.

## Boundaries
This is a tested domain module, not yet integrated into the React UI, database, API authorization, inventory ledger, or accounting posting. Receipt results contain batch metadata but do not mutate the inventory engine. Supplier invoice matching uses strict total equality (0.01 tolerance) and does not yet handle tax, freight, discounts, landed-cost allocation, exchange rates, or invoice variance approval.
