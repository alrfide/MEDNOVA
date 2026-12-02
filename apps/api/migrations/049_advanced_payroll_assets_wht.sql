-- 049_advanced_payroll_assets_wht.sql
-- Phase F12: advanced payroll (employee advances, employer contributions and
-- end-of-service accrual), fixed-asset transfers and maintenance, and supplier
-- withholding tax with monthly remittances.
-- Additive only: no existing column is dropped and no business data is deleted.

-- ---------------------------------------------------------------------------
-- 1) Accounts used by the new journals
-- ---------------------------------------------------------------------------
INSERT INTO chart_accounts(code,name,account_type,normal_balance,level,is_postable) VALUES
 ('1150','سلف وعهد الموظفين','asset','debit',3,true),
 ('2180','مخصص مكافأة نهاية الخدمة','liability','credit',3,true),
 ('2250','ضريبة مستقطعة مستحقة','liability','credit',3,true),
 ('5250','تأمينات اجتماعية - حصة الشركة','expense','debit',3,true),
 ('5260','مصروف مكافأة نهاية الخدمة','expense','debit',3,true)
ON CONFLICT(code) DO NOTHING;

UPDATE chart_accounts SET parent_code='11', level=3 WHERE code='1150' AND parent_code IS NULL;
UPDATE chart_accounts SET parent_code='21', level=3 WHERE code IN ('2180','2250') AND parent_code IS NULL;
UPDATE chart_accounts SET parent_code='5', level=2 WHERE code IN ('5250','5260') AND parent_code IS NULL;

-- ---------------------------------------------------------------------------
-- 2) Payroll settings (single row) and extra payroll columns
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payroll_settings (
 id boolean PRIMARY KEY DEFAULT true CHECK(id),
 employee_social_rate numeric(6,4) NOT NULL DEFAULT 0 CHECK(employee_social_rate BETWEEN 0 AND 1),
 employer_social_rate numeric(6,4) NOT NULL DEFAULT 0 CHECK(employer_social_rate BETWEEN 0 AND 1),
 eos_rate numeric(6,4) NOT NULL DEFAULT 0 CHECK(eos_rate BETWEEN 0 AND 1),
 updated_by uuid REFERENCES app_users(id),
 updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO payroll_settings(id) VALUES(true) ON CONFLICT(id) DO NOTHING;

ALTER TABLE payroll_lines ADD COLUMN IF NOT EXISTS loan_deduction numeric(14,2) NOT NULL DEFAULT 0 CHECK(loan_deduction >= 0);
ALTER TABLE payroll_lines ADD COLUMN IF NOT EXISTS employer_social numeric(14,2) NOT NULL DEFAULT 0 CHECK(employer_social >= 0);
ALTER TABLE payroll_lines ADD COLUMN IF NOT EXISTS eos_accrual numeric(14,2) NOT NULL DEFAULT 0 CHECK(eos_accrual >= 0);

ALTER TABLE payroll_runs ADD COLUMN IF NOT EXISTS loan_total numeric(14,2) NOT NULL DEFAULT 0 CHECK(loan_total >= 0);
ALTER TABLE payroll_runs ADD COLUMN IF NOT EXISTS employer_social_total numeric(14,2) NOT NULL DEFAULT 0 CHECK(employer_social_total >= 0);
ALTER TABLE payroll_runs ADD COLUMN IF NOT EXISTS eos_total numeric(14,2) NOT NULL DEFAULT 0 CHECK(eos_total >= 0);

-- ---------------------------------------------------------------------------
-- 3) Employee advances / loans
-- ---------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS employee_loan_seq START 1;

CREATE TABLE IF NOT EXISTS employee_loans (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 loan_no text NOT NULL UNIQUE,
 employee_id uuid NOT NULL REFERENCES employees(id),
 principal numeric(14,2) NOT NULL CHECK(principal > 0),
 installment_amount numeric(14,2) NOT NULL CHECK(installment_amount > 0),
 balance numeric(14,2) NOT NULL CHECK(balance >= 0),
 start_date date NOT NULL,
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','settled','cancelled')),
 payment_account_code text NOT NULL DEFAULT '1010' REFERENCES chart_accounts(code),
 journal_entry_id uuid REFERENCES journal_entries(id),
 notes text,
 created_by uuid REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_employee_loans_employee ON employee_loans(employee_id,status);
CREATE INDEX IF NOT EXISTS idx_employee_loans_status ON employee_loans(status,start_date);

-- One row per payroll run (or manual repayment) that consumed part of a loan.
CREATE TABLE IF NOT EXISTS employee_loan_installments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 loan_id uuid NOT NULL REFERENCES employee_loans(id) ON DELETE CASCADE,
 payroll_run_id uuid REFERENCES payroll_runs(id) ON DELETE SET NULL,
 amount numeric(14,2) NOT NULL CHECK(amount > 0),
 applied_on date NOT NULL,
 journal_entry_id uuid REFERENCES journal_entries(id),
 notes text,
 created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_employee_loan_installments_loan ON employee_loan_installments(loan_id,applied_on);
CREATE UNIQUE INDEX IF NOT EXISTS uq_employee_loan_installment_run
 ON employee_loan_installments(loan_id,payroll_run_id) WHERE payroll_run_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 4) Fixed-asset transfers and maintenance
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS asset_transfers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 asset_id uuid NOT NULL REFERENCES fixed_assets(id),
 from_cost_center_id uuid REFERENCES cost_centers(id),
 to_cost_center_id uuid REFERENCES cost_centers(id),
 transfer_date date NOT NULL,
 notes text,
 created_by uuid REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(from_cost_center_id IS DISTINCT FROM to_cost_center_id)
);

CREATE INDEX IF NOT EXISTS idx_asset_transfers_asset ON asset_transfers(asset_id,transfer_date);

CREATE TABLE IF NOT EXISTS asset_maintenance (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 asset_id uuid NOT NULL REFERENCES fixed_assets(id),
 maintenance_date date NOT NULL,
 description text NOT NULL,
 cost numeric(14,2) NOT NULL CHECK(cost > 0),
 expense_account_code text NOT NULL DEFAULT '5100' REFERENCES chart_accounts(code),
 payment_account_code text NOT NULL DEFAULT '1010' REFERENCES chart_accounts(code),
 journal_entry_id uuid REFERENCES journal_entries(id),
 created_by uuid REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_asset_maintenance_asset ON asset_maintenance(asset_id,maintenance_date);

-- ---------------------------------------------------------------------------
-- 5) Supplier withholding tax
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS withholding_tax_codes (
 code text PRIMARY KEY,
 name text NOT NULL,
 rate numeric(6,4) NOT NULL CHECK(rate BETWEEN 0 AND 1),
 account_code text NOT NULL DEFAULT '2250' REFERENCES chart_accounts(code),
 active boolean NOT NULL DEFAULT true,
 created_by uuid REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT now()
);

-- A supplier profile stores the tax number and the default withholding code.
CREATE TABLE IF NOT EXISTS supplier_tax_profiles (
 organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
 tax_number text,
 wht_code text REFERENCES withholding_tax_codes(code),
 exempt boolean NOT NULL DEFAULT false,
 updated_by uuid REFERENCES app_users(id),
 updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS wht_remittances (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 period_start date NOT NULL,
 period_end date NOT NULL,
 amount numeric(14,2) NOT NULL DEFAULT 0 CHECK(amount >= 0),
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','paid')),
 payment_account_code text NOT NULL DEFAULT '1010' REFERENCES chart_accounts(code),
 journal_entry_id uuid REFERENCES journal_entries(id),
 paid_by uuid REFERENCES app_users(id),
 paid_at timestamptz,
 created_by uuid REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(period_end >= period_start),
 UNIQUE(period_start,period_end)
);

CREATE SEQUENCE IF NOT EXISTS wht_certificate_seq START 1;

CREATE TABLE IF NOT EXISTS wht_certificates (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 certificate_no text NOT NULL UNIQUE,
 organization_id uuid NOT NULL REFERENCES organizations(id),
 invoice_id uuid REFERENCES invoices(id),
 certificate_date date NOT NULL,
 base_amount numeric(14,2) NOT NULL CHECK(base_amount > 0),
 rate numeric(6,4) NOT NULL CHECK(rate BETWEEN 0 AND 1),
 wht_amount numeric(14,2) NOT NULL CHECK(wht_amount > 0),
 account_code text NOT NULL DEFAULT '2250' REFERENCES chart_accounts(code),
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','posted','cancelled')),
 remittance_id uuid REFERENCES wht_remittances(id),
 journal_entry_id uuid REFERENCES journal_entries(id),
 reversal_entry_id uuid REFERENCES journal_entries(id),
 notes text,
 created_by uuid REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wht_certificates_supplier ON wht_certificates(organization_id,certificate_date);
CREATE INDEX IF NOT EXISTS idx_wht_certificates_status ON wht_certificates(status,certificate_date);
CREATE INDEX IF NOT EXISTS idx_wht_certificates_remittance ON wht_certificates(remittance_id);
