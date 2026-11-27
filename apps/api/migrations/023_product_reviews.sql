BEGIN;

-- Customer reviews are tenant-scoped and moderated. Only published rows are
-- ever exposed through the public storefront and server-rendered pages.
CREATE TABLE IF NOT EXISTS product_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  order_id uuid REFERENCES sales_orders(id) ON DELETE SET NULL,
  channel_code text,
  rating integer NOT NULL CHECK (rating BETWEEN 1 AND 5),
  title text,
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 2000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','published','rejected')),
  helpful_count integer NOT NULL DEFAULT 0 CHECK (helpful_count >= 0),
  moderated_by uuid REFERENCES app_users(id),
  moderated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_product_reviews_author_product
  ON product_reviews(tenant_id, product_id, author_id);
CREATE INDEX IF NOT EXISTS idx_product_reviews_public
  ON product_reviews(product_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_product_reviews_tenant
  ON product_reviews(tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS product_review_votes (
  review_id uuid NOT NULL REFERENCES product_reviews(id) ON DELETE CASCADE,
  voter_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  helpful boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (review_id, voter_id)
);

COMMIT;
