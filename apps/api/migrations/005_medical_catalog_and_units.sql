-- MEDNOVA migration 005: medical product families, specifications, unit conversions and device lifecycle.
-- Apply after migrations 001-004. Safe for existing databases (additive migration).
BEGIN;

ALTER TABLE products
  ADD COLUMN IF NOT EXISTS product_type text NOT NULL DEFAULT 'medicine'
    CHECK (product_type IN ('medicine','consumable','device')),
  ADD COLUMN IF NOT EXISTS brand text,
  ADD COLUMN IF NOT EXISTS model text,
  ADD COLUMN IF NOT EXISTS origin_country text,
  ADD COLUMN IF NOT EXISTS color text,
  ADD COLUMN IF NOT EXISTS size_label text,
  ADD COLUMN IF NOT EXISTS material text,
  ADD COLUMN IF NOT EXISTS sterile boolean,
  ADD COLUMN IF NOT EXISTS single_use boolean,
  ADD COLUMN IF NOT EXISTS requires_serial_tracking boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS warranty_months integer CHECK (warranty_months IS NULL OR warranty_months >= 0),
  ADD COLUMN IF NOT EXISTS storage_instructions text,
  ADD COLUMN IF NOT EXISTS technical_specs jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS regulatory_details jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_products_type_category ON products(product_type, category_id) WHERE active = true;
CREATE INDEX IF NOT EXISTS idx_products_brand_model ON products(brand, model);
CREATE INDEX IF NOT EXISTS idx_products_specs_gin ON products USING gin(technical_specs);

-- Every product has one stock base unit and any number of purchasable/sellable units.
CREATE TABLE IF NOT EXISTS product_units (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  unit_code text NOT NULL,
  unit_label text NOT NULL,
  conversion_to_base numeric(14,4) NOT NULL CHECK (conversion_to_base > 0),
  is_base_unit boolean NOT NULL DEFAULT false,
  allow_purchase boolean NOT NULL DEFAULT true,
  allow_sale boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(product_id, unit_code),
  CHECK (NOT is_base_unit OR conversion_to_base = 1)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_product_one_base_unit ON product_units(product_id) WHERE is_base_unit;

-- Quantity-break prices are explicit and auditable; product_prices remains the dated customer/tier price source.
CREATE TABLE IF NOT EXISTS product_quantity_prices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  tier text NOT NULL CHECK (tier IN ('wholesale','retail','customer_specific')),
  min_quantity numeric(14,3) NOT NULL CHECK (min_quantity > 0),
  unit_price numeric(14,2) NOT NULL CHECK (unit_price >= 0),
  currency char(3) NOT NULL DEFAULT 'YER',
  organization_id uuid REFERENCES organizations(id),
  valid_from date NOT NULL DEFAULT CURRENT_DATE,
  valid_to date,
  CHECK (valid_to IS NULL OR valid_to >= valid_from),
  CHECK ((tier = 'customer_specific' AND organization_id IS NOT NULL) OR (tier <> 'customer_specific' AND organization_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_quantity_prices_lookup ON product_quantity_prices(product_id, tier, min_quantity, valid_from, valid_to);

-- Track each serialized device separately (serial, warranty and lifecycle state).
CREATE TABLE IF NOT EXISTS medical_device_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products(id),
  serial_number text NOT NULL UNIQUE,
  warehouse_id uuid REFERENCES warehouses(id),
  purchase_date date,
  warranty_start date,
  warranty_end date,
  status text NOT NULL DEFAULT 'in_stock' CHECK (status IN ('in_stock','sold','assigned','under_maintenance','out_of_service','returned')),
  customer_id uuid REFERENCES organizations(id),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (warranty_end IS NULL OR warranty_start IS NULL OR warranty_end >= warranty_start)
);
CREATE INDEX IF NOT EXISTS idx_device_assets_product_status ON medical_device_assets(product_id, status);

CREATE TABLE IF NOT EXISTS medical_device_maintenance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id uuid NOT NULL REFERENCES medical_device_assets(id) ON DELETE CASCADE,
  maintenance_type text NOT NULL CHECK (maintenance_type IN ('preventive','repair','inspection','calibration')),
  performed_at timestamptz NOT NULL DEFAULT now(),
  next_due_at date,
  provider text,
  cost numeric(14,2) NOT NULL DEFAULT 0 CHECK (cost >= 0),
  description text NOT NULL,
  result text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_device_maintenance_due ON medical_device_maintenance(next_due_at);

-- Record batch-level regulatory and cold-chain facts without forcing expiry on non-expiring goods.
ALTER TABLE batches
  ADD COLUMN IF NOT EXISTS manufacture_date date,
  ADD COLUMN IF NOT EXISTS storage_temperature_min numeric(6,2),
  ADD COLUMN IF NOT EXISTS storage_temperature_max numeric(6,2),
  ADD COLUMN IF NOT EXISTS regulatory_batch_ref text,
  ADD CONSTRAINT batches_temperature_range_check CHECK (
    storage_temperature_min IS NULL OR storage_temperature_max IS NULL OR storage_temperature_max >= storage_temperature_min
  );

COMMIT;
