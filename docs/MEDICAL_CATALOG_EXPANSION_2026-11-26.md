# MEDNOVA — Medical Catalog Expansion

**Date:** 2026-11-26  
**Scope:** Add medicines, medical consumables, and medical devices to one product catalog while preparing wholesale/retail selling and variable technical attributes.

## Implemented in this workspace

1. Product family codes: `medicine`, `consumable`, `device`.
2. Expanded catalog categories for diagnostic devices, monitoring devices, therapy/respiratory devices, medical furniture, laboratory equipment, sterilization/protection, and laboratory consumables.
3. Catalog validation for separate wholesale and retail prices, warranty months, SKU/barcode uniqueness, and non-negative values.
4. Helpers to convert sold/purchased package quantities to a stock base unit and resolve wholesale/retail price tiers.
5. Search support for brand, model, size, and color.
6. Admin demo catalog form fields for family, wholesale/retail price, brand, model, origin, color, size, material, sterility, single-use, serial tracking, and warranty.
7. PostgreSQL migration 005 adding typed medical metadata, flexible technical/regulatory JSON, product units and conversion factors, quantity-break prices, device assets/serials, maintenance records, and optional cold-chain batch fields.
8. Six new automated tests.

## Data design decisions

- Keep one shared product identity and stock ledger; do not create separate inventory systems for each family.
- Keep a base stock unit for every product. Sale and purchase units convert to that base unit through a positive conversion factor.
- Do not force expiry dates on products that do not expire. Batch and cold-chain facts are optional and validated where present.
- Serial tracking and warranty apply to serialized device assets; maintenance history is linked to the individual asset.
- Technical specifications and regulatory details use JSONB for family-specific attributes while core searchable fields remain typed columns.
- Wholesale/retail price tiers are explicit; quantity breaks and customer-specific rules have a separate table.

## Important limitations / next engineering work

- The admin catalog screen still saves to browser localStorage in demo mode. It is not yet an authoritative shared catalog.
- Purchase and sales transaction forms/endpoints have not yet been changed to accept `product_unit_id` and convert quantities server-side. Do not use package-level quantities in real stock transactions until that is implemented and integration-tested.
- The existing `product_prices` table should remain the dated price source for organization/tier pricing; `product_quantity_prices` supplements it for quantity breaks.
- Migration 005 has not been applied to Supabase or any live PostgreSQL instance. Back up and inspect the target database before applying.
- Regulatory approvals/certifications must be captured as sourced evidence, not inferred from product descriptions.

## Verification

- `node --test tests/*.test.mjs`: **246 passed, 0 failed**.
- `npm run build`: **blocked** because workspace dependencies are not installed in this execution environment (`vite: not found`).
- PostgreSQL migration execution: **not run**; no connected PostgreSQL database in this workspace.
