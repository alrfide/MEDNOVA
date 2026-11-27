# MEDNOVA Milestone 21 — Warehouse Operations Engine

Added a test-covered warehouse operations domain module (`warehouseOperations.mjs`). It supports:
- warehouse/batch balances with on-hand, reserved, and available quantities;
- receipt of new lots and merge of compatible lot receipts, with conflict detection;
- FEFO-ordered reservation by warehouse and product;
- reservation release and fulfillment, including preflight checks before fulfillment mutation;
- batch-preserving warehouse transfers that cannot move reserved stock;
- inventory count adjustments that cannot reduce on-hand below reserved quantities;
- movement records and warehouse health summary.


## Scope and limitations
This is a domain logic module, not yet connected to the UI, persistent database, API authorization, or accounting journal. It is not a production inventory system. Production needs transactional database locks/atomicity, unique IDs, server-side authorization, validation of expiry/status, movement reversals, transfer lifecycle (dispatch/receipt), quality quarantine, and integration with order/FEFO/pharma batch records.
