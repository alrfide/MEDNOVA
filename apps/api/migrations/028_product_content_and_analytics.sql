BEGIN;

-- ---------------------------------------------------------------------------
-- Per-product rich content (A+ style modules).
-- Draft config is editable; the public read model uses ONLY the immutable
-- published snapshot columns. No raw HTML is stored or rendered: video is a
-- provider + validated id, guides reference approved documents, images use a
-- narrow URL allowlist, and text is plain text rendered by React.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS product_content_modules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  channel_id uuid REFERENCES store_channels(id) ON DELETE CASCADE,
  module_type text NOT NULL CHECK (module_type IN ('rich_text','feature_grid','image','video','guide','safety')),
  code text NOT NULL CHECK (length(code) BETWEEN 1 AND 60),
  title text CHECK (title IS NULL OR length(title) <= 200),
  title_en text CHECK (title_en IS NULL OR length(title_en) <= 200),
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  visible boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  published_config jsonb,
  published_title text,
  published_title_en text,
  published_version integer NOT NULL DEFAULT 0,
  published_at timestamptz,
  published_by uuid,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'published' OR published_config IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_pcm_product ON product_content_modules(product_id, sort_order);
-- COALESCE keeps one code per product per channel while allowing general rows.
CREATE UNIQUE INDEX IF NOT EXISTS uq_pcm_product_code_channel
  ON product_content_modules(product_id, code,
    COALESCE(channel_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- Published-only read model. Changing a draft never changes what guests see.
CREATE OR REPLACE VIEW vw_published_product_content AS
SELECT m.id, m.product_id, m.channel_id, m.module_type, m.code,
       COALESCE(m.published_title, m.title) AS title,
       COALESCE(m.published_title_en, m.title_en) AS title_en,
       m.published_config AS config,
       m.published_version, m.published_at, m.sort_order
FROM product_content_modules m
WHERE m.status = 'published' AND m.visible = true AND m.published_config IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Privacy-safe storefront interaction counters. No IP, cookie, user id, URL
-- query string or free-form payload is persisted — only bounded event tokens.
-- Kept separate from audit_events (authenticated accountability) and from
-- observability (request-level process metrics).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS storefront_interactions (
  id bigserial PRIMARY KEY,
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  module_id uuid REFERENCES product_content_modules(id) ON DELETE SET NULL,
  channel_code text NOT NULL CHECK (channel_code ~ '^[A-Za-z0-9_-]{1,20}$'),
  event_type text NOT NULL CHECK (event_type IN ('product_view','video_play','guide_open','module_click')),
  target text CHECK (target IS NULL OR (length(target) <= 40 AND target ~ '^[A-Za-z0-9_.:-]+$')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_si_product_created ON storefront_interactions(product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_si_event_created ON storefront_interactions(event_type, created_at DESC);

-- A product-content preview is the same kind of short-lived bearer credential
-- as a page preview: only its SHA-256 hash is stored by the issuing route.
ALTER TABLE preview_tokens ADD COLUMN IF NOT EXISTS product_id uuid REFERENCES products(id) ON DELETE CASCADE;

COMMIT;
