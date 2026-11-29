-- Phase 2B post-purchase support: order-linked return/exchange/refund cases and
-- a bounded reply thread. This is a service workflow only. It never touches
-- processReturn, stock movements, FEFO, compliance gates, or returns accounting.
BEGIN;

CREATE TABLE IF NOT EXISTS store_support_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_no text NOT NULL UNIQUE,
  order_id uuid NOT NULL REFERENCES store_orders(id) ON DELETE CASCADE,
  channel_code text,
  buyer_user_id uuid REFERENCES app_users(id) ON DELETE SET NULL,
  organization_id uuid REFERENCES organizations(id) ON DELETE SET NULL,
  customer_name text NOT NULL,
  customer_phone text NOT NULL,
  customer_email text,
  kind text NOT NULL CHECK (kind IN ('return','exchange','refund')),
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','in_review','waiting_customer','resolved','rejected','closed')),
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 2 AND 2000),
  decision text CHECK (decision IN ('approve','reject','info','close')),
  resolution_note text CHECK (resolution_note IS NULL OR char_length(resolution_note) <= 2000),
  decided_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS store_support_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES store_support_cases(id) ON DELETE CASCADE,
  author_role text NOT NULL CHECK (author_role IN ('customer','admin','system')),
  author_id uuid REFERENCES app_users(id) ON DELETE SET NULL,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_store_support_cases_order
  ON store_support_cases(order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_store_support_cases_status
  ON store_support_cases(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_store_support_cases_tenant
  ON store_support_cases(organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_store_support_messages_case
  ON store_support_messages(case_id, created_at, id);

COMMIT;
