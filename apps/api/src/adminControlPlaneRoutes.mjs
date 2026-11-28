// Admin Control Plane API: one place to configure every storefront surface.
// Channels, settings, pages/blocks/publishing, menus, collections, media,
// profile display overrides, search facets, jobs, permissions and webhooks.
import { z } from 'zod';
import { createHash, randomBytes } from 'node:crypto';

const uuid = z.string().uuid();
const fail = (res, status, error) => res.status(status).json({ error });
const j = (value) => JSON.stringify(value ?? {});
const parseJ = (value) => {
  if (value === null || value === undefined) return {};
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return {}; }
};
// Preview links are bearer credentials: only the hash is persisted.
const hashPreviewToken = (token) => createHash('sha256').update(String(token)).digest('hex');

export function registerAdminControlPlaneRoutes({ app, auth, allow, query, withTransaction }) {
  const admin = [auth, allow('admin')];
  const readOps = [auth, allow('admin', 'warehouse', 'sales', 'accountant')];
  const readAll = [auth, allow('admin', 'accountant', 'warehouse', 'sales', 'buyer')];
  // Audit entity_id is a uuid column. Non-uuid references (setting keys,
  // permission keys) are preserved in metadata instead of being sent to pg.
  const audit = (actorId, action, entityType, entityId, metadata = {}) => {
    const reference = entityId === null || entityId === undefined ? '' : String(entityId);
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(reference);
    const meta = !isUuid && reference ? { ...metadata, reference } : metadata;
    return query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
      [actorId, action, entityType, isUuid ? reference : null, meta]).catch(() => {});
  };
  // Express 4 does not forward rejected async handlers to error middleware.
  const guarded = (handler) => async (req, res, next) => {
    try { await handler(req, res, next); }
    catch (e) {
      if (!res.headersSent) return fail(res, Number(e?.status) || 500, e?.code || e?.message || 'ADMIN_REQUEST_FAILED');
    }
  };

  const validId = (id, res) => {
    if (!uuid.safeParse(id).success) { fail(res, 400, 'INVALID_ID'); return false; }
    return true;
  };
  const patch = async (table, id, body, map, touch = true) => {
    const sets = []; const values = [];
    for (const [key, col] of Object.entries(map)) {
      if (body[key] === undefined) continue;
      sets.push(`${col}=$${values.length + 2}`);
      const value = body[key];
      values.push(value !== null && typeof value === 'object' ? j(value) : value);
    }
    if (!sets.length) return null;
    return (await query(`UPDATE ${table} SET ${sets.join(',')}${touch ? ',updated_at=now()' : ''} WHERE id=$1 RETURNING *`, [id, ...values])).rows[0] || null;
  };

  // -------------------------------------------------------------------------
  // Overview — the single entry point of the control center
  // -------------------------------------------------------------------------
  app.get('/api/admin/overview', ...readAll, guarded(async (_req, res) => {
    try {
      const tables = ['store_channels', 'store_pages', 'page_blocks', 'page_publications',
        'navigation_menus', 'navigation_items', 'product_collections', 'collection_products',
        'media_assets', 'profile_field_overrides', 'search_facets', 'admin_jobs', 'webhooks'];
      const counts = {};
      await Promise.all(tables.map(async (table) => {
        const r = await query(`SELECT count(*)::int AS c FROM ${table}`);
        counts[table] = Number(r.rows[0].c);
      }));
      const [summary, drafts, published, recentAudit, pendingJobs, settingsGroups] = await Promise.all([
        query(`SELECT (SELECT count(*)::int FROM products) AS products,
          (SELECT count(*)::int FROM product_profiles WHERE active=true) AS profiles,
          (SELECT count(*)::int FROM products WHERE profile_id IS NOT NULL) AS assigned_products,
          (SELECT count(*)::int FROM app_users WHERE status='active') AS active_users`),
        query("SELECT count(*)::int AS c FROM store_pages WHERE status='draft'"),
        query("SELECT count(*)::int AS c FROM store_pages WHERE status='published'"),
        query('SELECT id,action,entity_type,entity_id,created_at FROM audit_events ORDER BY created_at DESC LIMIT 8'),
        query("SELECT count(*)::int AS c FROM admin_jobs WHERE status IN ('queued','running')"),
        query('SELECT group_name,count(*)::int AS c FROM admin_settings GROUP BY group_name ORDER BY group_name'),
      ]);
      res.json({
        counts, summary: summary.rows[0], drafts: Number(drafts.rows[0].c),
        published: Number(published.rows[0].c), pendingJobs: Number(pendingJobs.rows[0].c),
        settingsGroups: settingsGroups.rows, recentAudit: recentAudit.rows,
      });
    } catch { return fail(res, 500, 'ADMIN_OVERVIEW_FAILED'); }
  }));

  app.get('/api/admin/search', ...admin, guarded(async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) return res.json({ groups: [] });
    const like = `%${q}%`;
    try {
      const [products, pages, collections, media, settings, users] = await Promise.all([
        query('SELECT id,sku,name,product_type FROM products WHERE name ILIKE $1 OR sku ILIKE $1 ORDER BY name LIMIT 8', [like]),
        query('SELECT id,code,title,status FROM store_pages WHERE title ILIKE $1 OR code ILIKE $1 OR slug ILIKE $1 ORDER BY title LIMIT 8', [like]),
        query('SELECT id,code,name,kind FROM product_collections WHERE name ILIKE $1 OR code ILIKE $1 ORDER BY name LIMIT 8', [like]),
        query('SELECT id,file_name,title,folder FROM media_assets WHERE title ILIKE $1 OR file_name ILIKE $1 OR alt_text ILIKE $1 ORDER BY file_name LIMIT 8', [like]),
        query('SELECT key,label,group_name FROM admin_settings WHERE label ILIKE $1 OR key ILIKE $1 ORDER BY key LIMIT 8', [like]),
        query('SELECT id,username,full_name,role FROM app_users WHERE username ILIKE $1 OR full_name ILIKE $1 ORDER BY full_name LIMIT 8', [like]),
      ]);
      res.json({ groups: [
        { type: 'products', label: 'الأصناف', items: products.rows },
        { type: 'pages', label: 'الصفحات', items: pages.rows },
        { type: 'collections', label: 'المجموعات', items: collections.rows },
        { type: 'media', label: 'الوسائط', items: media.rows },
        { type: 'settings', label: 'الإعدادات', items: settings.rows },
        { type: 'users', label: 'المستخدمون', items: users.rows },
      ].filter((g) => g.items.length) });
    } catch { return fail(res, 500, 'ADMIN_SEARCH_FAILED'); }
  }));

  // -------------------------------------------------------------------------
  // Settings
  // -------------------------------------------------------------------------
  app.get('/api/admin/settings', ...admin, guarded(async (req, res) => {
    try {
      const group = String(req.query.group || '');
      const r = await query('SELECT * FROM admin_settings WHERE ($1=\'\' OR group_name=$1) ORDER BY group_name,key', [group]);
      res.json({ items: r.rows });
    } catch { return fail(res, 500, 'SETTINGS_QUERY_FAILED'); }
  }));

  const settingSchema = z.object({
    value: z.any().optional(), label: z.string().max(160).optional(), groupName: z.string().max(60).optional(),
    valueType: z.enum(['text', 'number', 'boolean', 'json', 'select', 'color', 'url']).optional(),
    description: z.string().max(500).nullable().optional(), options: z.array(z.any()).optional(),
    publicVisible: z.boolean().optional(),
  }).strict();

  const saveSetting = async (key, d, actorId) => {
    const existing = (await query('SELECT key FROM admin_settings WHERE key=$1', [key])).rowCount;
    if (!existing) return { error: 'SETTING_NOT_FOUND' };
    const hasValue = Object.prototype.hasOwnProperty.call(d, 'value');
    const item = (await query(`UPDATE admin_settings SET value=CASE WHEN $10::boolean THEN $2 ELSE value END,
      label=COALESCE($3,label),group_name=COALESCE($4,group_name),value_type=COALESCE($5,value_type),
      description=CASE WHEN $6::boolean THEN $7 ELSE description END,
      options=COALESCE($8,options),updated_by=$9,public_visible=COALESCE($11,public_visible),
      updated_at=now() WHERE key=$1 RETURNING *`,
    [key, j(d.value), d.label || null, d.groupName || null, d.valueType || null,
      d.description !== undefined, d.description ?? null, d.options ? j(d.options) : null,
      actorId, hasValue, d.publicVisible ?? null])).rows[0];
    await audit(actorId, 'admin_setting_saved', 'setting', key, { group: item.group_name });
    return item;
  };

  app.put('/api/admin/settings/:key', ...admin, guarded(async (req, res) => {
    const parsed = settingSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_SETTING');
    const item = await saveSetting(String(req.params.key), parsed.data, req.user.sub);
    if (item?.error) return fail(res, 404, item.error);
    res.json({ item });
  }));

  app.post('/api/admin/settings/bulk', ...admin, guarded(async (req, res) => {
    const parsed = z.object({ values: z.record(z.any()) }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_SETTINGS_BULK');
    try {
      const saved = [];
      for (const [key, value] of Object.entries(parsed.data.values)) {
        const item = await saveSetting(key, { value }, req.user.sub);
        if (item?.error) saved.push({ key, error: item.error });
        else saved.push({ key, value: parseJ(item.value) });
      }
      res.json({ saved });
    } catch { return fail(res, 500, 'SETTINGS_BULK_FAILED'); }
  }));

  // -------------------------------------------------------------------------
  // Channels
  // -------------------------------------------------------------------------
  const channelSchema = z.object({
    code: z.string().trim().min(1).max(40).regex(/^[A-Z0-9_-]+$/),
    name: z.string().trim().min(1).max(120), nameEn: z.string().max(120).optional(),
    kind: z.enum(['web', 'b2b', 'mobile', 'pos', 'marketplace']).optional(),
    active: z.boolean().optional(), currency: z.string().length(3).optional(),
    locale: z.string().max(20).optional(), domain: z.string().max(200).nullable().optional(),
    priceListId: uuid.nullable().optional(), settings: z.record(z.any()).optional(),
  }).strict();

  app.get('/api/admin/channels', ...admin, guarded(async (_req, res) => {
    try { res.json({ items: (await query('SELECT * FROM store_channels ORDER BY code')).rows }); }
    catch { return fail(res, 500, 'CHANNELS_QUERY_FAILED'); }
  }));

  app.post('/api/admin/channels', ...admin, guarded(async (req, res) => {
    const parsed = channelSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_CHANNEL');
    const d = parsed.data;
    try {
      const item = (await query(`INSERT INTO store_channels(code,name,name_en,kind,active,currency,locale,domain,price_list_id,settings)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name,name_en=EXCLUDED.name_en,kind=EXCLUDED.kind,
          active=EXCLUDED.active,currency=EXCLUDED.currency,locale=EXCLUDED.locale,domain=EXCLUDED.domain,
          price_list_id=EXCLUDED.price_list_id,settings=EXCLUDED.settings,updated_at=now() RETURNING *`,
      [d.code, d.name, d.nameEn || null, d.kind || 'web', d.active ?? true, d.currency || 'YER',
        d.locale || 'ar', d.domain || null, d.priceListId || null, j(d.settings || {})])).rows[0];
      await audit(req.user.sub, 'channel_saved', 'channel', item.id, { code: item.code });
      res.status(201).json({ item });
    } catch { return fail(res, 500, 'CHANNEL_SAVE_FAILED'); }
  }));

  app.patch('/api/admin/channels/:id', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const parsed = channelSchema.partial().safeParse(req.body);
    if (!parsed.success || !Object.keys(parsed.data).length) return fail(res, 400, 'INVALID_CHANNEL_UPDATE');
    try {
      const item = await patch('store_channels', req.params.id, parsed.data, {
        name: 'name', nameEn: 'name_en', kind: 'kind', active: 'active', currency: 'currency',
        locale: 'locale', domain: 'domain', priceListId: 'price_list_id', settings: 'settings',
      });
      if (!item) return fail(res, 404, 'CHANNEL_NOT_FOUND');
      await audit(req.user.sub, 'channel_updated', 'channel', item.id, {});
      res.json({ item });
    } catch { return fail(res, 500, 'CHANNEL_UPDATE_FAILED'); }
  }));

  app.delete('/api/admin/channels/:id', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    try {
      const used = await query(`SELECT 1 WHERE EXISTS (SELECT 1 FROM store_pages WHERE channel_id=$1)
        OR EXISTS (SELECT 1 FROM navigation_menus WHERE channel_id=$1)
        OR EXISTS (SELECT 1 FROM product_collections WHERE channel_id=$1)
        OR EXISTS (SELECT 1 FROM profile_field_overrides WHERE channel_id=$1)
        OR EXISTS (SELECT 1 FROM search_facets WHERE channel_id=$1) LIMIT 1`, [req.params.id]);
      if (used.rowCount) return fail(res, 409, 'CHANNEL_IN_USE');
      const r = await query('DELETE FROM store_channels WHERE id=$1 RETURNING id', [req.params.id]);
      if (!r.rowCount) return fail(res, 404, 'CHANNEL_NOT_FOUND');
      await audit(req.user.sub, 'channel_deleted', 'channel', req.params.id, {});
      res.json({ deleted: true });
    } catch { return fail(res, 500, 'CHANNEL_DELETE_FAILED'); }
  }));

  // -------------------------------------------------------------------------
  // Pages, blocks, publishing and preview
  // -------------------------------------------------------------------------
  app.get('/api/admin/pages', ...admin, guarded(async (req, res) => {
    try {
      const channel = String(req.query.channel || ''); const status = String(req.query.status || '');
      const r = await query(`SELECT p.*,(SELECT count(*)::int FROM page_blocks b WHERE b.page_id=p.id) AS block_count,
        pub.version AS live_version,pub.published_at FROM store_pages p
        LEFT JOIN page_publications pub ON pub.page_id=p.id AND pub.version=p.published_version
        WHERE ($1='' OR p.channel_id::text=$1) AND ($2='' OR p.status=$2) ORDER BY p.page_type,p.code`, [channel, status]);
      res.json({ items: r.rows });
    } catch { return fail(res, 500, 'PAGES_QUERY_FAILED'); }
  }));

  const pageSchema = z.object({
    code: z.string().trim().min(1).max(60).regex(/^[A-Z0-9_-]+$/),
    slug: z.string().trim().min(1).max(160), title: z.string().trim().min(1).max(200),
    titleEn: z.string().max(200).optional(),
    pageType: z.enum(['home', 'listing', 'product', 'cart', 'checkout', 'account', 'content', 'custom']).optional(),
    status: z.enum(['draft', 'published', 'archived']).optional(),
    channelId: uuid.nullable().optional(), parentId: uuid.nullable().optional(),
    seo: z.record(z.any()).optional(), settings: z.record(z.any()).optional(),
  }).strict();

  app.post('/api/admin/pages', ...admin, guarded(async (req, res) => {
    const parsed = pageSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_PAGE');
    const d = parsed.data;
    try {
      const item = (await query(`INSERT INTO store_pages(code,slug,title,title_en,page_type,status,channel_id,parent_id,seo,settings,created_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        ON CONFLICT(code) DO UPDATE SET slug=EXCLUDED.slug,title=EXCLUDED.title,title_en=EXCLUDED.title_en,
          page_type=EXCLUDED.page_type,channel_id=EXCLUDED.channel_id,parent_id=EXCLUDED.parent_id,
          seo=EXCLUDED.seo,settings=EXCLUDED.settings,updated_by=$11,updated_at=now() RETURNING *`,
      [d.code, d.slug, d.title, d.titleEn || null, d.pageType || 'custom', 'draft',
        d.channelId || null, d.parentId || null, j(d.seo || {}), j(d.settings || {}), req.user.sub])).rows[0];
      await audit(req.user.sub, 'page_saved', 'page', item.id, { code: item.code });
      res.status(201).json({ item });
    } catch (e) { return fail(res, e?.code === '23505' ? 409 : 500, e?.code === '23505' ? 'PAGE_CODE_OR_SLUG_EXISTS' : 'PAGE_SAVE_FAILED'); }
  }));

  app.get('/api/admin/pages/:id', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    try {
      const page = (await query('SELECT * FROM store_pages WHERE id=$1', [req.params.id])).rows[0];
      if (!page) return fail(res, 404, 'PAGE_NOT_FOUND');
      const [blocks, publications] = await Promise.all([
        query('SELECT * FROM page_blocks WHERE page_id=$1 ORDER BY sort_order', [req.params.id]),
        query('SELECT id,version,published_at,published_by FROM page_publications WHERE page_id=$1 ORDER BY version DESC', [req.params.id]),
      ]);
      res.json({ page, blocks: blocks.rows, publications: publications.rows });
    } catch { return fail(res, 500, 'PAGE_QUERY_FAILED'); }
  }));

  app.patch('/api/admin/pages/:id', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const parsed = pageSchema.partial().safeParse(req.body);
    if (!parsed.success || !Object.keys(parsed.data).length) return fail(res, 400, 'INVALID_PAGE_UPDATE');
    try {
      const item = await patch('store_pages', req.params.id, parsed.data, {
        slug: 'slug', title: 'title', titleEn: 'title_en', pageType: 'page_type', status: 'status',
        channelId: 'channel_id', parentId: 'parent_id', seo: 'seo', settings: 'settings',
      });
      if (!item) return fail(res, 404, 'PAGE_NOT_FOUND');
      await query('UPDATE store_pages SET updated_by=$2 WHERE id=$1', [req.params.id, req.user.sub]);
      await audit(req.user.sub, 'page_updated', 'page', item.id, { fields: Object.keys(parsed.data) });
      res.json({ item });
    } catch (e) { return fail(res, e?.code === '23505' ? 409 : 500, e?.code === '23505' ? 'PAGE_CODE_OR_SLUG_EXISTS' : 'PAGE_UPDATE_FAILED'); }
  }));

  app.delete('/api/admin/pages/:id', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    try {
      const referenced = await query("SELECT 1 FROM navigation_items WHERE link_type='page' AND link_value IN (SELECT code FROM store_pages WHERE id=$1) LIMIT 1", [req.params.id]);
      if (referenced.rowCount) return fail(res, 409, 'PAGE_IN_USE_BY_MENU');
      await query('UPDATE preview_tokens SET revoked_at=now() WHERE page_id=$1 AND revoked_at IS NULL', [req.params.id]);
      const r = await query('DELETE FROM store_pages WHERE id=$1 RETURNING id', [req.params.id]);
      if (!r.rowCount) return fail(res, 404, 'PAGE_NOT_FOUND');
      await audit(req.user.sub, 'page_deleted', 'page', req.params.id, {});
      res.json({ deleted: true });
    } catch { return fail(res, 500, 'PAGE_DELETE_FAILED'); }
  }));

  const blockSchema = z.object({
    blockType: z.enum(['hero', 'rich_text', 'product_grid', 'product_carousel', 'category_grid', 'banner',
      'collection', 'testimonials', 'faq', 'features', 'newsletter', 'spacer', 'custom_html']),
    code: z.string().trim().min(1).max(60).optional(), title: z.string().max(200).optional(),
    config: z.record(z.any()).optional(), dataSource: z.record(z.any()).optional(),
    visible: z.boolean().optional(), sortOrder: z.number().int().optional(),
  }).strict();

  app.post('/api/admin/pages/:id/blocks', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const parsed = blockSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_BLOCK');
    const d = parsed.data;
    const code = d.code || `BLOCK_${randomBytes(4).toString('hex').toUpperCase()}`;
    try {
      const page = await query('SELECT 1 FROM store_pages WHERE id=$1', [req.params.id]);
      if (!page.rowCount) return fail(res, 404, 'PAGE_NOT_FOUND');
      const item = (await query(`INSERT INTO page_blocks(page_id,block_type,code,title,config,data_source,visible,sort_order)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT(page_id,code) DO UPDATE SET block_type=EXCLUDED.block_type,title=EXCLUDED.title,
          config=EXCLUDED.config,data_source=EXCLUDED.data_source,visible=EXCLUDED.visible,
          sort_order=EXCLUDED.sort_order,updated_at=now() RETURNING *`,
      [req.params.id, d.blockType, code, d.title || null, j(d.config || {}), j(d.dataSource || {}),
        d.visible ?? true, d.sortOrder ?? 0])).rows[0];
      await audit(req.user.sub, 'page_block_saved', 'page_block', item.id, { pageId: req.params.id, code });
      res.status(201).json({ item });
    } catch { return fail(res, 500, 'BLOCK_SAVE_FAILED'); }
  }));

  app.patch('/api/admin/page-blocks/:id', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const parsed = blockSchema.partial().safeParse(req.body);
    if (!parsed.success || !Object.keys(parsed.data).length) return fail(res, 400, 'INVALID_BLOCK_UPDATE');
    try {
      const item = await patch('page_blocks', req.params.id, parsed.data, {
        blockType: 'block_type', code: 'code', title: 'title', config: 'config',
        dataSource: 'data_source', visible: 'visible', sortOrder: 'sort_order',
      });
      if (!item) return fail(res, 404, 'BLOCK_NOT_FOUND');
      await audit(req.user.sub, 'page_block_updated', 'page_block', item.id, {});
      res.json({ item });
    } catch { return fail(res, 500, 'BLOCK_UPDATE_FAILED'); }
  }));

  app.delete('/api/admin/page-blocks/:id', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    try {
      const r = await query('DELETE FROM page_blocks WHERE id=$1 RETURNING id', [req.params.id]);
      if (!r.rowCount) return fail(res, 404, 'BLOCK_NOT_FOUND');
      await audit(req.user.sub, 'page_block_deleted', 'page_block', req.params.id, {});
      res.json({ deleted: true });
    } catch { return fail(res, 500, 'BLOCK_DELETE_FAILED'); }
  }));

  app.post('/api/admin/pages/:id/blocks/reorder', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const parsed = z.object({ ids: z.array(uuid) }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_BLOCK_ORDER');
    try {
      await withTransaction(async (c) => {
        for (let i = 0; i < parsed.data.ids.length; i++)
          await c.query('UPDATE page_blocks SET sort_order=$2,updated_at=now() WHERE id=$1 AND page_id=$3', [parsed.data.ids[i], i, req.params.id]);
      });
      res.json({ reordered: parsed.data.ids.length });
    } catch { return fail(res, 500, 'BLOCK_REORDER_FAILED'); }
  }));

  app.post('/api/admin/pages/:id/publish', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    try {
      const result = await withTransaction(async (c) => {
        const page = (await c.query('SELECT * FROM store_pages WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
        if (!page) throw Object.assign(new Error('PAGE_NOT_FOUND'), { status: 404 });
        const [blocks, menus] = await Promise.all([
          c.query('SELECT * FROM page_blocks WHERE page_id=$1 AND visible=true ORDER BY sort_order', [req.params.id]),
          c.query(`SELECT m.code,m.location,i.label,i.label_en,i.link_type,i.link_value,i.sort_order
            FROM navigation_menus m JOIN navigation_items i ON i.menu_id=m.id
            WHERE m.active=true AND i.visible=true AND (m.channel_id IS NULL OR m.channel_id=$1) ORDER BY m.code,i.sort_order`, [page.channel_id]),
        ]);
        const version = Number(page.published_version || 0) + 1;
        const snapshot = {
          page: { id: page.id, code: page.code, slug: page.slug, title: page.title, title_en: page.title_en,
            page_type: page.page_type, seo: parseJ(page.seo), settings: parseJ(page.settings) },
          blocks: blocks.rows.map((b) => ({ ...b, config: parseJ(b.config), data_source: parseJ(b.data_source) })),
          menus: menus.rows,
          publishedAt: new Date().toISOString(), version,
        };
        await c.query('INSERT INTO page_publications(page_id,version,snapshot,published_by) VALUES($1,$2,$3,$4)',
          [page.id, version, j(snapshot), req.user.sub]);
        const updated = (await c.query("UPDATE store_pages SET status='published',published_version=$2,updated_by=$3,updated_at=now() WHERE id=$1 RETURNING *",
          [page.id, version, req.user.sub])).rows[0];
        await c.query('UPDATE preview_tokens SET revoked_at=now() WHERE page_id=$1 AND revoked_at IS NULL', [page.id]);
        return { page: updated, version };
      });
      await audit(req.user.sub, 'page_published', 'page', req.params.id, { version: result.version });
      res.json(result);
    } catch (e) { return fail(res, e?.status || 500, e?.status ? e.message : 'PAGE_PUBLISH_FAILED'); }
  }));

  app.post('/api/admin/pages/:id/unpublish', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    try {
      const item = (await query("UPDATE store_pages SET status='draft',updated_by=$2,updated_at=now() WHERE id=$1 RETURNING *", [req.params.id, req.user.sub])).rows[0];
      if (!item) return fail(res, 404, 'PAGE_NOT_FOUND');
      await query('UPDATE preview_tokens SET revoked_at=now() WHERE page_id=$1 AND revoked_at IS NULL', [item.id]);
      await audit(req.user.sub, 'page_unpublished', 'page', item.id, {});
      res.json({ item });
    } catch { return fail(res, 500, 'PAGE_UNPUBLISH_FAILED'); }
  }));

  app.post('/api/admin/pages/:id/duplicate', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    try {
      const created = await withTransaction(async (c) => {
        const source = (await c.query('SELECT * FROM store_pages WHERE id=$1', [req.params.id])).rows[0];
        if (!source) throw Object.assign(new Error('PAGE_NOT_FOUND'), { status: 404 });
        const suffix = randomBytes(3).toString('hex');
        const copy = (await c.query(`INSERT INTO store_pages(code,slug,title,title_en,page_type,status,channel_id,parent_id,seo,settings,created_by)
          VALUES($1,$2,$3,$4,$5,'draft',$6,$7,$8,$9,$10) RETURNING *`,
        [`${source.code}_COPY_${suffix}`, `${source.slug}-copy-${suffix}`, `${source.title} (نسخة)`,
          source.title_en ? `${source.title_en} (copy)` : null, source.page_type, source.channel_id,
          source.parent_id, source.seo, source.settings, req.user.sub])).rows[0];
        await c.query(`INSERT INTO page_blocks(page_id,block_type,code,title,config,data_source,visible,sort_order)
          SELECT $2,block_type,code,title,config,data_source,visible,sort_order FROM page_blocks WHERE page_id=$1`, [source.id, copy.id]);
        return copy;
      });
      await audit(req.user.sub, 'page_duplicated', 'page', created.id, { from: req.params.id });
      res.status(201).json({ item: created });
    } catch (e) { return fail(res, e?.status || 500, e?.status ? e.message : 'PAGE_DUPLICATE_FAILED'); }
  }));

  app.post('/api/admin/pages/:id/preview', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    try {
      const page = (await query('SELECT id,channel_id FROM store_pages WHERE id=$1', [req.params.id])).rows[0];
      if (!page) return fail(res, 404, 'PAGE_NOT_FOUND');
      const token = randomBytes(24).toString('hex');
      const hash = hashPreviewToken(token);
      await query("INSERT INTO preview_tokens(token,channel_id,page_id,created_by,expires_at) VALUES($1,$2,$3,$4,now()+interval '30 minutes')",
        [hash, page.channel_id, page.id, req.user.sub]);
      res.json({ token, url: `/store/preview/${token}`, expiresInMinutes: 30 });
    } catch { return fail(res, 500, 'PREVIEW_TOKEN_FAILED'); }
  }));

  // -------------------------------------------------------------------------
  // Navigation menus
  // -------------------------------------------------------------------------
  app.get('/api/admin/menus', ...admin, guarded(async (_req, res) => {
    try {
      const menus = (await query('SELECT * FROM navigation_menus ORDER BY location,sort_order,code')).rows;
      const items = (await query('SELECT * FROM navigation_items ORDER BY menu_id,parent_id,sort_order')).rows;
      res.json({ items: menus.map((m) => ({ ...m, items: items.filter((i) => i.menu_id === m.id) })) });
    } catch { return fail(res, 500, 'MENUS_QUERY_FAILED'); }
  }));

  const menuSchema = z.object({
    code: z.string().trim().min(1).max(60).regex(/^[A-Z0-9_-]+$/), name: z.string().trim().min(1).max(120),
    location: z.enum(['header', 'footer', 'sidebar', 'mobile']).optional(),
    channelId: uuid.nullable().optional(), active: z.boolean().optional(), sortOrder: z.number().int().optional(),
  }).strict();

  app.post('/api/admin/menus', ...admin, guarded(async (req, res) => {
    const parsed = menuSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_MENU');
    const d = parsed.data;
    try {
      const item = (await query(`INSERT INTO navigation_menus(code,name,location,channel_id,active,sort_order)
        VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name,location=EXCLUDED.location,
        channel_id=EXCLUDED.channel_id,active=EXCLUDED.active,sort_order=EXCLUDED.sort_order RETURNING *`,
      [d.code, d.name, d.location || 'header', d.channelId || null, d.active ?? true, d.sortOrder ?? 0])).rows[0];
      await audit(req.user.sub, 'menu_saved', 'menu', item.id, { code: item.code });
      res.status(201).json({ item });
    } catch { return fail(res, 500, 'MENU_SAVE_FAILED'); }
  }));

  app.patch('/api/admin/menus/:id', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const parsed = menuSchema.partial().safeParse(req.body);
    if (!parsed.success || !Object.keys(parsed.data).length) return fail(res, 400, 'INVALID_MENU_UPDATE');
    try {
      const item = await patch('navigation_menus', req.params.id, parsed.data, {
        name: 'name', location: 'location', channelId: 'channel_id', active: 'active', sortOrder: 'sort_order',
      }, false);
      if (!item) return fail(res, 404, 'MENU_NOT_FOUND');
      res.json({ item });
    } catch { return fail(res, 500, 'MENU_UPDATE_FAILED'); }
  }));

  app.delete('/api/admin/menus/:id', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const r = await query('DELETE FROM navigation_menus WHERE id=$1 RETURNING id', [req.params.id]);
    if (!r.rowCount) return fail(res, 404, 'MENU_NOT_FOUND');
    await audit(req.user.sub, 'menu_deleted', 'menu', req.params.id, {});
    res.json({ deleted: true });
  }));

  const menuItemSchema = z.object({
    parentId: uuid.nullable().optional(), label: z.string().trim().min(1).max(120),
    labelEn: z.string().max(120).optional(),
    linkType: z.enum(['url', 'page', 'category', 'product', 'collection', 'profile']).optional(),
    linkValue: z.string().max(300).nullable().optional(), target: z.string().max(20).optional(),
    icon: z.string().max(60).nullable().optional(), visible: z.boolean().optional(), sortOrder: z.number().int().optional(),
  }).strict();

  app.post('/api/admin/menus/:id/items', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const parsed = menuItemSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_MENU_ITEM');
    const d = parsed.data;
    try {
      const item = (await query(`INSERT INTO navigation_items(menu_id,parent_id,label,label_en,link_type,link_value,target,icon,visible,sort_order)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [req.params.id, d.parentId || null, d.label, d.labelEn || null, d.linkType || 'url',
        d.linkValue || null, d.target || '_self', d.icon || null, d.visible ?? true, d.sortOrder ?? 0])).rows[0];
      await audit(req.user.sub, 'menu_item_saved', 'menu_item', item.id, { menuId: req.params.id });
      res.status(201).json({ item });
    } catch { return fail(res, 500, 'MENU_ITEM_SAVE_FAILED'); }
  }));

  app.patch('/api/admin/menu-items/:id', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const parsed = menuItemSchema.partial().safeParse(req.body);
    if (!parsed.success || !Object.keys(parsed.data).length) return fail(res, 400, 'INVALID_MENU_ITEM_UPDATE');
    try {
      const item = await patch('navigation_items', req.params.id, parsed.data, {
        parentId: 'parent_id', label: 'label', labelEn: 'label_en', linkType: 'link_type',
        linkValue: 'link_value', target: 'target', icon: 'icon', visible: 'visible', sortOrder: 'sort_order',
      }, false);
      if (!item) return fail(res, 404, 'MENU_ITEM_NOT_FOUND');
      res.json({ item });
    } catch { return fail(res, 500, 'MENU_ITEM_UPDATE_FAILED'); }
  }));

  app.delete('/api/admin/menu-items/:id', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const r = await query('DELETE FROM navigation_items WHERE id=$1 RETURNING id', [req.params.id]);
    if (!r.rowCount) return fail(res, 404, 'MENU_ITEM_NOT_FOUND');
    res.json({ deleted: true });
  }));

  // -------------------------------------------------------------------------
  // Collections / merchandising
  // -------------------------------------------------------------------------
  app.get('/api/admin/collections', ...admin, guarded(async (_req, res) => {
    try {
      const r = await query(`SELECT c.*,(SELECT count(*)::int FROM collection_products cp WHERE cp.collection_id=c.id) AS product_count
        FROM product_collections c ORDER BY c.sort_order,c.code`);
      res.json({ items: r.rows });
    } catch { return fail(res, 500, 'COLLECTIONS_QUERY_FAILED'); }
  }));

  const collectionSchema = z.object({
    code: z.string().trim().min(1).max(60).regex(/^[A-Z0-9_-]+$/),
    name: z.string().trim().min(1).max(160), nameEn: z.string().max(160).optional(),
    kind: z.enum(['manual', 'smart']).optional(), rules: z.record(z.any()).optional(),
    channelId: uuid.nullable().optional(), seo: z.record(z.any()).optional(),
    active: z.boolean().optional(), sortOrder: z.number().int().optional(),
  }).strict();

  app.post('/api/admin/collections', ...admin, guarded(async (req, res) => {
    const parsed = collectionSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_COLLECTION');
    const d = parsed.data;
    try {
      const item = (await query(`INSERT INTO product_collections(code,name,name_en,kind,rules,channel_id,seo,active,sort_order)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name,
        name_en=EXCLUDED.name_en,kind=EXCLUDED.kind,rules=EXCLUDED.rules,channel_id=EXCLUDED.channel_id,
        seo=EXCLUDED.seo,active=EXCLUDED.active,sort_order=EXCLUDED.sort_order,updated_at=now() RETURNING *`,
      [d.code, d.name, d.nameEn || null, d.kind || 'manual', j(d.rules || {}), d.channelId || null,
        j(d.seo || {}), d.active ?? true, d.sortOrder ?? 0])).rows[0];
      await audit(req.user.sub, 'collection_saved', 'collection', item.id, { code: item.code });
      res.status(201).json({ item });
    } catch { return fail(res, 500, 'COLLECTION_SAVE_FAILED'); }
  }));

  app.patch('/api/admin/collections/:id', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const parsed = collectionSchema.partial().safeParse(req.body);
    if (!parsed.success || !Object.keys(parsed.data).length) return fail(res, 400, 'INVALID_COLLECTION_UPDATE');
    const item = await patch('product_collections', req.params.id, parsed.data, {
      name: 'name', nameEn: 'name_en', kind: 'kind', rules: 'rules', channelId: 'channel_id',
      seo: 'seo', active: 'active', sortOrder: 'sort_order',
    });
    if (!item) return fail(res, 404, 'COLLECTION_NOT_FOUND');
    res.json({ item });
  }));

  app.delete('/api/admin/collections/:id', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const r = await query('DELETE FROM product_collections WHERE id=$1 RETURNING id', [req.params.id]);
    if (!r.rowCount) return fail(res, 404, 'COLLECTION_NOT_FOUND');
    res.json({ deleted: true });
  }));

  app.get('/api/admin/collections/:id/products', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const r = await query(`SELECT p.id,p.sku,p.name,p.product_type,cp.featured,cp.sort_order
      FROM collection_products cp JOIN products p ON p.id=cp.product_id
      WHERE cp.collection_id=$1 ORDER BY cp.sort_order,p.name`, [req.params.id]);
    res.json({ items: r.rows });
  }));

  app.post('/api/admin/collections/:id/products', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const parsed = z.object({ productIds: z.array(uuid).min(1).max(500), featured: z.boolean().optional(), mode: z.enum(['add', 'replace']).optional() }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_COLLECTION_PRODUCTS');
    try {
      const saved = await withTransaction(async (c) => {
        if (parsed.data.mode === 'replace') await c.query('DELETE FROM collection_products WHERE collection_id=$1', [req.params.id]);
        for (const pid of parsed.data.productIds)
          await c.query(`INSERT INTO collection_products(collection_id,product_id,featured,sort_order) VALUES($1,$2,$3,0)
            ON CONFLICT(collection_id,product_id) DO UPDATE SET featured=EXCLUDED.featured`,
          [req.params.id, pid, parsed.data.featured ?? false]);
        return parsed.data.productIds.length;
      });
      res.json({ saved });
    } catch { return fail(res, 500, 'COLLECTION_PRODUCTS_FAILED'); }
  }));

  app.delete('/api/admin/collections/:id/products/:productId', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res) || !validId(req.params.productId, res)) return;
    await query('DELETE FROM collection_products WHERE collection_id=$1 AND product_id=$2', [req.params.id, req.params.productId]);
    res.json({ deleted: true });
  }));

  // -------------------------------------------------------------------------
  // Media library
  // -------------------------------------------------------------------------
  app.get('/api/admin/media', ...admin, guarded(async (req, res) => {
    const folder = String(req.query.folder || ''); const search = String(req.query.q || '');
    const r = await query(`SELECT * FROM media_assets WHERE ($1='' OR folder=$1)
      AND ($2='' OR title ILIKE $2 OR file_name ILIKE $2) ORDER BY folder,file_name LIMIT 300`, [folder, `%${search}%`]);
    res.json({ items: r.rows });
  }));

  const mediaSchema = z.object({
    fileName: z.string().trim().min(1).max(255), url: z.string().min(1).max(1000),
    title: z.string().max(200).optional(), altText: z.string().max(300).optional(),
    folder: z.string().max(80).optional(), mimeType: z.string().max(100).optional(),
    sizeBytes: z.number().int().nonnegative().nullable().optional(),
    width: z.number().int().nullable().optional(), height: z.number().int().nullable().optional(),
  }).strict();

  app.post('/api/admin/media', ...admin, guarded(async (req, res) => {
    const parsed = mediaSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_MEDIA');
    const d = parsed.data;
    try {
      const item = (await query(`INSERT INTO media_assets(file_name,url,title,alt_text,folder,mime_type,size_bytes,width,height,uploaded_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(file_name) DO UPDATE SET url=EXCLUDED.url,
        title=EXCLUDED.title,alt_text=EXCLUDED.alt_text,folder=EXCLUDED.folder,mime_type=EXCLUDED.mime_type,
        size_bytes=EXCLUDED.size_bytes,width=EXCLUDED.width,height=EXCLUDED.height RETURNING *`,
      [d.fileName, d.url, d.title || null, d.altText || null, d.folder || 'general', d.mimeType || null,
        d.sizeBytes ?? null, d.width ?? null, d.height ?? null, req.user.sub])).rows[0];
      await audit(req.user.sub, 'media_saved', 'media', item.id, { fileName: item.file_name });
      res.status(201).json({ item });
    } catch { return fail(res, 500, 'MEDIA_SAVE_FAILED'); }
  }));

  app.patch('/api/admin/media/:id', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const parsed = mediaSchema.partial().safeParse(req.body);
    if (!parsed.success || !Object.keys(parsed.data).length) return fail(res, 400, 'INVALID_MEDIA_UPDATE');
    const item = await patch('media_assets', req.params.id, parsed.data, {
      fileName: 'file_name', url: 'url', title: 'title', altText: 'alt_text', folder: 'folder',
      mimeType: 'mime_type', sizeBytes: 'size_bytes', width: 'width', height: 'height',
    }, false);
    if (!item) return fail(res, 404, 'MEDIA_NOT_FOUND');
    res.json({ item });
  }));

  app.delete('/api/admin/media/:id', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const r = await query('DELETE FROM media_assets WHERE id=$1 RETURNING id', [req.params.id]);
    if (!r.rowCount) return fail(res, 404, 'MEDIA_NOT_FOUND');
    res.json({ deleted: true });
  }));

  // -------------------------------------------------------------------------
  // Per-channel display overrides of profile fields, and search facets
  // -------------------------------------------------------------------------
  app.get('/api/admin/profile-overrides', ...admin, guarded(async (req, res) => {
    const profile = String(req.query.profileId || ''); const channel = String(req.query.channel || '');
    try {
      const r = await query(`SELECT o.*,p.name AS profile_name,f.label AS field_label,f.display_section AS base_section,
        c.name AS channel_name FROM profile_field_overrides o
        JOIN product_profiles p ON p.id=o.profile_id
        LEFT JOIN profile_fields f ON f.profile_id=o.profile_id AND f.code=o.field_code
        LEFT JOIN store_channels c ON c.id=o.channel_id
        WHERE ($1='' OR o.profile_id::text=$1) AND ($2='' OR o.channel_id::text=$2 OR ($2='global' AND o.channel_id IS NULL))
        ORDER BY p.code,o.field_code`, [profile, channel]);
      res.json({ items: r.rows });
    } catch { return fail(res, 500, 'OVERRIDES_QUERY_FAILED'); }
  }));

  const overrideSchema = z.object({
    profileId: uuid, fieldCode: z.string().trim().min(1).max(60),
    channelId: uuid.nullable().optional(), label: z.string().max(160).nullable().optional(),
    section: z.string().max(80).nullable().optional(), component: z.string().max(80).nullable().optional(),
    visible: z.boolean().nullable().optional(), required: z.boolean().nullable().optional(),
    sortOrder: z.number().int().nullable().optional(), config: z.record(z.any()).optional(),
  }).strict();

  app.post('/api/admin/profile-overrides', ...admin, guarded(async (req, res) => {
    const parsed = overrideSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_OVERRIDE');
    const d = parsed.data;
    try {
      const field = await query('SELECT 1 FROM profile_fields WHERE profile_id=$1 AND code=$2', [d.profileId, d.fieldCode]);
      if (!field.rowCount) return fail(res, 404, 'PROFILE_FIELD_NOT_FOUND');
      const existing = (await query('SELECT id FROM profile_field_overrides WHERE profile_id=$1 AND field_code=$2 AND channel_id IS NOT DISTINCT FROM $3',
        [d.profileId, d.fieldCode, d.channelId || null])).rows[0];
      let item;
      if (existing) item = await patch('profile_field_overrides', existing.id, {
        label: d.label, section: d.section, component: d.component, visible: d.visible,
        required: d.required, sortOrder: d.sortOrder, config: d.config,
      }, { label: 'label', section: 'section', component: 'component', visible: 'visible',
        required: 'required', sortOrder: 'sort_order', config: 'config' });
      else item = (await query(`INSERT INTO profile_field_overrides(profile_id,field_code,channel_id,label,section,component,visible,required,sort_order,config,updated_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [d.profileId, d.fieldCode, d.channelId || null, d.label || null, d.section || null, d.component || null,
        d.visible ?? null, d.required ?? null, d.sortOrder ?? null, j(d.config || {}), req.user.sub])).rows[0];
      await audit(req.user.sub, 'profile_override_saved', 'profile_override', item.id, { fieldCode: d.fieldCode });
      res.status(201).json({ item });
    } catch { return fail(res, 500, 'OVERRIDE_SAVE_FAILED'); }
  }));

  app.patch('/api/admin/profile-overrides/:id', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const parsed = overrideSchema.partial().safeParse(req.body);
    if (!parsed.success || !Object.keys(parsed.data).length) return fail(res, 400, 'INVALID_OVERRIDE_UPDATE');
    try {
      const item = await patch('profile_field_overrides', req.params.id, parsed.data, {
        label: 'label', section: 'section', component: 'component', visible: 'visible',
        required: 'required', sortOrder: 'sort_order', config: 'config',
      });
      if (!item) return fail(res, 404, 'OVERRIDE_NOT_FOUND');
      res.json({ item });
    } catch { return fail(res, 500, 'OVERRIDE_UPDATE_FAILED'); }
  }));

  app.delete('/api/admin/profile-overrides/:id', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const r = await query('DELETE FROM profile_field_overrides WHERE id=$1 RETURNING id', [req.params.id]);
    if (!r.rowCount) return fail(res, 404, 'OVERRIDE_NOT_FOUND');
    res.json({ deleted: true });
  }));

  const facetSchema = z.object({
    channelId: uuid.nullable().optional(), profileCode: z.string().max(40).nullable().optional(),
    fieldCode: z.string().trim().min(1).max(60), label: z.string().max(160).optional(),
    inputType: z.string().max(30).optional(), multiple: z.boolean().optional(),
    visible: z.boolean().optional(), sortOrder: z.number().int().optional(), config: z.record(z.any()).optional(),
  }).strict();

  app.get('/api/admin/facets', ...admin, guarded(async (_req, res) => {
    try { res.json({ items: (await query('SELECT * FROM search_facets ORDER BY channel_id,sort_order,field_code')).rows }); }
    catch { return fail(res, 500, 'FACETS_QUERY_FAILED'); }
  }));

  app.post('/api/admin/facets', ...admin, guarded(async (req, res) => {
    const parsed = facetSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_FACET');
    const d = parsed.data;
    const item = (await query(`INSERT INTO search_facets(channel_id,profile_code,field_code,label,input_type,multiple,visible,sort_order,config)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [d.channelId || null, d.profileCode || null, d.fieldCode, d.label || null, d.inputType || 'select',
      d.multiple ?? false, d.visible ?? true, d.sortOrder ?? 0, j(d.config || {})])).rows[0];
    await audit(req.user.sub, 'facet_saved', 'facet', item.id, { fieldCode: d.fieldCode });
    res.status(201).json({ item });
  }));

  app.patch('/api/admin/facets/:id', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const parsed = facetSchema.partial().safeParse(req.body);
    if (!parsed.success || !Object.keys(parsed.data).length) return fail(res, 400, 'INVALID_FACET_UPDATE');
    const item = await patch('search_facets', req.params.id, parsed.data, {
      channelId: 'channel_id', profileCode: 'profile_code', fieldCode: 'field_code', label: 'label',
      inputType: 'input_type', multiple: 'multiple', visible: 'visible', sortOrder: 'sort_order', config: 'config',
    }, false);
    if (!item) return fail(res, 404, 'FACET_NOT_FOUND');
    res.json({ item });
  }));

  app.delete('/api/admin/facets/:id', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const r = await query('DELETE FROM search_facets WHERE id=$1 RETURNING id', [req.params.id]);
    if (!r.rowCount) return fail(res, 404, 'FACET_NOT_FOUND');
    res.json({ deleted: true });
  }));

  // -------------------------------------------------------------------------
  // Jobs, permissions, webhooks
  // -------------------------------------------------------------------------
  app.get('/api/admin/jobs', ...admin, guarded(async (_req, res) => {
    try { res.json({ items: (await query('SELECT * FROM admin_jobs ORDER BY created_at DESC LIMIT 200')).rows }); }
    catch { return fail(res, 500, 'JOBS_QUERY_FAILED'); }
  }));

  app.post('/api/admin/jobs', ...admin, guarded(async (req, res) => {
    const parsed = z.object({ kind: z.string().trim().min(1).max(80), payload: z.record(z.any()).optional(),
      runAt: z.string().datetime().optional() }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_JOB');
    const d = parsed.data;
    const item = (await query(`INSERT INTO admin_jobs(kind,payload,run_at,created_by) VALUES($1,$2,$3,$4) RETURNING *`,
      [d.kind, j(d.payload || {}), d.runAt || new Date().toISOString(), req.user.sub])).rows[0];
    await audit(req.user.sub, 'job_queued', 'job', item.id, { kind: d.kind });
    res.status(201).json({ item });
  }));

  app.patch('/api/admin/jobs/:id', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const parsed = z.object({ status: z.enum(['queued', 'cancelled', 'done']) }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_JOB_UPDATE');
    const item = (await query('UPDATE admin_jobs SET status=$2,updated_at=now() WHERE id=$1 RETURNING *', [req.params.id, parsed.data.status])).rows[0];
    if (!item) return fail(res, 404, 'JOB_NOT_FOUND');
    res.json({ item });
  }));

  app.get('/api/admin/permissions', ...admin, guarded(async (_req, res) => {
    try {
      const rows = (await query('SELECT * FROM role_permissions ORDER BY module,action,role')).rows;
      const matrix = {};
      for (const row of rows) {
        matrix[row.module] ||= {};
        matrix[row.module][row.action] ||= {};
        matrix[row.module][row.action][row.role] = row.allowed;
      }
      res.json({ matrix, roles: ['admin', 'accountant', 'warehouse', 'sales', 'buyer'] });
    } catch { return fail(res, 500, 'PERMISSIONS_QUERY_FAILED'); }
  }));

  app.put('/api/admin/permissions/:role', ...admin, guarded(async (req, res) => {
    const parsed = z.object({ module: z.string().trim().min(1).max(60), action: z.enum(['view', 'create', 'edit', 'delete', 'publish', 'export']), allowed: z.boolean() }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_PERMISSION');
    const { module, action, allowed } = parsed.data;
    const role = String(req.params.role);
    if (!['admin', 'accountant', 'warehouse', 'sales', 'buyer'].includes(role)) return fail(res, 400, 'INVALID_ROLE');
    await query(`INSERT INTO role_permissions(role,module,action,allowed,updated_by) VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(role,module,action) DO UPDATE SET allowed=EXCLUDED.allowed,updated_by=EXCLUDED.updated_by,updated_at=now()`,
    [role, module, action, allowed, req.user.sub]);
    await audit(req.user.sub, 'permission_updated', 'permission', `${role}:${module}:${action}`, { allowed });
    res.json({ role, module, action, allowed });
  }));

  app.get('/api/admin/webhooks', ...admin, guarded(async (_req, res) => {
    try { res.json({ items: (await query('SELECT * FROM webhooks ORDER BY created_at DESC')).rows }); }
    catch { return fail(res, 500, 'WEBHOOKS_QUERY_FAILED'); }
  }));

  app.post('/api/admin/webhooks', ...admin, guarded(async (req, res) => {
    const parsed = z.object({ name: z.string().trim().min(1).max(120), url: z.string().url().max(1000),
      events: z.array(z.string().max(80)).optional(), active: z.boolean().optional(), secret: z.string().max(300).optional() }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_WEBHOOK');
    const d = parsed.data;
    const item = (await query(`INSERT INTO webhooks(name,url,events,active,secret,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,
      [d.name, d.url, d.events || [], d.active ?? true, d.secret || null, req.user.sub])).rows[0];
    await audit(req.user.sub, 'webhook_saved', 'webhook', item.id, { name: item.name });
    res.status(201).json({ item });
  }));

  app.patch('/api/admin/webhooks/:id', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const parsed = z.object({ name: z.string().max(120).optional(), url: z.string().url().max(1000).optional(),
      events: z.array(z.string().max(80)).optional(), active: z.boolean().optional(), secret: z.string().max(300).nullable().optional() }).strict().safeParse(req.body);
    if (!parsed.success || !Object.keys(parsed.data).length) return fail(res, 400, 'INVALID_WEBHOOK_UPDATE');
    const item = await patch('webhooks', req.params.id, parsed.data, {
      name: 'name', url: 'url', events: 'events', active: 'active', secret: 'secret',
    });
    if (!item) return fail(res, 404, 'WEBHOOK_NOT_FOUND');
    res.json({ item });
  }));

  app.delete('/api/admin/webhooks/:id', ...admin, guarded(async (req, res) => {
    if (!validId(req.params.id, res)) return;
    const r = await query('DELETE FROM webhooks WHERE id=$1 RETURNING id', [req.params.id]);
    if (!r.rowCount) return fail(res, 404, 'WEBHOOK_NOT_FOUND');
    res.json({ deleted: true });
  }));

  // Read-only storefront contract preview for admins (Phase C will serve it publicly).
  app.get('/api/admin/store-contract', ...readOps, guarded(async (req, res) => {
    const channel = String(req.query.channel || 'WEB');
    try {
      const [channelRow, pages, menus, facets, overrides, collections] = await Promise.all([
        query('SELECT * FROM store_channels WHERE code=$1', [channel]),
        query(`SELECT p.code,p.slug,p.title,p.page_type,p.status,pub.version FROM store_pages p
          LEFT JOIN page_publications pub ON pub.page_id=p.id AND pub.version=p.published_version ORDER BY p.code`),
        query(`SELECT m.code,m.location,i.label,i.link_type,i.link_value,i.sort_order FROM navigation_menus m
          JOIN navigation_items i ON i.menu_id=m.id WHERE m.active=true AND i.visible=true ORDER BY m.code,i.sort_order`),
        query('SELECT field_code,label,input_type,multiple FROM search_facets WHERE visible=true AND (channel_id IS NULL OR channel_id=(SELECT id FROM store_channels WHERE code=$1)) ORDER BY sort_order', [channel]),
        query('SELECT profile_id,field_code,label,section,visible,sort_order FROM profile_field_overrides WHERE channel_id IS NULL OR channel_id=(SELECT id FROM store_channels WHERE code=$1) LIMIT 100', [channel]),
        query('SELECT code,name,kind,rules FROM product_collections WHERE active=true ORDER BY sort_order'),
      ]);
      res.json({ channel: channelRow.rows[0] || null, pages: pages.rows, menus: menus.rows,
        facets: facets.rows, overrides: overrides.rows, collections: collections.rows });
    } catch { return fail(res, 500, 'STORE_CONTRACT_FAILED'); }
  }));
}
