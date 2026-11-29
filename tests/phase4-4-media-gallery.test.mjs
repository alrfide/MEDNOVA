import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { buildProductGallery } from '../apps/api/src/storefrontRoutes.mjs';
import { safeMediaUrl } from '../apps/api/src/services/productContent.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFileSync(path.join(root, relative), 'utf8');

const generator = read('scripts/generate-product-images.mjs');
const api = read('apps/api/src/storefrontRoutes.mjs');
const content = read('apps/api/src/services/productContent.mjs');
const telemetry = read('apps/api/src/productContentRoutes.mjs');
const ui = read('apps/web/src/features/PublicStorefront.tsx');
const css = read('apps/web/src/features/publicStorefront.css');
const docs = read('docs/PHASE4_DISCOVERY_MERCHANDISING_2026-11-29.md');
const vite = read('apps/web/vite.config.ts');
const migrations = read('apps/api/src/db/migrate.ts');

test('Phase 4.4 generator emits multiple local views without changing seed data', () => {
  assert.ok(generator.includes("const VIEWS = ["), 'view list is missing');
  assert.ok(generator.includes("suffix: '', kind: 'hero'"), 'stable hero filename must remain');
  assert.ok(generator.includes("suffix: '-detail', kind: 'detail'"), 'detail view is missing');
  assert.ok(generator.includes("suffix: '-package', kind: 'package'"), 'package view is missing');
  assert.ok(generator.includes('main_image IS DISTINCT FROM $1'), 'regeneration must not rewrite identical DB values');
  assert.ok(generator.includes('${p.sku}${view.suffix}.svg'), 'files must stay keyed by SKU');
  assert.ok(!migrations.includes('039_'), 'Phase 4.4 must stay schema-free');
  assert.equal(readdirSync(path.join(root, 'apps/api/migrations')).filter((file) => /^039_/.test(file)).length, 0,
    'no new migration may be added for this phase');
});

test('Phase 4.4 exposes a sanitized gallery only on the gated detail read', () => {
  assert.ok(api.includes('publishedModules, draftModules, safeMediaUrl'), 'shared URL allowlist is not imported');
  assert.ok(api.includes('export function buildProductGallery'), 'gallery builder is missing');
  assert.ok(api.includes('GENERATED_SKU = /^[A-Za-z0-9._-]{1,80}$/'), 'generated paths must be bounded');
  assert.ok(api.includes("hero === `/images/products/${sku}.svg`"), 'generated views must only follow generator-linked heroes');
  assert.ok(api.includes('SELECT images FROM products WHERE id=$1'), 'curated images must come from the DB');
  assert.ok(api.includes('media, images: media.map((entry) => entry.src)'), 'detail response is missing the additive gallery');
  assert.ok(api.includes("AND NOT EXISTS (SELECT 1 FROM vw_noncompliant_products nc WHERE nc.product_id=p.id)"),
    'public detail must keep the compliance gate');
  assert.ok(!api.includes('/auth/me'), 'public store API must never probe the session');
});

test('Phase 4.4 gallery sources pass the same allowlist as published media', () => {
  assert.equal(safeMediaUrl('https://cdn.example.com/a.jpg'), 'https://cdn.example.com/a.jpg');
  assert.equal(safeMediaUrl('/images/products/MED-004-detail.svg'), '/images/products/MED-004-detail.svg');
  assert.equal(safeMediaUrl('data:image/svg+xml,<svg/>'), '');
  assert.equal(safeMediaUrl('//evil.example/x.png'), '');
  assert.equal(safeMediaUrl('/\\evil.example'), '');
  assert.ok(content.includes('export const safeMediaUrl'), 'safe URL helper must be shared, not duplicated');

  const item = { sku: 'MED-004', name: ' Industrial dressing ', name_en: 'Dressing', main_image: '/images/products/MED-004.svg' };
  const gallery = buildProductGallery(item, [
    { src: 'https://cdn.example.com/curated.jpg', alt: 'Curated' },
    'data:image/svg+xml,<svg/>',
    '//evil.example/x.png',
  ], [
    { image: '/images/products/MED-004-detail.svg', name: 'Variant', nameEn: 'Variant' },
  ], [
    { moduleType: 'image', config: { src: '/media/published.jpg', alt: 'Published' }, title: 'Module', titleEn: 'Module' },
  ]);
  assert.deepEqual(gallery.map((entry) => entry.src), [
    '/images/products/MED-004.svg',
    'https://cdn.example.com/curated.jpg',
    '/images/products/MED-004-detail.svg',
    '/images/products/MED-004-package.svg',
    '/media/published.jpg',
  ], 'gallery order must be stable and deduplicated');
  assert.deepEqual(gallery[0].alt, { ar: ' Industrial dressing ', en: 'Dressing' });
  assert.equal(gallery[1].alt.ar, 'Curated');

  const uploaded = buildProductGallery({ sku: 'NEW-1', name: 'New', main_image: 'https://cdn.example.com/hero.jpg' }, []);
  assert.deepEqual(uploaded.map((entry) => entry.src), ['https://cdn.example.com/hero.jpg'],
    'products without generator-linked heroes must not get missing local files');
});

test('Phase 4.4 measurement reuses anonymous telemetry and never adds identity fields', () => {
  assert.ok(telemetry.includes("module_click: ['module', 'cta', 'image']"), 'image must stay an allowed anonymous target');
  assert.ok(content.includes("EVENT_TYPES = ['product_view', 'video_play', 'guide_open', 'module_click']"),
    'no new event type may be introduced');
  assert.ok(!content.includes('gallery_view'), 'gallery views must use the existing product_view counter');
  assert.ok(telemetry.includes('no identity, no URL, no IP'), 'telemetry contract must stay anonymous');
  assert.ok(ui.includes("reportInteraction('module_click', detailId, undefined, 'image')"), 'thumbnail selection is not measured');
});

test('Phase 4.4 storefront gallery is keyboard accessible without new bundle warnings', () => {
  assert.ok(ui.includes('className="ps-gallery-thumbs" role="tablist"'), 'thumbnail list is missing');
  assert.ok(ui.includes('aria-controls="ps-gallery-image"'), 'thumbnails must point to the main image');
  assert.ok(ui.includes('tabIndex={index === galleryIndex ? 0 : -1}'), 'roving tab order is missing');
  assert.ok(ui.includes("event.key === 'ArrowLeft' || event.key === 'ArrowRight'"), 'arrow-key navigation is missing');
  assert.ok(ui.includes('className="ps-gallery-caption" aria-live="polite"'), 'gallery position must be announced');
  assert.ok(css.includes('.ps-gallery-caption'), 'caption styling is missing');
  assert.ok(!ui.includes('/auth/me'), 'guest storefront must not probe the session');
  assert.ok(vite.includes('manualChunks'), 'existing chunk splitting must remain');
  assert.ok(!vite.includes('chunkSizeWarningLimit'), 'chunk warning limit must not be raised');
  assert.ok(docs.includes('- [x] 4.4 — معرض وسائط غني وقياس الأثر'), 'phase document must be updated');
});
