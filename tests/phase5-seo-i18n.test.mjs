import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { renderStorefrontDocument } from '../apps/api/src/services/ssrRenderer.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFileSync(path.join(root, relative), 'utf8');
const renderer = read('apps/api/src/services/ssrRenderer.mjs');
const ui = read('apps/web/src/features/PublicStorefront.tsx');
const seoRoutes = read('apps/api/src/seoRoutes.mjs');

const base = {
  canonical: 'https://mednova.example/store',
  locale: 'en',
  channel: { name: 'الرئيسية', nameEn: 'Home' },
  page: { title: 'الرئيسية', title_en: 'Home' },
  seo: { title: 'MEDNOVA | التجارة الطبية الذكية', description: 'متجر المستلزمات الطبية' },
};

test('Phase 5.1 SSR resolves flat and localized SEO text without leaking Arabic into EN', () => {
  const en = renderStorefrontDocument(base);
  assert.match(en, /<title>MEDNOVA \| Home<\/title>/);
  assert.match(en, /class="ps-page-title">Home</);
  assert.doesNotMatch(en, /التجارة الطبية الذكية/);

  const ar = renderStorefrontDocument({ ...base, locale: 'ar' });
  assert.match(ar, /<title>MEDNOVA \| التجارة الطبية الذكية<\/title>/);

  const localized = renderStorefrontDocument({
    ...base,
    seo: { title: { ar: 'عنوان عربي', en: 'English title' }, description: { ar: 'وصف', en: 'English description' } },
  });
  assert.match(localized, /<title>English title<\/title>/);
  assert.match(localized, /name="description" content="English description"/);

  const explicit = renderStorefrontDocument({
    ...base,
    seo: { titleEn: 'Explicit EN', descriptionEn: 'Explicit EN description' },
  });
  assert.match(explicit, /<title>Explicit EN<\/title>/);
  assert.match(explicit, /name="description" content="Explicit EN description"/);
});

test('Phase 5.1 SSR emits safe canonical, hreflang, escaping and allowlisted OG image', () => {
  const html = renderStorefrontDocument({
    ...base,
    seo: {
      titleEn: 'Safe <title> & "quoted"',
      description: 'A "quote" & more',
      images: ['data:image/svg+xml,<svg/>', '//evil.example/x.png', '/images/products/MED-004.svg'],
    },
  });
  assert.match(html, /<title>Safe &lt;title&gt; &amp; &quot;quoted&quot;<\/title>/);
  assert.match(html, /name="description" content="A &quot;quote&quot; &amp; more"/);
  assert.match(html, /<link rel="canonical" href="https:\/\/mednova\.example\/store"\/>/);
  assert.match(html, /hreflang="ar" href="https:\/\/mednova\.example\/store"/);
  assert.match(html, /hreflang="en" href="https:\/\/mednova\.example\/store\?lang=en"/);
  assert.match(html, /hreflang="x-default" href="https:\/\/mednova\.example\/store"/);
  assert.match(html, /og:image" content="\/images\/products\/MED-004\.svg"/);
  assert.doesNotMatch(html, /data:image/);
  assert.doesNotMatch(html, /evil\.example/);
});

test('Phase 5.2 SSR and sitemap stay published-only and section routes are reachable', () => {
  assert.ok(seoRoutes.includes('AND NOT EXISTS (SELECT 1 FROM vw_noncompliant_products nc WHERE nc.product_id=p.id)'),
    'SSR products must use the public compliance gate');
  assert.ok(seoRoutes.includes('safeMediaUrl(row.image)'), 'SSR images must use the shared allowlist');
  assert.ok(seoRoutes.includes("app.get('/store/section/:code'"), 'section SSR route is missing');
  assert.ok(seoRoutes.includes('Disallow: /store/checkout'), 'transactional routes must not be indexed');
  assert.ok(seoRoutes.includes('<lastmod>'), 'sitemap must carry publication dates');
  assert.ok(!seoRoutes.includes('FROM store_pages'), 'SEO must read published snapshots only');
  assert.ok(renderer.includes('cfg.ctaHref ?? cfg.ctaLink ?? cfg.link'), 'published hero links must be honoured');
  assert.ok(renderer.includes('safeMediaUrl(cfg.ctaHref'), 'hero links must be allowlisted');
  const server = read('server.js');
  const dockerNginx = read('infra/nginx/default.conf');
  const vpsNginx = read('deploy/vps/nginx-mednova.conf');
  assert.ok(server.includes("p.startsWith('/store/section/')"), 'Hostinger entry must proxy section SSR');
  assert.ok(dockerNginx.includes('location /store/section/'), 'Docker nginx must proxy section SSR');
  assert.ok(vpsNginx.includes('location = /store'), 'VPS nginx must proxy SSR routes');
  assert.ok(vpsNginx.includes('location /store/section/'), 'VPS nginx must proxy section SSR');
});

test('Phase 5.1 keeps SSR browser-global-free and shares the SPA title rule', () => {
  assert.ok(renderer.includes('import { safeMediaUrl }'), 'SSR images must use the shared allowlist');
  assert.ok(renderer.includes('const seoText ='), 'SSR SEO text resolution is missing');
  assert.ok(!/window\.|document\.|localStorage/.test(renderer), 'SSR must stay free of browser globals');
  assert.ok(ui.includes('function pageDocumentTitle'), 'SPA SEO title helper is missing');
  assert.ok(ui.includes('data.titleEn ?? data.title_en'), 'SPA must read explicit English SEO fields');
  assert.ok(ui.includes('englishPageTitle ? `MEDNOVA | ${englishPageTitle}`'), 'SPA must fall back to title_en');
  assert.ok(!ui.includes('document.title = textOf(seo.title, locale)'), 'old Arabic-only title rule still present');
  assert.ok(!ui.includes('textOf(seo.description, locale)'), 'SPA description must read the scoped page object');
  assert.ok(seoRoutes.includes('renderStorefrontDocument'), 'SEO routes must still use the SSR renderer');
});
