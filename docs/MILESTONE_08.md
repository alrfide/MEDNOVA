# MEDNOVA Milestone 08 — Finance workspace (local demo)

## Added
- Finance workspace exposed to Accountant > Finance Dashboard and Admin > Accounts & Finance.
- Demo invoice generation from existing orders only when order status is `تم صرفه` or `تم تسليمه`.
- Duplicate invoice guard: at most one demo invoice per order.
- Demo customer collection entry with payment method and note.
- Validation: payment amount must be positive and cannot exceed invoice outstanding balance.
- Invoice status updates to unpaid, partially paid, or paid.
- Supplier-payment entry linked to locally saved purchase records.
- Validation: supplier payment cannot exceed purchase outstanding balance.
- LocalStorage persistence for demo invoices, customer payments, and supplier payments.
- Finance summary: customer receivables, collected amount, and supplier payables.
- Tables for invoices, purchase balances, customer collections, and supplier payments.

## Data storage keys
- `mednova_demo_invoices`
- `mednova_demo_payments`
- `mednova_demo_supplier_payments`

## Important limits
- This is a local demo only; it is not a server-side accounting ledger.
- Browser LocalStorage can be modified or cleared and is not secure or authoritative.
- No accounting journal, chart of accounts, tax/VAT rules, fiscal numbering guarantees, currency conversion, bank reconciliation, or audit-grade permissions are implemented.
- Purchase records and orders must already exist in this local browser to appear.
- The UI uses demo products and demo prices; do not use it for real financial decisions.

## Validation
- TypeScript/TSX syntax transpilation was run with the globally installed TypeScript compiler API and returned zero syntax diagnostics.
- A full Vite build could not be confirmed because dependency installation timed out in this environment.
