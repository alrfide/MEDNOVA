# MEDNOVA — Milestone 18: Double-Entry Accounting Core

## Implemented
- Default chart of accounts covering cash, bank, receivables, inventory, payables, equity, sales revenue, COGS, and operating expenses.
- Journal validation: required ID/date/description, at least two lines, known account codes, non-negative amounts, one-sided lines, and debit/credit equality to the cent.
- Posting helper marks validated entries as posted and rejects duplicate IDs.
- Ledger helper computes dated posted account lines and normal-side balance; drafts are excluded.
- Trial balance derives debit/credit balances and checks equality.
- Reversal helper produces a draft reversal with debit/credit sides swapped; it does not directly edit the original posted entry.

## Tests
Node test suite: 67 passed, 0 failed. Milestone 18 adds 9 tests.\n
## Limitations / not production accounting
This is a domain module only; no UI workflow or database persistence was wired in this milestone. Posting immutability is enforced by the helper's returned status convention, not by server/database authorization. No accounting period lock, tax/VAT rules, multi-currency, exchange-rate management, approval controls, or full inventory-to-ledger automation is included. Decimal money is represented with JavaScript numbers and rounded to cents for equality validation; production should use integer minor units or a decimal library and database transactions.
