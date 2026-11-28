# MEDNOVA — Milestone 35: Accounting Integration & Financial Consistency

## Delivered
- PostgreSQL chart of accounts seeded with the core accounts already used by the accounting domain.
- `journal_entries` and `journal_lines` tables with balanced header totals, one-sided journal lines, foreign-key account validation, and a unique `(source_type, source_id)` key to prevent duplicate source posting.
- Pure journal builders for purchase receipts (inventory/payables), sales fulfillment cost (COGS/inventory), customer collections (cash or bank/receivables), supplier invoices (inventory/payables), and supplier payments (payables/cash or bank).
- `postJournalTransaction` validates that all referenced accounts exist and writes the journal header and all lines inside one PostgreSQL transaction. Duplicate source requests return the prior entry identifier rather than creating another entry.
- Migration runner now applies 001 then 002 independently and records each successful version.

## Accounting treatment and boundaries
- Inter-warehouse transfers do not create GL profit or loss; inventory remains owned by the same entity. Paired stock movements are the operational record.
- Customer returns are not automatically journalized here: correct treatment depends on whether the customer receives a credit note/refund, whether goods are sellable, and the original invoice's revenue and cost allocation. These must be supplied before posting.
- Purchase receipt posting and supplier invoice posting are distinct business events. Operators must choose one recognized liability/inventory policy; posting both for the same economic purchase would double-count. The current builder set is a toolkit, not automatic workflow wiring.
- Sales fulfillment builder posts cost only. Revenue/receivable is recognized by the sales invoice journal flow in the existing accounting domain, not again on shipment.

## Verification
- `npm test`: 185 passed, 0 failed.
- Tests cover balanced journal validation, purchase receipt valuation, sales cost posting, cash/bank account selection, duplicate-source schema protection, account foreign keys, and ordered migrations.
- PostgreSQL was not available in this execution environment, so migration execution and real concurrent posting were not integration-tested. The writer is transaction-backed by code, but production readiness requires running migrations against PostgreSQL and testing concurrent duplicate submissions.
