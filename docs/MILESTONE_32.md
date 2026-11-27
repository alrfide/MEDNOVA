# MEDNOVA Milestone 32 — API Architecture & Business Services

## Goal
Separate application/business rules from HTTP handling and database persistence, using injectable repository adapters.

## Added
- `apps/api/src/services/businessServices.mjs`: Product, Warehouse, Supplier, Order, Invoice, and Inventory service classes.
- `apps/api/src/services/index.mjs`: service exports.
- `apps/api/src/controllers/serviceControllers.mjs`: thin HTTP adapters for product and warehouse services.
- `tests/businessServices.test.mjs`: isolated service tests using fake repositories/workflows.

## Layering
HTTP Controllers -> Business Services -> injected Repository/Workflow -> PostgreSQL.\nThe services do not directly import Express or SQL drivers. Repository adapters are injected, which supports unit tests and future DB-backed integration tests.

## Validation
Product paging/search normalization, product input validation, supplier name/id validation, order line validation, invoice total calculation, and stock/transfer input validation are covered.

## Scope / limitations
This milestone introduces and tests service abstractions; it does not yet migrate every API endpoint to these services, nor does it provide database repositories for every service. Supplier/order/invoice/inventory services remain optional until their repository/workflow adapters are implemented. No production readiness or live PostgreSQL verification is claimed.
