# MEDNOVA — Milestone 03

## Buyer order flow: local demo persistence

Implemented in the web prototype:
- Buyer cart line quantities can be incremented/decremented.
- Cart displays line totals and a calculated grand total.
- “Create demo order” stores a snapshot of the cart as a demo order.
- Demo orders are saved in browser `localStorage` and appear in the buyer's “طلباتي” page after reload.
- Cart clears after demo order submission.

## Limitations
- This is browser-local demo behavior only, not shared across devices/users.
- It does not reserve/decrement inventory, create server-side orders, invoice, or confirm payments.
- Sample products/prices are placeholders and not sourced from the user's catalog.
- Role switch is a prototype selector, not authentication or authorization.
- Build and automated tests are not verified because dependency installation/build environment is unavailable in this milestone.
