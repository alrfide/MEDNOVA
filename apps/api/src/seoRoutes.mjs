// Server-rendered SEO shell for the public storefront. Only published
// snapshots and sellable products are read here; preview tokens and drafts are
// never part of HTML, sitemap or robots output.
import { renderStorefrontDocument } from './services/ssrRenderer.mjs';
import { safeMediaUrl } from './services/productContent.mjs';

const parseJ = (value) => {
  if (value === null || value === undefined) return {};
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return {}; }
};
const text = (value, fallback = '') => (value === null || value === undefined || value === '' ? fallback : String(value));
const xml = (value) => text(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Mirrors apps/web/src/features/storeSections.tsx so SSR and the SPA agree on
// English section names without importing browser-only icon dependencies.
const SECTION_NAMES_EN = {
  DEV: 'Medical Devices', MED: 'Medicines & Pharmacy', EME: 'Emergency & First Aid',
  DER: 'Dermatology', IMG: 'Medical Imaging', STE: 'Sterilisation & Disinfection',
  NUT: 'Nutrition & Enteral Feeding', RES: 'Respiratory & Oxygen',
  INJ: 'Injections & IV Fluids', BLD: 'Blood & Blood Banks',
  ORT: 'Orthopaedics & Supports', WND: 'Wound Care & Dressings',
  COR: 'Catheters & Medical Tubing', OBG: 'Obstetrics & Gynaecology',
  PED: 'Paediatrics', OPT: 'Ophthalmology', CLI: 'Clinic & Office Supplies',
  DEN: 'Dental Supplies', NUR: 'Nursing & Daily Care', SUR: 'Surgical Supplies',
  LAB: 'Laboratory & Tests', PPE: 'Personal Protective Equipment',
};
const sectionName = (row, locale) => locale === 'en'
  ? (SECTION_NAMES_EN[text(row?.code).toUpperCase()] || text(row?.name))
  : text(row?.name);

export function registerSeoRoutes({ app, query }) {
  const baseUrl = () => text(process.env.PUBLIC_STORE_URL || process.env.STORE_BASE_URL, 'http://localhost:5173').replace(/\/$/, '');
  const channelFor = async (req) => {
    const requested = text(req.query.channel).trim().slice(0, 40);
    let row = requested
      ? (await query('SELECT * FROM store_channels WHERE active=true AND code=$1', [requested])).rows[0]
      : null;
    if (!row) {
      const setting = (await query("SELECT value FROM admin_settings WHERE key='default_channel'")).rows[0];
      const code = text(parseJ(setting?.value));
      if (code) row = (await query('SELECT * FROM store_channels WHERE active=true AND code=$1', [code])).rows[0] || null;
    }
    if (!row) row = (await query('SELECT * FROM store_channels WHERE active=true ORDER BY code LIMIT 1')).rows[0] || null;
    return row;
  };
  const publishedFor = async (channelId, slug, pageType) => {
    const clauses = ['($1::uuid IS NULL OR channel_id IS NULL OR channel_id=$1)'];
    const params = [channelId || null];
    if (slug) { params.push(slug); clauses.push(`slug=$${params.length}`); }
    else { params.push(pageType); clauses.push(`page_type=$${params.length}`); }
    return (await query(`SELECT page_id,code,slug,title,title_en,page_type,seo,snapshot,published_at
      FROM vw_published_pages WHERE ${clauses.join(' AND ')} ORDER BY published_at DESC LIMIT 1`, params)).rows[0] || null;
  };
  const sellableProducts = async (channel, categoryId = null) => {
    // The same published/compliant gate as /api/store/products: only active,
    // sellable, in-stock, noncompliant-excluded products can reach SSR HTML.
    const rows = (await query(`SELECT p.id,p.sku,p.name,p.name_en,p.main_image AS image,
      COALESCE(s.available,0) AS available,COALESCE(base.price,0) AS price
      FROM products p
      LEFT JOIN vw_sellable_stock_by_product s ON s.product_id=p.id
      LEFT JOIN LATERAL (SELECT price FROM product_prices
        WHERE product_id=p.id AND organization_id IS NULL
          AND (valid_from IS NULL OR valid_from<=CURRENT_DATE) AND (valid_to IS NULL OR valid_to>=CURRENT_DATE)
        ORDER BY valid_from DESC NULLS LAST LIMIT 1) base ON true
      WHERE p.active=true AND p.status='active' AND p.can_sell=true
        AND ($1::uuid IS NULL OR p.category_id=$1)
        AND COALESCE(s.available,0)>0
        AND NOT EXISTS (SELECT 1 FROM vw_noncompliant_products nc WHERE nc.product_id=p.id)
      ORDER BY p.name LIMIT 12`, [categoryId])).rows;
    const clean = rows.map((row) => ({ ...row, image: safeMediaUrl(row.image) }));
    const listId = channel?.price_list_id || null;
    if (!listId) return clean;
    const prices = (await query(`SELECT DISTINCT ON (product_id) product_id,price FROM product_prices
      WHERE price_list_id=$1 AND organization_id IS NULL
        AND (valid_from IS NULL OR valid_from<=CURRENT_DATE) AND (valid_to IS NULL OR valid_to>=CURRENT_DATE)
      ORDER BY product_id,valid_from DESC NULLS LAST`, [listId])).rows;
    const byId = new Map(prices.map((row) => [String(row.product_id), Number(row.price)]));
    return clean.map((row) => byId.has(String(row.id)) ? { ...row, price: byId.get(String(row.id)) } : row);
  };
  const sectionFor = async (code) => (await query(`SELECT c.id,c.code,c.name
      FROM categories c
      WHERE c.active=true AND lower(c.code)=lower($1)
        AND EXISTS (SELECT 1 FROM products p
          LEFT JOIN vw_sellable_stock_by_product s ON s.product_id=p.id
          WHERE p.category_id=c.id AND p.active=true AND p.status='active' AND p.can_sell=true
            AND COALESCE(s.available,0)>0
            AND NOT EXISTS (SELECT 1 FROM vw_noncompliant_products nc WHERE nc.product_id=p.id))
      ORDER BY c.code LIMIT 1`, [code])).rows[0] || null;
  const sendHtml = (res, status, html) => {
    res.status(status);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', status === 200 ? 'public, max-age=300' : 'no-store');
    res.send(html);
  };

  app.get('/robots.txt', (_req, res) => {
    res.type('text/plain; charset=utf-8').setHeader('Cache-Control', 'public, max-age=3600').send(
      `User-agent: *\nAllow: /\nDisallow: /store/preview/\nDisallow: /store/checkout\nDisallow: /store/order\nDisallow: /store/account\nDisallow: /api/\nDisallow: /auth/\nSitemap: ${baseUrl()}/sitemap.xml\n`);
  });

  app.get('/sitemap.xml', async (_req, res) => {
    try {
      // Only published pages and sections with a compliant sellable product
      // may be advertised. Preview tokens and drafts never enter this file.
      const rows = (await query(`SELECT DISTINCT ON (slug) slug,published_at FROM vw_published_pages
        WHERE slug IS NOT NULL ORDER BY slug,published_at DESC`)).rows;
      const categories = (await query(`SELECT DISTINCT c.code FROM categories c
        WHERE c.active=true AND c.code IS NOT NULL
          AND EXISTS (SELECT 1 FROM products p
            LEFT JOIN vw_sellable_stock_by_product s ON s.product_id=p.id
            WHERE p.category_id=c.id AND p.active=true AND p.status='active' AND p.can_sell=true
              AND COALESCE(s.available,0)>0
              AND NOT EXISTS (SELECT 1 FROM vw_noncompliant_products nc WHERE nc.product_id=p.id))
        ORDER BY c.code`)).rows;
      const entries = [
        { loc: `${baseUrl()}/store`, changefreq: 'daily' },
        ...rows.map((row) => ({
          loc: `${baseUrl()}/store/page/${encodeURIComponent(row.slug)}`,
          lastmod: (() => { const date = new Date(row.published_at); return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10); })(),
        })),
        ...categories.map((row) => ({
          loc: `${baseUrl()}/store/section/${encodeURIComponent(String(row.code).toLowerCase())}`,
        })),
      ];
      const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
        entries.map((entry) => `  <url><loc>${xml(entry.loc)}</loc>${entry.lastmod ? `<lastmod>${xml(entry.lastmod)}</lastmod>` : ''}<changefreq>${entry.changefreq || 'weekly'}</changefreq></url>`).join('\n') + '\n</urlset>';
      res.type('application/xml; charset=utf-8').setHeader('Cache-Control', 'public, max-age=3600').send(body);
    } catch {
      res.status(500).type('text/plain').send('SITEMAP_FAILED');
    }
  });

  const renderPage = async (req, res, slug) => {
    try {
      const channel = await channelFor(req);
      const page = await publishedFor(channel?.id || null, slug, 'home');
      if (!page) return sendHtml(res, 404, '<!doctype html><html><head><title>Not found</title><meta name="robots" content="noindex"/></head><body><h1>Not found</h1></body></html>');
      const snapshot = parseJ(page.snapshot);
      const blocks = Array.isArray(snapshot.blocks) ? snapshot.blocks : [];
      const products = await sellableProducts(channel);
      const locale = text(req.query.lang) === 'en' ? 'en' : text(channel?.locale) === 'en' ? 'en' : 'ar';
      const seo = parseJ(page.seo);
      const canonical = `${baseUrl()}/store${slug ? `/page/${encodeURIComponent(slug)}` : ''}`;
      const html = renderStorefrontDocument({
        channel: { name: page.title, nameEn: page.title_en, currency: text(channel?.currency, 'YER'), locale },
        locale, page, blocks, products, seo, canonical,
        title: locale === 'en' && page.title_en ? page.title_en : page.title,
        description: seo.description,
      });
      sendHtml(res, 200, html);
    } catch {
      sendHtml(res, 503, '<!doctype html><html><head><title>Store unavailable</title><meta name="robots" content="noindex"/></head><body><h1>Store unavailable</h1></body></html>');
    }
  };

  const renderSection = async (req, res, code) => {
    try {
      const channel = await channelFor(req);
      const section = await sectionFor(code);
      if (!section) return sendHtml(res, 404, '<!doctype html><html><head><title>Not found</title><meta name="robots" content="noindex"/></head><body><h1>Not found</h1></body></html>');
      const products = await sellableProducts(channel, section.id);
      const locale = text(req.query.lang) === 'en' ? 'en' : text(channel?.locale) === 'en' ? 'en' : 'ar';
      const name = sectionName(section, locale);
      const canonical = `${baseUrl()}/store/section/${encodeURIComponent(String(section.code).toLowerCase())}`;
      const html = renderStorefrontDocument({
        channel: { name: section.name, nameEn: SECTION_NAMES_EN[text(section.code).toUpperCase()] || section.name, currency: text(channel?.currency, 'YER'), locale },
        locale,
        page: { title: section.name, title_en: SECTION_NAMES_EN[text(section.code).toUpperCase()] || section.name, page_type: 'listing' },
        blocks: [], products, seo: {}, canonical, title: name,
        description: locale === 'en' ? `Published ${name} products in the MEDNOVA store.` : `متجر MEDNOVA — منتجات ${name} المنشورة.`,
      });
      sendHtml(res, 200, html);
    } catch {
      sendHtml(res, 503, '<!doctype html><html><head><title>Store unavailable</title><meta name="robots" content="noindex"/></head><body><h1>Store unavailable</h1></body></html>');
    }
  };

  app.get('/store', (req, res) => { void renderPage(req, res, null); });
  app.get('/store/page/:slug', (req, res) => { void renderPage(req, res, String(req.params.slug || '')); });
  app.get('/store/section/:code', (req, res) => { void renderSection(req, res, String(req.params.code || '')); });
}
