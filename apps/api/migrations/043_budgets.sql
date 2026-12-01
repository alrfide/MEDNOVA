-- 043_budgets.sql
-- Phase F4: annual budgets per account and cost center, with variance against
-- posted journals. Additive only.

CREATE TABLE IF NOT EXISTS budgets (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 fiscal_year_id uuid NOT NULL REFERENCES fiscal_years(id) ON DELETE CASCADE,
 name text NOT NULL,
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','approved')),
 notes text,
 created_by uuid REFERENCES app_users(id),
 approved_by uuid REFERENCES app_users(id),
 approved_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(fiscal_year_id,name)
);

CREATE TABLE IF NOT EXISTS budget_lines (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 budget_id uuid NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
 account_code text NOT NULL REFERENCES chart_accounts(code),
 cost_center_id uuid REFERENCES cost_centers(id),
 period_month int CHECK(period_month BETWEEN 1 AND 12),
 amount numeric(14,2) NOT NULL DEFAULT 0 CHECK(amount >= 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_budget_line
 ON budget_lines(budget_id,account_code,COALESCE(cost_center_id,'00000000-0000-0000-0000-000000000000'::uuid),COALESCE(period_month,0));

CREATE INDEX IF NOT EXISTS idx_budget_lines_budget ON budget_lines(budget_id);
