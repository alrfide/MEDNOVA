# MEDNOVA Milestone 05 — Local Inventory Operations Prototype

## Delivered in this milestone
- Dedicated warehouse inventory workspace in the warehouse role.
- Three demonstration warehouses and sample products.
- Receipt, issue, and transfer movements.
- Validation: quantities must be positive, issue cannot exceed source balance, transfer destination must differ from source.
- Local browser persistence for inventory balances and movement history (`localStorage`).
- Stock balance table and movement history table.
- Reset-to-demo-state action.


## Important limitations
This is a local prototype only. It is not a production inventory ledger: data is stored in the current browser/device, can be edited by a user, and is not shared between accounts/devices. No real batch/expiry tracking is yet connected to these movements. No backend authorization, database transaction, audit guarantee, or multi-user concurrency is implemented. No build or automated test was run because dependencies are not installed in the environment.
