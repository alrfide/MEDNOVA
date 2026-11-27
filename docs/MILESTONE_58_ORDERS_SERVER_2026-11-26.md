# MEDNOVA — Milestone 58: Purchase and sales order cycle on the server

## API additions
- `GET /api/db/organizations` (optional `?type=`) and `POST /api/db/organizations` (admin, audited) — suppliers and buyers for order flows.
- `POST /api/db/warehouses` (admin).
- `GET /api/db/purchase-orders` and `GET /api/db/sales-orders`: lists with supplier/buyer and warehouse names plus line totals.
- `GET /api/db/purchase-orders/:id` and `GET /api/db/sales-orders/:id`: order with its lines (needed by the receive flow).

## Web
- Purchasing workspace is server-first when connected: create purchase orders from real suppliers/warehouses/products, approve them, and receive them into real stock (receive payload matches the transactional schema: orderLineId, productId, batchNo, quantity). Local demo remains as offline fallback.
- Sales workspace is server-first when connected: create sales orders for real buyers, confirm, and fulfill (FEFO issue) against real stock. Local demo remains as offline fallback.

## Verification
- Production build passes.
- Live test `tests/http-integration-stage58.test.mjs` passed end to end on PostgreSQL: create supplier, buyer, warehouse, product -> PO draft -> approve -> receive -> stock balance 10 -> sales order -> confirm -> fulfill -> stock balance 6 -> both lists report final statuses (received / shipped).
- Full suite: see release notes; 0 failures (live tests skip without `MEDNOVA_LIVE_API`).
- Note: the Stage 56 live suite resets the password of the throwaway user it creates, not the admin's; the seeded admin password stays as seeded.
