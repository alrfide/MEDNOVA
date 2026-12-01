# MEDNOVA — Milestone 36: Financial Reporting & Reconciliation

## Delivered
- General ledger with optional account filter and date range.
- Trial balance with debit/credit totals and balance indicator.
- Profit and loss summary (revenue, expenses, net profit).
- Balance sheet summary (assets, liabilities, equity plus current-period profit).
- Cash/bank movement summary for chart accounts 1000 and 1010.
- Customer/supplier organization ledger from invoices, filtered by organization and transaction type.
- Receivables/payables aging buckets: current, 1–30, 31–60, 61–90 and over 90 days.
- Inventory valuation by warehouse/product/batch and reconciliation against posted GL inventory account 1200.
- API endpoints are protected by role middleware; accounting reports are limited to admin/accountant, while warehouse role can read inventory valuation.
- Parameterized SQL, bounded ledger result size, UUID validation for organization/inventory filters, and date-range validation.

## API endpoints
- `GET /api/db/reports/general-ledger?accountCode=1000&from=YYYY-MM-DD&to=YYYY-MM-DD`
- `GET /api/db/reports/trial-balance?from=...&to=...`
- `GET /api/db/reports/profit-loss?from=...&to=...`
- `GET /api/db/reports/balance-sheet?from=...&to=...`
- `GET /api/db/reports/cash-flow?from=...&to=...`
- `GET /api/db/reports/organization-ledger/:organizationId?type=sales|purchase&from=...&to=...`
- `GET /api/db/reports/aging?type=sales|purchase&from=...&to=...`
- `GET /api/db/reports/inventory-valuation?warehouseId=<uuid>&productId=<uuid>`
- `GET /api/db/reports/inventory-reconciliation`

## Accounting/reporting boundaries
- Aging uses `issued_at` as the age basis because the current invoice schema has no due-date field. It is therefore invoice-age analysis, not contractual due-date aging.
- Customer/supplier subledgers are sourced from invoice records and approved payment state; the current journal header does not carry an organization ID, so organization-level journal drill-down is not claimed.
- Balance sheet equity includes the calculated net profit for the selected reporting period. For a formal year-end close, profit transfer to retained earnings and opening balances still need a dedicated closing workflow.
- Inventory reconciliation compares current stock quantity × batch unit cost with the posted balance of GL account 1200. Null batch costs contribute zero and should be corrected before relying on the report.
- Cash flow is a direct summary of posted debit/credit movement in cash and bank accounts 1000/1010; it is not yet classified into operating/investing/financing activities.
- Reports rely on journals being posted by upstream workflows. They do not fabricate missing journal entries.
- Trial balance and balance sheet are as-of reports: they include posted account balances from the beginning of the ledger through the selected date. Trial-balance debit/credit columns show net account balances, with debit/credit turnover available separately.
- The financial-reporting screen displays summary totals and aging buckets, and passes the selected customer/supplier aging type to the API.

## Verification
- `npm test`: 194 passed, 0 failed.
- `npm run build`: attempted; blocked because workspace dependencies are not installed (`vite: not found`). This is an environment/dependency limitation, not a successful build.
- No live PostgreSQL database was available for executing report SQL or validating actual financial data. Database integration remains to be verified in a configured environment.
