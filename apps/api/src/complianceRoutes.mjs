// Regulated-product compliance queue and document/authorisation workflows.
// Staff endpoints require a session + CSRF; the public document endpoint is
// read-only and returns approved, public, currently effective rows only.
import { z } from 'zod';

const uuid = z.string().uuid();
const fail = (res, status, error) => res.status(status).json({ error });
const safeUrl = (value) => {
  const url = String(value || '').trim();
  // No protocol-relative `//host`, backslash tricks, data: URIs or markup.
  return /^https?:\/\/[^\s<>"'\\]+$/i.test(url) || /^\/(?![\/\\])[^\s<>"'\\]*$/.test(url) ? url : '';
};
const audit = (client, actorId, action, entityType, entityId, metadata) =>
  client.query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
    [actorId, action, entityType, entityId, JSON.stringify(metadata || {})]);

export function registerComplianceRoutes({ app, auth, allow, query, withTransaction }) {
  const staff = [auth, allow('admin', 'warehouse', 'sales')];
  const admin = [auth, allow('admin')];
  const guarded = (handler) => async (req, res, next) => {
    try { await handler(req, res, next); }
    catch (e) {
      if (!res.headersSent) return fail(res, Number(e?.status) || 500, e?.code || e?.message || 'COMPLIANCE_REQUEST_FAILED');
    }
  };

  // ---------------------------------------------------------------------------
  // Compliance queue — one row per product with a blocking or pending reason.
  // ---------------------------------------------------------------------------
  app.get('/api/admin/compliance/queue', ...staff, guarded(async (_req, res) => {
    const rows = (await query(`SELECT p.id, p.sku, p.name, p.rx_required, p.controlled_schedule,
        p.registration_no, p.registration_status, p.registration_expiry, p.device_class, p.udi_di,
        p.leaflet_required, p.status AS product_status, p.suspension_reason, p.suspended_at,
        nc.reasons,
        m.name AS manufacturer_name, m.license_no, m.license_status, m.license_expiry,
        (SELECT count(*)::int FROM batches b WHERE b.product_id=p.id AND b.cold_excursion AND b.cold_excursion_resolved_at IS NULL) AS open_excursions,
        (SELECT count(*)::int FROM product_documents d WHERE d.product_id=p.id AND d.approval_status='approved' AND d.public_visible=true) AS published_documents
      FROM vw_noncompliant_products nc JOIN products p ON p.id=nc.product_id
      LEFT JOIN manufacturers m ON m.id=p.manufacturer_id
      ORDER BY array_length(nc.reasons,1) DESC NULLS LAST, p.name LIMIT 300`)).rows;
    res.json({ items: rows });
  }));

  app.post('/api/admin/compliance/products/:id/verify-registration', ...admin, guarded(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_PRODUCT_ID');
    const parsed = z.object({
      status: z.enum(['verified', 'unverified', 'expired', 'rejected']),
      expiry: z.string().date().nullable().optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_REGISTRATION_VERIFICATION');
    const product = (await query(`UPDATE products SET registration_status=$2, registration_expiry=COALESCE($3, registration_expiry), updated_at=now()
      WHERE id=$1 RETURNING id,sku,registration_status,registration_expiry`,
      [req.params.id, parsed.data.status, parsed.data.expiry ?? null])).rows[0];
    if (!product) return fail(res, 404, 'PRODUCT_NOT_FOUND');
    await query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
      [req.user.sub, 'registration_verified', 'product', req.params.id, parsed.data]);
    res.json({ product });
  }));

  app.post('/api/admin/compliance/manufacturers/:id/verify', ...admin, guarded(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_MANUFACTURER_ID');
    const parsed = z.object({
      status: z.enum(['verified', 'unverified', 'expired', 'rejected']),
      expiry: z.string().date().nullable().optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_LICENSE_VERIFICATION');
    const item = (await query(`UPDATE manufacturers SET license_status=$2, license_expiry=COALESCE($3, license_expiry),
      license_verified_at=now(), license_verified_by=$4 WHERE id=$1 RETURNING id,name,license_status,license_expiry,license_verified_at`,
      [req.params.id, parsed.data.status, parsed.data.expiry ?? null, req.user.sub])).rows[0];
    if (!item) return fail(res, 404, 'MANUFACTURER_NOT_FOUND');
    await query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
      [req.user.sub, 'manufacturer_license_verified', 'manufacturer', req.params.id, parsed.data]);
    res.json({ item });
  }));

  // Cold-chain excursion is a factual event: it quarantines the batch with a
  // reason/actor/timestamp. Resolution is a separate, audited release decision;
  // it never silently returns stock to the sellable pool.
  app.post('/api/admin/compliance/batches/:id/excursion', ...staff, guarded(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_BATCH_ID');
    const parsed = z.object({
      minTemperature: z.number().nullable().optional(),
      maxTemperature: z.number().nullable().optional(),
      reason: z.string().trim().min(3).max(500),
    }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_EXCURSION');
    const created = await withTransaction(async (client) => {
      const batch = (await client.query(`UPDATE batches SET cold_excursion=true, cold_excursion_resolved_at=NULL,
        cold_excursion_resolved_by=NULL, receiving_temperature_min=COALESCE($2, receiving_temperature_min),
        receiving_temperature_max=COALESCE($3, receiving_temperature_max),
        status='quarantined', status_reason=$4, status_at=now(), status_by=$5
        WHERE id=$1 RETURNING id,batch_no,product_id,status,status_reason,cold_excursion`,
        [req.params.id, parsed.data.minTemperature ?? null, parsed.data.maxTemperature ?? null,
          parsed.data.reason, req.user.sub])).rows[0];
      if (!batch) return null;
      await audit(client, req.user.sub, 'cold_chain_excursion', 'batch', batch.id, parsed.data);
      return batch;
    });
    if (!created) return fail(res, 404, 'BATCH_NOT_FOUND');
    res.status(201).json({ batch: created });
  }));

  app.post('/api/admin/compliance/batches/:id/excursion/resolve', ...admin, guarded(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_BATCH_ID');
    const parsed = z.object({ decision: z.string().trim().min(3).max(500) }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_EXCURSION_RESOLUTION');
    const created = await withTransaction(async (client) => {
      const batch = (await client.query(`UPDATE batches SET cold_excursion_resolved_at=now(), cold_excursion_resolved_by=$2,
        status_reason=$3, status_at=now(), status_by=$2
        WHERE id=$1 AND cold_excursion=true RETURNING id,batch_no,product_id,cold_excursion_resolved_at`,
        [req.params.id, req.user.sub, parsed.data.decision])).rows[0];
      if (!batch) return null;
      await audit(client, req.user.sub, 'cold_chain_excursion_resolved', 'batch', batch.id, parsed.data);
      return batch;
    });
    if (!created) return fail(res, 404, 'OPEN_EXCURSION_NOT_FOUND');
    res.json({ batch: created });
  }));

  // ---------------------------------------------------------------------------
  // Versioned documents. Only approved + public rows reach guests.
  // ---------------------------------------------------------------------------
  app.get('/api/admin/compliance/documents', ...staff, guarded(async (_req, res) => {
    const rows = (await query(`SELECT d.*, p.sku, p.name AS product_name FROM product_documents d
      JOIN products p ON p.id=d.product_id ORDER BY d.created_at DESC LIMIT 300`)).rows;
    res.json({ items: rows });
  }));

  app.get('/api/admin/compliance/products/:id/documents', ...staff, guarded(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_PRODUCT_ID');
    const rows = (await query(`SELECT * FROM product_documents WHERE product_id=$1
      ORDER BY doc_type, language, version DESC`, [req.params.id])).rows;
    res.json({ items: rows });
  }));

  app.post('/api/admin/compliance/products/:id/documents', ...staff, guarded(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_PRODUCT_ID');
    const parsed = z.object({
      docType: z.enum(['leaflet', 'ifu', 'sds', 'certificate', 'registration', 'other']),
      language: z.enum(['ar', 'en']).default('ar'),
      version: z.string().trim().min(1).max(20).default('1'),
      title: z.string().trim().max(200).optional(),
      url: z.string().trim().min(1).max(500),
      effectiveFrom: z.string().date().nullable().optional(),
      effectiveTo: z.string().date().nullable().optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_DOCUMENT');
    const url = safeUrl(parsed.data.url);
    if (!url) return fail(res, 400, 'INVALID_DOCUMENT_URL');
    const d = parsed.data;
    try {
      const item = (await query(`INSERT INTO product_documents(product_id,doc_type,language,version,title,url,
        effective_from,effective_to,uploaded_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [req.params.id, d.docType, d.language, d.version, d.title || null, url,
          d.effectiveFrom || null, d.effectiveTo || null, req.user.sub])).rows[0];
      await query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
        [req.user.sub, 'product_document_uploaded', 'product_document', item.id, { productId: req.params.id, docType: d.docType, version: d.version }]);
      res.status(201).json({ item });
    } catch (e) { return fail(res, e?.code === '23505' ? 409 : 500, e?.code === '23505' ? 'DOCUMENT_VERSION_EXISTS' : 'DOCUMENT_CREATE_FAILED'); }
  }));

  app.patch('/api/admin/compliance/documents/:id', ...admin, guarded(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_DOCUMENT_ID');
    const parsed = z.object({
      approvalStatus: z.enum(['draft', 'approved', 'rejected', 'superseded']),
      publicVisible: z.boolean().optional(),
      title: z.string().trim().max(200).nullable().optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_DOCUMENT_DECISION');
    const d = parsed.data;
    const item = (await query(`UPDATE product_documents SET approval_status=$2,
      public_visible=COALESCE($3, public_visible), title=COALESCE($4, title),
      approved_by=CASE WHEN $2='approved' THEN $5 ELSE approved_by END,
      approved_at=CASE WHEN $2='approved' THEN now() ELSE approved_at END,
      updated_at=now() WHERE id=$1 RETURNING *`,
      [req.params.id, d.approvalStatus, d.publicVisible ?? null, d.title ?? null, req.user.sub])).rows[0];
    if (!item) return fail(res, 404, 'DOCUMENT_NOT_FOUND');
    await query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
      [req.user.sub, 'product_document_reviewed', 'product_document', item.id, { approvalStatus: d.approvalStatus, publicVisible: item.public_visible }]);
    res.json({ item });
  }));

  app.get('/api/store/products/:id/documents', guarded(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_PRODUCT_ID');
    const rows = (await query(`SELECT doc_type,language,version,title,url,effective_from,effective_to
      FROM product_documents WHERE product_id=$1 AND approval_status='approved' AND public_visible=true
        AND (effective_from IS NULL OR effective_from <= CURRENT_DATE)
        AND (effective_to IS NULL OR effective_to >= CURRENT_DATE)
      ORDER BY doc_type, language, version DESC LIMIT 50`, [req.params.id])).rows;
    res.json({ items: rows });
  }));

  // ---------------------------------------------------------------------------
  // Rx / controlled dispensing authorisations.
  // ---------------------------------------------------------------------------
  app.get('/api/admin/compliance/authorizations', ...staff, guarded(async (req, res) => {
    const productId = String(req.query.productId || '').trim();
    const status = String(req.query.status || '').trim();
    const clauses = [];
    const params = [];
    if (productId && uuid.safeParse(productId).success) { params.push(productId); clauses.push(`a.product_id=$${params.length}`); }
    if (['pending', 'approved', 'rejected'].includes(status)) { params.push(status); clauses.push(`a.decision=$${params.length}`); }
    const rows = (await query(`SELECT a.*, p.sku, p.name AS product_name FROM controlled_dispense_authorizations a
      JOIN products p ON p.id=a.product_id ${clauses.length ? 'WHERE ' + clauses.join(' AND ') : ''}
      ORDER BY a.created_at DESC LIMIT 200`, params)).rows;
    res.json({ items: rows });
  }));

  app.post('/api/admin/compliance/authorizations', ...staff, guarded(async (req, res) => {
    const parsed = z.object({
      productId: uuid,
      orderId: uuid.nullable().optional(),
      patientRef: z.string().trim().max(120).optional(),
      prescriber: z.string().trim().max(200).optional(),
      authorizationRef: z.string().trim().min(3).max(200),
      expiresAt: z.string().datetime().nullable().optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_AUTHORIZATION');
    const d = parsed.data;
    const item = (await query(`INSERT INTO controlled_dispense_authorizations(product_id,order_id,patient_ref,prescriber,
      authorization_ref,decision,requested_by,expires_at) VALUES($1,$2,$3,$4,$5,'pending',$6,$7) RETURNING *`,
      [d.productId, d.orderId || null, d.patientRef || null, d.prescriber || null, d.authorizationRef,
        req.user.sub, d.expiresAt || null])).rows[0];
    await query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
      [req.user.sub, 'dispense_authorization_requested', 'dispense_authorization', item.id, { productId: d.productId }]);
    res.status(201).json({ item });
  }));

  app.post('/api/admin/compliance/authorizations/:id/decision', ...admin, guarded(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_AUTHORIZATION_ID');
    const parsed = z.object({ decision: z.enum(['approved', 'rejected']), note: z.string().trim().max(500).optional() }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_AUTHORIZATION_DECISION');
    const item = (await query(`UPDATE controlled_dispense_authorizations SET decision=$2, approver_id=$3, decided_at=now()
      WHERE id=$1 AND decision='pending' RETURNING *`, [req.params.id, parsed.data.decision, req.user.sub])).rows[0];
    if (!item) return fail(res, 409, 'AUTHORIZATION_NOT_PENDING');
    await query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
      [req.user.sub, 'dispense_authorization_decided', 'dispense_authorization', item.id, parsed.data]);
    res.json({ item });
  }));
}
