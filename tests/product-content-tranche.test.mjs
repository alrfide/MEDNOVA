import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFileSync(path.join(root, relative), 'utf8');

const migrate = read('apps/api/src/db/migrate.ts');
const sql = read('apps/api/migrations/028_product_content_and_analytics.sql');
const service = read('apps/api/src/services/productContent.mjs');
const routes = read('apps/api/src/productContentRoutes.mjs');
const storefront = read('apps/api/src/storefrontRoutes.mjs');
const apiIndex = read('apps/api/src/index.ts');
const ui = read('apps/web/src/features/PublicStorefront.tsx');
const workspace = read('apps/web/src/features/ProductContentWorkspace.tsx');
const control = read('apps/web/src/features/AdminControlCenter.tsx');
const uiCss = read('apps/web/src/features/publicStorefront.css');
const adminCss = read('apps/web/src/features/controlCenter.css');

test('migration 028 keeps rich content draft/published separated and telemetry non-PII', () => {
  assert.ok(migrate.includes("version:'028_product_content_and_analytics'"), 'migration 028 is not registered');
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS product_content_modules'), 'content module table is missing');
  assert.ok(sql.includes('published_config jsonb'), 'immutable published snapshot column is missing');
  assert.ok(sql.includes('CHECK (status <> \'published\' OR published_config IS NOT NULL)'), 'published rows need a snapshot');
  assert.ok(sql.includes('CREATE OR REPLACE VIEW vw_published_product_content'), 'published-only view is missing');
  assert.ok(/WHERE m\.status = 'published' AND m\.visible = true/.test(sql), 'view must exclude drafts and hidden modules');
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS storefront_interactions'), 'interaction table is missing');
  assert.ok(/event_type text NOT NULL CHECK \(event_type IN \('product_view','video_play','guide_open','module_click'\)\)/.test(sql), 'events must be bounded');
  assert.ok(sql.includes('ALTER TABLE preview_tokens ADD COLUMN IF NOT EXISTS product_id'), 'product preview tokens are missing');
  assert.ok(!/ip|user_id|cookie|query_string/i.test(sql.split('CREATE TABLE IF NOT EXISTS storefront_interactions')[1].split('CREATE INDEX')[0]), 'telemetry must not store identity fields');
  assert.ok(!/vw_sellable_stock/.test(sql), 'the new migration must not rewrite the sellable-stock safety view');
});

test('content service builds allowlisted embeds and drops unknown config keys', () => {
  assert.ok(service.includes('youtube-nocookie.com/embed/'), 'only privacy-friendly YouTube embeds are allowed');
  assert.ok(service.includes('player.vimeo.com/video/'), 'only the Vimeo player host is allowed');
  assert.ok(!/iframe|dangerous|innerHTML/i.test(service), 'the service must never produce markup');
  assert.ok(service.includes('INVALID_VIDEO_REFERENCE'), 'invalid video references must be rejected');
  assert.ok(service.includes('INVALID_GUIDE_DOCUMENT'), 'guide documents must reference existing product evidence');
  assert.ok(/approval_status='approved' AND public_visible=true/.test(service), 'public guides need approved, public documents');
  assert.ok(sql.includes('published_config AS config'), 'published view must expose the immutable snapshot');
  assert.ok(service.includes('FROM vw_published_product_content'), 'public mapping must read the published-only view');
  assert.ok(service.includes('draftModules'), 'admin-issued draft previews need a distinct mapping');
});

test('admin writes are audited while public reads and telemetry stay narrow', () => {
  assert.ok(routes.includes("app.get('/api/admin/products/:productId/content', ...admin"), 'admin content read is missing');
  assert.ok(routes.includes("app.post('/api/admin/product-content/:id/publish', ...admin"), 'publication must be admin-only');
  assert.ok(routes.includes("app.get('/api/admin/storefront-interactions', ...readReports"), 'aggregates need a role gate');
  assert.ok(routes.includes("allow('admin', 'accountant')"), 'aggregate readers are too broad or missing');
  assert.ok(routes.includes("app.post('/api/store/telemetry'"), 'bounded telemetry endpoint is missing');
  assert.ok(!/app\.post\('\/api\/store\/telemetry'[^)]*auth/.test(routes), 'telemetry must stay anonymous');
  assert.ok(/INSERT INTO storefront_interactions\(product_id,module_id,channel_code,event_type,target\)/.test(routes), 'telemetry insert must persist bounded tokens only');
  assert.ok(routes.includes('INVALID_EVENT_TARGET'), 'event targets must be allowlisted');
  assert.ok(routes.includes('TOO_MANY_EVENTS'), 'telemetry needs a per-caller bound');
  assert.ok(apiIndex.includes('registerProductContentRoutes({app,auth,allow,query})'), 'content routes are not registered');
  assert.ok(/csrfGuard\(req:any,res:any,next:any\)[^}]*req\.path==='\/api\/store\/telemetry'/.test(apiIndex), 'CSRF exemption must be limited to telemetry');
  assert.ok(storefront.includes('publishedModules(query, req.params.id, channel?.id)'), 'product detail must read published content');
  assert.ok(storefront.includes('draftModules(query, token.product_id)'), 'preview token is the only draft exception');
});

test('storefront renders plain React content with revalidated embeds and anonymous events', () => {
  assert.ok(ui.includes('function safeVideoEmbed'), 'embed URL revalidation is missing');
  assert.ok(ui.includes('youtube-nocookie\\.com\\/embed'), 'client embed allowlist is incomplete');
  assert.ok(ui.includes('contentModules.map(renderContentModule)'), 'content modules are not rendered in product detail');
  assert.ok(ui.includes("reportInteraction('product_view'"), 'product view telemetry is missing');
  assert.ok(ui.includes("reportInteraction('video_play'"), 'video telemetry is missing');
  assert.ok(ui.includes("reportInteraction('guide_open'"), 'guide telemetry is missing');
  assert.ok(!/dangerouslySetInnerHTML/.test(ui), 'storefront must never render raw HTML');
  assert.ok(!ui.includes('/auth/me'), 'guest storefront must not probe the session');
  assert.ok(!ui.includes('/api/store/orders'), 'public storefront must never post an order');
  assert.ok(uiCss.includes('.ps-video-wrap iframe'), 'video embed styling is missing');
  assert.ok(uiCss.includes('.ps-content-features'), 'feature grid styling is missing');
  assert.ok(control.includes("key: 'product-content'"), 'content authoring is missing from the single control center');
  assert.ok(control.includes("import ProductContentWorkspace from './ProductContentWorkspace'"), 'content workspace is not wired');
  assert.ok(workspace.includes("/api/admin/product-content/${row.id}/publish"), 'publish action is missing from authoring UI');
  assert.ok(workspace.includes('/api/admin/storefront-interactions?productId='), 'aggregate view is missing from authoring UI');
  assert.ok(adminCss.includes('.ac-block button:disabled'), 'workspace action styling is missing');
});
