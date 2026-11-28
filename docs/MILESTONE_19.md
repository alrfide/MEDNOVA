# MEDNOVA — Milestone 19: Operational transaction journalization


## Delivered
- Added `transactionAccounting.mjs` to convert business source transactions into validated, posted double-entry journal entries using the Milestone 18 accounting engine.
- Sales invoices: debit receivables, credit sales revenue; if cost is supplied, debit COGS and credit inventory. Negative gross margin is permitted because it can be a legitimate business outcome.
- Customer collections: debit cash or bank and credit receivables.
- Purchase invoices: debit inventory and credit supplier payables.
- Supplier payments: debit supplier payables and credit cash or bank.
- Expenses: debit selected expense account (default operating expense) and credit cash or bank.
- Batch processing continues through transactions, returns per-item results, and accumulates successful entries; unsupported types are rejected.
- Each entry carries source type and source ID metadata and is checked by the existing journal validation/posting function.

## Validation
- Required source ID, valid date, non-empty description where applicable, and positive finite amount.
- Cost on sales invoices cannot be negative. Cost greater than sales is allowed and represents gross loss.
- Existing journal validation ensures account validity, balanced debit/credit, and duplicate journal ID protection.

## Scope and limitations
This milestone is a tested domain integration layer, not yet wired into screens, API routes, or persistent database transactions. It does not independently enforce source-document payment balances, inventory quantities, idempotency at the database level, tax, currency conversion, permissions, or accounting-period locks. Production must atomically persist source document and journal entry on the server and use unique source keys to prevent duplicate postings.
