-- MEDNOVA stage 56: one-time password reset tokens (only SHA-256 hashes are stored).
BEGIN;
CREATE TABLE IF NOT EXISTS password_reset_tokens(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
 token_hash text NOT NULL UNIQUE,
 expires_at timestamptz NOT NULL,
 used_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user ON password_reset_tokens(user_id, expires_at) WHERE used_at IS NULL;
COMMIT;
