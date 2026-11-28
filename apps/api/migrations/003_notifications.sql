BEGIN;
CREATE TABLE IF NOT EXISTS notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL CHECK (type IN ('stock_low','expiry_near','expiry_overdue','order_new','order_delayed','invoice_overdue','payment_pending','purchase_pending')),
  title text NOT NULL,
  message text NOT NULL,
  priority text NOT NULL CHECK (priority IN ('low','medium','high','critical')),
  source text,
  dedupe_key text NOT NULL UNIQUE,
  audience_roles text[] NOT NULL DEFAULT ARRAY['admin']::text[],
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
-- Reconcile the legacy notifications table created by 001_initial (user_id/title/body/read_at)
-- with the operational notification-center schema used from stage 38 onward.
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS type text;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS message text;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS priority text;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS source text;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS dedupe_key text;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS audience_roles text[] NOT NULL DEFAULT ARRAY['admin']::text[];
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS resolved_at timestamptz;
UPDATE notifications SET type='order_new' WHERE type IS NULL;
UPDATE notifications SET message=COALESCE(message, body, title) WHERE message IS NULL;
UPDATE notifications SET priority='medium' WHERE priority IS NULL;
UPDATE notifications SET dedupe_key='legacy-'||id::text WHERE dedupe_key IS NULL;
ALTER TABLE notifications ALTER COLUMN type SET NOT NULL;
ALTER TABLE notifications ALTER COLUMN message SET NOT NULL;
ALTER TABLE notifications ALTER COLUMN priority SET NOT NULL;
ALTER TABLE notifications ALTER COLUMN dedupe_key SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS notifications_dedupe_key_uidx ON notifications(dedupe_key);
CREATE TABLE IF NOT EXISTS notification_reads (
  notification_id uuid NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  read_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(notification_id,user_id)
);
CREATE INDEX IF NOT EXISTS notifications_created_idx ON notifications(created_at DESC);
CREATE INDEX IF NOT EXISTS notifications_unresolved_idx ON notifications(resolved_at,created_at DESC);
CREATE INDEX IF NOT EXISTS notification_reads_user_idx ON notification_reads(user_id,read_at DESC);
COMMIT;
