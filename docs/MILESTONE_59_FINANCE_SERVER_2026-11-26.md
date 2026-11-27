# MEDNOVA — Milestone 59: Finance, reports and executive dashboard on PostgreSQL

## API additions
- `GET /api/db/invoices` with organization names.
- `POST /api/db/invoices` (admin/accountant): creates an invoice from a sales order (total computed from its lines) or a manual total; one active invoice per order (409 on duplicates); audited.
- `POST /api/db/invoices/:id/payments` (admin/accountant): transactional with row lock; rejects overpayment (400), void/paid invoices (409); updates paid amount and status (partial/paid); payments recorded as approved with the recording user.
- Sales-order list now includes `buyer_id` so finance can invoice the right organization.

## Web
- Finance workspace is server-first: totals from real invoices, one-click invoicing of shipped orders, payment recording against the remaining balance, and the live invoice ledger. Local demo remains as offline fallback.
- Executive Dashboard workspace renders the live `/api/db/reports/executive-dashboard` payload (sales/purchases totals, receivables/payables, pending orders, stock units, expiry risk, top products, warehouse stock) with the local analytics view as fallback.
- Analytics workspace likewise renders live dashboard indicators and top products when connected.

## Verification
- Production build passes.
- Live test `tests/http-integration-stage59.test.mjs` passed: full purchase/sales cycle -> invoice 50 (unpaid) -> duplicate rejected 409 -> payment 20 (partial) -> overpayment 40 rejected 400 -> payment 30 (paid) -> executive dashboard reports the sale and top product -> trial-balance, profit-loss, inventory-valuation, aging (?type=sales, required by design) and cash-flow all return 200.
- Full suite: 0 failures (live tests skip without `MEDNOVA_LIVE_API`).
