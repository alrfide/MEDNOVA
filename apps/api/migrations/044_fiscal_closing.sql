-- 044_fiscal_closing.sql
-- Phase F5: year-end closing entries that transfer revenue and expense
-- balances to retained earnings (3100), close the year's periods and support an
-- audited reopen. Additive only.

CREATE TABLE IF NOT EXISTS fiscal_year_closings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 fiscal_year_id uuid NOT NULL REFERENCES fiscal_years(id) ON DELETE CASCADE,
 journal_entry_id uuid REFERENCES journal_entries(id),
 revenue_total numeric(14,2) NOT NULL DEFAULT 0,
 expense_total numeric(14,2) NOT NULL DEFAULT 0,
 net_profit numeric(14,2) NOT NULL DEFAULT 0,
 closed_by uuid REFERENCES app_users(id),
 closed_at timestamptz NOT NULL DEFAULT now(),
 reversed_by uuid REFERENCES app_users(id),
 reversed_at timestamptz,
 reversal_journal_id uuid REFERENCES journal_entries(id),
 reopen_reason text
);

-- Only one active (not reversed) closing per fiscal year; reopened years keep
-- their history and can be closed again with a fresh row.
CREATE UNIQUE INDEX IF NOT EXISTS uq_active_year_closing
 ON fiscal_year_closings(fiscal_year_id) WHERE reversed_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_year_closings_year
 ON fiscal_year_closings(fiscal_year_id,closed_at DESC);
