# Financial core — double-entry accounting (Phase F1)

Date: 2026-12-01

## Purpose

MEDNOVA now keeps a real general ledger instead of a best-effort set of journal
rows. Stock movements, invoices, payments and returns post balanced journals
inside the same database transaction that changes the operational data: either
both happen or neither does. The design follows a UNIX Pro-style chart of
accounts (tree, postable leaves, fiscal periods, cost centers, manual vouchers,
reversals and opening balances).

## Schema (migration `040_financial_core.sql`)

Additive only; migrations `001`–`039` are untouched.

- `chart_accounts` gains `parent_code`, `level`, `is_postable`, `active`,
  `description` and seeded accounts `2100` (GRNI), `1205` (work in progress /
  adjustments), `2200` (accrued expenses) and `4100` (sales returns).
- `fiscal_years` and `accounting_periods`: one row per month, seeded for the
  current calendar year. Period status is `open`, `locked` or `closed`.
- `cost_centers`: optional per-line analysis.
- `journal_entries` gains `voucher_type`, `period_id`, `reference`, `currency`,
  `exchange_rate`, `posted_at`, `reversal_of`, `reversed_by`, `reversal_reason`.
- `opening_balances`: per fiscal year and account, with an optional cost center.
- `document_sequences` + `next_document_no()`: gap-free voucher numbering per
  document type and year.
- `tax_codes`, `bank_accounts`, `cheques` and `pending_journal_queue` prepare the
  later bank/cheque/VAT phases without changing current behaviour.
- `return_lines` gains `unit_cost` and `unit_price`, backfilled from batches and
  invoices, so returns can post revenue and cost reversals.

## Posting matrix

| Event | Source type | Debit | Credit |
| --- | --- | --- | --- |
| Goods receipt | `purchase_receipt` | `1200` inventory (qty × PO cost) | `2100` GRNI |
| Supplier invoice | `purchase_invoice` | `2100` GRNI | `2000` payables |
| Supplier payment | `supplier_payment` | `2000` payables | `1000`/`1010` cash/bank |
| Sales fulfilment | `sales_fulfillment` | `5000` COGS (batch cost) | `1200` inventory |
| Sales invoice | `sales_invoice` | `1100` receivables | `4000` revenue |
| Customer collection | `customer_payment` | `1000`/`1010` cash/bank | `1100` receivables |
| Sales return | `sales_return` | `4100` returns | `1100` receivables |
| Sales return cost | `sales_return_cost` | `1200` inventory | `5000` COGS |
| Purchase return | `purchase_return` | `2000` payables | `1200` inventory |

The receipt/invoice split removes the previous double counting: inventory is
debited once at receipt and the payable is created once at the invoice, with GRNI
clearing in between.

## Guarantees

- `postJournal` refuses closed/locked periods (`ACCOUNTING_PERIOD_CLOSED`),
  unknown or non-postable accounts, unknown cost centers, and duplicate
  `(source_type, source_id)` pairs (idempotent replay).
- `reverseJournal` creates a mirrored entry in an open period, links both rows
  (`reversal_of` / `reversed_by`) and requires a written reason. Reports include
  posted and reversed entries, so a reversal nets to zero but stays auditable.
- Payment journals are chosen from the invoice type, so a supplier payment can
  never hit customer receivables.
- Zero-value journals are skipped instead of failing the stock transaction.

## API (`apps/api/src/financialCoreRoutes.mjs`)

Admin/accountant only unless noted:

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/db/finance/overview` | Cash, receivables, payables, inventory, revenue, expenses, drafts, pending |
| GET/POST | `/api/db/finance/accounts` | Chart of accounts with posted balances |
| PATCH | `/api/db/finance/accounts/:code` | Rename, deactivate, toggle postable |
| GET/POST | `/api/db/finance/cost-centers` | Cost centers |
| GET/POST | `/api/db/finance/fiscal-years` | Fiscal years with their 12 periods |
| POST | `/api/db/finance/periods/:id/close` | Close or lock a period (admin) |
| POST | `/api/db/finance/periods/:id/reopen` | Reopen with a reason (admin) |
| GET/POST | `/api/db/finance/journal-entries` | Filtered list; create draft or posted voucher |
| GET | `/api/db/finance/journal-entries/:id` | Voucher with lines |
| POST | `/api/db/finance/journal-entries/:id/post` | Post a draft |
| POST | `/api/db/finance/journal-entries/:id/reverse` | Create a reversal with a reason |
| GET/POST | `/api/db/finance/opening-balances` | Read/save/post opening balances |
| GET | `/api/db/finance/account-statement/:code` | Opening + movement + running balance |
| GET | `/api/db/finance/pending-journals` | Operational journals that could not post |

## UI

`apps/web/src/features/FinanceCenter.tsx` replaces the previous demo finance
screen for the accountant and admin. Tabs: overview, chart of accounts (with
account statement), daily journals (balanced-line editor, draft/post/reverse),
fiscal periods (create year, close/reopen), cost centers, opening balances, plus
the existing invoices and financial reports workspaces.

## Verification

- `npm test`: 399 tests, 387 passed, 0 failed, 12 skipped (includes the new
  `financial-core-stage82` source assertions and updated stage 35/36 tests).
- `apps/api` suite: 43 tests passed, including the live `financial-core` test
  that runs purchase receipt → supplier invoice → payment → fulfilment → sales
  invoice → collection → return and asserts every journal line, then verifies a
  closed period blocks posting and that a reversal nets to zero.
- Migrations `039` and `040` applied locally; `npm run build` succeeds for both
  web and API.

## Deferred to later financial phases

Bank reconciliation and cheque lifecycle, fixed assets and depreciation, budgets,
payroll, VAT/tax reports, automatic closing entries and year-end profit transfer.

## Phase F2 — banking, reconciliation and cheques (migration `041_banking_and_cheques.sql`)

Additive only; `001`–`040` are untouched.

### Schema

- Seeded accounts: `1050` cheques in collection (asset), `2050` issued cheques
  pending (liability), plus placeholders `1300` fixed assets, `1250` accumulated
  depreciation, `3100` retained earnings and `5300` depreciation expense for the
  next phases.
- `bank_statement_lines`: imported statement rows per bank account with a unique
  `(bank_account_id, value_date, reference, debit, credit)` index so re-importing
  the same file inserts nothing. Status is `unmatched`, `matched` or `ignored`.
- `bank_reconciliations`: period, statement opening/closing, book balance,
  difference, draft/completed status and audit columns.
- A default `BANK-1010` bank account mapped to ledger account `1010` is seeded
  when none exists.

### Cheque journals

| Stage | Received | Issued |
| --- | --- | --- |
| Created | debit `1050` / credit `1100` | debit `2000` / credit `2050` |
| Cleared / paid | debit `1010` / credit `1050` | debit `2050` / credit `1010` |
| Bounced / cancelled | debit `1100` / credit `1050` | debit `2050` / credit `2000` |

Each stage uses its own `source_type` (`cheque_received`, `cheque_cleared`,
`cheque_bounced`, `cheque_issued`, `cheque_paid`, …) with the cheque id as
`source_id`, so the `(source_type, source_id)` guard keeps exactly one journal per
stage and a repeated transition cannot double-post.

### API (`apps/api/src/bankingRoutes.mjs`)

| Method | Path | Purpose |
| --- | --- | --- |
| GET/POST | `/api/db/finance/bank-accounts` | List (with book balance) and create bank accounts |
| PATCH | `/api/db/finance/bank-accounts/:id` | Rename, change IBAN or deactivate |
| GET | `/api/db/finance/bank-accounts/:id/ledger` | Book lines + statement lines + movement summary |
| POST | `/api/db/finance/bank-accounts/:id/statement-lines` | Idempotent statement import |
| POST | `/api/db/finance/bank-statement-lines/:id/match` | Match a line to a posted bank journal (same side and amount) |
| POST | `/api/db/finance/bank-statement-lines/:id/unmatch` | Undo a match |
| POST | `/api/db/finance/bank-statement-lines/:id/ignore` | Exclude a line from reconciliation |
| GET/POST | `/api/db/finance/bank-reconciliations` | List/create reconciliation snapshots |
| POST | `/api/db/finance/bank-reconciliations/:id/complete` | Lock the snapshot as an audit record |
| GET/POST | `/api/db/finance/cheques` | Filter by direction/status; create with its journal |
| POST | `/api/db/finance/cheques/:id/transition` | Validated lifecycle transition + journal |

Matching requires the journal to be posted and to contain the bank account on the
same side with exactly the statement amount; the ledger summary compares statement
movement against book movement, so a fully recorded and matched period shows a
zero difference.

### UI

`BankingWorkspace` and `ChequesWorkspace` (in
`apps/web/src/features/BankingWorkspace.tsx`) add two tabs to `FinanceCenter`:
bank selection with date range, book/statement/difference cards, statement entry
and matching, reconciliation snapshots, and the cheque register with only the
transitions allowed by the current state.

### Verification

- Live `apps/api/tests/banking.test.mjs`: import → replay (0 inserted) → match →
  double-match refused → unmatch → reconciliation (difference and completion) →
  received cheque cleared and issued cheque paid with exact journal lines →
  invalid transition refused. The test removes every row it creates.
- `tests/banking-stage83.test.mjs` asserts the migration, cheque journal matrix,
  route surface and UI wiring.
- Root suite: 402 tests (390 passed, 12 skipped, 0 failed); API suite 44 passed.

## Deferred to later financial phases

Fixed assets and depreciation, budgets, payroll, VAT/tax reports, automatic
closing entries and year-end profit transfer.
