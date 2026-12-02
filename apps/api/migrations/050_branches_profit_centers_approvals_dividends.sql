-- 050_branches_profit_centers_approvals_dividends.sql
-- Phase F13: multi-branch accounting, profit-center analysis, journal approval
-- workflow and partner dividend distribution.
-- Additive only: new tables, new nullable columns and new accounts. No existing
-- column is dropped and no business data is deleted.

-- ---------------------------------------------------------------------------
-- 1) Accounts used by dividend journals
-- ---------------------------------------------------------------------------
INSERT INTO chart_accounts(code,name,account_type,normal_balance,level,is_postable) VALUES
 ('2260','أرباح موزعة مستحقة','liability','credit',3,true),
 ('3200','أرباح موزعة','equity','debit',3,true)
ON CONFLICT(code) DO NOTHING;

UPDATE chart_accounts SET parent_code='21', level=3 WHERE code='2260' AND parent_code IS NULL;
UPDATE chart_accounts SET parent_code='3', level=2 WHERE code='3200' AND parent_code IS NULL;

-- ---------------------------------------------------------------------------
-- 2) Branches (analytical dimension on journal entries)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS branches (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 code text NOT NULL UNIQUE,
 name text NOT NULL,
 address text,
 phone text,
 manager_name text,
 cost_center_id uuid REFERENCES cost_centers(id),
 active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO branches(code,name) VALUES ('BR-MAIN','الفرع الرئيسي') ON CONFLICT(code) DO NOTHING;

ALTER TABLE journal_entries ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES branches(id);
ALTER TABLE journal_lines ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES branches(id);

CREATE INDEX IF NOT EXISTS idx_journal_entries_branch ON journal_entries(branch_id);
CREATE INDEX IF NOT EXISTS idx_journal_lines_branch ON journal_lines(branch_id);

-- ---------------------------------------------------------------------------
-- 3) Profit centers (analytical dimension on journal lines)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS profit_centers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 code text NOT NULL UNIQUE,
 name text NOT NULL,
 parent_id uuid REFERENCES profit_centers(id),
 active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO profit_centers(code,name) VALUES ('PC-GEN','مركز الربح العام') ON CONFLICT(code) DO NOTHING;

ALTER TABLE journal_lines ADD COLUMN IF NOT EXISTS profit_center_id uuid REFERENCES profit_centers(id);
CREATE INDEX IF NOT EXISTS idx_journal_lines_profit_center ON journal_lines(profit_center_id);

-- ---------------------------------------------------------------------------
-- 4) Journal approval workflow
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS approval_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 entity_type text NOT NULL DEFAULT 'journal_entry' CHECK(entity_type IN ('journal_entry')),
 entity_id uuid NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','cancelled')),
 requested_by uuid REFERENCES app_users(id),
 requested_at timestamptz NOT NULL DEFAULT now(),
 decided_by uuid REFERENCES app_users(id),
 decided_at timestamptz,
 reason text,
 notes text
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_approval_pending
 ON approval_requests(entity_type,entity_id) WHERE status='pending';
CREATE INDEX IF NOT EXISTS idx_approval_status ON approval_requests(status,requested_at);

-- ---------------------------------------------------------------------------
-- 5) Partners and dividend declarations
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS partners (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 code text NOT NULL UNIQUE,
 name text NOT NULL,
 share_percent numeric(6,3) NOT NULL DEFAULT 0 CHECK(share_percent BETWEEN 0 AND 100),
 active boolean NOT NULL DEFAULT true,
 notes text,
 created_at timestamptz NOT NULL DEFAULT now()
);

CREATE SEQUENCE IF NOT EXISTS dividend_declaration_seq START 1;

CREATE TABLE IF NOT EXISTS dividend_declarations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 declaration_no text NOT NULL UNIQUE,
 declaration_date date NOT NULL,
 fiscal_year_id uuid REFERENCES fiscal_years(id),
 total_amount numeric(14,2) NOT NULL CHECK(total_amount > 0),
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','posted','paid','cancelled')),
 payment_account_code text NOT NULL DEFAULT '1010' REFERENCES chart_accounts(code),
 journal_entry_id uuid REFERENCES journal_entries(id),
 payment_journal_id uuid REFERENCES journal_entries(id),
 reversal_entry_id uuid REFERENCES journal_entries(id),
 notes text,
 created_by uuid REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 paid_by uuid REFERENCES app_users(id),
 paid_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_dividends_date ON dividend_declarations(declaration_date DESC);
CREATE INDEX IF NOT EXISTS idx_dividends_status ON dividend_declarations(status,declaration_date);

CREATE TABLE IF NOT EXISTS dividend_lines (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 declaration_id uuid NOT NULL REFERENCES dividend_declarations(id) ON DELETE CASCADE,
 partner_id uuid NOT NULL REFERENCES partners(id),
 amount numeric(14,2) NOT NULL CHECK(amount > 0),
 UNIQUE(declaration_id,partner_id)
);

CREATE INDEX IF NOT EXISTS idx_dividend_lines_declaration ON dividend_lines(declaration_id);
CREATE INDEX IF NOT EXISTS idx_dividend_lines_partner ON dividend_lines(partner_id);
