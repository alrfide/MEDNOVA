# MEDNOVA — Milestone 60: Organizations, pricing and offers on the server

## Database
- Migration `008_offers`: new `offers` table (percentage / fixed_per_unit / buy_x_get_y, optional product and organization targeting, validity window, active flag), registered in the migration runner and verified live.

## API additions
- `PATCH /api/db/organizations/:id` (admin): whitelisted updates (name, phone, email, address, credit_limit, active) with audit event.
- `GET /api/db/prices` (optional `?productId=`) and `POST /api/db/prices` (admin/sales): price rules in `product_prices`, audited; the newest valid price is what the catalog list returns.
- `GET /api/db/offers`, `POST /api/db/offers` (admin/sales; percentage capped at 100), `PATCH /api/db/offers/:id` to activate/deactivate; creation audited.

## Web
- Customers/Organizations workspace is server-first: real organization list with counts, creation, and activate/deactivate against PostgreSQL (self-view for buyer accounts unchanged).
- Pricing workspace is server-first: price-rule creation per product/tier and the live price table.
- Offers workspace is server-first: create offers of all three types, optional product targeting, activate/deactivate.
- All three keep their local demo engines as offline fallback.

## Verification
- Production build passes.
- Live test `tests/http-integration-stage60.test.mjs` passed: organization create -> PATCH phone/credit limit -> deactivate; product -> price rule 20 -> catalog list reports price 20; offer create -> percentage 150 rejected 400 -> offer deactivate.
- Migration runner reached `008_offers` on the live database.
- Full suite: 0 failures (live tests skip without `MEDNOVA_LIVE_API`).
