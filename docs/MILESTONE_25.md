# Milestone 25 — Supplier Management & Performance Domain

Implemented a supplier domain module (`apps/web/src/domain/suppliers.mjs`) with:
- supplier profile validation, tag normalization, statuses, and reason-required blocking with status history;
- quote validation and quote comparison by product, quantity/MOQ, currency, validity date, price, and lead-time tie-break;
- supplier performance metrics for delivery punctuality, return units/rate, and rating averages;
- active-supplier ranking using a 100-point weighted score when all metrics are available (40 punctuality, 40 evaluation, 20 returns); partial inputs contribute only available component points, so scores may be below 100 when evidence is missing;
- purchase history summary with ordered value, payments, invoice outstanding, product set, and last order date.

## Limits
This is a tested pure domain module. It is not yet integrated into UI, API, database, supplier master-data persistence, or real procurement documents. Scores depend on quality and completeness of supplied data; the ranking is a decision aid, not an automatic purchasing recommendation.
