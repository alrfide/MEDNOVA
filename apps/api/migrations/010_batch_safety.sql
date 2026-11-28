-- Stage 67: batch safety status — quarantine and recall lifecycle.
ALTER TABLE batches ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active';
ALTER TABLE batches DROP CONSTRAINT IF EXISTS batches_status_check;
ALTER TABLE batches ADD CONSTRAINT batches_status_check CHECK (status IN ('active','quarantined','recalled'));
ALTER TABLE batches ADD COLUMN IF NOT EXISTS status_reason text;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS status_at timestamptz;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS status_by uuid REFERENCES app_users(id);
