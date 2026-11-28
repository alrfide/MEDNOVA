# MEDNOVA Milestone 14 — Notifications & Alerts

## Delivered in this milestone
- Notification domain module: `apps/web/src/domain/notifications.mjs`.
- Supported event types include low stock, near/expired batch, new order, order approval/ready, unpaid invoice, overdue collection, received purchase, and warehouse transfer.
- Notification validation and optional deduplication by event type/key.
- Read-state helpers, bulk mark-read, and summary counters.
- Alert generation for low stock and expiry dates with critical/high/medium priorities.
- Notifications workspace available to all five demo roles; top notification bell opens it.
- Local browser persistence for demo notifications.

## Limitations
- Notifications are demo/local only, not emitted from real server workflows.
- No background scheduler, push notifications, email/SMS, realtime socket, or shared cross-device state.
- The workspace includes seeded demo notices; the inventory/expiry alert button uses sample records to demonstrate alert generation.
- Full web build was not verified because Vite dependencies are not installed in the current environment.
