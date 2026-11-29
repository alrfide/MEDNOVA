-- Phase 2A discovery/merchandising: anonymous, bounded counters for published
-- promotional blocks. No identity, IP, URL or free-form text is stored, and a
-- promo code must exist in a published page snapshot before it can be counted.
-- Nothing here changes pricing, stock, compliance or published content.
BEGIN;

CREATE TABLE IF NOT EXISTS storefront_promo_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_code text NOT NULL,
  page_slug text NOT NULL DEFAULT '',
  block_key text NOT NULL,
  promo_code text NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('impression','click')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_spe_lookup
  ON storefront_promo_events (channel_code, promo_code, event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_spe_created ON storefront_promo_events (created_at);

COMMIT;
