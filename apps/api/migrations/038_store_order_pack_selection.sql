-- Phase 4.2: preserve the customer's product/variant/pack selection on quote
-- requests and store order lines. This is additive metadata only. Product-level
-- pricing, FEFO, sellable stock, unit conversion and compliance views are
-- untouched, and no forced RLS option is introduced.
BEGIN;

ALTER TABLE public.store_order_lines
  ADD COLUMN IF NOT EXISTS variant_id uuid REFERENCES public.product_variants(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS variant_sku text,
  ADD COLUMN IF NOT EXISTS variant_name text,
  ADD COLUMN IF NOT EXISTS unit_id uuid REFERENCES public.product_units(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS unit_label text,
  ADD COLUMN IF NOT EXISTS pack_label text;

ALTER TABLE public.quote_request_lines
  ADD COLUMN IF NOT EXISTS variant_id uuid REFERENCES public.product_variants(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS variant_sku text,
  ADD COLUMN IF NOT EXISTS variant_name text,
  ADD COLUMN IF NOT EXISTS unit_id uuid REFERENCES public.product_units(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS unit_label text,
  ADD COLUMN IF NOT EXISTS pack_label text;

CREATE INDEX IF NOT EXISTS idx_store_order_lines_variant
  ON public.store_order_lines(variant_id) WHERE variant_id IS NOT NULL;

COMMIT;
