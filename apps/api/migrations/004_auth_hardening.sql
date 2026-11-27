-- MEDNOVA stage 40: persistent login protection metadata.
BEGIN;
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS failed_login_count integer NOT NULL DEFAULT 0 CHECK(failed_login_count>=0);
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS locked_until timestamptz;
CREATE INDEX IF NOT EXISTS idx_app_users_login ON app_users(username,status);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_active ON auth_sessions(user_id,expires_at) WHERE revoked_at IS NULL;
COMMIT;
