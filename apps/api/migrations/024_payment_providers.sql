BEGIN;

-- Payment providers are configuration, not secrets. Credentials stay in env
-- variables on the server; no card data is ever stored in this database.
CREATE TABLE IF NOT EXISTS payment_providers (
  code text PRIMARY KEY,
  name text NOT NULL,
  name_en text,
  kind text NOT NULL CHECK (kind IN ('bank_transfer','stripe')),
  active boolean NOT NULL DEFAULT false,
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS payment_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  order_id uuid NOT NULL REFERENCES sales_orders(id) ON DELETE CASCADE,
  provider_code text NOT NULL REFERENCES payment_providers(code),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  currency text NOT NULL DEFAULT 'YER',
  status text NOT NULL DEFAULT 'awaiting_payment'
    CHECK (status IN ('awaiting_payment','processing','succeeded','failed','cancelled','refunded')),
  reference text,
  provider_session_id text,
  idempotency_key text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid REFERENCES app_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_payment_attempts_order ON payment_attempts(order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_attempts_tenant ON payment_attempts(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_attempts_session ON payment_attempts(provider_session_id) WHERE provider_session_id IS NOT NULL;

-- Webhooks are idempotent by provider event id; a replay can never move an
-- order twice.
CREATE TABLE IF NOT EXISTS payment_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id uuid REFERENCES payment_attempts(id) ON DELETE CASCADE,
  provider_code text NOT NULL,
  event_id text NOT NULL,
  event_type text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider_code, event_id)
);

ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'unpaid'
  CHECK (payment_status IN ('unpaid','awaiting_payment','paid','failed','refunded'));

INSERT INTO payment_providers(code,name,name_en,kind,active,config,sort_order)
VALUES
  ('bank_transfer','تحويل بنكي','Bank transfer','bank_transfer',true,
   '{"instructions_ar":"حوّل المبلغ إلى الحساب البنكي الموضح أدناه وأرفق رقم الطلب.","instructions_en":"Transfer the total to the bank account below and quote your order number.","account_name":"MEDNOVA","iban":"","bank":""}',10),
  ('stripe','سترايب (اختبار)','Stripe (test)','stripe',true,'{"mode":"test"}',20)
ON CONFLICT (code) DO NOTHING;

COMMIT;
