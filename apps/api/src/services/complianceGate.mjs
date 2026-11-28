// Regulated-product compliance gate. This is deliberately a separate service:
// FEFO, expiry exclusion and the sellable-stock view stay untouched, and every
// decision here is based on explicit operator-approved database values.

export const COMPLIANCE_CODES = Object.freeze({
  PRODUCT_NOT_FOUND: 'PRODUCT_NOT_FOUND',
  REGISTRATION_INVALID: 'REGISTRATION_INVALID',
  MANUFACTURER_LICENSE_INVALID: 'MANUFACTURER_LICENSE_INVALID',
  REQUIRED_LEAFLET_MISSING: 'REQUIRED_LEAFLET_MISSING',
  COLD_CHAIN_EXCURSION_UNRESOLVED: 'COLD_CHAIN_EXCURSION_UNRESOLVED',
  DEVICE_UDI_REQUIRED: 'DEVICE_UDI_REQUIRED',
  RX_AUTHORIZATION_REQUIRED: 'RX_AUTHORIZATION_REQUIRED',
  CONTROLLED_SUBSTANCE_NOT_APPROVED: 'CONTROLLED_SUBSTANCE_NOT_APPROVED',
});

const blocked = (code, productId, status = 409) =>
  Object.assign(new Error(code), { status, code, productId });

// GS1 check digit for GTIN-8/12/13/14. Non-GTIN codes (internal, QR, Code128)
// are not validated here; the UDI-DI check is applied separately for devices.
export function isGtinValid(value) {
  const digits = String(value || '').replace(/\D/g, '');
  if (![8, 12, 13, 14].includes(digits.length)) return false;
  let sum = 0;
  for (let i = digits.length - 2; i >= 0; i -= 1) {
    const digit = Number(digits[i]);
    sum += digit * ((digits.length - 2 - i) % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10 === Number(digits.at(-1));
}

const COMPLIANCE_SELECT = `
  SELECT p.id::text AS id, p.rx_required, p.controlled_schedule, p.registration_status,
         p.registration_expiry::text AS registration_expiry, p.device_class, p.udi_di, p.leaflet_required,
         m.id IS NOT NULL AS has_manufacturer, m.license_status, m.license_expiry::text AS license_expiry,
         (SELECT count(*)::int FROM product_documents d
           WHERE d.product_id = p.id
             AND d.doc_type IN ('leaflet','ifu')
             AND d.approval_status = 'approved'
             AND d.public_visible = true
             AND (d.effective_from IS NULL OR d.effective_from <= CURRENT_DATE)
             AND (d.effective_to IS NULL OR d.effective_to >= CURRENT_DATE)) AS approved_documents,
         (SELECT count(*)::int FROM batches b
           WHERE b.product_id = p.id
             AND b.cold_excursion = true
             AND b.cold_excursion_resolved_at IS NULL) AS open_excursions
  FROM products p LEFT JOIN manufacturers m ON m.id = p.manufacturer_id
  WHERE p.id = ANY($1::uuid[])`;

const AUTHORIZATION_SELECT = `
  SELECT 1 FROM controlled_dispense_authorizations a
  WHERE a.product_id = $1 AND a.decision = 'approved'
    AND (a.expires_at IS NULL OR a.expires_at > now())
  LIMIT 1`;

/**
 * Throw the first blocking compliance reason for any requested product.
 * Callers pass a PostgreSQL client (pool client or transaction client).
 * Options:
 *  - requireAuthorization: also require an approved Rx/controlled authorisation.
 */
export async function assertProductsCompliant(client, productIds, options = {}) {
  const ids = [...new Set((productIds || []).map(String).filter(Boolean))];
  if (!ids.length) return [];
  const rows = (await client.query(COMPLIANCE_SELECT, [ids])).rows;
  if (rows.length !== ids.length) throw blocked(COMPLIANCE_CODES.PRODUCT_NOT_FOUND, null, 404);
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const id of ids) {
    const row = byId.get(id);
    const today = new Date().toISOString().slice(0, 10);
    if (['expired', 'rejected'].includes(row.registration_status)
      || (row.registration_expiry && String(row.registration_expiry).slice(0, 10) < today)) {
      throw blocked(COMPLIANCE_CODES.REGISTRATION_INVALID, id);
    }
    if (row.has_manufacturer && (
      ['expired', 'rejected'].includes(row.license_status)
      || (row.license_expiry && String(row.license_expiry).slice(0, 10) < today))) {
      throw blocked(COMPLIANCE_CODES.MANUFACTURER_LICENSE_INVALID, id);
    }
    if (row.leaflet_required && !row.approved_documents) {
      throw blocked(COMPLIANCE_CODES.REQUIRED_LEAFLET_MISSING, id);
    }
    if (row.open_excursions) {
      throw blocked(COMPLIANCE_CODES.COLD_CHAIN_EXCURSION_UNRESOLVED, id);
    }
    if (row.device_class && !row.udi_di) {
      throw blocked(COMPLIANCE_CODES.DEVICE_UDI_REQUIRED, id);
    }
    if (options.requireAuthorization && (row.rx_required || row.controlled_schedule !== 'none')) {
      const auth = await client.query(AUTHORIZATION_SELECT, [id]);
      if (!auth.rowCount) {
        throw blocked(row.rx_required
          ? COMPLIANCE_CODES.RX_AUTHORIZATION_REQUIRED
          : COMPLIANCE_CODES.CONTROLLED_SUBSTANCE_NOT_APPROVED, id);
      }
    }
  }
  return rows;
}

/** Helper for the public store: ids that must never appear in published reads. */
export async function nonCompliantProductIds(client) {
  const rows = (await client.query('SELECT product_id::text AS id FROM vw_noncompliant_products')).rows;
  return rows.map((row) => row.id);
}
