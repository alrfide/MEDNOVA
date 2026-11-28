-- MEDNOVA PostgreSQL schema v2: normalized persistent core.
-- Apply to a fresh database only. For existing installations, review and create a migration.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE app_users (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), username text NOT NULL UNIQUE, full_name text NOT NULL,
 email text UNIQUE, phone text UNIQUE, password_hash text NOT NULL,
 role text NOT NULL CHECK(role IN ('admin','accountant','warehouse','sales','buyer')),
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','disabled','locked')),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE organizations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL,
 type text NOT NULL CHECK(type IN ('pharmacy','hospital','clinic','medical_center','supplier','other')),
 registration_no text, tax_no text, phone text, email text, address text,
 credit_limit numeric(14,2) NOT NULL DEFAULT 0 CHECK(credit_limit>=0), active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(type,registration_no)
);
CREATE TABLE user_organizations(user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE, organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, PRIMARY KEY(user_id,organization_id));
CREATE TABLE warehouses(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text NOT NULL UNIQUE, name text NOT NULL, address text, active boolean NOT NULL DEFAULT true);
CREATE TABLE user_warehouses(user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE, warehouse_id uuid NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE, PRIMARY KEY(user_id,warehouse_id));
CREATE TABLE categories(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL UNIQUE, parent_id uuid REFERENCES categories(id));
CREATE TABLE products(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sku text NOT NULL UNIQUE, barcode text UNIQUE, name text NOT NULL, generic_name text, category_id uuid REFERENCES categories(id), unit text NOT NULL DEFAULT 'piece', pack_size numeric(12,3) NOT NULL DEFAULT 1 CHECK(pack_size>0), dosage_form text, concentration text, manufacturer text, active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE product_prices(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), product_id uuid NOT NULL REFERENCES products(id), organization_id uuid REFERENCES organizations(id), tier text, price numeric(14,2) NOT NULL CHECK(price>=0), currency char(3) NOT NULL DEFAULT 'YER', valid_from date NOT NULL DEFAULT CURRENT_DATE, valid_to date, CHECK(valid_to IS NULL OR valid_to>=valid_from));
CREATE TABLE batches(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), product_id uuid NOT NULL REFERENCES products(id), batch_no text NOT NULL, expiry_date date, unit_cost numeric(14,2) CHECK(unit_cost>=0), supplier_id uuid REFERENCES organizations(id), UNIQUE(product_id,batch_no));
CREATE TABLE stock_balances(warehouse_id uuid NOT NULL REFERENCES warehouses(id), batch_id uuid NOT NULL REFERENCES batches(id), quantity numeric(14,3) NOT NULL DEFAULT 0 CHECK(quantity>=0), reserved numeric(14,3) NOT NULL DEFAULT 0 CHECK(reserved>=0 AND reserved<=quantity), PRIMARY KEY(warehouse_id,batch_id));
CREATE TABLE stock_movements(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), warehouse_id uuid NOT NULL REFERENCES warehouses(id), batch_id uuid NOT NULL REFERENCES batches(id), type text NOT NULL CHECK(type IN ('receipt','issue','transfer_out','transfer_in','adjustment','return')), quantity numeric(14,3) NOT NULL CHECK(quantity>0), reference_type text, reference_id uuid, notes text, actor_id uuid REFERENCES app_users(id), created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE purchase_orders(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_no text NOT NULL UNIQUE, supplier_id uuid NOT NULL REFERENCES organizations(id), warehouse_id uuid NOT NULL REFERENCES warehouses(id), status text NOT NULL CHECK(status IN ('draft','submitted','approved','part_received','received','cancelled')), currency char(3) NOT NULL DEFAULT 'YER', created_by uuid REFERENCES app_users(id), created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE purchase_order_lines(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), purchase_order_id uuid NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE, product_id uuid NOT NULL REFERENCES products(id), quantity numeric(14,3) NOT NULL CHECK(quantity>0), received_quantity numeric(14,3) NOT NULL DEFAULT 0 CHECK(received_quantity>=0 AND received_quantity<=quantity), unit_cost numeric(14,2) NOT NULL CHECK(unit_cost>=0));
CREATE TABLE sales_orders(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_no text NOT NULL UNIQUE, buyer_id uuid NOT NULL REFERENCES organizations(id), warehouse_id uuid NOT NULL REFERENCES warehouses(id), status text NOT NULL CHECK(status IN ('submitted','confirmed','picking','shipped','delivered','cancelled')), created_by uuid REFERENCES app_users(id), created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE sales_order_lines(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL REFERENCES sales_orders(id) ON DELETE CASCADE, product_id uuid NOT NULL REFERENCES products(id), quantity numeric(14,3) NOT NULL CHECK(quantity>0), unit_price numeric(14,2) NOT NULL CHECK(unit_price>=0));
CREATE TABLE invoices(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), invoice_no text NOT NULL UNIQUE, organization_id uuid NOT NULL REFERENCES organizations(id), order_id uuid REFERENCES sales_orders(id), type text NOT NULL CHECK(type IN ('sales','purchase')), total numeric(14,2) NOT NULL CHECK(total>=0), paid numeric(14,2) NOT NULL DEFAULT 0 CHECK(paid>=0 AND paid<=total), status text NOT NULL CHECK(status IN ('draft','unpaid','partial','paid','void')), issued_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE payments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), invoice_id uuid NOT NULL REFERENCES invoices(id), amount numeric(14,2) NOT NULL CHECK(amount>0), method text, reference text, status text NOT NULL CHECK(status IN ('pending_review','approved','rejected')), recorded_by uuid REFERENCES app_users(id), created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE warehouse_transfers(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), transfer_no text NOT NULL UNIQUE, from_warehouse uuid NOT NULL REFERENCES warehouses(id), to_warehouse uuid NOT NULL REFERENCES warehouses(id), status text NOT NULL CHECK(status IN ('draft','approved','in_transit','received','cancelled')), created_by uuid REFERENCES app_users(id), created_at timestamptz NOT NULL DEFAULT now(), CHECK(from_warehouse<>to_warehouse));
CREATE TABLE transfer_lines(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), transfer_id uuid NOT NULL REFERENCES warehouse_transfers(id) ON DELETE CASCADE, batch_id uuid NOT NULL REFERENCES batches(id), quantity numeric(14,3) NOT NULL CHECK(quantity>0));
CREATE TABLE returns(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), return_no text NOT NULL UNIQUE, source_invoice_id uuid REFERENCES invoices(id), organization_id uuid NOT NULL REFERENCES organizations(id), status text NOT NULL CHECK(status IN ('draft','requested','approved','rejected','received','closed')), created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE return_lines(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), return_id uuid NOT NULL REFERENCES returns(id) ON DELETE CASCADE, batch_id uuid NOT NULL REFERENCES batches(id), quantity numeric(14,3) NOT NULL CHECK(quantity>0), disposition text NOT NULL CHECK(disposition IN ('quarantine','restock','discard')));
CREATE TABLE audit_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_id uuid REFERENCES app_users(id), action text NOT NULL, entity_type text NOT NULL, entity_id uuid, metadata jsonb NOT NULL DEFAULT '{}'::jsonb, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE auth_sessions(id uuid PRIMARY PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE, token_hash text NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, last_seen_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz, CHECK(expires_at>created_at));
CREATE TABLE idempotency_keys(key text PRIMARY KEY, scope text NOT NULL, response jsonb, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE notifications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid REFERENCES app_users(id) ON DELETE CASCADE, title text NOT NULL, body text, read_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX idx_batch_expiry ON batches(expiry_date);
CREATE INDEX idx_stock_movement_batch_time ON stock_movements(batch_id,created_at);
CREATE INDEX idx_orders_buyer_time ON sales_orders(buyer_id,created_at);
CREATE INDEX idx_invoice_org_status ON invoices(organization_id,status);
CREATE INDEX idx_sessions_user_expiry ON auth_sessions(user_id,expires_at) WHERE revoked_at IS NULL;
CREATE INDEX idx_audit_entity_time ON audit_events(entity_type,entity_id,created_at);
COMMIT;
