BEGIN;

-- One definition of "sellable stock" shared by the public store, buyer catalog
-- and any future surface. It excludes expired batches, quarantined/recalled
-- batches, non-available quality buckets and reserved units.
CREATE OR REPLACE VIEW vw_sellable_stock AS
SELECT b.product_id,
       sb.warehouse_id,
       sb.batch_id,
       b.batch_no,
       b.expiry_date,
       GREATEST(sb.quantity - sb.reserved, 0) AS available,
       b.status AS batch_status,
       sb.quality_status
FROM stock_balances sb
JOIN batches b ON b.id = sb.batch_id
WHERE b.status = 'active'
  AND (b.expiry_date IS NULL OR b.expiry_date >= CURRENT_DATE)
  AND sb.quality_status = 'available'
  AND sb.quantity > sb.reserved;

CREATE OR REPLACE VIEW vw_sellable_stock_by_product AS
SELECT product_id,
       SUM(available) AS available,
       COUNT(*) AS batch_count,
       MIN(expiry_date) AS nearest_expiry
FROM vw_sellable_stock
GROUP BY product_id;

COMMIT;
