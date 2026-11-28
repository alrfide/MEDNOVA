BEGIN;

-- ---------------------------------------------------------------------------
-- Independent directories: units, attributes, countries, brands, manufacturers
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS units (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  name_en text,
  unit_type text NOT NULL DEFAULT 'quantity' CHECK (unit_type IN ('quantity','weight','volume','length','area','package')),
  factor_to_base numeric(14,4) NOT NULL DEFAULT 1 CHECK (factor_to_base > 0),
  decimals integer NOT NULL DEFAULT 0 CHECK (decimals >= 0 AND decimals <= 6),
  can_sell boolean NOT NULL DEFAULT true,
  can_buy boolean NOT NULL DEFAULT true,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS countries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL UNIQUE,
  name_en text,
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS brands (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL UNIQUE,
  name_en text,
  country_id uuid REFERENCES countries(id),
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS manufacturers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL UNIQUE,
  name_en text,
  country_id uuid REFERENCES countries(id),
  city text,
  address text,
  website text,
  license_no text,
  phone text,
  email text,
  notes text,
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS attributes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL UNIQUE,
  name_en text,
  input_type text NOT NULL DEFAULT 'select' CHECK (input_type IN ('select','text','number','date','boolean','dimension')),
  is_dimension boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS attribute_values (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attribute_id uuid NOT NULL REFERENCES attributes(id) ON DELETE CASCADE,
  value text NOT NULL,
  label text NOT NULL,
  label_en text,
  length numeric(12,3),
  width numeric(12,3),
  height numeric(12,3),
  diameter numeric(12,3),
  dimension_unit text,
  metadata jsonb NOT NULL DEFAULT '{}',
  sort_order integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  UNIQUE(attribute_id, value)
);

CREATE TABLE IF NOT EXISTS custom_field_definitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL,
  code text NOT NULL,
  name text NOT NULL,
  data_type text NOT NULL DEFAULT 'text' CHECK (data_type IN ('text','number','date','boolean','select','json')),
  required boolean NOT NULL DEFAULT false,
  options jsonb NOT NULL DEFAULT '[]',
  active boolean NOT NULL DEFAULT true,
  UNIQUE(entity_type, code)
);

CREATE TABLE IF NOT EXISTS price_lists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL UNIQUE,
  currency char(3) NOT NULL DEFAULT 'YER',
  organization_id uuid REFERENCES organizations(id),
  valid_from date NOT NULL DEFAULT CURRENT_DATE,
  valid_to date,
  active boolean NOT NULL DEFAULT true,
  CHECK (valid_to IS NULL OR valid_to >= valid_from)
);

CREATE TABLE IF NOT EXISTS alert_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('low_stock','out_of_stock','expiry','quarantine','shipment','overdue_po','warranty','maintenance','below_min_price','price_change','missing_barcode','missing_origin','missing_batch')),
  threshold numeric(14,3),
  enabled boolean NOT NULL DEFAULT true,
  roles text[] NOT NULL DEFAULT '{}',
  metadata jsonb NOT NULL DEFAULT '{}'
);

-- ---------------------------------------------------------------------------
-- Category and product extensions
-- ---------------------------------------------------------------------------
ALTER TABLE categories ADD COLUMN IF NOT EXISTS code text UNIQUE;
ALTER TABLE categories ADD COLUMN IF NOT EXISTS description text;
ALTER TABLE categories ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;

ALTER TABLE products ADD COLUMN IF NOT EXISTS name_en text;
ALTER TABLE products ADD COLUMN IF NOT EXISTS short_name text;
ALTER TABLE products ADD COLUMN IF NOT EXISTS description text;
ALTER TABLE products ADD COLUMN IF NOT EXISTS images jsonb NOT NULL DEFAULT '[]';
ALTER TABLE products ADD COLUMN IF NOT EXISTS country_id uuid REFERENCES countries(id);
ALTER TABLE products ADD COLUMN IF NOT EXISTS brand_id uuid REFERENCES brands(id);
ALTER TABLE products ADD COLUMN IF NOT EXISTS manufacturer_id uuid REFERENCES manufacturers(id);
ALTER TABLE products ADD COLUMN IF NOT EXISTS manufacturer_part_no text;
ALTER TABLE products ADD COLUMN IF NOT EXISTS registration_no text;
ALTER TABLE products ADD COLUMN IF NOT EXISTS regulator text;
ALTER TABLE products ADD COLUMN IF NOT EXISTS item_type text NOT NULL DEFAULT 'stock' CHECK (item_type IN ('stock','service','asset','accessory','consumable','measure'));
ALTER TABLE products ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','discontinued','not_for_sale'));
ALTER TABLE products ADD COLUMN IF NOT EXISTS can_sell boolean NOT NULL DEFAULT true;
ALTER TABLE products ADD COLUMN IF NOT EXISTS can_buy boolean NOT NULL DEFAULT true;
ALTER TABLE products ADD COLUMN IF NOT EXISTS requires_batch boolean NOT NULL DEFAULT false;
ALTER TABLE products ADD COLUMN IF NOT EXISTS requires_expiry boolean NOT NULL DEFAULT false;
ALTER TABLE products ADD COLUMN IF NOT EXISTS requires_manufacture_date boolean NOT NULL DEFAULT false;
ALTER TABLE products ADD COLUMN IF NOT EXISTS requires_serial boolean NOT NULL DEFAULT false;
ALTER TABLE products ADD COLUMN IF NOT EXISTS requires_warranty boolean NOT NULL DEFAULT false;
ALTER TABLE products ADD COLUMN IF NOT EXISTS requires_storage_conditions boolean NOT NULL DEFAULT false;
ALTER TABLE products ADD COLUMN IF NOT EXISTS internal_notes text;
ALTER TABLE products ADD COLUMN IF NOT EXISTS min_stock numeric(14,3) NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN IF NOT EXISTS reorder_point numeric(14,3) NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN IF NOT EXISTS max_stock numeric(14,3);
ALTER TABLE products ADD COLUMN IF NOT EXISTS reorder_quantity numeric(14,3) NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN IF NOT EXISTS storage_temperature_min numeric(6,2);
ALTER TABLE products ADD COLUMN IF NOT EXISTS storage_temperature_max numeric(6,2);
ALTER TABLE products ADD COLUMN IF NOT EXISTS requires_cold boolean NOT NULL DEFAULT false;
ALTER TABLE products ADD COLUMN IF NOT EXISTS requires_freezer boolean NOT NULL DEFAULT false;
ALTER TABLE products ADD COLUMN IF NOT EXISTS light_sensitive boolean NOT NULL DEFAULT false;
ALTER TABLE products ADD COLUMN IF NOT EXISTS humidity_sensitive boolean NOT NULL DEFAULT false;
ALTER TABLE products ADD COLUMN IF NOT EXISTS fragile boolean NOT NULL DEFAULT false;
ALTER TABLE products ADD COLUMN IF NOT EXISTS flammable boolean NOT NULL DEFAULT false;
ALTER TABLE products ADD COLUMN IF NOT EXISTS min_sale_price numeric(14,2);
ALTER TABLE products ADD COLUMN IF NOT EXISTS tax_rate numeric(6,3) NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN IF NOT EXISTS custom_fields jsonb NOT NULL DEFAULT '{}';

CREATE INDEX IF NOT EXISTS idx_products_status ON products(status) WHERE active = true;
CREATE INDEX IF NOT EXISTS idx_products_brand ON products(brand_id);

ALTER TABLE product_units ADD COLUMN IF NOT EXISTS unit_id uuid REFERENCES units(id);
ALTER TABLE product_units ADD COLUMN IF NOT EXISTS decimals integer NOT NULL DEFAULT 0;
ALTER TABLE product_units ADD COLUMN IF NOT EXISTS barcode text;
ALTER TABLE product_units ADD COLUMN IF NOT EXISTS is_purchase_unit boolean NOT NULL DEFAULT false;
ALTER TABLE product_units ADD COLUMN IF NOT EXISTS is_sale_unit boolean NOT NULL DEFAULT false;

ALTER TABLE product_prices ADD COLUMN IF NOT EXISTS price_list_id uuid REFERENCES price_lists(id);
ALTER TABLE product_prices ADD COLUMN IF NOT EXISTS min_quantity numeric(14,3) NOT NULL DEFAULT 1;
ALTER TABLE product_prices ADD COLUMN IF NOT EXISTS tax_rate numeric(6,3) NOT NULL DEFAULT 0;
ALTER TABLE product_prices ADD COLUMN IF NOT EXISTS min_sale_price numeric(14,2);

-- ---------------------------------------------------------------------------
-- Variants and reusable attributes
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS product_variants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  sku text NOT NULL UNIQUE,
  name text,
  name_en text,
  short_name text,
  barcode text UNIQUE,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','discontinued','not_for_sale')),
  active boolean NOT NULL DEFAULT true,
  sale_price numeric(14,2),
  purchase_cost numeric(14,2),
  last_purchase_cost numeric(14,2),
  average_cost numeric(14,2),
  min_stock numeric(14,3) NOT NULL DEFAULT 0,
  reorder_point numeric(14,3) NOT NULL DEFAULT 0,
  max_stock numeric(14,3),
  image_url text,
  description text,
  custom_fields jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_variants_product ON product_variants(product_id);

CREATE TABLE IF NOT EXISTS variant_attribute_values (
  variant_id uuid NOT NULL REFERENCES product_variants(id) ON DELETE CASCADE,
  attribute_value_id uuid NOT NULL REFERENCES attribute_values(id) ON DELETE CASCADE,
  PRIMARY KEY (variant_id, attribute_value_id)
);

CREATE TABLE IF NOT EXISTS barcodes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL CHECK (entity_type IN ('product','variant','unit','batch')),
  entity_id uuid NOT NULL,
  barcode text NOT NULL UNIQUE,
  barcode_type text NOT NULL DEFAULT 'code128' CHECK (barcode_type IN ('ean13','ean8','upc','code128','qr','internal')),
  unit_code text,
  is_primary boolean NOT NULL DEFAULT false,
  metadata jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_barcodes_entity ON barcodes(entity_type, entity_id);

-- ---------------------------------------------------------------------------
-- Warehouse locations, batches per variant, serial numbers
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS warehouse_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  warehouse_id uuid NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  aisle text,
  rack text,
  shelf text,
  bin text,
  temperature_min numeric(6,2),
  temperature_max numeric(6,2),
  capacity numeric(14,3),
  active boolean NOT NULL DEFAULT true,
  UNIQUE(warehouse_id, code)
);

ALTER TABLE batches ADD COLUMN IF NOT EXISTS variant_id uuid REFERENCES product_variants(id);
ALTER TABLE batches ADD COLUMN IF NOT EXISTS location_id uuid REFERENCES warehouse_locations(id);
ALTER TABLE batches ADD COLUMN IF NOT EXISTS packaging_date date;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS sterilization_date date;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS sterilization_expiry date;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS purchase_invoice_no text;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS origin_country_id uuid REFERENCES countries(id);
ALTER TABLE batches ADD COLUMN IF NOT EXISTS notes text;
ALTER TABLE stock_balances ADD COLUMN IF NOT EXISTS location_id uuid REFERENCES warehouse_locations(id);
ALTER TABLE stock_balances ADD COLUMN IF NOT EXISTS quality_status text NOT NULL DEFAULT 'available' CHECK (quality_status IN ('available','quarantined','damaged','expired','inspection'));
ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS variant_id uuid REFERENCES product_variants(id);

CREATE TABLE IF NOT EXISTS serial_numbers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products(id),
  variant_id uuid REFERENCES product_variants(id),
  serial_number text NOT NULL UNIQUE,
  model text,
  status text NOT NULL DEFAULT 'in_stock' CHECK (status IN ('in_stock','sold','assigned','under_maintenance','out_of_service','returned','scrapped')),
  warehouse_id uuid REFERENCES warehouses(id),
  location_id uuid REFERENCES warehouse_locations(id),
  batch_id uuid REFERENCES batches(id),
  purchased_at date,
  sold_at date,
  customer_id uuid REFERENCES organizations(id),
  warranty_start date,
  warranty_end date,
  notes text,
  custom_fields jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_serials_product ON serial_numbers(product_id);
CREATE INDEX IF NOT EXISTS idx_serials_status ON serial_numbers(status);

-- ---------------------------------------------------------------------------
-- Product relations, bundles and attachments
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS product_relations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  related_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  relation_type text NOT NULL CHECK (relation_type IN ('essential_accessory','optional_accessory','spare_part','substitute','complement')),
  required boolean NOT NULL DEFAULT false,
  quantity numeric(14,3) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  included_in_price boolean NOT NULL DEFAULT false,
  notes text,
  UNIQUE(product_id, related_id, relation_type),
  CHECK (product_id <> related_id)
);

CREATE TABLE IF NOT EXISTS bundles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  description text,
  product_id uuid REFERENCES products(id),
  price numeric(14,2),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bundle_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bundle_id uuid NOT NULL REFERENCES bundles(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES products(id),
  variant_id uuid REFERENCES product_variants(id),
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  deduct_stock boolean NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS idx_bundle_items_bundle ON bundle_items(bundle_id);

CREATE TABLE IF NOT EXISTS attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  file_name text NOT NULL,
  file_url text NOT NULL,
  mime_type text,
  category text,
  description text,
  uploaded_by uuid REFERENCES app_users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_attachments_entity ON attachments(entity_type, entity_id);

CREATE TABLE IF NOT EXISTS inventory_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  warehouse_id uuid NOT NULL REFERENCES warehouses(id),
  batch_id uuid REFERENCES batches(id),
  product_id uuid NOT NULL REFERENCES products(id),
  variant_id uuid REFERENCES product_variants(id),
  movement_type text NOT NULL CHECK (movement_type IN ('receipt','issue','transfer_out','transfer_in','adjustment','return','write_off')),
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  direction integer NOT NULL CHECK (direction IN (-1, 1)),
  reference_type text,
  reference_id uuid,
  location_id uuid REFERENCES warehouse_locations(id),
  actor_id uuid REFERENCES app_users(id),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_inventory_tx_product ON inventory_transactions(product_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Read models used by the catalog UI and reports
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_catalog_items AS
SELECT p.id AS product_id, p.sku AS product_sku, p.name AS product_name, p.status,
       c.id AS category_id, c.name AS category, c.code AS category_code,
       v.id AS variant_id, v.sku AS variant_sku, v.name AS variant_name, v.barcode,
       COALESCE(v.sale_price, pp.price) AS price,
       COALESCE(SUM(sb.quantity - sb.reserved), 0) AS available,
       COUNT(DISTINCT b.id) AS batch_count
FROM products p
LEFT JOIN categories c ON c.id = p.category_id
LEFT JOIN product_variants v ON v.product_id = p.id AND v.active = true
LEFT JOIN product_prices pp ON pp.product_id = p.id AND pp.organization_id IS NULL AND pp.valid_to IS NULL
LEFT JOIN batches b ON b.product_id = p.id AND b.status = 'active' AND b.variant_id IS NOT DISTINCT FROM v.id
LEFT JOIN stock_balances sb ON sb.batch_id = b.id
WHERE p.active = true
GROUP BY p.id, p.sku, p.name, p.status, c.id, c.name, c.code, v.id, v.sku, v.name, v.barcode, v.sale_price, pp.price;

CREATE OR REPLACE VIEW vw_stock_by_variant AS
SELECT p.id AS product_id, p.sku AS product_sku, p.name AS product_name,
       v.id AS variant_id, v.sku AS variant_sku,
       w.id AS warehouse_id, w.name AS warehouse_name,
       l.id AS location_id, l.code AS location_code,
       b.id AS batch_id, b.batch_no, b.expiry_date, b.status AS batch_status,
       sb.quality_status, sb.quantity, sb.reserved, sb.quantity - sb.reserved AS available
FROM stock_balances sb
JOIN batches b ON b.id = sb.batch_id
JOIN products p ON p.id = b.product_id
LEFT JOIN product_variants v ON v.id = b.variant_id
JOIN warehouses w ON w.id = sb.warehouse_id
LEFT JOIN warehouse_locations l ON l.id = sb.location_id;

COMMIT;
