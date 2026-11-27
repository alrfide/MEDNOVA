# MEDNOVA Milestone 49 — Purchase and Sales Order API

Date: 2026-11-26

## Delivered

- Added authenticated `POST /api/db/purchase-orders` for `admin` and `buyer` roles.
- Added authenticated `POST /api/db/sales-orders` for `admin` and `sales` roles.
- Both endpoints validate the supplier/buyer organization and active warehouse before creating an order.
- Header creation, order-line insertion, unit conversion snapshots, and audit event insertion execute in one PostgreSQL transaction. Any failure rolls back the entire order.
- Commercial unit selection is resolved against `product_units` by the API service. The client cannot submit an authoritative conversion factor or stock-base quantity.
- `quantity` remains the stock-base quantity for compatibility with inventory workflows. `entered_quantity` and `conversion_factor` preserve the entered commercial unit snapshot.
- `unit_cost` and `unit_price` are interpreted as prices per entered commercial unit. No automatic price conversion is performed; totals/pricing policy must use this explicit convention.
- Added unit tests for purchase conversion, sales conversion, disallowed units, and ignoring client-supplied conversion factors.

## API request contracts

Purchase:

```json
{
  "supplierId": "<uuid>",
  "warehouseId": "<uuid>",
  "currency": "YER",
  "lines": [
    { "productId": "<uuid>", "productUnitId": "<uuid>", "enteredQuantity": 3, "unitCost": 25 }
  ]
}
```

Sales:

```json
{
  "buyerId": "<uuid>",
  "warehouseId": "<uuid>",
  "lines": [
    { "productId": "<uuid>", "productUnitId": "<uuid>", "enteredQuantity": 2, "unitPrice": 40 }
  ]
}
```

## Verification

- `node --test tests/*.test.mjs`: 258 passed, 0 failed.
- PostgreSQL integration tests were not run because no live database connection is configured in this workspace.
- TypeScript/Vite production build was not run because workspace dependencies are not installed (`node_modules` is absent).
- No inventory movements, stock deductions, receipt posting, invoice posting, or financial journal entries are triggered by these draft/submitted order creation endpoints. Those belong to separately controlled approval/fulfillment workflows.
