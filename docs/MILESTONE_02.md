# MEDNOVA — Milestone 02: workflow UI and database design


## Added
- Preliminary workspace view for navigation sections with search, filter/export demo actions, sample table and summary tiles.
- PostgreSQL relational schema draft for organizations, users, warehouses, categories, products, customer-specific pricing, batch/expiry, stock balances/movements, purchasing, sales, invoices, payments, transfers, audit log and notifications.
- README refreshed with run/build instructions and explicit prototype limitations.

## Verification
- Source files were inspected and patched locally.
- No package installation/build/test is claimed: dependencies were unavailable in the prior environment run.
- No real database connection, secure server-side role enforcement, or APK packaging exists at this milestone.

## Next implementation priorities
1. Establish dependency install and reproducible build.
2. Replace demo role switcher with authentication and server-side permission checks.
3. Implement CRUD and validation against persistent DB.
4. Implement order-to-stock reservation/fulfillment, batch/expiry, transfer state machine, invoices/payment review.
5. Add integration tests for workflow and role isolation.
6. Package Android only after buildable web/API and mobile wrapper configuration are verified.
