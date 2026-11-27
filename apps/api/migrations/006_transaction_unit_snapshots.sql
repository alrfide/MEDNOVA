-- MEDNOVA migration 006: preserve the unit selected on purchase/sale lines while
-- keeping quantity in the existing stock base unit for compatibility.
BEGIN;
ALTER TABLE purchase_order_lines
  ADD COLUMN IF NOT EXISTS product_unit_id uuid REFERENCES product_units(id),
  ADD COLUMN IF NOT EXISTS entered_quantity numeric(14,3),
  ADD COLUMN IF NOT EXISTS conversion_factor numeric(14,4);
ALTER TABLE sales_order_lines
  ADD COLUMN IF NOT EXISTS product_unit_id uuid REFERENCES product_units(id),
  ADD COLUMN IF NOT EXISTS entered_quantity numeric(14,3),
  ADD COLUMN IF NOT EXISTS conversion_factor numeric(14,4);

-- Existing rows are base-unit transactions; snapshot their original quantities.
UPDATE purchase_order_lines SET entered_quantity=quantity, conversion_factor=1 WHERE entered_quantity IS NULL OR conversion_factor IS NULL;
UPDATE sales_order_lines SET entered_quantity=quantity, conversion_factor=1 WHERE entered_quantity IS NULL OR conversion_factor IS NULL;
ALTER TABLE purchase_order_lines
  ALTER COLUMN entered_quantity SET NOT NULL,
  ALTER COLUMN conversion_factor SET NOT NULL,
  ADD CONSTRAINT purchase_line_entered_qty_positive CHECK (entered_quantity > 0),
  ADD CONSTRAINT purchase_line_conversion_positive CHECK (conversion_factor > 0);
ALTER TABLE sales_order_lines
  ALTER COLUMN entered_quantity SET NOT NULL,
  ALTER COLUMN conversion_factor SET NOT NULL,
  ADD CONSTRAINT sales_line_entered_qty_positive CHECK (entered_quantity > 0),
  ADD CONSTRAINT sales_line_conversion_positive CHECK (conversion_factor > 0);

CREATE INDEX IF NOT EXISTS idx_purchase_line_unit ON purchase_order_lines(product_unit_id);
CREATE INDEX IF NOT EXISTS idx_sales_line_unit ON sales_order_lines(product_unit_id);
COMMIT;
