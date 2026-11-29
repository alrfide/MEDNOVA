// Public storefront API. Every endpoint here is READ-ONLY and unauthenticated.
// Pages are served from published snapshots; drafts are never exposed. The only
// exception is a time-limited preview token issued by an admin.
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { publishedModules, draftModules, safeMediaUrl } from './services/productContent.mjs';

const uuid = z.string().uuid();
const fail = (res, status, error) => res.status(status).json({ error });
const parseJ = (value) => {
  if (value === null || value === undefined) return {};
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return {}; }
};
const scalar = (value) => (value !== null && typeof value === 'object' ? JSON.stringify(value) : value);
const hashPreviewToken = (token) => createHash('sha256').update(String(token)).digest('hex');

const GALLERY_LIMIT = 12;
const GENERATED_SKU = /^[A-Za-z0-9._-]{1,80}$/;
const localizedAlt = (ar, en) => ({
  ar: String(ar || '').slice(0, 200),
  en: String(en || ar || '').slice(0, 200),
});

// The gallery is additive metadata for the already-gated product detail read.
// Every source is passed through the same allowlist used by published rich
// content, so a stored `data:`/`//host` value can never become an image src.
export function buildProductGallery(item, rawImages, purchaseOptions = [], contentModules = []) {
  const media = [];
  const seen = new Set();
  const nameAr = String(item?.name || '');
  const nameEn = String(item?.name_en || nameAr);
  const add = (src, alt, kind) => {
    const safe = safeMediaUrl(src);
    if (!safe || seen.has(safe)) return;
    seen.add(safe);
    media.push({ src: safe, alt, kind });
  };

  add(item?.main_image, localizedAlt(nameAr, nameEn), 'hero');

  const curated = Array.isArray(rawImages) ? rawImages : (() => {
    const parsed = parseJ(rawImages);
    return Array.isArray(parsed) ? parsed : [];
  })();
  for (const entry of curated.slice(0, GALLERY_LIMIT)) {
    const value = entry && typeof entry === 'object' ? (entry.src ?? entry.url) : entry;
    const alt = entry && typeof entry === 'object' && entry.alt
      ? localizedAlt(entry.alt, entry.alt)
      : localizedAlt(nameAr, nameEn);
    add(value, alt, 'catalog');
  }

  // Local generated views exist only for SKUs linked by the image generator;
  // products with an uploaded hero image are never given a missing file.
  const sku = String(item?.sku || '');
  const hero = String(item?.main_image || '');
  if (GENERATED_SKU.test(sku) && hero === `/images/products/${sku}.svg`) {
    add(`/images/products/${sku}-detail.svg`,
      localizedAlt(`${nameAr} — تفاصيل`, `${nameEn} — detail`), 'detail');
    add(`/images/products/${sku}-package.svg`,
      localizedAlt(`${nameAr} — العبوة`, `${nameEn} — pack`), 'package');
  }

  for (const option of purchaseOptions.slice(0, GALLERY_LIMIT)) {
    if (!option?.image) continue;
    add(option.image, localizedAlt(option.name || nameAr, option.nameEn || nameEn), 'variant');
  }
  for (const module of contentModules.slice(0, GALLERY_LIMIT)) {
    if (module?.moduleType !== 'image' || !module.config?.src) continue;
    const alt = String(module.config.alt || module.title || nameAr);
    add(module.config.src, localizedAlt(alt, module.config.alt || module.titleEn || nameEn), 'content');
  }
  return media.slice(0, GALLERY_LIMIT);
}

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

  // A menu page link may store either a page code or a slug. Resolve it to the
  // published slug before it reaches the client; an unpublished target becomes
  // an explicit catalog action instead of a dead 404 link.
  const resolveMenuLink = (item, pages) => {
    const type = String(item.linkType ?? item.link_type ?? 'url').trim();
    const raw = String(item.linkValue ?? item.link_value ?? '').trim();
    const internal = type === 'page' || type === 'catalog'
      || (type === 'url' && (raw === '/store' || raw.startsWith('/store/page/')));
    if (!internal) return { linkType: type, linkValue: raw };
    const key = raw.replace(/^\/store\/page\//i, '').replace(/^\/+/, '').toLowerCase();
    const page = pages.find((entry) => String(entry.code || '').toLowerCase() === key
      || String(entry.slug || '').replace(/^\/+/, '').toLowerCase() === key);
    return page
      ? { linkType: 'page', linkValue: String(page.slug || '') }
      : { linkType: 'url', linkValue: '/store' };
  };

  const menusFor = async (channelId, pages) => {
    const resolvedPages = Array.isArray(pages) ? pages : await publishedPages(channelId);
    const rows = (await query(`SELECT m.code,m.name,m.location,m.sort_order,
      COALESCE(jsonb_agg(jsonb_build_object(
        'id',i.id,'label',i.label,'labelEn',i.label_en,'linkType',i.link_type,
        'linkValue',i.link_value,'target',i.target,'icon',i.icon,'parentId',i.parent_id,'sortOrder',i.sort_order
      ) ORDER BY i.parent_id NULLS FIRST,i.sort_order) FILTER (WHERE i.id IS NOT NULL),'[]'::jsonb) AS items
      FROM navigation_menus m LEFT JOIN navigation_items i ON i.menu_id=m.id AND i.visible=true
      WHERE m.active=true AND ($1::uuid IS NULL OR m.channel_id IS NULL OR m.channel_id=$1)
      GROUP BY m.id,m.code,m.name,m.location,m.sort_order ORDER BY m.location,m.sort_order`, [channelId])).rows;
    return rows.map((row) => ({
      ...row,
      items: parseJ(row.items).map((item) => ({ ...item, ...resolveMenuLink(item, resolvedPages) })),
    }));
  };

  // Facet options come from published, sellable, compliant product values, not
  // from the client. Rows are deduplicated by field code so per-profile seeds
  // cannot produce dozens of identical empty controls.
  const facetsFor = async (channelId) => {
    const rows = (await query(`WITH public_products AS (
        SELECT p.id FROM products p WHERE p.active=true AND p.status='active' AND p.can_sell=true
          AND NOT EXISTS (SELECT 1 FROM vw_noncompliant_products nc WHERE nc.product_id=p.id)
      )
      SELECT f.field_code,f.label,f.input_type,f.multiple,f.sort_order,f.config,
        COALESCE((
          SELECT jsonb_agg(jsonb_build_object('value',v.label,'label',v.label) ORDER BY v.label)
          FROM (
            SELECT DISTINCT COALESCE(NULLIF(btrim(pv.value_label),''), btrim(pv.value#>>'{}')) AS label
            FROM product_profile_values pv JOIN public_products pp ON pp.id=pv.product_id
            WHERE upper(pv.field_code)=upper(f.field_code)
              AND COALESCE(NULLIF(btrim(pv.value_label),''), btrim(pv.value#>>'{}')) <> ''
            LIMIT 50
          ) v
        ),'[]'::jsonb) AS options
      FROM search_facets f
      WHERE f.visible=true AND ($1::uuid IS NULL OR f.channel_id IS NULL OR f.channel_id=$1)
      ORDER BY f.sort_order,f.field_code`, [channelId || null])).rows;
    const seen = new Set();
    const facets = [];
    for (const row of rows) {
      const code = String(row.field_code || '').toUpperCase();
      if (!code || seen.has(code)) continue;
      seen.add(code);
      const config = parseJ(row.config);
      const configured = Array.isArray(config.options) ? config.options
        : Array.isArray(config.values) ? config.values : [];
      const options = [];
      const values = new Set();
      for (const raw of [...configured, ...parseJ(row.options)]) {
        const option = raw && typeof raw === 'object' ? raw : {value: raw, label: raw};
        const value = String(option.value ?? option.code ?? '').trim();
        if (!value || values.has(value)) continue;
        values.add(value);
        options.push({ value, label: String(option.label ?? value).slice(0, 80) });
        if (options.length >= 50) break;
      }
      facets.push({
        ...row, field_code: code, fieldCode: code, input_type: row.input_type || 'select',
        inputType: row.input_type || 'select', sort_order: Number(row.sort_order || 0),
        sortOrder: Number(row.sort_order || 0), multiple: Boolean(row.multiple),
        config: { ...config, options }, options,
      });
    }
    return facets;
  };

  const publishedPages = async (channelId) => {
    const rows = (await query(`SELECT page_id,code,slug,title,title_en,page_type,seo,version,published_at
      FROM vw_published_pages
      WHERE ($1::uuid IS NULL OR channel_id IS NULL OR channel_id=$1)
      ORDER BY (page_type='home') DESC,title`, [channelId])).rows;
    return rows.map((row) => ({ ...row, seo: parseJ(row.seo) }));
  };

  // Shared base-price expression: usable in both SELECT and WHERE so price
  // filters follow the exact same price the storefront displays.
  const basePriceExpr = `(SELECT pp.price FROM product_prices pp WHERE pp.product_id=p.id
    AND pp.organization_id IS NULL
    AND (pp.price_list_id IS NULL OR pp.price_list_id IN (SELECT id FROM price_lists WHERE code='BASE' AND active=true))
    ORDER BY (pp.price_list_id IS NOT NULL) DESC,pp.valid_from DESC NULLS LAST LIMIT 1)`;
  const stockExpr = `COALESCE((SELECT stock.available FROM vw_sellable_stock_by_product stock WHERE stock.product_id=p.id),0)`;

  // Distinct, counted values from real product data — the source of the
  // storefront filter controls (type, brand, manufacturer, origin, colour…).
  const filterOptions = async () => {
    const rows = (await query(`
      SELECT 'category' AS key, c.name AS value, count(*)::int AS count FROM products p
        LEFT JOIN categories c ON c.id=p.category_id
        WHERE p.active=true AND p.status='active' AND p.can_sell=true
        AND NOT EXISTS (SELECT 1 FROM vw_noncompliant_products nc WHERE nc.product_id=p.id) AND c.name IS NOT NULL GROUP BY c.name
      UNION ALL SELECT 'productType', p.product_type, count(*)::int FROM products p
        WHERE p.active=true AND p.status='active' AND p.can_sell=true
        AND NOT EXISTS (SELECT 1 FROM vw_noncompliant_products nc WHERE nc.product_id=p.id) AND p.product_type IS NOT NULL GROUP BY p.product_type
      UNION ALL SELECT 'brand', p.brand, count(*)::int FROM products p
        WHERE p.active=true AND p.status='active' AND p.can_sell=true
        AND NOT EXISTS (SELECT 1 FROM vw_noncompliant_products nc WHERE nc.product_id=p.id) AND p.brand IS NOT NULL GROUP BY p.brand
      UNION ALL SELECT 'manufacturer', p.manufacturer, count(*)::int FROM products p
        WHERE p.active=true AND p.status='active' AND p.can_sell=true
        AND NOT EXISTS (SELECT 1 FROM vw_noncompliant_products nc WHERE nc.product_id=p.id) AND p.manufacturer IS NOT NULL GROUP BY p.manufacturer
      UNION ALL SELECT 'country', p.origin_country, count(*)::int FROM products p
        WHERE p.active=true AND p.status='active' AND p.can_sell=true
        AND NOT EXISTS (SELECT 1 FROM vw_noncompliant_products nc WHERE nc.product_id=p.id) AND p.origin_country IS NOT NULL GROUP BY p.origin_country
      UNION ALL SELECT 'color', p.color, count(*)::int FROM products p
        WHERE p.active=true AND p.status='active' AND p.can_sell=true
        AND NOT EXISTS (SELECT 1 FROM vw_noncompliant_products nc WHERE nc.product_id=p.id) AND p.color IS NOT NULL GROUP BY p.color
      UNION ALL SELECT 'size', p.size_label, count(*)::int FROM products p
        WHERE p.active=true AND p.status='active' AND p.can_sell=true
        AND NOT EXISTS (SELECT 1 FROM vw_noncompliant_products nc WHERE nc.product_id=p.id) AND p.size_label IS NOT NULL GROUP BY p.size_label
      UNION ALL SELECT 'material', p.material, count(*)::int FROM products p
        WHERE p.active=true AND p.status='active' AND p.can_sell=true
        AND NOT EXISTS (SELECT 1 FROM vw_noncompliant_products nc WHERE nc.product_id=p.id) AND p.material IS NOT NULL GROUP BY p.material
      ORDER BY 1,3 DESC,2`)).rows;
    const out = {};
    for (const row of rows) {
      const value = String(row.value || '').trim();
      if (!value) continue;
      (out[row.key] ||= []).push({ value, count: Number(row.count || 0) });
    }
    return out;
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
      // Full-text discovery stays parameterized and inside the same compliance
      // gate as the catalog: a term may match names, identifiers, brand,
      // manufacturer, category or an explicit product attribute, but it can
      // never surface a non-sellable or non-compliant product.
      const like = `%${q}%`;
      const term = add(like);
      where.push(`(p.name ILIKE ${term} OR COALESCE(p.name_en,'') ILIKE ${term} OR p.sku ILIKE ${term}
        OR COALESCE(p.brand,'') ILIKE ${term} OR COALESCE(p.manufacturer,'') ILIKE ${term}
        OR EXISTS (SELECT 1 FROM categories c WHERE c.id=p.category_id
          AND (c.name ILIKE ${term} OR COALESCE(c.code,'') ILIKE ${term}
            OR array_to_string(c.synonyms,' ') ILIKE ${term}))
        OR EXISTS (SELECT 1 FROM product_profile_values pv WHERE pv.product_id=p.id
          AND (pv.value_label ILIKE ${term} OR pv.value#>>'{}' ILIKE ${term})))`);
    }
    const categoryId = String(req.query.categoryId || '');
    if (uuid.safeParse(categoryId).success) where.push(`p.category_id=${add(categoryId)}`);
    // A subcategory filter includes the chosen node and every descendant so
    // the section page and the faceted sidebar agree on what "inside" means.
    const subcategoryId = String(req.query.subcategoryId || '');
    if (uuid.safeParse(subcategoryId).success) {
      const sub = add(subcategoryId);
      where.push(`p.category_id IN (
        WITH RECURSIVE descendants(id) AS (
          SELECT ${sub}::uuid
          UNION
          SELECT c.id FROM categories c JOIN descendants d ON c.parent_id=d.id
        )
        SELECT id FROM descendants)`);
    }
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
    const productColumns = {
      productType: 'p.product_type', brand: 'p.brand', manufacturer: 'p.manufacturer',
      country: 'p.origin_country', color: 'p.color', size: 'p.size_label', material: 'p.material',
    };
    for (const [rawCode, rawValue] of pairs) {
      const code = rawCode.trim(); const value = rawValue.trim();
      if (productColumns[code]) { where.push(`${productColumns[code]}=${add(value)}`); continue; }
      if (code === 'minPrice') { const min = Number(value); if (Number.isFinite(min)) where.push(`COALESCE(${basePriceExpr},0)>=${add(min)}`); continue; }
      if (code === 'maxPrice') { const max = Number(value); if (Number.isFinite(max)) where.push(`COALESCE(${basePriceExpr},0)<=${add(max)}`); continue; }
      if (code === 'inStock') { if (value === '1' || value === 'true') where.push(`${stockExpr}>0`); continue; }
      where.push(`EXISTS (SELECT 1 FROM product_profile_values pv WHERE pv.product_id=p.id AND pv.field_code=${add(code)} AND (pv.value_label=${add(value)} OR pv.value#>>'{}'=${add(value)}))`);
    }
    return { where, params, add };
  };

  const productSelect = `SELECT p.id,p.sku,p.name,p.name_en,p.main_image,c.name AS category,c.id AS category_id,
    p.unit,p.pack_size,p.product_type,p.brand,p.manufacturer,p.origin_country,p.color,p.size_label,p.material,
    p.rx_required,p.controlled_schedule,p.registration_status,p.registration_no,p.device_class,p.udi_di,p.warnings,
    pr.code AS profile_code,COALESCE(${basePriceExpr},0) AS price,COALESCE(stock.available,0) AS available
    FROM products p
    LEFT JOIN categories c ON c.id=p.category_id
    LEFT JOIN product_profiles pr ON pr.id=p.profile_id
    LEFT JOIN vw_sellable_stock_by_product stock ON stock.product_id=p.id`;

  // ---------------------------------------------------------------------------
  // Bootstrap: everything the public shell needs, already filtered by channel
  // ---------------------------------------------------------------------------
  app.get('/api/store/bootstrap', guarded(async (req, res) => {
    const channel = await channelFor(req);
    const pages = await publishedPages(channel?.id || null);
    const [settings, menus, collections, facets, channels, options] = await Promise.all([
      publicSettings(), menusFor(channel?.id || null, pages),
      query(`SELECT id,code,name,name_en,kind,sort_order,seo,rules FROM product_collections
        WHERE active=true AND ($1::uuid IS NULL OR channel_id IS NULL OR channel_id=$1) ORDER BY sort_order`, [channel?.id || null]),
      facetsFor(channel?.id || null),
      query('SELECT code,name,name_en FROM store_channels WHERE active=true ORDER BY code'),
      filterOptions(),
    ]);
    res.json({
      channel: publicChannel(channel), channels: channels.rows, settings,
      pages, menus, collections: collections.rows.map((row) => ({ ...row, seo: parseJ(row.seo), rules: parseJ(row.rules) })),
      facets, filterOptions: options,
    });
  }));

  // Public categories (prominent sections) with product counts and a stable color
  app.get('/api/store/categories', guarded(async (req, res) => {
    const channel = await channelFor(req);
    const rows = (await query(`SELECT c.id, c.code, c.name, c.description,
      count(p.id)::int AS product_count,
      COALESCE(sum(CASE WHEN p.active THEN 1 ELSE 0 END),0)::int AS active_count,
      COALESCE(sum(CASE WHEN COALESCE(stock.available,0) > 0 THEN 1 ELSE 0 END),0)::int AS in_stock_count,
      count(DISTINCT NULLIF(btrim(p.brand),''))::int AS brand_count,
      COALESCE(min(${basePriceExpr}),0)::numeric AS min_price,
      COALESCE(max(${basePriceExpr}),0)::numeric AS max_price,
      min(p.main_image) FILTER (WHERE p.main_image IS NOT NULL AND p.main_image <> '') AS image
      FROM categories c
      LEFT JOIN products p ON p.category_id=c.id AND p.active=true
      LEFT JOIN vw_sellable_stock_by_product stock ON stock.product_id=p.id
      WHERE c.active=true
      GROUP BY c.id,c.code,c.name,c.description
      HAVING count(p.id) > 0
      ORDER BY c.name`)).rows;
    // Child categories get their own public identity through /store/section/:code.
    // Counts come from sellable products only and never include drafts.
    const childRows = rows.length ? (await query(`SELECT s.parent_id,s.id,s.code,s.name,
      count(p.id)::int AS product_count
      FROM categories s
      LEFT JOIN products p ON p.category_id=s.id AND p.active=true AND p.status='active' AND p.can_sell=true
        AND NOT EXISTS (SELECT 1 FROM vw_noncompliant_products nc WHERE nc.product_id=p.id)
      WHERE s.active=true AND s.parent_id=ANY($1::uuid[])
      GROUP BY s.parent_id,s.id,s.code,s.name ORDER BY s.name`, [rows.map((r) => r.id)])).rows : [];
    res.json({ categories: rows.map((r) => ({
      id: r.id, code: r.code, name: r.name, nameEn: r.name, description: r.description,
      productCount: r.product_count, activeCount: r.active_count, inStockCount: r.in_stock_count,
      brandCount: r.brand_count, minPrice: Number(r.min_price || 0), maxPrice: Number(r.max_price || 0),
      image: r.image || null,
      subcategories: childRows.filter((child) => String(child.parent_id) === String(r.id)).map((child) => ({
        id: child.id, code: child.code, name: child.name, nameEn: child.name,
        productCount: Number(child.product_count || 0),
      })),
    })) });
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
  // One read path powers both the canonical catalog URL and the discovery
  // search URL. It is unauthenticated, bounded, and always inherits the
  // published/sellable/compliant gate from productFilters().
  const catalogResponse = async (req, res, fallbackSort) => {
    const { where, params, add } = await productFilters(req);
    const limit = Math.min(Math.max(Number(req.query.limit) || 24, 1), 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const channel = await channelFor(req);
    // `price` is the selected alias; it is already COALESCEd to zero. Postgres
    // only resolves bare output aliases in ORDER BY, not aliases inside an
    // expression, and `base` was never joined in this query.
    const sortMap = {
      name: 'p.name', newest: 'p.created_at DESC',
      price_asc: 'price ASC', price_desc: 'price DESC', relevance: 'p.name',
    };
    const sort = String(req.query.sort || fallbackSort);
    const count = (await query(`SELECT count(*)::int AS c FROM products p
      LEFT JOIN product_profiles pr ON pr.id=p.profile_id WHERE ${where.join(' AND ')}`, [...params])).rows[0].c;
    const limitParam = add(limit);
    const offsetParam = add(offset);
    let order = sortMap[sort] || sortMap[fallbackSort] || 'p.name';
    if (sort === 'relevance' && String(req.query.q || '').trim()) {
      // Exact SKU/name hits first; the same bound term used by the WHERE
      // clause, appended after paging parameters so the count query stays
      // unaffected.
      const like = add(`%${String(req.query.q).trim()}%`);
      order = `CASE WHEN p.sku ILIKE ${like} THEN 0 WHEN p.name ILIKE ${like} THEN 1 ELSE 2 END,p.name`;
    }
    // p.id makes every sort stable even when names or prices tie.
    const rawItems = (await query(`${productSelect} WHERE ${where.join(' AND ')}
      ORDER BY ${order},p.id LIMIT ${limitParam} OFFSET ${offsetParam}`, params)).rows;
    const items = await applyChannelPrices(channel, rawItems);
    res.json({ items, total: Number(count), limit, offset, channel: publicChannel(channel) });
  };

  app.get('/api/store/search', guarded(async (req, res) => catalogResponse(req, res, 'relevance')));
  app.get('/api/store/products', guarded(async (req, res) => catalogResponse(req, res, 'name')));

  // Purchasable presentations of one already-published, compliant product.
  // These are selection metadata only: stock is still checked by product id in
  // the checkout service, and the pricing engine remains authoritative. Only
  // active variants with an explicit price and sale units that convert 1:1 to
  // the base unit are exposed, so choosing an option never changes quantities.
  const purchaseOptionsFor = async (productId, item) => {
    const [variants, units, packValue] = await Promise.all([
      query(`SELECT id,sku,name,name_en,short_name,image_url,sale_price
        FROM product_variants
        WHERE product_id=$1 AND active=true AND status='active'
          AND sale_price IS NOT NULL AND sale_price>=0
        ORDER BY short_name NULLS LAST,name,sku LIMIT 20`, [productId]),
      query(`SELECT id,unit_code,unit_label,is_base_unit,conversion_to_base
        FROM product_units
        WHERE product_id=$1 AND allow_sale=true AND conversion_to_base=1
        ORDER BY is_base_unit DESC,unit_code LIMIT 20`, [productId]),
      query(`SELECT COALESCE(NULLIF(btrim(value_label),''),NULLIF(btrim(value#>>'{}'),'')) AS label
        FROM product_profile_values
        WHERE product_id=$1 AND upper(field_code)='PACK' LIMIT 1`, [productId]),
    ]);
    const saleUnits = units.rows;
    const baseUnit = saleUnits.find((row) => row.is_base_unit) || saleUnits[0] || null;
    const packLabel = String(packValue.rows[0]?.label || '').trim();
    const options = [{
      optionId: 'base', kind: 'base', variantId: null, unitId: baseUnit?.id || null,
      sku: item.sku, name: item.name, nameEn: item.name_en,
      label: packLabel || baseUnit?.unit_label || item.unit || (item.pack_size > 1 ? `×${item.pack_size}` : ''),
      price: Number(item.price || 0), image: item.main_image || '',
      available: Number(item.available || 0),
    }];
    for (const variant of variants.rows) {
      options.push({
        optionId: `variant:${variant.id}`, kind: 'variant', variantId: variant.id, unitId: baseUnit?.id || null,
        sku: variant.sku, name: variant.name || item.name, nameEn: variant.name_en || item.name_en,
        label: variant.short_name || variant.name || item.name,
        price: Number(variant.sale_price), image: variant.image_url || item.main_image || '',
        available: Number(item.available || 0),
      });
    }
    for (const unit of saleUnits) {
      if (unit.id === baseUnit?.id) continue;
      options.push({
        optionId: `unit:${unit.id}`, kind: 'unit', variantId: null, unitId: unit.id,
        sku: item.sku, name: item.name, nameEn: item.name_en,
        label: unit.unit_label || unit.unit_code,
        price: Number(item.price || 0), image: item.main_image || '',
        available: Number(item.available || 0),
      });
    }
    return options.slice(0, 25);
  };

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
    const purchaseOptions = await purchaseOptionsFor(req.params.id, item);
    // Curated images are optional authoring metadata. Generated views and
    // published image modules complete the gallery without any new DB writes.
    const storedImages = (await query('SELECT images FROM products WHERE id=$1', [req.params.id])).rows[0]?.images;
    const media = buildProductGallery(item, storedImages, purchaseOptions, contentModules);
    res.json({ item: { ...item, display, customAttributes, documents, contentModules,
      media, images: media.map((entry) => entry.src), purchaseOptions }, channel: publicChannel(channel) });
  }));
}
