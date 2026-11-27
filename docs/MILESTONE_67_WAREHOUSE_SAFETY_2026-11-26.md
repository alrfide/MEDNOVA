# MEDNOVA — Stage 67: Warehouse Safety (2026-11-26)

Approved by the user («ابدأ Stage 67 — سلامة المخازن») and executed in the established pattern: server + UI + live verification.

## What was built
- **Migration 010** — `batches.status` (`active | quarantined | recalled`) with reason, timestamp and actor. Non-active batches are now excluded everywhere it matters: FEFO allocation, sales-order reservation, and buyer-store availability.
- **Recall** — `POST /api/db/batches/:id/recall` (admin) returns the full impact: units shipped, units remaining per warehouse, and every affected buyer organization with order number, quantity and date (`GET /api/db/batches/:id/impact` gives the same view any time).
- **Quarantine & release** — `POST /batches/:id/quarantine` (admin/warehouse) and `/release` (admin, quarantined only). **Write-off** — `POST /batches/:id/write-off` (admin, quarantined/recalled only) zeroes balances with documented `adjustment` stock movements. Every transition is audited with its reason.
- **Tiered expiry alerts** — `GET /api/db/expiry-alerts` buckets stocked batches into expired / ≤30 / 31–60 / 61–90 days.
- **UI** — new **سلامة المخزون** workspace (admin + warehouse): expiry bucket cards, batch table with status and reason, quarantine/recall/release/write-off actions, and a recall impact panel listing affected buyers.

## Verification
- New live suite `tests/http-integration-stage67.test.mjs`: sells FEFO from the near-expiry batch, recalls it (impact: 4 shipped to the named buyer, 6 remaining), proves the recalled batch is skipped by reservation, quarantine blocks and release restores availability, and write-off removes exactly the 6 remaining units.
- Fresh database: migrations 001–010 from scratch; Stage 67 + Stage 62 + Stage 58 live suites pass. Full automated suite: **303 tests, 0 failures**. Production build green.

## Deferred (next batch candidates)
- Reorder thresholds + automatic purchase suggestions.
- Camera barcode scanning in receiving/dispensing/stocktaking.
