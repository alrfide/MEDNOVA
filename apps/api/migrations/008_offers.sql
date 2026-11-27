-- Stage 60: commercial offers stored on the server.
-- Types mirror the web domain engine: percentage discount, fixed per-unit
-- discount, and buy-X-get-Y. An offer may target one product and/or one
-- organization; NULL means it applies to all.
CREATE TABLE IF NOT EXISTS offers(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  type text NOT NULL CHECK(type IN ('percentage','fixed_per_unit','buy_x_get_y')),
  value numeric(14,2) NOT NULL CHECK(value>=0),
  free_quantity numeric(14,3) NOT NULL DEFAULT 0 CHECK(free_quantity>=0),
  min_quantity numeric(14,3) NOT NULL DEFAULT 1 CHECK(min_quantity>0),
  product_id uuid REFERENCES products(id),
  organization_id uuid REFERENCES organizations(id),
  starts_on date NOT NULL DEFAULT CURRENT_DATE,
  ends_on date,
  active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES app_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK(ends_on IS NULL OR ends_on>=starts_on)
);
CREATE INDEX IF NOT EXISTS offers_active_idx ON offers(active,starts_on,ends_on);
