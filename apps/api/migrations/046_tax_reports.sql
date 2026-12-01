-- 046_tax_reports.sql
-- Phase F7: periodic VAT / sales-tax returns computed from posted journal
-- movement, with filing and payment lifecycle. Additive only.

CREATE TABLE IF NOT EXISTS tax_returns (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tax_code text NOT NULL REFERENCES tax_codes(code),
 fiscal_year_id uuid REFERENCES fiscal_years(id) ON DELETE SET NULL,
 period_start date NOT NULL,
 period_end date NOT NULL,
 output_tax numeric(14,2) NOT NULL DEFAULT 0,
 input_tax numeric(14,2) NOT NULL DEFAULT 0,
 net_tax numeric(14,2) NOT NULL DEFAULT 0,
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','filed','paid')),
 journal_entry_id uuid REFERENCES journal_entries(id),
 filed_by uuid REFERENCES app_users(id),
 filed_at timestamptz,
 paid_by uuid REFERENCES app_users(id),
 paid_at timestamptz,
 notes text,
 created_by uuid REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(period_end >= period_start)
);

-- One return per tax code and period; a draft can be replaced but a filed one
-- is immutable until it is paid.
CREATE UNIQUE INDEX IF NOT EXISTS uq_tax_return_period
 ON tax_returns(tax_code,period_start,period_end);

CREATE INDEX IF NOT EXISTS idx_tax_returns_status
 ON tax_returns(status,period_end DESC);
