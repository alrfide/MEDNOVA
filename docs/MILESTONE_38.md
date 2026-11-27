# MEDNOVA — Milestone 38: Operational Notification Center

## Delivered
- Versioned PostgreSQL migration `003_notifications.sql` for persistent notifications and per-user read state.
- Server-side notification generation from persisted stock, batch expiry, sales order, invoice, payment-review and purchase-order data.
- Alert types: low stock, near/expired batch, new/delayed sales order, overdue sales invoice, payment awaiting review, and purchase order follow-up.
- Role-based audiences: warehouse alerts go to admin/warehouse; financial alerts to admin/accountant; sales order alerts to admin/sales/warehouse. Buyer is intentionally excluded from internal operational alerts.
- Stable unique deduplication keys prevent repeated scans from creating duplicate notifications.
- Authenticated endpoints to list, scan, mark one read, and mark all read.
- Input bounds for scan thresholds and time windows; SQL values are parameterized.

## API
- `GET /api/db/notifications?unread=true&limit=50`
- `POST /api/db/notifications/scan` body optional: `{ "threshold": 10, "daysToExpiry": 90, "overdueDays": 30 }`
- `POST /api/db/notifications/:id/read`
- `POST /api/db/notifications/read-all`

The scan endpoint is restricted to admin/accountant. Listing and read-state endpoints are restricted to admin/accountant/warehouse/sales and filter by the authenticated user's role. Notification read state is stored per authenticated subject.

## Data semantics and limitations
- Stock warning threshold defaults to 10 units because the current schema has no per-product/per-warehouse reorder point. It can be overridden per scan.
- Invoice aging uses `issued_at` because the current invoice schema has no contractual due date. It is an operational overdue heuristic, not a legally authoritative due-date calculation.
- Orders are treated as delayed after two calendar days in submitted/confirmed/picking states; this is a default operational rule.
- This milestone provides persistent server-side alerts and endpoints. The existing browser notification workspace remains a local demo surface until the real login/session flow is connected to it. No browser push delivery or background scheduler is claimed.
- PostgreSQL migration and live endpoints were not exercised against a running database in this environment.

## Verification
- Pure alert normalization and classification tests cover severity, expiry, order, invoice, payment and purchase events.
- Static API/migration tests verify role restrictions, schema and migration ordering.
- Run `npm test` from the repository root.
