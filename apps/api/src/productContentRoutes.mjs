// Rich product content authoring + privacy-safe storefront telemetry.
// Admin writes are audited and published through immutable snapshots; public
// traffic may only read published content and post bounded, anonymous events.
import { z } from 'zod';
import { createHash, randomBytes } from 'node:crypto';
import {
  MODULE_TYPES, EVENT_TYPES, validateConfig, allProductDocuments, approvedProductDocuments,
} from './services/productContent.mjs';

const uuid = z.string().uuid();
const fail = (res, status, error) => res.status(status).json({ error });
const bad = (code, status = 400) => Object.assign(new Error(code), { code, status });
const j = (value) => JSON.stringify(value ?? {});
const hashToken = (token) => createHash('sha256').update(String(token)).digest('hex');

export function registerProductContentRoutes({ app, auth, allow, query }) {
  const admin = [auth, allow('admin')];
  const readReports = [auth, allow('admin', 'accountant')];
  const guarded = (handler) => async (req, res) => {
    try { await handler(req, res); }
    catch (e) {
      if (!res.headersSent) return fail(res, Number(e?.status) || 500, e?.code || e?.message || 'CONTENT_REQUEST_FAILED');
    }
  };
  const validId = (id, res) => {
    if (!uuid.safeParse(id).success) { fail(res, 400, 'INVALID_ID'); return false; }
    return true;
  };
  // Audit loss is an operational failure, not a silent no-op: regulated
  // authoring actions must be traceable even when the audit insert fails.
  const audit = (actorId, action, entityId, metadata = {}) => query(
    'INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
    [actorId, action, 'product_content_module', entityId, metadata],
  ).catch((error) => console.error('MEDNOVA product-content audit write failed:', error?.message || 'unknown error'));
  const moduleInput = z.object({
    moduleType: z.enum(MODULE_TYPES),
    code: z.string().trim().min(1).max(60).regex(/^[A-Za-z0-9_-]+$/),
    title: z.string().trim().max(200).nullable().optional(),
    titleEn: z.string().trim().max(200).nullable().optional(),
    channelId: uuid.nullable().optional(),
    config: z.record(z.string(), z.any()),
    visible: z.boolean().optional(),
    sortOrder: z.number().int().min(-1000).max(1000).optional(),
  }).strict();

  const requireProduct = async (productId) => {
    const found = await query('SELECT id,sku,name FROM products WHERE id=$1', [productId]);
    if (!found.rowCount) throw bad('PRODUCT_NOT_FOUND', 404);
    return found.rows[0];
  };
  const requireModule = async (id) => {
    const found = await query('SELECT * FROM product_content_modules WHERE id=$1', [id]);
    if (!found.rowCount) throw bad('MODULE_NOT_FOUND', 404);
    return found.rows[0];
  };
  const revokeProductPreviews = (productId) => query(
    'UPDATE preview_tokens SET revoked_at=now() WHERE product_id=$1 AND revoked_at IS NULL', [productId],
  );

  // -------------------------------------------------------------------------
  // Admin authoring — drafts only. Guests never read these rows.
  // -------------------------------------------------------------------------
  app.get('/api/admin/products/:productId/content', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.productId, res)) return;
    await requireProduct(req.params.productId);
    const [items, documents] = await Promise.all([
      query('SELECT * FROM product_content_modules WHERE product_id=$1 ORDER BY sort_order,code', [req.params.productId]),
      allProductDocuments(query, req.params.productId),
    ]);
    res.json({ items: items.rows, documentIds: Object.keys(documents) });
  }));

  app.post('/api/admin/products/:productId/content', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.productId, res)) return;
    await requireProduct(req.params.productId);
    const parsed = moduleInput.safeParse(req.body);
    if (!parsed.success) throw bad('INVALID_CONTENT_MODULE');
    const documents = await allProductDocuments(query, req.params.productId);
    const config = validateConfig(parsed.data.moduleType, parsed.data.config, Object.keys(documents));
    const input = parsed.data;
    try {
      const created = await query(`INSERT INTO product_content_modules
        (product_id,channel_id,module_type,code,title,title_en,config,visible,sort_order,created_by,updated_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10) RETURNING *`,
      [req.params.productId, input.channelId || null, input.moduleType, input.code, input.title || null,
        input.titleEn || null, j(config), input.visible !== false, Number(input.sortOrder || 0), req.user.sub]);
      await audit(req.user.sub, 'product_content_created', created.rows[0].id, { productId: req.params.productId, moduleType: input.moduleType });
      res.status(201).json({ item: created.rows[0] });
    } catch (e) {
      if (e?.code === '23505') throw bad('DUPLICATE_MODULE_CODE', 409);
      throw e;
    }
  }));

  app.patch('/api/admin/product-content/:id', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const existing = await requireModule(req.params.id);
    const parsed = moduleInput.partial().strict().safeParse(req.body);
    if (!parsed.success) throw bad('INVALID_CONTENT_MODULE');
    const input = parsed.data;
    const type = input.moduleType || existing.module_type;
    const documents = await allProductDocuments(query, existing.product_id);
    // Changing the type revalidates the stored config too.
    const config = input.config !== undefined || input.moduleType
      ? validateConfig(type, input.config ?? existing.config, Object.keys(documents))
      : null;
    const map = {
      channelId: 'channel_id', moduleType: 'module_type', code: 'code', title: 'title',
      titleEn: 'title_en', visible: 'visible', sortOrder: 'sort_order',
    };
    const sets = []; const values = [];
    for (const [key, col] of Object.entries(map)) {
      if (input[key] === undefined) continue;
      values.push(key === 'channelId' ? (input[key] || null) : input[key]);
      sets.push(`${col}=$${values.length + 1}`);
    }
    if (config) { values.push(j(config)); sets.push(`config=$${values.length + 1}`); }
    if (!sets.length) throw bad('NO_CONTENT_CHANGES');
    let updated;
    try {
      updated = await query(`UPDATE product_content_modules SET ${sets.join(',')},updated_at=now() WHERE id=$1 RETURNING *`,
        [req.params.id, ...values]);
    } catch (e) {
      if (e?.code === '23505') throw bad('DUPLICATE_MODULE_CODE', 409);
      throw e;
    }
    await audit(req.user.sub, 'product_content_updated', req.params.id, { fields: Object.keys(input) });
    res.json({ item: updated.rows[0] });
  }));

  app.delete('/api/admin/product-content/:id', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const existing = await requireModule(req.params.id);
    await query('DELETE FROM product_content_modules WHERE id=$1', [req.params.id]);
    await revokeProductPreviews(existing.product_id);
    await audit(req.user.sub, 'product_content_deleted', req.params.id, { productId: existing.product_id });
    res.json({ deleted: true });
  }));

  app.post('/api/admin/product-content/:id/publish', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const existing = await requireModule(req.params.id);
    // Publication revalidates against currently approved, public documents.
    const documents = await approvedProductDocuments(query, existing.product_id);
    const config = validateConfig(existing.module_type, existing.config, Object.keys(documents));
    const version = Number(existing.published_version || 0) + 1;
    // Freeze every field the public view reads. Draft edits after this point
    // cannot change code, title, channel, order or visibility for guests.
    const updated = await query(`UPDATE product_content_modules SET status='published',published_config=$2,
      published_title=$3,published_title_en=$4,published_version=$5,published_at=now(),published_by=$6,
      published_module_type=$7,published_code=$8,published_channel_id=$9,published_sort_order=$10,
      published_visible=$11,updated_at=now()
      WHERE id=$1 RETURNING *`,
    [req.params.id, j(config), existing.title || null, existing.title_en || null, version, req.user.sub,
      existing.module_type, existing.code, existing.channel_id || null,
      Number(existing.sort_order || 0), existing.visible]);
    // A publish invalidates preview links for the product, like page publishing.
    await revokeProductPreviews(existing.product_id);
    await audit(req.user.sub, 'product_content_published', req.params.id, { version, productId: existing.product_id });
    res.json({ item: updated.rows[0] });
  }));

  app.post('/api/admin/product-content/:id/unpublish', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const existing = await requireModule(req.params.id);
    const updated = await query("UPDATE product_content_modules SET status='draft',updated_at=now() WHERE id=$1 RETURNING *", [req.params.id]);
    await revokeProductPreviews(existing.product_id);
    await audit(req.user.sub, 'product_content_unpublished', req.params.id, { productId: existing.product_id });
    res.json({ item: updated.rows[0] });
  }));

  app.post('/api/admin/product-content/:id/preview', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const existing = await requireModule(req.params.id);
    const token = randomBytes(24).toString('hex');
    // Scope the bearer credential to this module; other drafts stay private.
    await query(`INSERT INTO preview_tokens(token,product_id,module_id,created_by,expires_at)
      VALUES($1,$2,$3,$4,now() + interval '30 minutes')`,
    [hashToken(token), existing.product_id, existing.id, req.user.sub]);
    await audit(req.user.sub, 'product_content_preview_issued', req.params.id, { productId: existing.product_id });
    res.status(201).json({ token, url: `/store/preview/${token}`, expiresInMinutes: 30 });
  }));

  // -------------------------------------------------------------------------
  // Public telemetry — the only intentional unauthenticated write, and it is
  // deliberately non-business data: bounded tokens, no identity, no URL, no IP.
  // -------------------------------------------------------------------------
  const telemetryAttempts = new Map();
  const callerKey = (req) => {
    const ip = String(req.ip || req.headers['x-forwarded-for'] || 'local').slice(0, 80);
    const scope = process.env.NODE_ENV === 'production'
      ? '' : String(req.headers['x-test-client'] || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
    return `${ip}:${scope}`;
  };
  const telemetryLimited = (key) => {
    const now = Date.now();
    const entry = telemetryAttempts.get(key);
    if (!entry || entry.until < now) { telemetryAttempts.delete(key); return false; }
    return entry.count >= 40;
  };
  const noteTelemetry = (key) => {
    const now = Date.now();
    const entry = telemetryAttempts.get(key);
    if (!entry || entry.until < now) telemetryAttempts.set(key, { count: 1, until: now + 5 * 60_000 });
    else entry.count += 1;
    if (telemetryAttempts.size > 5000) {
      for (const [k, v] of telemetryAttempts) if (v.until < now) telemetryAttempts.delete(k);
    }
  };
  const eventTargets = {
    product_view: [], video_play: ['video'], guide_open: ['guide'],
    module_click: ['module', 'cta', 'image'],
  };
  const telemetryInput = z.object({
    eventType: z.enum(EVENT_TYPES),
    productId: uuid,
    moduleId: uuid.optional(),
    channelCode: z.string().trim().regex(/^[A-Za-z0-9_-]{1,20}$/),
    target: z.string().trim().regex(/^[A-Za-z0-9_.:-]{1,40}$/).optional(),
  }).strict();

  app.post('/api/store/telemetry', guarded(async (req, res) => {
    const key = callerKey(req);
    if (telemetryLimited(key)) return fail(res, 429, 'TOO_MANY_EVENTS');
    noteTelemetry(key);
    const parsed = telemetryInput.safeParse(req.body);
    if (!parsed.success) throw bad('INVALID_TELEMETRY');
    const { eventType, productId, moduleId, channelCode, target } = parsed.data;
    if (target && !eventTargets[eventType].includes(target)) throw bad('INVALID_EVENT_TARGET');
    if (eventType === 'product_view' && moduleId) throw bad('INVALID_EVENT_TARGET');
    const [product, channel] = await Promise.all([
      query(`SELECT 1 FROM products p WHERE p.id=$1 AND p.active=true AND p.status='active'
        AND p.can_sell=true AND NOT EXISTS (SELECT 1 FROM vw_noncompliant_products nc WHERE nc.product_id=p.id)`, [productId]),
      query('SELECT 1 FROM store_channels WHERE code=$1 AND active=true', [channelCode]),
    ]);
    if (!product.rowCount) throw bad('PRODUCT_NOT_AVAILABLE', 404);
    // Reject unknown channel tokens so public traffic cannot pollute aggregates.
    if (!channel.rowCount) throw bad('INVALID_CHANNEL');
    if (moduleId) {
      // Validate against the published snapshot, not the editable draft:
      // a hidden draft must not disable events for a still-visible module.
      const module = await query(`SELECT 1 FROM product_content_modules WHERE id=$1 AND product_id=$2
        AND status='published' AND published_visible=true`, [moduleId, productId]);
      if (!module.rowCount) throw bad('MODULE_NOT_AVAILABLE', 404);
    }
    await query(`INSERT INTO storefront_interactions(product_id,module_id,channel_code,event_type,target)
      VALUES($1,$2,$3,$4,$5)`, [productId, moduleId || null, channelCode, eventType, target || null]);
    res.status(201).json({ recorded: true });
  }));

  // -------------------------------------------------------------------------
  // Admin-only aggregates. Recent rows carry no IP, identity or free-form data.
  // -------------------------------------------------------------------------
  app.get('/api/admin/storefront-interactions', ...readReports, guarded(async (req, res) => {
    const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 90);
    const productId = req.query.productId ? String(req.query.productId) : null;
    if (productId && !uuid.safeParse(productId).success) throw bad('INVALID_PRODUCT_ID');
    const values = [days];
    let where = "created_at >= now() - ($1::int || ' days')::interval";
    let recentWhere = "si.created_at >= now() - ($1::int || ' days')::interval";
    if (productId) {
      values.push(productId);
      where += ` AND product_id=$${values.length}`;
      recentWhere += ` AND si.product_id=$${values.length}`;
    }
    const [summary, total, recent] = await Promise.all([
      query(`SELECT event_type,COALESCE(target,'') AS target,count(*)::int AS count
        FROM storefront_interactions WHERE ${where}
        GROUP BY event_type,target ORDER BY count DESC LIMIT 100`, values),
      query(`SELECT count(*)::int AS total FROM storefront_interactions WHERE ${where}`, values),
      query(`SELECT si.product_id::text AS product_id,p.name AS product_name,si.module_id::text AS module_id,
        m.code AS module_code,si.channel_code,si.event_type,si.target,si.created_at
        FROM storefront_interactions si
        LEFT JOIN products p ON p.id=si.product_id
        LEFT JOIN product_content_modules m ON m.id=si.module_id
        WHERE ${recentWhere} ORDER BY si.created_at DESC LIMIT 100`, values),
    ]);
    res.json({ days, total: Number(total.rows[0]?.total || 0), summary: summary.rows, recent: recent.rows });
  }));

  // Bounded storage, not just bounded fields: prune old anonymous counters.
  // Runs unattended, accepts no input, and never touches audit_events.
  const retentionDays = Math.min(Math.max(Number(process.env.TELEMETRY_RETENTION_DAYS) || 180, 30), 730);
  const retentionTimer = setInterval(() => {
    query("DELETE FROM storefront_interactions WHERE created_at < now() - ($1::int || ' days')::interval", [retentionDays])
      .catch((error) => console.error('MEDNOVA telemetry retention failed:', error?.message || 'unknown error'));
  }, 6 * 60 * 60_000);
  retentionTimer.unref?.();
}
