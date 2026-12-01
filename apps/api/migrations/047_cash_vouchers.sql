-- 047_cash_vouchers.sql
-- Phase F9: standalone cash receipt / payment vouchers and recurring journals.
-- Additive only; every posted voucher becomes one balanced journal entry and
-- every recurring template is validated with the same journal rules.

CREATE SEQUENCE IF NOT EXISTS cash_voucher_receipt_seq;
CREATE SEQUENCE IF NOT EXISTS cash_voucher_payment_seq;

CREATE TABLE IF NOT EXISTS cash_vouchers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 voucher_no text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('receipt','payment')),
 voucher_date date NOT NULL,
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','posted','cancelled')),
 payment_account text NOT NULL REFERENCES chart_accounts(code),
 party_type text NOT NULL DEFAULT 'other' CHECK(party_type IN ('customer','supplier','employee','other')),
 party_name text,
 reference text,
 notes text,
 total numeric(14,2) NOT NULL DEFAULT 0 CHECK(total >= 0),
 journal_entry_id uuid REFERENCES journal_entries(id),
 reversal_entry_id uuid REFERENCES journal_entries(id),
 posted_by uuid REFERENCES app_users(id),
 posted_at timestamptz,
 cancelled_by uuid REFERENCES app_users(id),
 cancelled_at timestamptz,
 cancel_reason text,
 created_by uuid REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_cash_voucher_no ON cash_vouchers(voucher_no);
CREATE INDEX IF NOT EXISTS idx_cash_vouchers_date ON cash_vouchers(voucher_date DESC,kind);
CREATE INDEX IF NOT EXISTS idx_cash_vouchers_status ON cash_vouchers(status,voucher_date DESC);

CREATE TABLE IF NOT EXISTS cash_voucher_lines (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 voucher_id uuid NOT NULL REFERENCES cash_vouchers(id) ON DELETE CASCADE,
 account_code text NOT NULL REFERENCES chart_accounts(code),
 description text,
 amount numeric(14,2) NOT NULL CHECK(amount > 0),
 sort_order integer NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_cash_voucher_lines_voucher
 ON cash_voucher_lines(voucher_id,sort_order);

CREATE TABLE IF NOT EXISTS recurring_journals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL,
 description text NOT NULL,
 frequency text NOT NULL CHECK(frequency IN ('monthly','quarterly','yearly')),
 start_date date NOT NULL,
 end_date date,
 next_run_date date NOT NULL,
 lines jsonb NOT NULL,
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','paused','ended')),
 last_run_at timestamptz,
 last_journal_id uuid REFERENCES journal_entries(id),
 run_count integer NOT NULL DEFAULT 0,
 created_by uuid REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(end_date IS NULL OR end_date >= start_date)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_recurring_journal_name ON recurring_journals(name);
CREATE INDEX IF NOT EXISTS idx_recurring_journals_due
 ON recurring_journals(status,next_run_date);
