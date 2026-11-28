CREATE TABLE IF NOT EXISTS chart_accounts (
 code text PRIMARY KEY, name text NOT NULL, account_type text NOT NULL CHECK(account_type IN ('asset','liability','equity','revenue','expense')),
 normal_balance text NOT NULL CHECK(normal_balance IN ('debit','credit')), active boolean NOT NULL DEFAULT true
);
INSERT INTO chart_accounts(code,name,account_type,normal_balance) VALUES
('1000','الصندوق','asset','debit'),('1010','البنك','asset','debit'),('1100','ذمم العملاء','asset','debit'),('1200','المخزون','asset','debit'),('2000','ذمم الموردين','liability','credit'),('3000','رأس المال','equity','credit'),('4000','إيرادات المبيعات','revenue','credit'),('5000','تكلفة البضاعة المباعة','expense','debit'),('5100','مصروفات تشغيلية','expense','debit') ON CONFLICT(code) DO NOTHING;
CREATE TABLE IF NOT EXISTS journal_entries (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), source_type text NOT NULL, source_id uuid NOT NULL, entry_date timestamptz NOT NULL,
 description text NOT NULL, total_debit numeric(14,2) NOT NULL CHECK(total_debit>0), total_credit numeric(14,2) NOT NULL CHECK(total_credit>0),
 status text NOT NULL CHECK(status IN ('posted','reversed')), created_by uuid REFERENCES app_users(id), created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(source_type,source_id), CHECK(total_debit=total_credit)
);
CREATE TABLE IF NOT EXISTS journal_lines (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), entry_id uuid NOT NULL REFERENCES journal_entries(id) ON DELETE RESTRICT,
 account_code text NOT NULL REFERENCES chart_accounts(code), debit numeric(14,2) NOT NULL DEFAULT 0 CHECK(debit>=0),
 credit numeric(14,2) NOT NULL DEFAULT 0 CHECK(credit>=0), memo text, CHECK((debit>0 AND credit=0) OR (credit>0 AND debit=0))
);
CREATE INDEX IF NOT EXISTS journal_entries_date_idx ON journal_entries(entry_date);
CREATE INDEX IF NOT EXISTS journal_lines_account_idx ON journal_lines(account_code,entry_id);
