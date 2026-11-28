BEGIN;

-- Every return, write-off and stock adjustment must be attributable to a
-- reason, an employee and a timestamp. Historical rows are backfilled from
-- their existing metadata so the columns can be made mandatory going forward.
ALTER TABLE returns ADD COLUMN IF NOT EXISTS reason text;
ALTER TABLE returns ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES app_users(id);
ALTER TABLE returns ADD COLUMN IF NOT EXISTS notes text;
ALTER TABLE return_lines ADD COLUMN IF NOT EXISTS reason text;

ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS reason text;
ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS reference_no text;

ALTER TABLE inventory_transactions ADD COLUMN IF NOT EXISTS reason text;

UPDATE returns SET reason='غير محدد (سجل تاريخي)' WHERE reason IS NULL;
UPDATE stock_movements SET reason='غير محدد (سجل تاريخي)' WHERE reason IS NULL;
UPDATE inventory_transactions SET reason='غير محدد (سجل تاريخي)' WHERE reason IS NULL;

CREATE INDEX IF NOT EXISTS idx_returns_created_by ON returns(created_by);
CREATE INDEX IF NOT EXISTS idx_stock_movements_actor ON stock_movements(actor_id);

COMMIT;
