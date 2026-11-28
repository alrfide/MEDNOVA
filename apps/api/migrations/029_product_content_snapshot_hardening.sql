BEGIN;

-- ---------------------------------------------------------------------------
-- Tranche H hardening. Every field that the public read model uses is now
-- snapshotted at publish time. Editing a draft can never change what guests
-- see: no title/code/channel/order/visibility drift without a new publish.
-- ---------------------------------------------------------------------------
ALTER TABLE product_content_modules
  ADD COLUMN IF NOT EXISTS published_module_type text,
  ADD COLUMN IF NOT EXISTS published_code text,
  ADD COLUMN IF NOT EXISTS published_channel_id uuid REFERENCES store_channels(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS published_sort_order integer,
  ADD COLUMN IF NOT EXISTS published_visible boolean;

-- Backfill rows published by migration 028 from their current values.
UPDATE product_content_modules
SET published_module_type = module_type,
    published_code = code,
    published_channel_id = channel_id,
    published_sort_order = sort_order,
    published_visible = visible
WHERE status = 'published' AND published_module_type IS NULL;

DO $$
BEGIN
  ALTER TABLE product_content_modules ADD CONSTRAINT pcm_published_snapshot_complete CHECK (
    status <> 'published' OR (
      published_config IS NOT NULL AND published_module_type IS NOT NULL
      AND published_code IS NOT NULL AND published_sort_order IS NOT NULL
      AND published_visible IS NOT NULL));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Same column names/types/order as the 028 view; only the expressions change,
-- so CREATE OR REPLACE remains valid for deployed databases.
CREATE OR REPLACE VIEW vw_published_product_content AS
SELECT m.id, m.product_id, m.published_channel_id AS channel_id,
       m.published_module_type AS module_type, m.published_code AS code,
       m.published_title AS title, m.published_title_en AS title_en,
       m.published_config AS config, m.published_version, m.published_at,
       m.published_sort_order AS sort_order
FROM product_content_modules m
WHERE m.status = 'published' AND m.published_visible = true
  AND m.published_config IS NOT NULL AND m.published_module_type IS NOT NULL
  AND m.published_code IS NOT NULL AND m.published_sort_order IS NOT NULL;

-- A content preview issues a bearer token for one module only. It must not
-- expose every other draft on the same product.
ALTER TABLE preview_tokens
  ADD COLUMN IF NOT EXISTS module_id uuid REFERENCES product_content_modules(id) ON DELETE CASCADE;
-- Invalidate any unscoped product preview issued before this migration.
UPDATE preview_tokens SET revoked_at = now()
WHERE product_id IS NOT NULL AND revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_preview_tokens_module ON preview_tokens(module_id) WHERE module_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_si_created ON storefront_interactions(created_at);

COMMIT;
