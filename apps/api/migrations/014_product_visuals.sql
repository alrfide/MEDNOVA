BEGIN;

ALTER TABLE products ADD COLUMN IF NOT EXISTS main_image text;
ALTER TABLE products ADD COLUMN IF NOT EXISTS shape text;

CREATE INDEX IF NOT EXISTS idx_products_product_type ON products(product_type) WHERE active = true;

COMMIT;
