// Public storefront API. Every endpoint here is READ-ONLY and unauthenticated.
// Pages are served from published snapshots; drafts are never exposed. The only
// exception is a time-limited preview token issued by an admin.
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { publishedModules, draftModules } from './services/productContent.mjs';

const uuid = z.string().uuid();
const fail = (res, status, error) => res.status(status).json({ error });
const parseJ = (value) => {
  if (value === null || value === undefined) return {};
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return {}; }
};
const scalar = (value) => (value !== null && typeof value === 'object' ? JSON.stringify(value) : value);
const hashPreviewToken = (token) => createHash('sha256').update(String(token)).digest('hex');

export function registerStorefrontRoutes({ app, query }) {
  // Per-token failed-attempt limiter (in-process). The global API limiter still applies.
  const previewAttempts = new Map();
  // Key by caller IP, not by guessed token: an attacker can vary the token freely.
  // A non-production test scope keeps repeated test runs isolated without
  // allowing clients to bypass the limiter with a spoofable header in production.
  const attemptKey = (req) => {
    const ip = String(req.ip || req.headers['x-forwarded-for'] || 'local').slice(0, 80);
    const scope = process.env.NODE_ENV === 'production'
      ? ''
      : String(req.headers['x-test-client'] || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
    return `${ip}:${scope}`;
  };
  const tooManyAttempts = (key) => {
    const now = Date.now();
    const entry = previewAttempts.get(key);
    if (!entry || entry.until < now) { previewAttempts.delete(key); return false; }
    return entry.count >= 10;
  };
  const noteFailedAttempt = (key) => {
    const now = Date.now();
    const entry = previewAttempts.get(key);
    if (!entry || entry.until < now) previewAttempts.set(key, { count: 1, until: now + 15 * 60_000 });
    else entry.count += 1;
    if (previewAttempts.size > 5000) {
      for (const [k, v] of previewAttempts) if (v.until < now) previewAttempts.delete(k);
    }
  };
  const guarded = (handler) => async (req, res, next) => {
    try { await handler(req, res, next); }
    catch (e) {
      if (!res.headersSent) return fail(res, Number(e?.status) || 500, e?.code || e?.message || 'STORE_REQUEST_FAILED');
    }
  };

  const publicChannel = (row) => ({
    code: row?.code || 'WEB', name: row?.name || 'متجر MEDNOVA', nameEn: row?.name_en || 'MEDNOVA Store',
    kind: row?.kind || 'web', currency: row?.currency || 'YER', locale: row?.locale || 'ar',
    domain: row?.domain || null, priceListId: row?.price_list_id || null, settings: parseJ(row?.settings),
  });

  // Channel price lists override the base price without changing product data.
  const applyChannelPrices = async (channel, items) => {
    const listId = channel?.price_list_id || channel?.priceListId;
    if (!listId || !items.length) return items.map((item) => ({ ...item, price_source: 'base_price' }));
    const ids = [...new Set(items.map((item) => item.id))];
    const rows = (await query(`SELECT DISTINCT ON (product_id) product_id,price FROM product_prices
      WHERE price_list_id=$1 AND product_id=ANY($2::uuid[]) AND organization_id IS NULL
        AND (valid_from IS NULL OR valid_from<=CURRENT_DATE) AND (valid_to IS NULL OR valid_to>=CURRENT_DATE)
      ORDER BY product_id,valid_from DESC NULLS LAST`, [listId, ids])).rows;
    const byId = new Map(rows.map((row) => [String(row.product_id), Number(row.price)]));
    return items.map((item) => byId.has(String(item.id))
      ? { ...item, price: byId.get(String(item.id)), price_source: 'channel_price_list' }
      : { ...item, price_source: 'base_price' });
  };

  const channelById = async (id) => id
    ? (await query('SELECT * FROM store_channels WHERE active=true AND id=$1', [id])).rows[0] || null
    : null;

  const channelFor = async (req) => {
    const requested = String(req.query.channel || '').trim();
    let row = requested ? (await query('SELECT * FROM store_channels WHERE active=true AND code=$1', [requested])).rows[0] : null;
    if (!row) {
      const def = (await query("SELECT value FROM admin_settings WHERE key='default_channel'")).rows[0];
      const code = String(scalar(parseJ(def?.value)) || '');
      if (code) row = (await query('SELECT * FROM store_channels WHERE active=true AND code=$1', [code])).rows[0] || null;
    }
    if (!row) row = (await query('SELECT * FROM store_channels WHERE active=true ORDER BY code LIMIT 1')).rows[0] || null;
    return row;
  };

  const publicSettings = async () => {
    const rows = (await query(`SELECT key,label,value,value_type,options,group_name FROM admin_settings
      WHERE public_visible=true ORDER BY group_name,key`)).rows;
    return rows.map((row) => ({
      key: row.key, label: row.label, group: row.group_name, type: row.value_type,
      value: parseJ(row.value), options: parseJ(row.options),
    }));
  };

  const menusFor = async (channelId) => {
    const rows = (await query(`SELECT m.code,m.name,m.location,m.sort_order,
      COALESCE(jsonb_agg(jsonb_build_object(
        'id',i.id,'label',i.label,'labelEn',i.label_en,'linkType',i.link_type,
        'linkValue',i.link_value,'target',i.target,'icon',i.icon,'parentId',i.parent_id,'sortOrder',i.sort_order
      ) ORDER BY i.parent_id NULLS FIRST,i.sort_order) FILTER (WHERE i.id IS NOT NULL),'[]'::jsonb) AS items
      FROM navigation_menus m LEFT JOIN navigation_items i ON i.menu_id=m.id AND i.visible=true
      WHERE m.active=true AND ($1::uuid IS NULL OR m.channel_id IS NULL OR m.channel_id=$1)
      GROUP BY m.id,m.code,m.name,m.location,m.sort_order ORDER BY m.location,m.sort_order`, [channelId])).rows;
    return rows.map((row) => ({ ...row, items: parseJ(row.items) }));
  };

  const publishedPages = async (channelId) => {
    const rows = (await query(`SELECT page_id,code,slug,title,title_en,page_type,seo,version,published_at
      FROM vw_published_pages
      WHERE ($1::uuid IS NULL OR channel_id IS NULL OR channel_id=$1)
      ORDER BY (page_type='home') DESC,title`, [channelId])).rows;
    return rows.map((row) => ({ ...row, seo: parseJ(row.seo) }));
  };

  const productFilters = async (req) => {
    const params = [];
    // Compliance gate is additive: retain all existing stock/safety filters and
    // exclude regulated products whose registration, documents or cold chain
    // are not currently valid.
    const where = ['p.active=true', "p.status='active'", 'p.can_sell=true',
      'NOT EXISTS (SELECT 1 FROM vw_noncompliant_products nc WHERE nc.product_id=p.id)'];
    const add = (value) => { params.push(value); return `$${params.length}`; };

    const q = String(req.query.q || '').trim();
    if (q) {
      const like = `%${q}%`;
      where.push(`(p.name ILIKE ${add(like)} OR p.sku ILIKE ${add(like)} OR p.name_en ILIKE ${add(like)})`);
    }
    const categoryId = String(req.query.categoryId || '');
    if (uuid.safeParse(categoryId).success) where.push(`p.category_id=${add(categoryId)}`);
    const profileCode = String(req.query.profileCode || '').trim();
    if (profileCode) where.push(`pr.code=${add(profileCode)}`);

    const collectionId = String(req.query.collectionId || '');
    if (uuid.safeParse(collectionId).success) {
      const collection = (await query('SELECT kind,rules FROM product_collections WHERE id=$1 AND active=true', [collectionId])).rows[0];
      if (collection) {
        if (collection.kind === 'manual') {
          where.push(`EXISTS (SELECT 1 FROM collection_products cp WHERE cp.collection_id=${add(collectionId)} AND cp.product_id=p.id)`);
        } else {
          const rules = parseJ(collection.rules);
          if (rules.profileCode) where.push(`pr.code=${add(rules.profileCode)}`);
          if (rules.fieldCode) {
            if (rules.value !== undefined && rules.value !== null) {
              const value = String(rules.value);
              where.push(`EXISTS (SELECT 1 FROM product_profile_values pv WHERE pv.product_id=p.id AND pv.field_code=${add(rules.fieldCode)} AND (pv.value_label=${add(value)} OR pv.value#>>'{}'=${add(value)}))`);
            } else {
              where.push(`EXISTS (SELECT 1 FROM product_profile_values pv WHERE pv.product_id=p.id AND pv.field_code=${add(rules.fieldCode)})`);
            }
          }
        }
      }
    }

    const pairs = String(req.query.filters || '').split(',')
      .map((part) => part.split(':'))
      .filter((pair) => pair.length === 2 && pair[0].trim() && pair[1].trim())
      .slice(0, 10);
    for (const [rawCode, rawValue] of pairs) {
      const code = rawCode.trim(); const value = rawValue.trim();
      where.push(`EXISTS (SELECT 1 FROM product_profile_values pv WHERE pv.product_id=p.id AND pv.field_code=${add(code)} AND (pv.value_label=${add(value)} OR pv.value#>>'{}'=${add(value)}))`);
    }
    return { where, params, add };
  };

  const productSelect = `SELECT p.id,p.sku,p.name,p.name_en,p.main_image,c.name AS category,c.id AS category_id,
    p.rx_required,p.controlled_schedule,p.registration_status,p.registration_no,p.device_class,p.udi_di,p.warnings,
    pr.code AS profile_code,COALESCE(base.price,0) AS price,COALESCE(stock.available,0) AS available
    FROM products p
    LEFT JOIN categories c ON c.id=p.category_id
    LEFT JOIN product_profiles pr ON pr.id=p.profile_id
    LEFT JOIN LATERAL (SELECT price FROM product_prices WHERE product_id=p.id AND organization_id IS NULL
      AND (price_list_id IS NULL OR price_list_id IN (SELECT id FROM price_lists WHERE code='BASE' AND active=true))
      ORDER BY (price_list_id IS NOT NULL) DESC,valid_from DESC NULLS LAST LIMIT 1) base ON true
    LEFT JOIN vw_sellable_stock_by_product stock ON stock.product_id=p.id`;

  // ---------------------------------------------------------------------------
  // Bootstrap: everything the public shell needs, already filtered by channel
  // ---------------------------------------------------------------------------
  app.get('/api/store/bootstrap', guarded(async (req, res) => {
    const channel = await channelFor(req);
    const [settings, pages, menus, collections, facets, channels] = await Promise.all([
      publicSettings(), publishedPages(channel?.id || null), menusFor(channel?.id || null),
      query(`SELECT id,code,name,name_en,kind,sort_order,seo,rules FROM product_collections
        WHERE active=true AND ($1::uuid IS NULL OR channel_id IS NULL OR channel_id=$1) ORDER BY sort_order`, [channel?.id || null]),
      query(`SELECT field_code,label,input_type,multiple,sort_order,config FROM search_facets
        WHERE visible=true AND ($1::uuid IS NULL OR channel_id IS NULL OR channel_id=$1) ORDER BY sort_order`, [channel?.id || null]),
      query('SELECT code,name,name_en FROM store_channels WHERE active=true ORDER BY code'),
    ]);
    res.json({
      channel: publicChannel(channel), channels: channels.rows, settings,
      pages, menus, collections: collections.rows.map((row) => ({ ...row, seo: parseJ(row.seo), rules: parseJ(row.rules) })),
      facets: facets.rows.map((row) => ({ ...row, config: parseJ(row.config) })),
    });
  }));

  // ---------------------------------------------------------------------------
  // Published page — snapshot only; draft content is never returned
  // ---------------------------------------------------------------------------
  app.get('/api/store/pages/:slug', guarded(async (req, res) => {
    const channel = await channelFor(req);
    const row = (await query(`SELECT page_id,code,slug,title,title_en,page_type,seo,version,published_at,snapshot
      FROM vw_published_pages WHERE slug=$1 AND ($2::uuid IS NULL OR channel_id IS NULL OR channel_id=$2)`,
    [req.params.slug, channel?.id || null])).rows[0];
    if (!row) return fail(res, 404, 'PAGE_NOT_PUBLISHED');
    const { snapshot, ...page } = row;
    const live = parseJ(snapshot);
    res.json({
      page: { ...page, seo: parseJ(page.seo) },
      blocks: Array.isArray(live.blocks) ? live.blocks : [],
      menus: Array.isArray(live.menus) ? live.menus : [],
      preview: false, channel: publicChannel(channel),
    });
  }));

  // ---------------------------------------------------------------------------
  // Preview — consumes the token issued by the admin control center
  // ---------------------------------------------------------------------------
  app.get('/api/store/preview/:token', guarded(async (req, res) => {
    const raw = String(req.params.token || '');
    if (!/^[a-f0-9]{32,128}$/i.test(raw)) return fail(res, 404, 'PREVIEW_EXPIRED');
    const hash = hashPreviewToken(raw);
    const key = attemptKey(req);
    if (tooManyAttempts(key)) return fail(res, 429, 'TOO_MANY_PREVIEW_ATTEMPTS');
    const token = (await query('SELECT * FROM preview_tokens WHERE token=$1 AND revoked_at IS NULL AND expires_at>now()', [hash])).rows[0];
    if (!token) { noteFailedAttempt(key); return fail(res, 404, 'PREVIEW_EXPIRED'); }
    previewAttempts.delete(key);
    // Product-content previews are the draft-only exception for rich modules.
    // The product itself must still be publicly sellable and compliant.
    if (token.product_id) {
      const product = (await query(`${productSelect} WHERE p.id=$1 AND p.active=true AND p.status='active'
        AND p.can_sell=true AND NOT EXISTS (SELECT 1 FROM vw_noncompliant_products nc WHERE nc.product_id=p.id)`,
      [token.product_id])).rows[0];
      if (!product) return fail(res, 404, 'PRODUCT_NOT_AVAILABLE');
      const modules = await draftModules(query, token.product_id, token.module_id);
      const previewChannel = await channelFor(req);
      return res.json({
        preview: true, productId: product.id, contentModules: modules,
        page: { page_id: null, code: product.sku, slug: '', title: product.name, title_en: product.name_en || '',
          page_type: 'product', seo: {}, version: null, published_at: null },
        blocks: [], menus: [], expiresAt: token.expires_at,
        channel: publicChannel(previewChannel),
      });
    }
    const page = (await query('SELECT * FROM store_pages WHERE id=$1', [token.page_id])).rows[0];
    if (!page) return fail(res, 404, 'PAGE_NOT_FOUND');
    const [blocks, menus, channel] = await Promise.all([
      query('SELECT * FROM page_blocks WHERE page_id=$1 AND visible=true ORDER BY sort_order', [page.id]),
      menusFor(token.channel_id || page.channel_id),
      channelById(token.channel_id || page.channel_id),
    ]);
    res.json({
      page: {
        page_id: page.id, code: page.code, slug: page.slug, title: page.title, title_en: page.title_en,
        page_type: page.page_type, seo: parseJ(page.seo), version: null, published_at: null,
      },
      blocks: blocks.rows, menus, preview: true, expiresAt: token.expires_at,
      channel: publicChannel(channel || await channelFor(req)),
    });
  }));

  // ---------------------------------------------------------------------------
  // Public catalog and detail — sellable products only, safe availability
  // ---------------------------------------------------------------------------
  app.get('/api/store/products', guarded(async (req, res) => {
    const { where, params, add } = await productFilters(req);
    const limit = Math.min(Math.max(Number(req.query.limit) || 24, 1), 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const channel = await channelFor(req);
    const sortMap = {
      name: 'p.name', newest: 'p.created_at DESC',
      price_asc: 'COALESCE(base.price,0) ASC', price_desc: 'COALESCE(base.price,0) DESC',
    };
    const order = sortMap[String(req.query.sort || 'name')] || 'p.name';
    const count = (await query(`SELECT count(*)::int AS c FROM products p
      LEFT JOIN product_profiles pr ON pr.id=p.profile_id WHERE ${where.join(' AND ')}`, [...params])).rows[0].c;
    const rawItems = (await query(`${productSelect} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ${add(limit)} OFFSET ${add(offset)}`, params)).rows;
    const items = await applyChannelPrices(channel, rawItems);
    res.json({ items, total: Number(count), limit, offset, channel: publicChannel(channel) });
  }));

  app.get('/api/store/products/:id', guarded(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_ID');
    const channel = await channelFor(req);
    const row = (await query(`${productSelect} WHERE p.id=$1 AND p.active=true AND p.status='active' AND p.can_sell=true
      AND NOT EXISTS (SELECT 1 FROM vw_noncompliant_products nc WHERE nc.product_id=p.id)`, [req.params.id])).rows[0];
    if (!row) return fail(res, 404, 'PRODUCT_NOT_AVAILABLE');
    const display = (await query(`SELECT d.field_code,COALESCE(o.label,d.field_label) AS label,
      d.display_section,d.field_sort,d.value,d.value_label
      FROM vw_product_display d
      LEFT JOIN LATERAL (SELECT label,visible,sort_order FROM profile_field_overrides o
        WHERE o.profile_id=d.profile_id AND o.field_code=d.field_code AND (o.channel_id=$2 OR o.channel_id IS NULL)
        ORDER BY (o.channel_id IS NOT NULL) DESC LIMIT 1) o ON true
      WHERE d.product_id=$1 AND COALESCE(o.visible,true)=true
      ORDER BY COALESCE(o.sort_order,d.field_sort),d.field_code`, [req.params.id, channel?.id || null])).rows;
    const customAttributes = (await query(`SELECT code,label,label_en,value,value_label,unit
      FROM product_custom_attributes WHERE product_id=$1 AND active=true ORDER BY code`, [req.params.id])).rows;
    // Only approved, public, currently effective documents are published.
    const documents = (await query(`SELECT doc_type,language,version,title,url,effective_from,effective_to
      FROM product_documents WHERE product_id=$1 AND approval_status='approved' AND public_visible=true
        AND (effective_from IS NULL OR effective_from <= CURRENT_DATE)
        AND (effective_to IS NULL OR effective_to >= CURRENT_DATE)
      ORDER BY doc_type,language,version DESC LIMIT 50`, [req.params.id])).rows;
    // Rich content is served from published snapshots only; the channel may
    // override a general module with the same code.
    const contentModules = await publishedModules(query, req.params.id, channel?.id);
    const [item] = await applyChannelPrices(channel, [row]);
    res.json({ item: { ...item, display, customAttributes, documents, contentModules }, channel: publicChannel(channel) });
  }));
}
