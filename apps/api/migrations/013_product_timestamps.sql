BEGIN;

ALTER TABLE products ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS idx_products_updated_at ON products(updated_at DESC);

COMMIT;
