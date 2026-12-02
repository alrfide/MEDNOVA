-- 051_inventory_write_off.sql
-- Phase F14: inventory write-off accounting.
-- Additive only: one new expense account. No existing column is dropped and no
-- business data is deleted.
--
-- A batch write-off removes stock at the batch's recorded unit cost. The
-- posting is debit 5500 (inventory write-off loss) / credit 1200 (inventory),
-- linked by source_type='batch_write_off' and source_id=batch id so the same
-- batch can never post a second write-off journal.

INSERT INTO chart_accounts(code,name,account_type,normal_balance,level,is_postable) VALUES
 ('5500','خسائر إتلاف المخزون','expense','debit',2,true)
ON CONFLICT(code) DO NOTHING;

UPDATE chart_accounts SET parent_code='5', level=2 WHERE code='5500' AND parent_code IS NULL;
