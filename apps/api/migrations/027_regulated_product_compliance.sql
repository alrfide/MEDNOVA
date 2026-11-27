BEGIN;

-- Regulated-product compliance gate. This is a NEW layer on top of the
-- existing operational safety rules; it does not rewrite FEFO, expiry
-- exclusion, suspension-on-transaction, or the published-only storefront.
-- Every value here is explicitly entered/approved by an operator. The local
-- enrichment engine may suggest a value but can never set or clear one.

ALTER TABLE products ADD COLUMN IF NOT EXISTS rx_required boolean NOT NULL DEFAULT false;
ALTER TABLE products ADD COLUMN IF NOT EXISTS controlled_schedule text NOT NULL DEFAULT 'none'
  CHECK (controlled_schedule IN ('none','controlled','narcotic','psychotropic'));
ALTER TABLE products ADD COLUMN IF NOT EXISTS registration_status text NOT NULL DEFAULT 'unverified'
  CHECK (registration_status IN ('unverified','verified','expired','rejected'));
ALTER TABLE products ADD COLUMN IF NOT EXISTS registration_expiry date;
ALTER TABLE products ADD COLUMN IF NOT EXISTS device_class text
  CHECK (device_class IS NULL OR device_class IN ('I','IIa','IIb','III','IVD'));
ALTER TABLE products ADD COLUMN IF NOT EXISTS udi_di text;
ALTER TABLE products ADD COLUMN IF NOT EXISTS leaflet_required boolean NOT NULL DEFAULT false;
ALTER TABLE products ADD COLUMN IF NOT EXISTS warnings text;
ALTER TABLE products ADD COLUMN IF NOT EXISTS suspension_reason text;
ALTER TABLE products ADD COLUMN IF NOT EXISTS suspended_at timestamptz;
ALTER TABLE products ADD COLUMN IF NOT EXISTS suspended_by uuid REFERENCES app_users(id);

-- UDI-DI is the device identifier: it must be unique when present.
CREATE UNIQUE INDEX IF NOT EXISTS idx_products_udi_di ON products(udi_di) WHERE udi_di IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_products_registration_expiry ON products(registration_expiry)
  WHERE registration_expiry IS NOT NULL;

ALTER TABLE manufacturers ADD COLUMN IF NOT EXISTS license_status text NOT NULL DEFAULT 'unverified'
  CHECK (license_status IN ('unverified','verified','expired','rejected'));
ALTER TABLE manufacturers ADD COLUMN IF NOT EXISTS license_expiry date;
ALTER TABLE manufacturers ADD COLUMN IF NOT EXISTS license_verified_at timestamptz;
ALTER TABLE manufacturers ADD COLUMN IF NOT EXISTS license_verified_by uuid REFERENCES app_users(id);

ALTER TABLE batches ADD COLUMN IF NOT EXISTS receiving_temperature_min numeric(6,2);
ALTER TABLE batches ADD COLUMN IF NOT EXISTS receiving_temperature_max numeric(6,2);
ALTER TABLE batches ADD COLUMN IF NOT EXISTS cold_excursion boolean NOT NULL DEFAULT false;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS cold_excursion_resolved_at timestamptz;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS cold_excursion_resolved_by uuid REFERENCES app_users(id);
CREATE INDEX IF NOT EXISTS idx_batches_cold_excursion ON batches(cold_excursion) WHERE cold_excursion;

-- Approved, versioned documents. Public readers only ever see approved/public
-- rows; drafts and rejected versions remain in the admin queue.
CREATE TABLE IF NOT EXISTS product_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  doc_type text NOT NULL CHECK (doc_type IN ('leaflet','ifu','sds','certificate','registration','other')),
  language text NOT NULL DEFAULT 'ar' CHECK (language IN ('ar','en')),
  version text NOT NULL DEFAULT '1',
  title text,
  url text NOT NULL,
  effective_from date,
  effective_to date,
  approval_status text NOT NULL DEFAULT 'draft'
    CHECK (approval_status IN ('draft','approved','rejected','superseded')),
  public_visible boolean NOT NULL DEFAULT false,
  uploaded_by uuid REFERENCES app_users(id),
  approved_by uuid REFERENCES app_users(id),
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from),
  UNIQUE(product_id, doc_type, language, version)
);
CREATE INDEX IF NOT EXISTS idx_product_documents_public ON product_documents(product_id, approval_status, public_visible);

-- Rx / controlled dispensing needs a named, approved authorisation before a
-- sales order may be placed or confirmed. It is auditable and time-bounded.
CREATE TABLE IF NOT EXISTS controlled_dispense_authorizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  order_id uuid REFERENCES sales_orders(id) ON DELETE SET NULL,
  patient_ref text,
  prescriber text,
  authorization_ref text NOT NULL,
  decision text NOT NULL DEFAULT 'pending' CHECK (decision IN ('pending','approved','rejected')),
  requested_by uuid REFERENCES app_users(id),
  approver_id uuid REFERENCES app_users(id),
  decided_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_controlled_auth_product ON controlled_dispense_authorizations(product_id, decision, expires_at);

-- A product is non-compliant when its registration/licence is invalid, a
-- required leaflet is not published, or a cold-chain excursion is unresolved.
-- Kept as a separate view so vw_sellable_stock stays untouched.
CREATE OR REPLACE VIEW vw_noncompliant_products AS
SELECT product_id, reasons FROM (
SELECT p.id AS product_id,
       array_remove(ARRAY[
         CASE WHEN p.registration_status IN ('expired','rejected')
                   OR (p.registration_expiry IS NOT NULL AND p.registration_expiry < CURRENT_DATE)
              THEN 'REGISTRATION_INVALID' END,
         CASE WHEN m.id IS NOT NULL AND (
                   m.license_status IN ('expired','rejected')
                   OR (m.license_expiry IS NOT NULL AND m.license_expiry < CURRENT_DATE))
              THEN 'MANUFACTURER_LICENSE_INVALID' END,
         CASE WHEN p.leaflet_required AND NOT EXISTS (
                   SELECT 1 FROM product_documents d
                   WHERE d.product_id = p.id
                     AND d.doc_type IN ('leaflet','ifu')
                     AND d.approval_status = 'approved'
                     AND d.public_visible = true
                     AND (d.effective_from IS NULL OR d.effective_from <= CURRENT_DATE)
                     AND (d.effective_to IS NULL OR d.effective_to >= CURRENT_DATE))
              THEN 'REQUIRED_LEAFLET_MISSING' END,
         CASE WHEN EXISTS (
                   SELECT 1 FROM batches b
                   WHERE b.product_id = p.id
                     AND b.cold_excursion = true
                     AND b.cold_excursion_resolved_at IS NULL)
              THEN 'COLD_CHAIN_EXCURSION_UNRESOLVED' END
       ], NULL) AS reasons
FROM products p
LEFT JOIN manufacturers m ON m.id = p.manufacturer_id
) t WHERE cardinality(reasons) > 0;

ALTER TABLE product_documents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS product_document_read ON product_documents;
CREATE POLICY product_document_read ON product_documents FOR SELECT
  USING ((approval_status = 'approved' AND public_visible = true) OR app_tenant_bypass());
DROP POLICY IF EXISTS product_document_write ON product_documents;
CREATE POLICY product_document_write ON product_documents FOR ALL
  USING (app_tenant_bypass()) WITH CHECK (app_tenant_bypass());

ALTER TABLE controlled_dispense_authorizations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS controlled_auth_access ON controlled_dispense_authorizations;
CREATE POLICY controlled_auth_access ON controlled_dispense_authorizations FOR ALL
  USING (app_tenant_bypass()) WITH CHECK (app_tenant_bypass());

COMMIT;
