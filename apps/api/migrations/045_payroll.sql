-- 045_payroll.sql
-- Phase F6: employee master data, monthly payroll runs and their approval and
-- payment journals. Additive only: no existing column is dropped and no
-- business data is deleted.

-- ---------------------------------------------------------------------------
-- 1) Accounts needed by the payroll journals
-- ---------------------------------------------------------------------------
INSERT INTO chart_accounts(code,name,account_type,normal_balance,level,is_postable) VALUES
 ('2150','رواتب مستحقة الدفع','liability','credit',3,true),
 ('2160','تأمينات اجتماعية مستحقة','liability','credit',3,true),
 ('2170','استقطاعات أخرى مستحقة','liability','credit',3,true),
 ('2210','ضريبة دخل مستحقة','liability','credit',3,true),
 ('5200','مصروف الرواتب والأجور','expense','debit',3,true)
ON CONFLICT(code) DO NOTHING;

UPDATE chart_accounts SET parent_code='21', level=3
 WHERE code IN ('2150','2160','2170','2210') AND parent_code IS NULL;
UPDATE chart_accounts SET parent_code='5', level=2
 WHERE code='5200' AND parent_code IS NULL;

-- ---------------------------------------------------------------------------
-- 2) Employees
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS employees (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 code text NOT NULL UNIQUE,
 full_name text NOT NULL,
 job_title text,
 department text,
 hire_date date,
 base_salary numeric(14,2) NOT NULL DEFAULT 0 CHECK(base_salary >= 0),
 allowances numeric(14,2) NOT NULL DEFAULT 0 CHECK(allowances >= 0),
 bank_account_id uuid REFERENCES bank_accounts(id),
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','inactive')),
 created_by uuid REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_employees_status ON employees(status,full_name);

-- ---------------------------------------------------------------------------
-- 3) Monthly payroll runs (one per fiscal year and month)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payroll_runs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 fiscal_year_id uuid NOT NULL REFERENCES fiscal_years(id) ON DELETE CASCADE,
 period_month int NOT NULL CHECK(period_month BETWEEN 1 AND 12),
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','approved','paid')),
 gross_total numeric(14,2) NOT NULL DEFAULT 0,
 deductions_total numeric(14,2) NOT NULL DEFAULT 0,
 net_total numeric(14,2) NOT NULL DEFAULT 0,
 journal_entry_id uuid REFERENCES journal_entries(id),
 payment_journal_id uuid REFERENCES journal_entries(id),
 created_by uuid REFERENCES app_users(id),
 approved_by uuid REFERENCES app_users(id),
 approved_at timestamptz,
 paid_by uuid REFERENCES app_users(id),
 paid_at timestamptz,
 notes text,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(fiscal_year_id,period_month)
);

CREATE INDEX IF NOT EXISTS idx_payroll_runs_year ON payroll_runs(fiscal_year_id,period_month);

-- ---------------------------------------------------------------------------
-- 4) Payroll lines (one per employee in a run)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payroll_lines (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 run_id uuid NOT NULL REFERENCES payroll_runs(id) ON DELETE CASCADE,
 employee_id uuid NOT NULL REFERENCES employees(id),
 base_salary numeric(14,2) NOT NULL DEFAULT 0 CHECK(base_salary >= 0),
 allowances numeric(14,2) NOT NULL DEFAULT 0 CHECK(allowances >= 0),
 overtime numeric(14,2) NOT NULL DEFAULT 0 CHECK(overtime >= 0),
 social_insurance numeric(14,2) NOT NULL DEFAULT 0 CHECK(social_insurance >= 0),
 income_tax numeric(14,2) NOT NULL DEFAULT 0 CHECK(income_tax >= 0),
 other_deductions numeric(14,2) NOT NULL DEFAULT 0 CHECK(other_deductions >= 0),
 gross numeric(14,2) NOT NULL DEFAULT 0,
 deductions numeric(14,2) NOT NULL DEFAULT 0,
 net_pay numeric(14,2) NOT NULL DEFAULT 0,
 memo text,
 UNIQUE(run_id,employee_id)
);

CREATE INDEX IF NOT EXISTS idx_payroll_lines_run ON payroll_lines(run_id);
