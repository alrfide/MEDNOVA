-- Stage 62/63: line discounts + price provenance, FEFO stock reservations, return context.
ALTER TABLE sales_order_lines ADD COLUMN IF NOT EXISTS discount numeric(14,2) NOT NULL DEFAULT 0;
ALTER TABLE sales_order_lines ADD COLUMN IF NOT EXISTS price_note text;

CREATE TABLE IF NOT EXISTS sales_order_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES sales_orders(id) ON DELETE CASCADE,
  order_line_id uuid NOT NULL REFERENCES sales_order_lines(id) ON DELETE CASCADE,
  warehouse_id uuid NOT NULL REFERENCES warehouses(id),
  batch_id uuid NOT NULL REFERENCES batches(id),
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_line_id, batch_id)
);
CREATE INDEX IF NOT EXISTS idx_sales_reservations_order ON sales_order_reservations(order_id);

ALTER TABLE returns ADD COLUMN IF NOT EXISTS warehouse_id uuid REFERENCES warehouses(id);
ALTER TABLE returns ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES app_users(id);
