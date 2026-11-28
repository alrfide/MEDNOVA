# MEDNOVA Milestone 06 — Purchases & receiving (local demo)

## Implemented
- Purchase/receiving workspace exposed to Admin under **المشتريات** and Warehouse under **استلام البضائع**.
- Captures supplier name, supplier invoice number, destination warehouse, product/SKU, quantity, unit cost, batch identifier, and expiry date.
- Validates required supplier/invoice fields, positive quantity, non-negative unit cost, and expiry date not earlier than today.
- Rejects duplicate supplier + invoice pairs in the locally saved purchase history.
- On receiving, adds the received quantity to the selected warehouse's local stock and records a receipt movement.
- Persists demo purchase history, stock, and movements in browser Local Storage.
- Shows purchase count, sum of recorded purchase totals, last receipt, and receipt ledger.

## Limits
- This is a local browser demonstration, not a server-authoritative ERP transaction.
- Data can be edited or cleared in browser storage and is not synchronized across devices/users.
- One product line per receipt record; multi-line purchase invoice, supplier master, supplier balances, purchase payment, tax, return, and batch-level stock ledger are not implemented yet.
- Receipt stock updates are not atomic across a server/database and must not be used for real stock accounting.
- No build or runtime tests were executed because dependencies are not installed in this workspace.
