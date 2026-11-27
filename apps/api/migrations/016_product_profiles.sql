BEGIN;

-- ---------------------------------------------------------------------------
-- Database-driven product profiles. Every product type defines its own editable
-- fields, defaults and business rules here; no per-type code is needed.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS product_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  name_en text,
  product_type text NOT NULL CHECK (product_type IN ('medicine','consumable','device','asset','service','accessory','measure')),
  display_group text NOT NULL DEFAULT 'عام',
  icon text,
  description text,
  sort_order integer NOT NULL DEFAULT 0,
  defaults jsonb NOT NULL DEFAULT '{}',
  rules jsonb NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS profile_fields (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES product_profiles(id) ON DELETE CASCADE,
  code text NOT NULL,
  label text NOT NULL,
  label_en text,
  input_type text NOT NULL DEFAULT 'text' CHECK (input_type IN ('text','number','boolean','date','select','multi_select','attribute','unit','dimension')),
  source text NOT NULL DEFAULT 'custom' CHECK (source IN ('attribute','unit','custom','system')),
  attribute_code text,
  unit_code text,
  options jsonb NOT NULL DEFAULT '[]',
  default_value jsonb,
  required boolean NOT NULL DEFAULT false,
  display boolean NOT NULL DEFAULT true,
  display_section text NOT NULL DEFAULT 'المواصفات',
  help_text text,
  sort_order integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  UNIQUE(profile_id, code)
);
CREATE INDEX IF NOT EXISTS idx_profile_fields_profile ON profile_fields(profile_id, sort_order);

CREATE TABLE IF NOT EXISTS profile_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES product_profiles(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text,
  config jsonb NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  UNIQUE(profile_id, code)
);

ALTER TABLE products ADD COLUMN IF NOT EXISTS profile_id uuid REFERENCES product_profiles(id);

CREATE TABLE IF NOT EXISTS product_profile_values (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES product_profiles(id),
  field_code text NOT NULL,
  value jsonb NOT NULL DEFAULT 'null'::jsonb,
  value_label text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(product_id, field_code)
);
CREATE INDEX IF NOT EXISTS idx_product_profile_values_product ON product_profile_values(product_id);

-- Ready-made detail model for the future storefront: ordered, labelled values.
CREATE OR REPLACE VIEW vw_product_display AS
SELECT p.id AS product_id, p.sku, p.name, p.name_en, p.product_type,
       pp.id AS profile_id, pp.code AS profile_code, pp.name AS profile_name,
       pp.display_group, f.code AS field_code, f.label AS field_label,
       f.display_section, f.sort_order AS field_sort,
       v.value, v.value_label
FROM products p
LEFT JOIN product_profiles pp ON pp.id = p.profile_id
LEFT JOIN product_profile_values v ON v.product_id = p.id
LEFT JOIN profile_fields f ON f.profile_id = v.profile_id AND f.code = v.field_code
WHERE p.active = true AND COALESCE(f.display, true) = true;

COMMIT;
