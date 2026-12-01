-- 048_multi_currency.sql
-- Phase F10: currencies, dated exchange rates, foreign-currency journal lines
-- and period-end FX revaluation. Additive only: new tables and new nullable
-- columns, no existing column is rewritten.

CREATE TABLE IF NOT EXISTS currencies (
 code text PRIMARY KEY,
 name_ar text NOT NULL,
 name_en text,
 symbol text,
 decimals integer NOT NULL DEFAULT 2 CHECK(decimals BETWEEN 0 AND 6),
 is_base boolean NOT NULL DEFAULT false,
 active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO currencies(code,name_ar,name_en,symbol,decimals,is_base) VALUES
 ('YER','ريال يمني','Yemeni Rial','ر.ي',2,true),
 ('USD','دولار أمريكي','US Dollar','$',2,false),
 ('SAR','ريال سعودي','Saudi Riyal','ر.س',2,false),
 ('EUR','يورو','Euro','€',2,false)
ON CONFLICT (code) DO NOTHING;

-- rate = how many base units one unit of `currency` is worth.
CREATE TABLE IF NOT EXISTS exchange_rates (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 currency text NOT NULL REFERENCES currencies(code),
 base_currency text NOT NULL DEFAULT 'YER' REFERENCES currencies(code),
 rate numeric(18,6) NOT NULL CHECK(rate > 0),
 effective_date date NOT NULL,
 source text NOT NULL DEFAULT 'manual' CHECK(source IN ('manual','import','central_bank')),
 created_by uuid REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(currency <> base_currency)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_exchange_rate_day
 ON exchange_rates(currency,base_currency,effective_date);
CREATE INDEX IF NOT EXISTS idx_exchange_rates_lookup
 ON exchange_rates(currency,base_currency,effective_date DESC);

-- Foreign-currency detail on journal lines. Base debit/credit stay in the
-- reporting currency so every existing report keeps working unchanged.
ALTER TABLE journal_lines ADD COLUMN IF NOT EXISTS currency text;
ALTER TABLE journal_lines ADD COLUMN IF NOT EXISTS foreign_debit numeric(18,4);
ALTER TABLE journal_lines ADD COLUMN IF NOT EXISTS foreign_credit numeric(18,4);
ALTER TABLE journal_lines ADD COLUMN IF NOT EXISTS exchange_rate numeric(18,6);

CREATE TABLE IF NOT EXISTS fx_revaluations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 as_of date NOT NULL,
 status text NOT NULL DEFAULT 'posted' CHECK(status IN ('draft','posted','reversed')),
 journal_entry_id uuid REFERENCES journal_entries(id),
 reversal_entry_id uuid REFERENCES journal_entries(id),
 gain_total numeric(14,2) NOT NULL DEFAULT 0,
 loss_total numeric(14,2) NOT NULL DEFAULT 0,
 net_amount numeric(14,2) NOT NULL DEFAULT 0,
 notes text,
 created_by uuid REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 reversed_by uuid REFERENCES app_users(id),
 reversed_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_fx_revaluations_date
 ON fx_revaluations(as_of DESC,created_at DESC);

CREATE TABLE IF NOT EXISTS fx_revaluation_lines (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 revaluation_id uuid NOT NULL REFERENCES fx_revaluations(id) ON DELETE CASCADE,
 account_code text NOT NULL REFERENCES chart_accounts(code),
 currency text NOT NULL REFERENCES currencies(code),
 foreign_balance numeric(18,4) NOT NULL,
 old_rate numeric(18,6) NOT NULL,
 new_rate numeric(18,6) NOT NULL,
 base_before numeric(14,2) NOT NULL,
 base_after numeric(14,2) NOT NULL,
 delta numeric(14,2) NOT NULL,
 sort_order integer NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_fx_revaluation_lines_parent
 ON fx_revaluation_lines(revaluation_id,sort_order);
