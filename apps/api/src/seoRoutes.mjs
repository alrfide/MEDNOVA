// Server-rendered SEO shell for the public storefront. Only published
// snapshots and sellable products are read here; preview tokens and drafts are
// never part of HTML, sitemap or robots output.
import { renderStorefrontDocument } from './services/ssrRenderer.mjs';

const parseJ = (value) => {
  if (value === null || value === undefined) return {};
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return {}; }
};
const text = (value, fallback = '') => (value === null || value === undefined || value === '' ? fallback : String(value));
const xml = (value) => text(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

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
  const sellableProducts = async (channel) => {
    const rows = (await query(`SELECT p.id,p.sku,p.name,p.name_en,p.main_image AS image,
      COALESCE(s.available,0) AS available,COALESCE(base.price,0) AS price
      FROM products p
      LEFT JOIN vw_sellable_stock_by_product s ON s.product_id=p.id
      LEFT JOIN LATERAL (SELECT price FROM product_prices
        WHERE product_id=p.id AND organization_id IS NULL
          AND (valid_from IS NULL OR valid_from<=CURRENT_DATE) AND (valid_to IS NULL OR valid_to>=CURRENT_DATE)
        ORDER BY valid_from DESC NULLS LAST LIMIT 1) base ON true
      WHERE p.active=true AND p.status='active' AND p.can_sell=true
        AND COALESCE(s.available,0)>0 ORDER BY p.name LIMIT 12`)).rows;
    const listId = channel?.price_list_id || null;
    if (!listId) return rows;
    const prices = (await query(`SELECT DISTINCT ON (product_id) product_id,price FROM product_prices
      WHERE price_list_id=$1 AND organization_id IS NULL
        AND (valid_from IS NULL OR valid_from<=CURRENT_DATE) AND (valid_to IS NULL OR valid_to>=CURRENT_DATE)
      ORDER BY product_id,valid_from DESC NULLS LAST`, [listId])).rows;
    const byId = new Map(prices.map((row) => [String(row.product_id), Number(row.price)]));
    return rows.map((row) => byId.has(String(row.id)) ? { ...row, price: byId.get(String(row.id)) } : row);
  };
  const sendHtml = (res, status, html) => {
    res.status(status);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', status === 200 ? 'public, max-age=300' : 'no-store');
    res.send(html);
  };

  app.get('/robots.txt', (_req, res) => {
    res.type('text/plain; charset=utf-8').setHeader('Cache-Control', 'public, max-age=3600').send(
      `User-agent: *\nAllow: /\nDisallow: /store/preview/\nDisallow: /api/\nDisallow: /auth/\nSitemap: ${baseUrl()}/sitemap.xml\n`);
  });

  app.get('/sitemap.xml', async (_req, res) => {
    try {
      const rows = (await query(`SELECT DISTINCT ON (slug) slug,published_at FROM vw_published_pages
        WHERE slug IS NOT NULL ORDER BY slug,published_at DESC`)).rows;
      const categories = (await query(`SELECT DISTINCT c.code FROM categories c
        JOIN products p ON p.category_id=c.id AND p.active=true
        WHERE c.active=true AND c.code IS NOT NULL ORDER BY c.code`)).rows;
      const urls = [
        `${baseUrl()}/store`,
        ...rows.map((row) => `${baseUrl()}/store/page/${encodeURIComponent(row.slug)}`),
        ...categories.map((row) => `${baseUrl()}/store/section/${encodeURIComponent(String(row.code).toLowerCase())}`),
      ];
      const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
        urls.map((url) => `  <url><loc>${xml(url)}</loc><changefreq>weekly</changefreq></url>`).join('\n') + '\n</urlset>';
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

  app.get('/store', (req, res) => { void renderPage(req, res, null); });
  app.get('/store/page/:slug', (req, res) => { void renderPage(req, res, String(req.params.slug || '')); });
}
