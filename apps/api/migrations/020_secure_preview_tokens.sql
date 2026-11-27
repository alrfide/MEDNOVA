BEGIN;

-- Preview links are bearer credentials. They are stored only as a SHA-256 hash
-- and can be revoked when a page is published, unpublished or deleted.
ALTER TABLE preview_tokens ADD COLUMN IF NOT EXISTS revoked_at timestamptz;

-- Legacy rows still contain the raw 48-hex token; revoke them so no old link
-- keeps working after this migration.
UPDATE preview_tokens SET revoked_at=now()
WHERE revoked_at IS NULL AND token !~ '^[0-9a-f]{64}$';

CREATE TABLE IF NOT EXISTS preview_token_attempts (
  token_hash text NOT NULL,
  ip text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_preview_token_attempts_lookup
  ON preview_token_attempts(token_hash, created_at DESC);

COMMIT;
