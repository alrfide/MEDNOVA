BEGIN;

-- ---------------------------------------------------------------------------
-- Tranche K — phase 2 of the smart catalog knowledge plan
-- Recall cases, complaint cases, market signals and bulk review audit.
-- Additive only. Existing products and profile values are preserved.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS product_recall_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  title text NOT NULL,
  reason text NOT NULL,
  severity text NOT NULL DEFAULT 'medium'
    CHECK (severity IN ('low','medium','high','critical')),
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','investigating','resolved','closed')),
  batch_number text,
  lot_number text,
  affected_quantity numeric(12,3),
  reported_by uuid REFERENCES app_users(id),
  reported_at timestamptz NOT NULL DEFAULT now(),
  resolved_by uuid REFERENCES app_users(id),
  resolved_at timestamptz,
  resolution_notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_recall_product ON product_recall_cases(product_id, status);
CREATE INDEX IF NOT EXISTS idx_recall_status ON product_recall_cases(status, severity);

CREATE TABLE IF NOT EXISTS product_complaint_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  complainant text,
  channel text NOT NULL DEFAULT 'phone'
    CHECK (channel IN ('phone','email','portal','field','regulator','other')),
  description text NOT NULL,
  severity text NOT NULL DEFAULT 'medium'
    CHECK (severity IN ('low','medium','high','critical')),
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','triaged','investigating','resolved','closed')),
  reported_by uuid REFERENCES app_users(id),
  reported_at timestamptz NOT NULL DEFAULT now(),
  resolved_by uuid REFERENCES app_users(id),
  resolved_at timestamptz,
  resolution_notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_complaint_product ON product_complaint_cases(product_id, status);
CREATE INDEX IF NOT EXISTS idx_complaint_status ON product_complaint_cases(status, severity);

CREATE TABLE IF NOT EXISTS market_signals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid REFERENCES products(id) ON DELETE CASCADE,
  signal_type text NOT NULL
    CHECK (signal_type IN ('price','availability','demand','tender','competitor','regulation','other')),
  source text NOT NULL,
  value text,
  numeric_value numeric(14,4),
  observed_at timestamptz NOT NULL DEFAULT now(),
  notes text,
  created_by uuid REFERENCES app_users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_market_signal_product ON market_signals(product_id, signal_type);
CREATE INDEX IF NOT EXISTS idx_market_signal_type ON market_signals(signal_type, observed_at DESC);

CREATE TABLE IF NOT EXISTS bulk_review_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  field_code text NOT NULL,
  from_status text,
  to_status text NOT NULL,
  reason text,
  performed_by uuid REFERENCES app_users(id),
  performed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_bulk_review_product ON bulk_review_actions(product_id, performed_at DESC);
CREATE INDEX IF NOT EXISTS idx_bulk_review_field ON bulk_review_actions(field_code, performed_at DESC);

COMMIT;
