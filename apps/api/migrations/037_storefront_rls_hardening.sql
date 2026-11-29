-- Phase 2C platform hardening: extend the tenant RLS safety net to the tables
-- introduced by migrations 034-036. Additive only: no FORCE ROW LEVEL SECURITY,
-- no column/constraint changes and no rewrite of application-owned data. The
-- application role owns these tables and keeps its normal access; a restricted
-- reader role is confined to rows it is explicitly allowed to see.
BEGIN;

-- Best-effort creation of a read-only role. Managed deployments may not grant
-- CREATEROLE to the application owner, so failure is deliberately non-fatal;
-- the verification suite creates the role explicitly before applying policies.
DO $$
BEGIN
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mednova_reader') THEN
      CREATE ROLE mednova_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
    END IF;
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

ALTER TABLE store_delivery_zones ENABLE ROW LEVEL SECURITY;
ALTER TABLE store_coupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE store_addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE store_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE store_order_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE store_order_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE storefront_promo_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE store_support_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE store_support_messages ENABLE ROW LEVEL SECURITY;

-- Public configuration is readable only while active.
DROP POLICY IF EXISTS store_config_read ON store_delivery_zones;
CREATE POLICY store_config_read ON store_delivery_zones FOR SELECT USING (active);
DROP POLICY IF EXISTS store_config_read ON store_coupons;
CREATE POLICY store_config_read ON store_coupons FOR SELECT USING (active);

-- Saved addresses are private to the signed-in user.
DROP POLICY IF EXISTS store_address_read ON store_addresses;
CREATE POLICY store_address_read ON store_addresses FOR SELECT
  USING (app_current_user_id() IS NOT NULL AND user_id = app_current_user_id());

-- Guest orders have no organisation and stay invisible to restricted readers.
DROP POLICY IF EXISTS store_tenant_read ON store_orders;
CREATE POLICY store_tenant_read ON store_orders FOR SELECT
  USING (app_current_tenant() IS NOT NULL AND organization_id = app_current_tenant());

DROP POLICY IF EXISTS store_tenant_read ON store_order_lines;
CREATE POLICY store_tenant_read ON store_order_lines FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM store_orders o
    WHERE o.id = order_id AND app_current_tenant() IS NOT NULL AND o.organization_id = app_current_tenant()
  ));

DROP POLICY IF EXISTS store_tenant_read ON store_order_events;
CREATE POLICY store_tenant_read ON store_order_events FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM store_orders o
    WHERE o.id = order_id AND app_current_tenant() IS NOT NULL AND o.organization_id = app_current_tenant()
  ));

-- Anonymous promo counters are not exposed to a restricted reader at all.
DROP POLICY IF EXISTS store_metrics_bypass_read ON storefront_promo_events;
CREATE POLICY store_metrics_bypass_read ON storefront_promo_events FOR SELECT USING (app_tenant_bypass());

-- Support cases inherit the order's tenant scope; replies inherit the case.
DROP POLICY IF EXISTS store_tenant_read ON store_support_cases;
CREATE POLICY store_tenant_read ON store_support_cases FOR SELECT
  USING (app_current_tenant() IS NOT NULL AND organization_id = app_current_tenant());

DROP POLICY IF EXISTS store_tenant_read ON store_support_messages;
CREATE POLICY store_tenant_read ON store_support_messages FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM store_support_cases c
    WHERE c.id = case_id AND app_current_tenant() IS NOT NULL AND c.organization_id = app_current_tenant()
  ));

-- A reader can only ever SELECT; write policies are intentionally absent.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mednova_reader') THEN
    GRANT USAGE ON SCHEMA public TO mednova_reader;
    GRANT SELECT ON
      store_delivery_zones, store_coupons, store_addresses, store_orders,
      store_order_lines, store_order_events, storefront_promo_events,
      store_support_cases, store_support_messages
      TO mednova_reader;
  END IF;
END $$;

COMMIT;
