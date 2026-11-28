# Milestone 13 — Commercial Offers (demo)

## Delivered
- New offers domain module: `apps/web/src/domain/offers.mjs`.
- Admin-only navigation workspace `العروض التجارية` with local form, activation/deactivation, deletion, and calculator preview.
- Offer types: percentage discount, fixed discount per unit, and buy-quantity/get-quantity.
- Eligibility checks by SKU, minimum quantity, optional customer ID, optional price tier, and dates.
- Offers are non-stackable. Calculator chooses the eligible offer with the greatest calculated savings.
- Local persistence key: `mednova_demo_offers`.
- Tests: validation, duplicate rejection, threshold, fixed discount, free quantity, restrictions, dates, best offer selection, no stacking, and invalid inputs.

## Important limits
This remains a browser-local demonstration. Offers are not yet stored in a central database, enforced by the server, or automatically applied to order creation or invoices. Buy/get offers calculate free quantity as `floor(quantity/minQty) * getQty`; they assume the input quantity is the paid purchase quantity and are only a demo calculation. Commercial use needs backend authority, approval permissions, audit trail, and careful validation of order/invoice totals.
