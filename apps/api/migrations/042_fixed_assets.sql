-- 042_fixed_assets.sql
-- Phase F3: fixed assets, straight-line depreciation runs and disposals.
-- Additive only: no existing column is dropped and no business data is deleted.

-- ---------------------------------------------------------------------------
-- 1) Accounts used by disposals
-- ---------------------------------------------------------------------------
INSERT INTO chart_accounts(code,name,account_type,normal_balance,level,is_postable) VALUES
 ('4300','إيرادات أخرى','revenue','credit',3,true),
 ('5400','خسائر بيع الأصول','expense','debit',3,true)
ON CONFLICT(code) DO NOTHING;

UPDATE chart_accounts SET parent_code='4', level=2 WHERE code='4300' AND parent_code IS NULL;
UPDATE chart_accounts SET parent_code='5', level=2 WHERE code='5400' AND parent_code IS NULL;

-- ---------------------------------------------------------------------------
-- 2) Categories and assets
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fixed_asset_categories (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 code text NOT NULL UNIQUE,
 name text NOT NULL,
 asset_account_code text NOT NULL DEFAULT '1300' REFERENCES chart_accounts(code),
 accumulated_account_code text NOT NULL DEFAULT '1250' REFERENCES chart_accounts(code),
 expense_account_code text NOT NULL DEFAULT '5300' REFERENCES chart_accounts(code),
 useful_life_months int NOT NULL DEFAULT 60 CHECK(useful_life_months > 0 AND useful_life_months <= 600),
 salvage_rate numeric(5,4) NOT NULL DEFAULT 0 CHECK(salvage_rate >= 0 AND salvage_rate <= 1),
 active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO fixed_asset_categories(code,name,useful_life_months) VALUES
 ('IT','أجهزة حاسوب',36),
 ('FURN','أثاث ومكاتب',60),
 ('VEH','مركبات',60),
 ('MED','أجهزة طبية',84)
ON CONFLICT(code) DO NOTHING;

CREATE TABLE IF NOT EXISTS fixed_assets (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 code text NOT NULL UNIQUE,
 name text NOT NULL,
 category_id uuid NOT NULL REFERENCES fixed_asset_categories(id),
 acquisition_date date NOT NULL,
 cost numeric(14,2) NOT NULL CHECK(cost > 0),
 salvage_value numeric(14,2) NOT NULL DEFAULT 0 CHECK(salvage_value >= 0),
 useful_life_months int NOT NULL CHECK(useful_life_months > 0 AND useful_life_months <= 600),
 accumulated_depreciation numeric(14,2) NOT NULL DEFAULT 0 CHECK(accumulated_depreciation >= 0),
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','disposed')),
 cost_center_id uuid REFERENCES cost_centers(id),
 notes text,
 created_by uuid REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(salvage_value <= cost)
);

CREATE INDEX IF NOT EXISTS idx_fixed_assets_category ON fixed_assets(category_id,status);

-- ---------------------------------------------------------------------------
-- 3) Monthly depreciation runs
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS depreciation_runs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 fiscal_year int NOT NULL CHECK(fiscal_year BETWEEN 2000 AND 2100),
 period_month int NOT NULL CHECK(period_month BETWEEN 1 AND 12),
 run_date date NOT NULL,
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','posted','reversed')),
 total numeric(14,2) NOT NULL DEFAULT 0,
 journal_entry_id uuid REFERENCES journal_entries(id),
 created_by uuid REFERENCES app_users(id),
 posted_by uuid REFERENCES app_users(id),
 posted_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(fiscal_year,period_month)
);

CREATE TABLE IF NOT EXISTS depreciation_lines (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 run_id uuid NOT NULL REFERENCES depreciation_runs(id) ON DELETE CASCADE,
 asset_id uuid NOT NULL REFERENCES fixed_assets(id),
 amount numeric(14,2) NOT NULL CHECK(amount >= 0),
 accumulated_after numeric(14,2) NOT NULL,
 UNIQUE(run_id,asset_id)
);

CREATE INDEX IF NOT EXISTS idx_depreciation_lines_asset ON depreciation_lines(asset_id);

-- ---------------------------------------------------------------------------
-- 4) Disposals
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS asset_disposals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 asset_id uuid NOT NULL UNIQUE REFERENCES fixed_assets(id),
 disposal_date date NOT NULL,
 proceeds numeric(14,2) NOT NULL DEFAULT 0 CHECK(proceeds >= 0),
 net_book_value numeric(14,2) NOT NULL,
 gain_loss numeric(14,2) NOT NULL,
 journal_entry_id uuid REFERENCES journal_entries(id),
 notes text,
 created_by uuid REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
