BEGIN;

-- Tenant context is set by the API for every request (app.tenant_id,
-- app.user_id) and by the webhook worker with app.bypass_tenant=true.
-- The application role owns these tables in current deployments, so RLS is
-- enabled here as the last line of defence for restricted/non-owner roles.
CREATE OR REPLACE FUNCTION app_current_tenant() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid;
$$;

CREATE OR REPLACE FUNCTION app_current_user_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.user_id', true), '')::uuid;
$$;

CREATE OR REPLACE FUNCTION app_tenant_bypass() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(NULLIF(current_setting('app.bypass_tenant', true), '')::boolean, false);
$$;

CREATE OR REPLACE FUNCTION app_can_access_tenant(target uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT app_tenant_bypass()
      OR target = app_current_tenant()
      OR EXISTS (
        SELECT 1 FROM user_organizations uo
        WHERE uo.organization_id = target AND uo.user_id = app_current_user_id()
      );
$$;

-- Tenant-owned tables get an explicit tenant_id; existing rows are backfilled
-- from their existing organization link before the column becomes required.
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS tenant_id uuid REFERENCES organizations(id);
UPDATE sales_orders SET tenant_id = buyer_id WHERE tenant_id IS NULL;
ALTER TABLE sales_orders ALTER COLUMN tenant_id SET NOT NULL;

ALTER TABLE sales_order_lines ADD COLUMN IF NOT EXISTS tenant_id uuid REFERENCES organizations(id);
UPDATE sales_order_lines l SET tenant_id = so.buyer_id FROM sales_orders so WHERE l.order_id = so.id AND l.tenant_id IS NULL;
ALTER TABLE sales_order_lines ALTER COLUMN tenant_id SET NOT NULL;

ALTER TABLE invoices ADD COLUMN IF NOT EXISTS tenant_id uuid REFERENCES organizations(id);
UPDATE invoices SET tenant_id = organization_id WHERE tenant_id IS NULL;
ALTER TABLE invoices ALTER COLUMN tenant_id SET NOT NULL;

ALTER TABLE payments ADD COLUMN IF NOT EXISTS tenant_id uuid REFERENCES organizations(id);
UPDATE payments p SET tenant_id = i.organization_id FROM invoices i WHERE p.invoice_id = i.id AND p.tenant_id IS NULL;
ALTER TABLE payments ALTER COLUMN tenant_id SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sales_orders_tenant ON sales_orders(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_invoices_tenant ON invoices(tenant_id, issued_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_tenant ON payments(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sales_order_lines_tenant ON sales_order_lines(tenant_id);

-- Enable RLS with membership-aware policies. Owner/admin processes still work
-- (PostgreSQL owners bypass RLS unless FORCE is set), while restricted roles
-- created for reporting or integrations are confined to their tenant.
ALTER TABLE sales_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales_order_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_review_votes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_access ON sales_orders;
CREATE POLICY tenant_access ON sales_orders FOR ALL
  USING (app_can_access_tenant(tenant_id)) WITH CHECK (app_can_access_tenant(tenant_id));

DROP POLICY IF EXISTS tenant_access ON sales_order_lines;
CREATE POLICY tenant_access ON sales_order_lines FOR ALL
  USING (app_can_access_tenant(tenant_id)) WITH CHECK (app_can_access_tenant(tenant_id));

DROP POLICY IF EXISTS tenant_access ON invoices;
CREATE POLICY tenant_access ON invoices FOR ALL
  USING (app_can_access_tenant(tenant_id)) WITH CHECK (app_can_access_tenant(tenant_id));

DROP POLICY IF EXISTS tenant_access ON payments;
CREATE POLICY tenant_access ON payments FOR ALL
  USING (app_can_access_tenant(tenant_id)) WITH CHECK (app_can_access_tenant(tenant_id));

DROP POLICY IF EXISTS tenant_access ON payment_attempts;
CREATE POLICY tenant_access ON payment_attempts FOR ALL
  USING (app_can_access_tenant(tenant_id)) WITH CHECK (app_can_access_tenant(tenant_id));

-- Public readers see only moderated, published reviews; authors and staff see
-- their own tenant's moderation queue.
DROP POLICY IF EXISTS review_read ON product_reviews;
CREATE POLICY review_read ON product_reviews FOR SELECT
  USING (status = 'published' OR app_can_access_tenant(tenant_id));
DROP POLICY IF EXISTS review_write ON product_reviews;
CREATE POLICY review_write ON product_reviews FOR ALL
  USING (app_can_access_tenant(tenant_id)) WITH CHECK (app_can_access_tenant(tenant_id));

DROP POLICY IF EXISTS vote_access ON product_review_votes;
CREATE POLICY vote_access ON product_review_votes FOR ALL
  USING (voter_id = app_current_user_id() OR app_tenant_bypass())
  WITH CHECK (voter_id = app_current_user_id() OR app_tenant_bypass());

COMMIT;
