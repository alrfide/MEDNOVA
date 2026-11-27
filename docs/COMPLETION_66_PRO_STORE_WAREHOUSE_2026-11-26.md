# MEDNOVA — Stage 66: Professional Store & Warehouse Completion (2026-11-26)

Built overnight under the user's full delegation, closing the four expert-review gaps and adding the server buyer store. Every stage was verified live against PostgreSQL.

## Stage 62 — Pricing engine + stock reservation
- Sales orders no longer require a typed price: the server resolves it per line with priority **organization quantity price → quantity price → organization price → base price** (validity windows honored), then applies the **best active offer** (percentage / fixed per unit / buy-X-get-Y) as a stored line `discount` with a `price_note` audit trail (migration `009_pricing_reservations`).
- Invoice totals and order totals now subtract line discounts.
- **Confirming a sales order reserves stock FEFO** in `sales_order_reservations` (insufficient availability → `409 INSUFFICIENT_STOCK_FOR_RESERVATION`, order stays submitted). A new **cancel** endpoint releases reservations; **fulfill consumes the order's own reservations first**, then FEFO for any remainder.
- Sales UI: price field optional ("empty = automatic pricing + offers"), cancel action releases the hold.

## Stage 63 — Returns (server)
- `GET/POST /api/db/returns`, approve/reject (admin), receive via the transactional workflow: only `restock` lines return to stock; `quarantine` and `discard` never do. Returns are tied to an invoice, a batch and a receiving warehouse (migration 009 columns), fully audited.
- New **المرتجعات** workspace (admin/warehouse/sales) — server-only by design.

## Stage 64 — Warehouse transfers (server)
- `GET/POST /api/db/transfers`, approve/cancel, receive via the existing transactional workflow: stock moves **only at receive**, with paired transfer-out/transfer-in movements. Creation validates source availability (quantity − reserved).
- New **تحويلات المستودعات** workspace for admin (warehouse role already had the page).

## Stage 65 — Buyer store (server)
- Buyer users are linked to their organization (`POST /api/db/users/:id/organization`, `user_organizations`).
- `GET /api/db/store/catalog`: active products with the buyer's **own resolved price** and real availability (quantity − reserved).
- `POST /api/db/store/orders`: creates a real sales order (server pricing + offers) that enters the staff cycle — confirm reserves stock for store orders too. `GET /api/db/store/orders` lists the organization's orders with Arabic status labels in the UI.
- Buyer **الكتالوج** and **طلباتي** pages are now server-first; the local demo cart was retired.

## Stage 66 — Verification
- Fresh database `mednova_fresh`: migrations 001–009 applied from scratch by the API itself; admin seeded with `seed-admin.mjs`.
- **All 11 live HTTP suites pass** (Stages 56×3, 57, 58, 59, 60, 62, 63, 64, 65). Suites were run in two batches because the in-memory auth rate limiter (10 logins / 15 min / IP, by design) throttles a single full batch — restart resets it.
- Full automated suite: **302 tests, 0 failures** (11 live tests skip without `MEDNOVA_LIVE_API`). One Stage 59 source-assertion regex was updated to the discount-aware invoice total expression.
- Production build green (Vite web + tsc API + runtime copy).

## Operator notes
- Migration 009 must run as the database owner (the app role), as with all migrations — do not apply it manually as a superuser, or the app role loses ownership of the new table.
- To onboard a buyer: create the user (role buyer), link the organization, set organization/quantity prices as needed; the buyer then orders from **الكتالوج** at their own prices.
