-- 041_banking_and_cheques.sql
-- Phase F2: bank accounts, statement lines and reconciliation, plus the cheque
-- lifecycle journals. Additive only: no existing column is dropped and no
-- business data is deleted.

-- ---------------------------------------------------------------------------
-- 1) Accounts needed by the cheque lifecycle and later phases
-- ---------------------------------------------------------------------------
INSERT INTO chart_accounts(code,name,account_type,normal_balance,level,is_postable) VALUES
 ('1050','شيكات برسم التحصيل','asset','debit',3,true),
 ('1300','الأصول الثابتة','asset','debit',3,true),
 ('1250','مجمع إهلاك الأصول الثابتة','asset','credit',3,true),
 ('2050','شيكات صادرة معلقة','liability','credit',3,true),
 ('3100','أرباح محتجزة','equity','credit',2,true),
 ('5300','مصروف الإهلاك','expense','debit',3,true)
ON CONFLICT(code) DO NOTHING;

UPDATE chart_accounts SET parent_code='11', level=3
 WHERE code IN ('1050','1300','1250') AND parent_code IS NULL;
UPDATE chart_accounts SET parent_code='21', level=3
 WHERE code='2050' AND parent_code IS NULL;
UPDATE chart_accounts SET parent_code='3', level=2
 WHERE code='3100' AND parent_code IS NULL;
UPDATE chart_accounts SET parent_code='5', level=2
 WHERE code='5300' AND parent_code IS NULL;

-- ---------------------------------------------------------------------------
-- 2) Bank statement lines and reconciliation snapshots
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS bank_statement_lines (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 bank_account_id uuid NOT NULL REFERENCES bank_accounts(id) ON DELETE CASCADE,
 value_date date NOT NULL,
 description text,
 reference text,
 debit numeric(14,2) NOT NULL DEFAULT 0 CHECK(debit >= 0),
 credit numeric(14,2) NOT NULL DEFAULT 0 CHECK(credit >= 0),
 status text NOT NULL DEFAULT 'unmatched'
  CHECK(status IN ('unmatched','matched','ignored')),
 journal_entry_id uuid REFERENCES journal_entries(id),
 import_batch text,
 matched_by uuid REFERENCES app_users(id),
 matched_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(debit > 0 OR credit > 0)
);

CREATE INDEX IF NOT EXISTS idx_bank_statement_lines_account
 ON bank_statement_lines(bank_account_id,value_date);
CREATE INDEX IF NOT EXISTS idx_bank_statement_lines_status
 ON bank_statement_lines(bank_account_id,status);

CREATE TABLE IF NOT EXISTS bank_reconciliations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 bank_account_id uuid NOT NULL REFERENCES bank_accounts(id) ON DELETE CASCADE,
 period_start date NOT NULL,
 period_end date NOT NULL,
 statement_opening numeric(14,2) NOT NULL DEFAULT 0,
 statement_closing numeric(14,2) NOT NULL,
 book_balance numeric(14,2) NOT NULL,
 difference numeric(14,2) NOT NULL,
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','completed')),
 notes text,
 created_by uuid REFERENCES app_users(id),
 completed_by uuid REFERENCES app_users(id),
 completed_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(period_end >= period_start)
);

CREATE INDEX IF NOT EXISTS idx_bank_reconciliations_account
 ON bank_reconciliations(bank_account_id,period_end DESC);

-- One statement row per bank/date/reference/amount to keep imports idempotent.
CREATE UNIQUE INDEX IF NOT EXISTS uq_bank_statement_line
 ON bank_statement_lines(bank_account_id,value_date,COALESCE(reference,''),debit,credit);

-- ---------------------------------------------------------------------------
-- 3) Default bank account mapped to the existing bank ledger account
-- ---------------------------------------------------------------------------
INSERT INTO bank_accounts(code,name,account_code,currency)
SELECT 'BANK-1010','البنك الرئيسي','1010','YER'
WHERE NOT EXISTS (SELECT 1 FROM bank_accounts);

CREATE INDEX IF NOT EXISTS idx_cheques_organization ON cheques(organization_id,due_date);
