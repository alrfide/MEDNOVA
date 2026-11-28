BEGIN;

-- 001 already created a minimal idempotency_keys table. Extend it in place so
-- store-order retries can be replayed or rejected safely.
ALTER TABLE idempotency_keys ADD COLUMN IF NOT EXISTS request_hash text NOT NULL DEFAULT '';
ALTER TABLE idempotency_keys ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'done'
  CHECK (status IN ('in_progress','done','failed'));
ALTER TABLE idempotency_keys ADD COLUMN IF NOT EXISTS expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours');

CREATE INDEX IF NOT EXISTS idx_idempotency_keys_scope_expiry ON idempotency_keys(scope, expires_at);

COMMIT;
