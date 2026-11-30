import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { renderStorefrontDocument } from '../apps/api/src/services/ssrRenderer.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFileSync(path.join(root, relative), 'utf8');

const document = renderStorefrontDocument({
  canonical: 'https://mednova.example/store',
  locale: 'en',
  channel: { name: 'الرئيسية', nameEn: 'Home' },
  page: { title: 'الرئيسية', title_en: 'Home' },
  seo: {
    titleEn: 'Localized title',
    descriptionEn: 'Localized description',
    images: ['/images/products/MED-004.svg'],
  },
});

test('Phase 5.4 live SEO gates assert canonical, OG, hreflang and localized title', () => {
  assert.match(document, /<title>Localized title<\/title>/);
  assert.match(document, /<meta name="description" content="Localized description"\/>/);
  assert.match(document, /<link rel="canonical" href="https:\/\/mednova\.example\/store"\/>/);
  assert.match(document, /hreflang="ar" href="https:\/\/mednova\.example\/store"/);
  assert.match(document, /hreflang="en" href="https:\/\/mednova\.example\/store\?lang=en"/);
  assert.match(document, /hreflang="x-default" href="https:\/\/mednova\.example\/store"/);
  assert.match(document, /<meta property="og:title" content="Localized title"\/>/);
  assert.match(document, /<meta property="og:description" content="Localized description"\/>/);
  assert.match(document, /<meta property="og:url" content="https:\/\/mednova\.example\/store"\/>/);
  assert.match(document, /<meta property="og:image" content="\/images\/products\/MED-004\.svg"\/>/);
});

test('Phase 5.4 guest storefront is independently gated against /auth/me probes', () => {
  for (const [label, relative] of [
    ['public store UI', 'apps/web/src/features/PublicStorefront.tsx'],
    ['public store API', 'apps/api/src/storefrontRoutes.mjs'],
    ['SEO routes', 'apps/api/src/seoRoutes.mjs'],
    ['SSR renderer', 'apps/api/src/services/ssrRenderer.mjs'],
    ['Hostinger entry', 'server.js'],
  ]) {
    assert.ok(!read(relative).includes('/auth/me'), `${label} must not probe the session endpoint`);
  }

  // The admin shell may call /auth/me, but only after explicitly bailing out
  // on /store routes; guest storefronts must never reach that call.
  const entry = read('apps/web/src/main.tsx');
  const guard = entry.indexOf("startsWith('/store')");
  const probe = entry.indexOf("apiRequest('/auth/me')");
  assert.ok(guard >= 0, 'admin shell must short-circuit session checks for /store');
  assert.ok(probe >= 0 && guard < probe, '/auth/me must come after the /store guard');

  assert.ok(!/\/auth\/me/.test(document), 'SSR HTML must not reference the session endpoint');
});

test('Phase 5.4 keeps deployment and SEO gates wired into the suite', () => {
  const seoGates = read('tests/phase5-seo-i18n.test.mjs');
  assert.ok(seoGates.includes('Phase 5.3 deployment routing'), 'deployment routing gate is missing');
  assert.ok(seoGates.includes('vw_noncompliant_products'), 'published-only gate is missing');
  assert.ok(seoGates.includes('og:image'), 'OG image gate is missing');
  const apiGates = read('apps/api/tests/integration.test.mjs');
  assert.ok(apiGates.includes('canonicalOrigin'), 'live canonical assertion is missing');
  assert.ok(apiGates.includes('og:title'), 'live OG assertion is missing');
});
