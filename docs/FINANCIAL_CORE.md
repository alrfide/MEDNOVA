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
- Reconciliation `book_balance` now bounds `timestamptz` journal entries with
  `< periodEnd + 1 day` (instead of `<= periodEnd::date`), so entries stored at
  local midnight on the closing day are included.
- Root suite: 402 tests (390 passed, 12 skipped, 0 failed); API suite 44 passed.

## Phase F3 — fixed assets and depreciation (migration `042_fixed_assets.sql`)

Additive only; `001`–`041` are untouched.

### Schema

- `fixed_asset_categories`: code, name, asset/accumulated/expense account codes,
  default useful life (months) and salvage rate. Seeded IT (36), furniture (60),
  vehicles (60) and medical equipment (84).
- `fixed_assets`: code, name, category, acquisition date, cost, salvage value,
  useful life, accumulated depreciation, status and optional cost center.
- `depreciation_runs` + `depreciation_lines`: one run per fiscal year/month
  (`UNIQUE(fiscal_year, period_month)`) and one line per asset per run.
- `asset_disposals`: one disposal per asset with proceeds, net book value,
  gain/loss and the posted journal.
- Accounts `4300` other income and `5400` loss on disposal complement the
  `1300`/`1250`/`5300` accounts seeded in migration 041.

### Journals

| Event | Debit | Credit |
| --- | --- | --- |
| Acquisition | `1300` cost | `1010`/`1000` cost |
| Monthly depreciation | `5300` total | `1250` total |
| Disposal with gain | `1250` accumulated + `1010` proceeds | `1300` cost + `4300` gain |
| Disposal with loss | `1250` accumulated + `1010` proceeds + `5400` loss | `1300` cost |

Depreciation is straight-line: `(cost − salvage) ÷ useful life months`, capped at
the remaining depreciable amount, so an asset never drops below salvage value.
A run can be saved as a draft and posted later; posting updates each asset's
accumulated depreciation in the same transaction as the journal.

### API (`apps/api/src/fixedAssetsRoutes.mjs`)

`/api/db/finance/asset-categories`, `/fixed-assets`, `/fixed-assets/:id`,
`/fixed-assets/:id/dispose`, `/depreciation/preview`,
`/depreciation/runs` and `/depreciation/runs/:id/post` (admin/accountant only).

### UI

`FixedAssetsWorkspace` adds the «الأصول الثابتة» tab: categories, asset register
with net book value and monthly depreciation, disposal prompt, depreciation
preview for a chosen month, draft/post runs.

### Verification

- Live `apps/api/tests/fixed-assets.test.mjs`: capitalize 3600 over 36 months →
  preview 100 → posted run updates accumulated to 100 and NBV to 3500 →
  duplicate run refused → disposal at 3400 posts the loss journal and flips the
  status → double disposal refused; every row is removed afterwards.
- `tests/fixed-assets-stage84.test.mjs` asserts migration, journal math (gain,
  loss, fully depreciated scrap) and route/UI wiring.
- API tests now run with `--test-concurrency=1` because they share one database
  and one period lock.

## Phase F4 — budgets (migration `043_budgets.sql`)

Additive only.

- `budgets`: fiscal year, name, status (`draft`/`approved`), notes and approval
  metadata; one name per fiscal year.
- `budget_lines`: account code, optional cost center, optional month and amount.
  A partial unique index keeps one line per account/center/month combination.
- Creating a budget validates every account code exists. Drafts can be deleted;
  approved budgets cannot be deleted or approved twice.
- Variance endpoint compares the planned annual amount against actual movement
  inside the fiscal year from posted (and reversed) journals, using the
  account's natural balance direction. Unbudgeted accounts with actual movement
  are included so overspend stays visible.
- UI: «الميزانيات» tab with a multi-line budget form, approve/delete actions and
  a variance table (planned, actual, difference, percentage).

Verification: live `apps/api/tests/budgets.test.mjs` creates a posted journal,
builds a budget, approves it, refuses double approval and deletion, checks the
variance numbers against the journal, and removes every row afterwards.

## Phase F5 — year-end closing (migration `044_fiscal_closing.sql`)

Additive only.

- `fiscal_year_closings` records each close with revenue total, expense total,
  net profit, the closing journal, who closed it and when. A partial unique
  index (`WHERE reversed_at IS NULL`) allows one active closing per year while
  keeping reopened history.
- `GET /fiscal-years/:id/closing` previews the year: revenue and expense
  balances (natural direction), totals, net profit, draft-entry count and the
  active closing.
- `POST /fiscal-years/:id/close-year` refuses draft entries, posts a `closing`
  voucher that zeroes every revenue/expense account and moves the net to
  retained earnings `3100`, closes all periods of the year and marks the year
  closed.
- `POST /fiscal-years/:id/reopen-year` (admin only) refuses when a later year is
  closed, reopens the periods, reverses the closing entry with a reason and
  marks the closing row reversed. The year can then be closed again with a new
  row and a new journal, because the closing source id is the closing row id.
- UI: «الإقفال السنوي» tab with year selector, balances, totals, draft warning,
  close confirmation and a reason-based reopen.

Verification: live `apps/api/tests/fiscal-closing.test.mjs` creates a test
fiscal year, posts revenue/expense journals, checks the preview, asserts the
closing journal lines (`4000:1000/0`, `5000:0/300`, `3100:0/700`), verifies all
periods close, refuses a second close, reopens with a reversal, confirms the
year and periods are open again and re-closes with a fresh row; all rows are
removed afterwards.

## Phase F6 — payroll (migration `045_payroll.sql`)

Additive only.

- `payroll_employees`: name, optional user link, job title, department, basic
  salary, social-insurance and income-tax flags, active state. Employees with a
  payroll history are deactivated instead of deleted.
- `payroll_runs`: one run per month (`period_month` unique), status
  (`draft`/`approved`/`paid`), totals (gross, social insurance, income tax,
  other deductions, net) and the approval/payment journal ids.
- `payroll_run_lines`: per-employee snapshot of basic salary, allowances,
  overtime, social insurance, income tax, other deductions and net.
- Approval posts one balanced journal: debit `5200` gross, credit `2150` net,
  `2160` social insurance, `2210` income tax and `2170` other deductions. A zero
  net pay simply omits the `2150` line instead of posting a zero row.
- Payment debits `2150` (net payable) and credits bank `1010` or cash `1000`.
- Approved runs cannot be edited or deleted; drafts can be removed. Each stage
  uses its own source type, so repeated approval/payment calls are rejected.
- UI: «الرواتب» tab with employee register, monthly run builder, approve and
  pay actions and a line breakdown.

Verification: live `apps/api/tests/payroll.test.mjs` creates an employee and a
run, asserts approval journal lines, refuses double approval and draft deletion
after approval, posts the payment journal, deletes a fresh draft and cleans up.

## Phase F7 — VAT and tax returns (migration `046_tax_reports.sql`)

Additive only.

- Reuses `tax_codes` from `040` (`VAT0` = 0%, `VAT5` = 5% → `2200`).
- `GET /tax/summary?from&to` computes output VAT from credit movement on `2200`
  and input VAT from debit movement on `1205`, from posted and reversed journals
  only and excluding `voucher_type='closing'`.
- `tax_returns`: tax code, period start/end, output/input/net amounts, status
  (`draft`/`filed`/`paid`), filing and payment metadata. A unique index
  (`uq_tax_return_period`) keeps one return per code and period.
- Workflow is draft → filed → paid. Filed returns are immutable except for
  payment; drafts can be deleted; payment debits `2200` and credits bank `1010`
  or cash `1000`.
- UI: «الضرائب» tab with period summary, return creation from the computed
  summary, filing and payment actions.

Verification: live `apps/api/tests/tax-returns.test.mjs` posts a journal, checks
the summary, creates and files a return, refuses re-filing and deletion, pays
it, refuses double payment and cleans up.

## Phase F8 — closing reports (no new migration)

Read-only reporting on top of the existing journals.

- `GET /reports/trial-balance?fiscalYearId`: per-account opening, debit, credit
  and closing balances for the fiscal year, including closing vouchers by
  default, plus debit/credit totals and a `balanced` flag.
- `GET /reports/income-statement?fiscalYearId`: revenue and expense movement in
  natural direction with net profit, excluding `voucher_type='closing'` so the
  transfer to retained earnings is not double counted.
- `GET /reports/balance-sheet?fiscalYearId`: assets, liabilities and equity as
  of the year end including the current-period profit, with a `balanced` flag.
- `GET /reports/closing-summary?fiscalYearId`: combines the statement, the
  trial-balance balance flag, retained earnings and the active closing row.
- UI: «تقارير الإقفال» tab with a year selector and the four reports.

Verification: live `apps/api/tests/closing-reports.test.mjs` posts a known
journal inside a fresh fiscal year and asserts the movement (not absolute
totals, because the local book is cumulative), then removes its rows.
The balance sheet derives revenue and expenses from each account's
`account_type` sign (not `normal_balance`), so contra-revenue accounts such as
`4100` reduce revenue and the sheet stays balanced.

## Phase F9 — cash vouchers and recurring journals (migration `047_cash_vouchers.sql`)

Standalone receipt/payment vouchers and date-driven recurring templates.

- `cash_vouchers` (kind `receipt|payment`, status `draft|posted|cancelled`,
  `payment_account`, party, `total`, `journal_entry_id`, `reversal_entry_id`)
  with `cash_voucher_lines` (account, description, amount, sort order).
- `POST /cash-vouchers` stores a draft with a sequenced number
  (`RV-YYYYMM-0001` / `PV-YYYYMM-0001`); `PATCH`/`DELETE` work on drafts only.
- `POST /cash-vouchers/:id/post` builds one balanced journal through
  `buildJournal` + `postJournal` (`source_type='cash_voucher'`): receipt debits
  the payment account and credits the lines, payment is the mirror image.
  Lines may not reuse the payment account, and the journal is idempotent per
  voucher.
- `POST /cash-vouchers/:id/cancel` reverses a posted journal through
  `reverseJournal` and keeps the reason, actor and reversal link.
- `recurring_journals` stores name, description, frequency
  (`monthly|quarterly|yearly`), start/end dates, next run date and balanced
  lines. Each run posts an independent journal (`source_type='recurring_journal'`,
  uuid source id) and advances `next_run_date`, ending the template when the
  next date passes `end_date`.
- `POST /recurring-journals/run-due` catches up every active template up to
  `asOf`, one posted period per transaction, bounded by 60 periods per template
  so a stale template cannot flood the ledger.
- UI: «أذون القبض والصرف» and «القيود المتكررة» tabs with draft → post → cancel
  flows and a due-run button.

Verification: live `apps/api/tests/cash-vouchers.test.mjs` asserts the posted
journal lines for receipt and payment, the mirrored reversal lines on
cancellation, the guards (double post/cancel, posted delete), and recurring run,
catch-up and pause behaviour; it removes the vouchers, templates and journals it
creates.

## Phase F10 — multi-currency and revaluation (migration `048_multi_currency.sql`)

- `currencies` seeds the base currency `YER` plus `USD`, `SAR` and `EUR`; more
  currencies are added through the API.
- `exchange_rates` stores a dated rate per `(currency, base_currency)` where the
  rate is how many base units one foreign unit is worth; re-saving the same day
  updates the rate instead of duplicating it.
- `journal_lines` gains nullable `currency`, `foreign_debit`, `foreign_credit`
  and `exchange_rate`. Base debit/credit stay in the reporting currency, so
  every existing report is unchanged. `buildJournal` derives the base amount
  from the foreign amount at the journal or line rate and rejects a supplied
  base amount that does not match (`JOURNAL_FX_BASE_MISMATCH`).
- `GET /fx/positions` and `POST /fx/revaluations/preview` group foreign lines by
  account and currency, apply the latest rate effective on or before the date
  and report the delta per position, flagging a missing rate instead of
  guessing.
- `POST /fx/revaluations` posts one balanced `adjustment` journal
  (`source_type='fx_revaluation'`): each position moves by its delta and the net
  difference clears to `4300` (gain) or `5400` (loss). Revaluation lines carry
  the foreign currency code so a second run on the same date nets to zero, and
  only one posted revaluation per date is allowed. `POST /fx/revaluations/:id/reverse`
  reverses it and allows a fresh run.
- UI: «العملات وإعادة التقييم» tab with currencies, dated rates, the positions
  preview, totals and the revaluation history.

Verification: live `apps/api/tests/fx.test.mjs` posts a 100-unit foreign
receivable at 500, revalues at 600 to a 10,000 gain with exact journal lines,
checks the duplicate guard, the zero-delta preview, the stored old/new rates,
the mirrored reversal and a fresh run after reversal.

## Phase F11 — party subledgers, equity statement and export (no migration)

- `GET /finance/parties?type=customer|supplier` lists parties that have
  non-void invoices of the matching type with invoice count, invoiced, paid and
  outstanding balance.
- `GET /finance/parties/:id/statement` builds a running statement: the opening
  balance from invoices and approved payments before `from`, the invoice and
  payment movements inside the range, per-line running balance, totals and the
  closing balance. `format=csv` returns the same statement as UTF-8 CSV.
- `GET /finance/reports/equity-statement` combines equity accounts with the
  current-period profit into total equity; the existing trial balance, income
  statement and balance sheet also accept `format=csv`.
- CSV writing lives in `services/csvExport.mjs`: quoted cells, CRLF rows and a
  UTF-8 BOM so Excel renders Arabic correctly.
- UI: «كشوفات الأطراف والتصدير» tab with the party list, a printable statement,
  CSV download for the statement and every closing report, and an equity
  statement view. `@media print` styles isolate `.print-area` for printing.
- Reversal date fix: `reverseJournal` now defaults to the original entry's date
  instead of "now", so a reversal no longer drifts into the next day after
  local midnight and same-day statements net to zero.

Verification: live `apps/api/tests/party-statements.test.mjs` creates a supplier
with two invoices and payments, asserts list balances, full and mid-period
statements (opening/running/closing), the CSV headers and the equity/trial CSV
endpoints, and removes everything it creates.

## Phase F12 — advanced payroll, asset movement and withholding tax (migration `049_advanced_payroll_assets_wht.sql`)

- New accounts: `1150` employee advances, `2180` end-of-service provision,
  `2250` withholding tax payable, `5250` employer social insurance expense and
  `5260` end-of-service expense.
- `payroll_settings` is a single row holding the employee social rate, employer
  social rate and end-of-service rate (all default `0`, so existing payroll
  behaviour is unchanged until an accountant sets them).
- `employee_loans` records advances with a sequenced `loan_no`, principal,
  monthly installment, remaining balance and status (`active|settled|cancelled`).
  Disbursement posts debit `1150` / credit bank or cash. `employee_loan_installments`
  records each payroll deduction (or manual repayment) and the journal that
  produced it.
- Payroll runs now compute the employee social share from the rate when no
  manual amount is supplied, auto-apply active loan installments (capped at the
  remaining balance and at available pay), and accrue employer social insurance
  and end-of-service. Approval posts:
  debit `5200` gross + `5250` employer social + `5260` end-of-service;
  credit `2150` net, `2160` employee + employer social, `2210` income tax,
  `2170` other deductions, `2180` end-of-service provision and `1150` loan
  installments. Loan balances move only after the journal posts, inside the same
  transaction, so a failed run never consumes an advance.
- Payslips: `GET /finance/payroll-runs/:id/payslips/:lineId` returns the full
  breakdown, employer contributions and year-to-date totals; the payroll tab
  renders it in a printable panel.
- Assets: `asset_transfers` moves an asset between cost centers and keeps the
  movement history; `asset_maintenance` posts maintenance expense (`5100` by
  default) against bank/cash. `GET /finance/fixed-assets/export.csv` exports the
  asset register with cost, accumulated depreciation, net book value and center.
- Withholding tax: `withholding_tax_codes` are admin-defined rates (no rate is
  invented), `supplier_tax_profiles` stores the tax number, default code and
  exemption flag, `wht_certificates` follows draft → posted → cancelled, and
  `wht_remittances` groups posted certificates per period into draft → paid.
  Posting a certificate debits payables `2000` and credits `2250`; remittance
  debits `2250` against bank/cash. Certificates linked to an invoice are capped
  at the invoice's remaining balance after earlier certificates, and a remitted
  certificate cannot be cancelled.
- UI: payroll gains settings, employee advances and printable payslips; fixed
  assets gains transfers, maintenance and CSV export; new «الضريبة المستقطعة»
  finance tab covers codes, certificates, the per-supplier report/CSV and
  remittances.

Verification: live `apps/api/tests/advanced-finance.test.mjs` exercises the loan
journal, automatic social/loan/employer/EOS payroll math and exact approval
lines, the payslip and YTD totals, payment, asset transfer/maintenance and CSV,
and the full WHT lifecycle including a posted-certificate reversal, invoice
over-withholding guard, report totals, remittance payment and post-remittance
guards. It resets payroll settings and removes everything it creates.

## Phase F13 — branches, profit centers, approvals and dividends (migration `050_branches_profit_centers_approvals_dividends.sql`)

- New accounts: `2260` dividends payable (liability) and `3200` dividends
  declared (equity).
- `branches` is an analytical dimension on journal entries and lines;
  `profit_centers` is an analytical dimension on journal lines. Both are
  admin-maintained with active flags and seeded with `BR-MAIN` and `PC-GEN`.
  Manual journals accept `branchId` at entry level and `branchId` /
  `profitCenterId` per line; automated posting validates active dimensions
  (`BRANCH_UNKNOWN`, `PROFIT_CENTER_UNKNOWN`) and reversals copy them.
- `approval_requests` drives the draft journal workflow: a draft can have one
  pending request (partial unique index), approval posts the journal after
  checking the period is open and every account is postable, and rejection or
  cancellation leaves the journal as a draft.
- `partners` stores admin-defined ownership percentages (never inferred);
  `dividend_declarations` follows draft → posted → paid → cancelled with a
  sequenced `DIV-YYYY-NNNNN` number. Posting debits `3200` and credits `2260`;
  payment debits `2260` and credits the chosen bank `1010` or cash `1000`.
  Cancelling a posted or paid declaration reverses its payment and declaration
  journals and records the reversal entry.
- Reports: branch and profit-center contribution over a date range. Revenue is
  credit − debit on revenue accounts, expenses are debit − credit on expense
  accounts, and cancelled dividends are excluded from the per-partner
  declared/paid/outstanding report.
- UI: new «الفروع ومراكز الربح» tab (branch/profit-center setup plus both
  contribution reports) and «الموافقات والأرباح» tab (approval queue, partners,
  dividend entry/posting/payment/cancellation and per-partner report). The
  manual journal form now exposes the branch and per-line profit center.

Verification: live `apps/api/tests/branches-dividends.test.mjs` creates a branch
and profit center, posts a draft through the approval workflow, checks the
rejected-draft path, asserts both contribution reports, and runs the full
dividend lifecycle including duplicate-partner guards and two cancellation
reversals, then purges its journals, year and periods. Root
`tests/org-structure-stage94.test.mjs` asserts the migration, posting adapter,
routes, registrations and UI wiring.

## Phase F14 — final financial completion (migration `051_inventory_write_off.sql`)

- Trial balance now bounds period movement by both `from` and `to`
  (`entry_date >= from AND entry_date < to + 1 day`), so a February-only
  report can no longer include May journals. The equity statement inherits the
  same fix because it builds on the trial balance.
- New expense account `5500` «خسائر إتلاف المخزون». A batch write-off now posts
  debit `5500` / credit `1200` at the batch's recorded `unit_cost`, inside the
  same transaction as the stock adjustment. The journal is linked with
  `source_type='batch_write_off'` and `source_id=batch id`, so a batch can never
  post a second write-off. If the batch has no recorded cost (or zero), the
  stock is still written off but no amount is invented and no journal is
  posted. The endpoint returns `unitCost`, `writeOffValue` and `journalEntryId`.
- `GET /finance/reports/cash-flow` is a classified statement: operating,
  investing and financing, with opening cash, closing cash, net change,
  per-section inflow/outflow/net, line items, a balance check and `format=csv`.
  Cash accounts are `1000`, `1010` and `1050`; closing vouchers are excluded;
  investing sources (`fixed_asset`, `asset_disposal`) and financing sources
  (`dividend_declaration`, `dividend_payment`) take precedence over account
  mapping, then revenue/expense and the known working-capital, fixed-asset and
  equity account ranges classify the rest.
- `GET /finance/reports/cost-centers` adds the missing analytical report beside
  the branch and profit-center reports, grouping revenue and expense from
  `journal_lines.cost_center_id`.
- UI: «التدفقات النقدية» is a new tab in the closing-reports workspace with
  opening/closing cash, the three classified sections and their line items; the
  «الفروع ومراكز الربح» workspace now also renders «مساهمة مراكز التكلفة».

Verification: live `apps/api/tests/financial-completion.test.mjs` proves a May
journal cannot leak into a February trial balance, asserts exact operating
(+380), investing (-200) and financing (+300) cash-flow classes while a closing
voucher is excluded, checks the cost-center report and CSV, and writes off a
quarantined batch at `12.5 × 4` asserting the exact `5500`/`1200` lines, the
returned journal and zero remaining stock. Root
`tests/financial-completion-stage95.test.mjs` asserts the migration, posting,
routes, registrations and UI wiring.

## Verification status

- Root static suite (`node --test tests/*.test.mjs`): 422 tests, 410 passed,
  12 skipped (live-only), 0 failed.
- `apps/api` suite: 56 tests, 56 passed, 0 failed (serial execution, including
  the new `financial-completion` test) on **both** the long-lived local
  database and a freshly created `mednova_fresh` database migrated from
  `001`–`051`.
- The API package now runs `scripts/seed-test-fixtures.mjs` as its `pretest`
  step. On a blank migrated schema it provisions the canonical baseline in
  order (catalog → phase-1 directories → product profiles), then the fixtures
  (admin/buyer accounts, supplier and pharmacy organizations, warehouse,
  compliant stock/free products, visible search facets). It is idempotent and
  leaves an already-seeded database untouched, so the suite no longer depends
  on rows left behind by earlier runs. Set `MEDNOVA_SKIP_FIXTURES=1` to opt
  out.
- The legacy API tests still share one database and run serially
  (`--test-concurrency=1`); repeated runs can leave payroll, tax and payment
  journals that shift absolute cash/bank assertions on a long-lived database.
  The reproducible path is a fresh database plus the fixture step above.
- `financial-completion.test.mjs` passed three consecutive live runs
  (trial-balance bounds, cash-flow classes, cost centers, write-off journal).
- Migrations `045`–`051` applied locally.
- Web and API builds succeed; `045`–`051` are registered in
  `apps/api/src/db/migrate.ts` in append-only order.
- Browser-verified the «الفروع ومراكز الربح» and «الموافقات والأرباح» tabs
  with zero console errors (before F14).
