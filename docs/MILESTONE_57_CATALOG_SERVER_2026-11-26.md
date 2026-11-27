# MEDNOVA — Milestone 57: Catalog, warehouses and stock on the server

First stage of the full-completion program delegated by the user on 2026-11-26 (goal: complete MEDNOVA end to end). Remaining stages: 58 orders cycle, 59 finance/reports/dashboards, 60 organizations/pricing/offers, 61 full live E2E + final release.

## API
- `productRepository.list` now returns each product's current price (latest valid `product_prices` row) and category name.
- `productRepository.create` stores an optional initial price; new whitelisted `productRepository.update`.
- New `PATCH /api/db/products/:id` (admin): update core fields or deactivate (`active:false`), with an audit event.
- New `GET /api/db/stock-balances` (admin/warehouse/sales/accountant): real balances joined through batches to products and warehouses (balances are keyed by batch in the schema).

## Web
- Product Catalog workspace is server-first: loads from `GET /api/db/products`, creates via POST (with units + price), edits via PATCH, and "delete" deactivates on the server. When the API is unreachable it falls back to the previous local demo mode and says so in the header/footer.

## Verification
- Production build passes (web + API).
- Live test `tests/http-integration-stage57.test.mjs`: create -> list shows price 12.5 -> PATCH rename -> stock-balances 200 -> deactivate -> product leaves the active list. Passed.
- Stage 56 live suite re-run: 3/3 passed. Full suite: 283 tests, 0 failures (4 live tests skip without `MEDNOVA_LIVE_API`).
