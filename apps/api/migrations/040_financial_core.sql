-- 040_financial_core.sql
-- Phase F1: general-ledger core parity with established Arabic ERP practice
-- (UNIX Pro style): account tree, fiscal years + monthly periods, cost centers,
-- manual/draft journal vouchers, reversals, opening balances, document numbering,
-- tax codes and cheque/bank foundations.
-- Additive only: no existing column is dropped, no business data is deleted.

-- ---------------------------------------------------------------------------
-- 1) Chart of accounts: hierarchy + posting control
-- ---------------------------------------------------------------------------
ALTER TABLE chart_accounts ADD COLUMN IF NOT EXISTS parent_code text REFERENCES chart_accounts(code);
ALTER TABLE chart_accounts ADD COLUMN IF NOT EXISTS level int NOT NULL DEFAULT 1;
ALTER TABLE chart_accounts ADD COLUMN IF NOT EXISTS is_postable boolean NOT NULL DEFAULT true;
ALTER TABLE chart_accounts ADD COLUMN IF NOT EXISTS description text;

INSERT INTO chart_accounts(code,name,account_type,normal_balance,level,is_postable) VALUES
 ('1','الأصول','asset','debit',1,false),
 ('2','الالتزامات','liability','credit',1,false),
 ('3','حقوق الملكية','equity','credit',1,false),
 ('4','الإيرادات','revenue','credit',1,false),
 ('5','المصروفات','expense','debit',1,false),
 ('11','الأصول المتداولة','asset','debit',2,false),
 ('21','الالتزامات المتداولة','liability','credit',2,false),
 ('2100','بضاعة مستلمة غير مفوترة','liability','credit',3,true),
 ('1205','ضريبة مشتريات قابلة للاسترداد','asset','debit',3,true),
 ('2200','ضريبة مبيعات مستحقة','liability','credit',3,true),
 ('4100','مردودات المبيعات','revenue','debit',3,true),
 ('4200','خصم مسموح به للعملاء','revenue','debit',3,true)
ON CONFLICT(code) DO NOTHING;

UPDATE chart_accounts SET parent_code='11', level=3 WHERE code IN ('1000','1010','1100','1200','1205') AND parent_code IS NULL;
UPDATE chart_accounts SET parent_code='21', level=3 WHERE code IN ('2000','2100','2200') AND parent_code IS NULL;
UPDATE chart_accounts SET parent_code='3',  level=2 WHERE code='3000' AND parent_code IS NULL;
UPDATE chart_accounts SET parent_code='4',  level=2 WHERE code IN ('4000','4100','4200') AND parent_code IS NULL;
UPDATE chart_accounts SET parent_code='5',  level=2 WHERE code IN ('5000','5100') AND parent_code IS NULL;

CREATE INDEX IF NOT EXISTS idx_chart_accounts_parent ON chart_accounts(parent_code);

-- ---------------------------------------------------------------------------
-- 2) Fiscal years and monthly accounting periods (period locking)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fiscal_years (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 code text NOT NULL UNIQUE,
 name text NOT NULL,
 starts_on date NOT NULL,
 ends_on date NOT NULL,
 status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed')),
 closed_by uuid REFERENCES app_users(id),
 closed_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(ends_on >= starts_on)
);

CREATE TABLE IF NOT EXISTS accounting_periods (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 fiscal_year_id uuid NOT NULL REFERENCES fiscal_years(id) ON DELETE CASCADE,
 period_no int NOT NULL CHECK(period_no BETWEEN 1 AND 12),
 name text NOT NULL,
 starts_on date NOT NULL,
 ends_on date NOT NULL,
 status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','locked','closed')),
 closed_by uuid REFERENCES app_users(id),
 closed_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(fiscal_year_id,period_no),
 CHECK(ends_on >= starts_on)
);
CREATE INDEX IF NOT EXISTS idx_accounting_periods_dates ON accounting_periods(starts_on,ends_on);
CREATE INDEX IF NOT EXISTS idx_accounting_periods_year ON accounting_periods(fiscal_year_id,period_no);

-- Seed the current calendar year as an open fiscal year with 12 monthly periods.
DO $$
DECLARE y int := EXTRACT(YEAR FROM CURRENT_DATE)::int;
DECLARE fy uuid;
DECLARE i int;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM fiscal_years WHERE code = 'FY' || y) THEN
  INSERT INTO fiscal_years(code,name,starts_on,ends_on)
  VALUES ('FY' || y, 'السنة المالية ' || y, make_date(y,1,1), make_date(y,12,31))
  RETURNING id INTO fy;
  FOR i IN 1..12 LOOP
   INSERT INTO accounting_periods(fiscal_year_id,period_no,name,starts_on,ends_on)
   VALUES (fy, i, i || '/' || y, make_date(y,i,1), (make_date(y,i,1) + interval '1 month - 1 day')::date);
  END LOOP;
 END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 3) Cost centers (analytical accounting)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cost_centers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 code text NOT NULL UNIQUE,
 name text NOT NULL,
 parent_id uuid REFERENCES cost_centers(id),
 active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO cost_centers(code,name) VALUES ('00','مركز التكلفة العام') ON CONFLICT(code) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 4) Journal vouchers: draft/posted/reversed, period link, currency, reversal
-- ---------------------------------------------------------------------------
ALTER TABLE journal_entries ADD COLUMN IF NOT EXISTS voucher_type text NOT NULL DEFAULT 'auto';
ALTER TABLE journal_entries ADD COLUMN IF NOT EXISTS reference text;
ALTER TABLE journal_entries ADD COLUMN IF NOT EXISTS currency char(3) NOT NULL DEFAULT 'YER';
ALTER TABLE journal_entries ADD COLUMN IF NOT EXISTS exchange_rate numeric(14,6) NOT NULL DEFAULT 1 CHECK(exchange_rate > 0);
ALTER TABLE journal_entries ADD COLUMN IF NOT EXISTS period_id uuid REFERENCES accounting_periods(id);
ALTER TABLE journal_entries ADD COLUMN IF NOT EXISTS approved_by uuid REFERENCES app_users(id);
ALTER TABLE journal_entries ADD COLUMN IF NOT EXISTS posted_at timestamptz;
ALTER TABLE journal_entries ADD COLUMN IF NOT EXISTS reversal_of uuid REFERENCES journal_entries(id);
ALTER TABLE journal_entries ADD COLUMN IF NOT EXISTS reversed_by uuid REFERENCES journal_entries(id);
ALTER TABLE journal_entries ADD COLUMN IF NOT EXISTS reversal_reason text;
ALTER TABLE journal_entries ADD COLUMN IF NOT EXISTS notes text;

ALTER TABLE journal_entries DROP CONSTRAINT IF EXISTS journal_entries_status_check;
ALTER TABLE journal_entries ADD CONSTRAINT journal_entries_status_check CHECK(status IN ('draft','posted','reversed'));

ALTER TABLE journal_entries DROP CONSTRAINT IF EXISTS journal_entries_voucher_type_check;
ALTER TABLE journal_entries ADD CONSTRAINT journal_entries_voucher_type_check
 CHECK(voucher_type IN ('auto','manual','opening','closing','adjustment'));

UPDATE journal_entries SET posted_at = created_at WHERE status = 'posted' AND posted_at IS NULL;

ALTER TABLE journal_lines ADD COLUMN IF NOT EXISTS cost_center_id uuid REFERENCES cost_centers(id);
ALTER TABLE journal_lines ADD COLUMN IF NOT EXISTS line_no int;

WITH numbered AS (
 SELECT id, row_number() OVER (PARTITION BY entry_id ORDER BY id) AS rn FROM journal_lines
)
UPDATE journal_lines jl SET line_no = n.rn FROM numbered n WHERE jl.id = n.id AND jl.line_no IS NULL;

-- Link existing posted entries to the matching monthly period when possible.
UPDATE journal_entries je SET period_id = p.id
FROM accounting_periods p
WHERE je.period_id IS NULL
  AND je.entry_date::date BETWEEN p.starts_on AND p.ends_on;

CREATE INDEX IF NOT EXISTS idx_journal_entries_period ON journal_entries(period_id);
CREATE INDEX IF NOT EXISTS idx_journal_entries_status_date ON journal_entries(status,entry_date);
CREATE INDEX IF NOT EXISTS idx_journal_lines_cost_center ON journal_lines(cost_center_id);
CREATE INDEX IF NOT EXISTS idx_journal_entries_reversal ON journal_entries(reversal_of);

-- ---------------------------------------------------------------------------
-- 5) Opening balances per fiscal year
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS opening_balances (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 fiscal_year_id uuid NOT NULL REFERENCES fiscal_years(id) ON DELETE CASCADE,
 account_code text NOT NULL REFERENCES chart_accounts(code),
 cost_center_id uuid REFERENCES cost_centers(id),
 debit numeric(14,2) NOT NULL DEFAULT 0 CHECK(debit >= 0),
 credit numeric(14,2) NOT NULL DEFAULT 0 CHECK(credit >= 0),
 created_by uuid REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0) OR (debit = 0 AND credit = 0))
);
CREATE UNIQUE INDEX IF NOT EXISTS opening_balances_unique
 ON opening_balances(fiscal_year_id,account_code,COALESCE(cost_center_id,'00000000-0000-0000-0000-000000000000'::uuid));

-- ---------------------------------------------------------------------------
-- 6) Document numbering (voucher / invoice sequences)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS document_sequences (
 scope text NOT NULL,
 period_key text NOT NULL,
 next_value int NOT NULL DEFAULT 1,
 PRIMARY KEY(scope,period_key)
);

CREATE OR REPLACE FUNCTION next_document_no(p_scope text, p_prefix text)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE v int;
BEGIN
 INSERT INTO document_sequences(scope,period_key,next_value)
 VALUES (p_scope, to_char(CURRENT_DATE,'YYYY'), 2)
 ON CONFLICT(scope,period_key) DO UPDATE SET next_value = document_sequences.next_value + 1
 RETURNING next_value - 1 INTO v;
 RETURN p_prefix || to_char(CURRENT_DATE,'YYYY') || '-' || lpad(v::text,5,'0');
END $$;

-- ---------------------------------------------------------------------------
-- 7) Tax codes and bank/cheque foundations
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tax_codes (
 code text PRIMARY KEY,
 name text NOT NULL,
 rate numeric(6,3) NOT NULL CHECK(rate >= 0),
 account_code text REFERENCES chart_accounts(code),
 active boolean NOT NULL DEFAULT true
);
INSERT INTO tax_codes(code,name,rate,account_code) VALUES
 ('VAT0','معفى من الضريبة',0,NULL),
 ('VAT5','ضريبة قيمة مضافة 5%',5,'2200')
ON CONFLICT(code) DO NOTHING;

CREATE TABLE IF NOT EXISTS bank_accounts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 code text NOT NULL UNIQUE,
 name text NOT NULL,
 account_code text NOT NULL REFERENCES chart_accounts(code),
 currency char(3) NOT NULL DEFAULT 'YER',
 iban text,
 active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cheques (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 direction text NOT NULL CHECK(direction IN ('received','issued')),
 cheque_no text NOT NULL,
 bank_name text,
 bank_account_id uuid REFERENCES bank_accounts(id),
 organization_id uuid REFERENCES organizations(id),
 amount numeric(14,2) NOT NULL CHECK(amount > 0),
 due_date date NOT NULL,
 status text NOT NULL DEFAULT 'in_hand'
  CHECK(status IN ('in_hand','deposited','cleared','bounced','cancelled','issued','paid')),
 journal_entry_id uuid REFERENCES journal_entries(id),
 notes text,
 created_by uuid REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cheques_due ON cheques(status,due_date);

-- ---------------------------------------------------------------------------
-- 8) Queue for journal postings that could not be applied automatically
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS pending_journal_queue (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 source_type text NOT NULL,
 source_id uuid NOT NULL,
 payload jsonb NOT NULL,
 error text,
 attempts int NOT NULL DEFAULT 0,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','resolved','failed')),
 created_at timestamptz NOT NULL DEFAULT now(),
 resolved_at timestamptz,
 UNIQUE(source_type,source_id)
);
CREATE INDEX IF NOT EXISTS idx_pending_journal_status ON pending_journal_queue(status,created_at);

-- ---------------------------------------------------------------------------
-- 9) Returns: store the values used by reversal journals
-- ---------------------------------------------------------------------------
ALTER TABLE return_lines ADD COLUMN IF NOT EXISTS unit_cost numeric(14,2) NOT NULL DEFAULT 0;
ALTER TABLE return_lines ADD COLUMN IF NOT EXISTS unit_price numeric(14,2) NOT NULL DEFAULT 0;

UPDATE return_lines rl SET unit_cost = COALESCE(b.unit_cost,0)
FROM batches b WHERE b.id = rl.batch_id AND rl.unit_cost = 0;

UPDATE return_lines rl SET unit_price = COALESCE((
 SELECT sol.unit_price
 FROM invoices i
 JOIN sales_order_lines sol ON sol.order_id = i.order_id
 WHERE i.id = r.source_invoice_id AND sol.product_id = b.product_id
 ORDER BY sol.id LIMIT 1
),0)
FROM returns r, batches b
WHERE r.id = rl.return_id AND b.id = rl.batch_id AND rl.unit_price = 0;
