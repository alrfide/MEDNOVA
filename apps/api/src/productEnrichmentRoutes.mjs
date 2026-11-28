// Curated local product knowledge (PIM). Suggestions are deterministic and
// auditable; they prefill an editable draft and never bypass medical safety.
import { z } from 'zod';

const uuid = z.string().uuid();
const fail = (res, status, error) => res.status(status).json({ error });
const j = (value) => JSON.stringify(value ?? {});
// pg already parses jsonb columns into JS values. Only a literal null needs a
// fallback; primitives (including plain strings such as "معقم") must round-trip.
const parseJ = (value, fallback = {}) => {
  if (value === null || value === undefined) return fallback;
  return value;
};
const strArray = z.array(z.string().trim().min(1).max(120)).max(60);

const normalize = (value) => String(value || '')
  .toLowerCase()
  .replace(/[\u064B-\u065F\u0670]/g, '')
  .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/[ىي]/g, 'ي')
  .replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ')
  .trim().replace(/\s+/g, ' ');
const STOP = new Set(['ال', 'و', 'او', 'مع', 'من', 'في', 'على', 'for', 'with', 'and', 'medical', 'طبي', 'طبية']);
const tokens = (value) => normalize(value).split(' ').filter((t) => t.length > 1 && !STOP.has(t));

const scoreMatch = (query, entry) => {
  const q = normalize(query);
  if (!q) return 0;
  const names = [entry.canonical_name, entry.canonical_name_en, ...(entry.aliases || [])].map(normalize).filter(Boolean);
  for (const name of names) if (name === q) return 1;
  for (const name of names) if (name.includes(q) || q.includes(name)) return name.length <= 12 ? 0.82 : 0.88;
  const qt = new Set(tokens(query));
  if (!qt.size) return 0;
  let best = 0;
  for (const name of names) {
    const nt = new Set(tokens(name));
    const overlap = [...qt].filter((t) => nt.has(t)).length;
    if (!overlap) continue;
    const union = new Set([...qt, ...nt]).size || 1;
    best = Math.max(best, 0.42 + 0.45 * (overlap / union) + (overlap === qt.size ? 0.12 : 0));
  }
  return Math.min(best, 0.97);
};

export function registerProductEnrichmentRoutes({ app, auth, allow, query, withTransaction }) {
  const admin = [auth, allow('admin')];
  const readAll = [auth, allow('admin', 'accountant', 'warehouse', 'sales', 'buyer')];
  const guarded = (handler) => async (req, res, next) => {
    try { await handler(req, res, next); }
    catch (e) {
      if (!res.headersSent) return fail(res, Number(e?.status) || 500, e?.code || e?.message || 'ENRICHMENT_REQUEST_FAILED');
    }
  };
  const validId = (id, res) => {
    if (!uuid.safeParse(id).success) { fail(res, 400, 'INVALID_ID'); return false; }
    return true;
  };
  const audit = (actorId, action, entityType, entityId, metadata = {}) => query(
    'INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
    [actorId, action, entityType, uuid.safeParse(entityId).success ? entityId : null,
      uuid.safeParse(entityId).success ? metadata : { ...metadata, reference: entityId }],
  ).catch(() => {});
  const mapKnowledge = (row) => ({
    id: row.id, code: row.code,
    canonicalName: row.canonical_name, canonicalNameEn: row.canonical_name_en,
    aliases: row.aliases || [], profileCode: row.profile_code, productType: row.product_type,
    baseFields: parseJ(row.base_fields), profileValues: parseJ(row.profile_values),
    attributes: parseJ(row.attributes, []), confidence: Number(row.confidence),
    source: row.source, active: row.active, createdAt: row.created_at, updatedAt: row.updated_at,
  });

  const knowledgeSchema = z.object({
    code: z.string().trim().min(2).max(60).regex(/^[A-Za-z0-9_]+$/).transform((v) => v.toUpperCase()),
    canonicalName: z.string().trim().min(1).max(200),
    canonicalNameEn: z.string().trim().max(200).nullable().optional(),
    aliases: strArray.default([]),
    profileCode: z.string().trim().max(40).nullable().optional(),
    productType: z.enum(['medicine', 'consumable', 'device', 'asset', 'service', 'accessory', 'measure']).nullable().optional(),
    baseFields: z.record(z.any()).default({}),
    profileValues: z.record(z.any()).default({}),
    attributes: z.array(z.object({
      code: z.string().trim().min(1).max(80),
      label: z.string().trim().min(1).max(160),
      labelEn: z.string().trim().max(160).nullable().optional(),
      value: z.any().optional(), valueLabel: z.string().trim().max(200).nullable().optional(),
      unit: z.string().trim().max(60).nullable().optional(),
    })).max(40).default([]),
    confidence: z.number().min(0).max(1).default(0.9),
    source: z.string().trim().max(80).default('local_curated'),
    active: z.boolean().default(true),
  });
  const knowledgePatchSchema = knowledgeSchema.partial();
  const knowledgeColumns = {
    code: 'code', canonicalName: 'canonical_name', canonicalNameEn: 'canonical_name_en', aliases: 'aliases',
    profileCode: 'profile_code', productType: 'product_type', baseFields: 'base_fields',
    profileValues: 'profile_values', attributes: 'attributes', confidence: 'confidence', source: 'source', active: 'active',
  };

  app.get('/api/admin/product-knowledge', ...readAll, guarded(async (req, res) => {
    const q = String(req.query.q || '').trim();
    const profileCode = String(req.query.profileCode || '').trim();
    const where = []; const params = [];
    if (q) { params.push(`%${normalize(q)}%`); where.push(`(lower( canonical_name ) LIKE $${params.length} OR lower(COALESCE(canonical_name_en,'')) LIKE $${params.length} OR EXISTS (SELECT 1 FROM unnest(aliases) a WHERE lower(a) LIKE $${params.length}))`); }
    if (profileCode) { params.push(profileCode); where.push(`profile_code=$${params.length}`); }
    if (req.query.active !== 'false') where.push('active=true');
    const r = await query(`SELECT * FROM product_knowledge_entries ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY canonical_name`, params);
    res.json({ items: r.rows.map(mapKnowledge) });
  }));

  app.post('/api/admin/product-knowledge', ...admin, guarded(async (req, res) => {
    const parsed = knowledgeSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_KNOWLEDGE_ENTRY');
    const d = parsed.data;
    try {
      const r = await query(`INSERT INTO product_knowledge_entries
        (code,canonical_name,canonical_name_en,aliases,profile_code,product_type,base_fields,profile_values,attributes,confidence,source,active)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [d.code, d.canonicalName, d.canonicalNameEn || null, d.aliases, d.profileCode || null, d.productType || null,
        j(d.baseFields), j(d.profileValues), j(d.attributes), d.confidence, d.source, d.active]);
      await audit(req.user.sub, 'product_knowledge_created', 'product_knowledge_entry', r.rows[0].id, { code: d.code });
      res.status(201).json({ item: mapKnowledge(r.rows[0]) });
    } catch (e) { return fail(res, e?.code === '23505' ? 409 : 500, e?.code === '23505' ? 'KNOWLEDGE_CODE_EXISTS' : 'KNOWLEDGE_CREATE_FAILED'); }
  }));

  app.patch('/api/admin/product-knowledge/:id', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const parsed = knowledgePatchSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_KNOWLEDGE_UPDATE');
    // Partial() can apply schema defaults to absent keys; only touch what the
    // operator actually sent, and serialise JSONB columns explicitly.
    const keys = Object.keys(parsed.data).filter((key) => Object.prototype.hasOwnProperty.call(req.body, key) && !!knowledgeColumns[key]);
    if (!keys.length) return fail(res, 400, 'INVALID_KNOWLEDGE_UPDATE');
    const sets = []; const values = [];
    const jsonColumns = new Set(['baseFields', 'profileValues', 'attributes']);
    for (const key of keys) {
      values.push(jsonColumns.has(key) ? j(parsed.data[key]) : parsed.data[key]);
      sets.push(`${knowledgeColumns[key]}=$${values.length}`);
    }
    values.push(req.params.id);
    try {
      const r = await query(`UPDATE product_knowledge_entries SET ${sets.join(',')},updated_at=now() WHERE id=$${values.length} RETURNING *`, values);
      if (!r.rows.length) return fail(res, 404, 'KNOWLEDGE_ENTRY_NOT_FOUND');
      await audit(req.user.sub, 'product_knowledge_updated', 'product_knowledge_entry', req.params.id, { fields: keys });
      res.json({ item: mapKnowledge(r.rows[0]) });
    } catch (e) { return fail(res, e?.code === '23505' ? 409 : 500, e?.code === '23505' ? 'KNOWLEDGE_CODE_EXISTS' : 'KNOWLEDGE_UPDATE_FAILED'); }
  }));

  app.delete('/api/admin/product-knowledge/:id', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const r = await query('DELETE FROM product_knowledge_entries WHERE id=$1 RETURNING id,code', [req.params.id]);
    if (!r.rows.length) return fail(res, 404, 'KNOWLEDGE_ENTRY_NOT_FOUND');
    await audit(req.user.sub, 'product_knowledge_deleted', 'product_knowledge_entry', req.params.id, { code: r.rows[0].code });
    res.json({ deleted: true, id: req.params.id });
  }));

  // Deterministic name-driven suggestions. Nothing is written here; the user
  // accepts/edits the returned draft, and the eventual create is audited.
  app.post('/api/admin/product-knowledge/suggest', ...readAll, guarded(async (req, res) => {
    const parsed = z.object({
      name: z.string().trim().min(2).max(250),
      barcode: z.string().trim().max(80).optional(), sku: z.string().trim().max(80).optional(),
      limit: z.number().int().min(1).max(5).default(3),
    }).safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_SUGGESTION_REQUEST');
    const d = parsed.data;
    const entries = (await query('SELECT * FROM product_knowledge_entries WHERE active=true ORDER BY confidence DESC,canonical_name')).rows;
    const ranked = entries.map((entry) => ({ entry, score: scoreMatch(d.name, entry) }))
      .filter((x) => x.score >= 0.45).sort((a, b) => b.score - a.score).slice(0, d.limit);
    const profileIds = [...new Set(ranked.map((x) => x.entry.profile_code).filter(Boolean))];
    const fields = profileIds.length
      ? (await query(`SELECT f.*,p.code AS profile_code FROM profile_fields f JOIN product_profiles p ON p.id=f.profile_id
          WHERE p.code=ANY($1::text[]) AND f.active=true AND f.source<>'system' ORDER BY p.code,f.sort_order`, [profileIds])).rows
      : [];
    const matches = ranked.map(({ entry, score }) => {
      const values = parseJ(entry.profile_values);
      const coverage = fields.filter((f) => f.profile_code === entry.profile_code).map((f) => ({
        code: f.code, label: f.label, required: f.required, inputType: f.input_type,
        status: values[f.code] !== undefined && values[f.code] !== null && values[f.code] !== ''
          ? 'suggested' : f.default_value !== undefined && f.default_value !== null ? 'default'
            : f.required ? 'missing_required' : 'unknown',
        value: values[f.code] ?? f.default_value ?? null,
        reason: values[f.code] !== undefined ? 'من قاعدة المعرفة المحلية'
          : f.required ? 'مطلوب ويحتاج تأكيدك' : 'غير معروف — أضفه أو اتركه فارغاً',
      }));
      return {
        ...mapKnowledge(entry), score: Number(score.toFixed(3)),
        adjustedConfidence: Number((Number(entry.confidence) * score).toFixed(3)),
        coverage,
        missingRequired: coverage.filter((f) => f.status === 'missing_required').map((f) => f.code),
        customAttributes: parseJ(entry.attributes, []).map((a) => ({ ...a, source: 'enrichment', active: true })),
      };
    });
    res.json({ query: d.name, matches, suggestion: matches[0] || null, source: 'local_curated' });
  }));

  // Product-level attributes: edit/delete independently of the curated entry.
  const customAttrSchema = z.object({
    code: z.string().trim().min(1).max(80),
    label: z.string().trim().min(1).max(160),
    labelEn: z.string().trim().max(160).nullable().optional(),
    value: z.any().optional(), valueLabel: z.string().trim().max(200).nullable().optional(),
    unit: z.string().trim().max(60).nullable().optional(),
    source: z.enum(['manual', 'enrichment']).default('manual'),
    confidence: z.number().min(0).max(1).nullable().optional(),
    active: z.boolean().default(true),
  });
  const mapAttr = (row) => ({
    id: row.id, productId: row.product_id, code: row.code, label: row.label, labelEn: row.label_en,
    value: parseJ(row.value, null), valueLabel: row.value_label, unit: row.unit, source: row.source,
    confidence: row.confidence === null ? null : Number(row.confidence), active: row.active,
    createdAt: row.created_at, updatedAt: row.updated_at,
  });
  app.get('/api/admin/product-custom-attributes', ...readAll, guarded(async (req, res) => {
    const productId = String(req.query.productId || '');
    if (productId && !validId(productId, res)) return;
    const r = await query(`SELECT * FROM product_custom_attributes ${productId ? 'WHERE product_id=$1' : ''} ORDER BY product_id,code`, productId ? [productId] : []);
    res.json({ items: r.rows.map(mapAttr) });
  }));
  app.post('/api/admin/products/:id/custom-attributes', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const parsed = customAttrSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_CUSTOM_ATTRIBUTE');
    const d = parsed.data;
    const r = await query(`INSERT INTO product_custom_attributes
      (product_id,code,label,label_en,value,value_label,unit,source,confidence,active,created_by,updated_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11)
      ON CONFLICT(product_id,code) DO UPDATE SET label=EXCLUDED.label,label_en=EXCLUDED.label_en,
        value=EXCLUDED.value,value_label=EXCLUDED.value_label,unit=EXCLUDED.unit,
        source=EXCLUDED.source,confidence=EXCLUDED.confidence,active=EXCLUDED.active,
        updated_by=EXCLUDED.updated_by,updated_at=now() RETURNING *`,
    [req.params.id, d.code, d.label, d.labelEn || null, j(d.value ?? null), d.valueLabel || null, d.unit || null,
      d.source, d.confidence ?? null, d.active, req.user.sub]);
    await audit(req.user.sub, 'product_custom_attribute_saved', 'product', req.params.id, { code: d.code });
    res.status(201).json({ item: mapAttr(r.rows[0]) });
  }));
  app.patch('/api/admin/product-custom-attributes/:id', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const parsed = customAttrSchema.partial().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_CUSTOM_ATTRIBUTE_UPDATE');
    const map = { code: 'code', label: 'label', labelEn: 'label_en', value: 'value', valueLabel: 'value_label', unit: 'unit', source: 'source', confidence: 'confidence', active: 'active' };
    const keys = Object.keys(parsed.data).filter((key) => Object.prototype.hasOwnProperty.call(req.body, key) && !!map[key]);
    if (!keys.length) return fail(res, 400, 'INVALID_CUSTOM_ATTRIBUTE_UPDATE');
    const sets = []; const values = [];
    for (const key of keys) {
      values.push(key === 'value' ? j(parsed.data[key]) : parsed.data[key]);
      sets.push(`${map[key]}=$${values.length}`);
    }
    values.push(req.params.id, req.user.sub);
    const r = await query(`UPDATE product_custom_attributes SET ${sets.join(',')},updated_by=$${values.length},updated_at=now() WHERE id=$${values.length - 1} RETURNING *`, values);
    if (!r.rows.length) return fail(res, 404, 'CUSTOM_ATTRIBUTE_NOT_FOUND');
    await audit(req.user.sub, 'product_custom_attribute_updated', 'product', r.rows[0].product_id, { code: r.rows[0].code });
    res.json({ item: mapAttr(r.rows[0]) });
  }));
  app.delete('/api/admin/product-custom-attributes/:id', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const r = await query('DELETE FROM product_custom_attributes WHERE id=$1 RETURNING product_id,code', [req.params.id]);
    if (!r.rows.length) return fail(res, 404, 'CUSTOM_ATTRIBUTE_NOT_FOUND');
    await audit(req.user.sub, 'product_custom_attribute_deleted', 'product', r.rows[0].product_id, { code: r.rows[0].code });
    res.json({ deleted: true, id: req.params.id });
  }));

  app.get('/api/admin/product-enrichment/runs', ...readAll, guarded(async (req, res) => {
    const limit = Math.max(1, Math.min(Number(req.query.limit) || 50, 200));
    const r = await query(`SELECT r.*,p.name AS product_name,p.sku AS product_sku FROM product_enrichment_runs r
      LEFT JOIN products p ON p.id=r.product_id ORDER BY r.created_at DESC LIMIT $1`, [limit]);
    res.json({ items: r.rows.map((row) => ({
      id: row.id, productId: row.product_id, productName: row.product_name, productSku: row.product_sku,
      inputName: row.input_name, profileCode: row.profile_code, matchedCode: row.matched_code,
      suggestions: parseJ(row.suggestions), status: row.status, createdBy: row.created_by,
      resolvedBy: row.resolved_by, createdAt: row.created_at, resolvedAt: row.resolved_at,
    })) });
  }));
  app.post('/api/admin/product-enrichment/runs/:id/resolve', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const parsed = z.object({ status: z.enum(['accepted', 'dismissed']) }).safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_ENRICHMENT_RESOLUTION');
    const r = await query(`UPDATE product_enrichment_runs SET status=$2,resolved_by=$3,resolved_at=now()
      WHERE id=$1 AND status='suggested' RETURNING *`, [req.params.id, parsed.data.status, req.user.sub]);
    if (!r.rows.length) return fail(res, 404, 'ENRICHMENT_RUN_NOT_PENDING');
    await audit(req.user.sub, 'product_enrichment_resolved', 'product_enrichment_run', req.params.id, { status: parsed.data.status });
    res.json({ item: r.rows[0] });
  }));

  // Shared helper used by the smart product route: apply curated safety flags
  // only where the operator did not explicitly choose a value.
  app.locals.enrichmentBaseFields = async (client, code) => {
    if (!code) return {};
    const r = await client.query('SELECT base_fields,profile_values FROM product_knowledge_entries WHERE code=$1 AND active=true', [code.toUpperCase()]);
    if (!r.rows.length) return {};
    return { baseFields: parseJ(r.rows[0].base_fields), profileValues: parseJ(r.rows[0].profile_values) };
  };
  void withTransaction;
}
