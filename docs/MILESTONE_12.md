# MEDNOVA Milestone 12 — Commercial Pricing Rules

## Implemented
- Price tiers: عام، جملة، مميز، مستشفى.
- Rules can target a SKU, tier, minimum quantity, unit price, discount percentage, and optional customer ID.
- Rule validation rejects missing names/SKUs, invalid tiers, non-positive minimum quantities, negative prices, discounts outside 0–100, and duplicate SKU+tier+minimum-quantity rules.
- Price resolver selects the eligible rule with the greatest quantity threshold; when thresholds tie, a customer-specific rule takes precedence over a general rule.
- The calculator rounds unit and line totals to two decimal places.
- Admin workspace UI supports creating rules, enabling/disabling, deleting, and calculating sample prices.
- Rules are stored in browser Local Storage and are not authoritative commercial prices.

## Limitations
- Rules are local demo data, not shared by accounts or devices.
- Pricing is not connected to buyer cart, order totals, invoice totals, backend authorization, or a database.
- Product choices in this screen currently use the demo product list.
- No build of the full React app was verified because dependencies are not installed in this workspace.
