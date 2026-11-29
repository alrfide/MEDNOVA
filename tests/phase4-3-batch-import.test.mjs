import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { parseProductCSV } from '../apps/api/src/productImportRoutes.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFileSync(path.join(root, relative), 'utf8');

const api = read('apps/api/src/productImportRoutes.mjs');
const phase1 = read('apps/api/src/phase1Routes.mjs');
const ui = read('apps/web/src/features/ProductBatchImportWorkspace.tsx');
const controlCenter = read('apps/web/src/features/AdminControlCenter.tsx');
const css = read('apps/web/src/features/productImport.css');
const docs = read('docs/PHASE4_DISCOVERY_MERCHANDISING_2026-11-29.md');

test('Phase 4.3 exposes only admin-only, strictly validated import endpoints', () => {
  assert.ok(api.includes("const admin = [auth, allow('admin')]"), 'import routes must require admin access');
  assert.ok(api.includes("app.get('/api/db/product-import/template', ...admin"), 'template endpoint is missing');
  assert.ok(api.includes("app.post('/api/db/product-import/preview', ...admin"), 'preview endpoint is missing');
  assert.ok(api.includes("app.post('/api/db/product-import/commit', ...admin"), 'commit endpoint is missing');
  assert.ok(api.includes('}).strict().safeParse(req.body)'), 'unexpected payload fields must be rejected');
  assert.ok(api.includes('MAX_ROWS = 500'), 'batch size must stay bounded');
  assert.ok(api.includes('MAX_TEXT = 2_000_000'), 'payload size must stay bounded');
  assert.ok(phase1.includes('registerProductImportRoutes({ app, auth, allow, query, withTransaction, fullProductSchema, createProductRecord })'),
    'import module must be registered with the shared validated creation path');
});

test('Phase 4.3 preview never writes and reports human-readable row errors', () => {
  const previewBlock = api.slice(api.indexOf("app.post('/api/db/product-import/preview'"), api.indexOf("app.post('/api/db/product-import/commit'"));
  assert.ok(previewBlock.includes('res.json({ ...result, dryRun: true, writes: 0 })'), 'preview must report zero writes');
  assert.doesNotMatch(previewBlock, /\b(INSERT|UPDATE|DELETE)\b/, 'preview must only read');
  assert.ok(api.includes('rejectedRows: rejected'), 'preview must return rejected rows');
  assert.ok(api.includes('المجموعة غير موجودة أو غير نشطة'), 'directory errors must be readable in Arabic');
  assert.ok(api.includes('قيمة رقمية غير صالحة في عمود'), 'value errors must name the column');
  assert.ok(api.includes('recognizedColumns'), 'preview must show recognized columns');
});

test('Phase 4.3 commit revalidates the batch and writes only through the shared creation path', () => {
  assert.ok(api.includes('await withTransaction(async (c)'), 'commit must be atomic');
  assert.ok(api.includes('const batch = await prepareBatch(text, c)'), 'commit must not trust a stale preview');
  assert.ok(api.includes('if (batch.rejected) throw'), 'invalid rows must block the whole batch');
  assert.ok(api.includes('fullProductSchema.safeParse(payload)'), 'new products must use the full product schema');
  assert.ok(api.includes('fullProductSchema.partial().safeParse(patch)'), 'updates must use the same schema rules');
  assert.ok(api.includes("createProductRecord(c, line.payload, req.user.sub, 'product_batch_import_created'"), 'writes must reuse the validated creation path');
  assert.ok(api.includes("action='product_batch_imported'"), 'commit must be idempotent by batch id');
  assert.ok(api.includes("'product_batch_imported', 'product_import_batch'"), 'batch audit row is missing');
  assert.ok(api.includes("'product_batch_import_created'"), 'per-row creation audit is missing');
  assert.ok(api.includes("'product_batch_import_updated'"), 'per-row update audit is missing');
});

test('Phase 4.3 does not weaken publishing, compliance, units or directory rules', () => {
  assert.ok(api.includes("const UPDATE_BLOCKED = ['registrationNo'"), 'compliance fields on existing products must stay locked');
  assert.ok(api.includes("'udiDi', 'baseUnit', 'saleUnit', 'purchaseUnit'"), 'unit and UDI fields on existing products must stay locked');
  assert.ok(api.includes('if (!found) errors.push(\'المجموعة غير موجودة أو غير نشطة\')'), 'categories must not be created implicitly');
  assert.ok(api.includes('av.active=true'), 'attribute values must already exist and be active');
  assert.ok(api.includes('units WHERE active=true'), 'units must already exist and be active');
  assert.ok(api.includes('isGtinValid'), 'GTIN validation must remain');
  assert.ok(api.includes('فئة الجهاز تتطلب UDI-DI'), 'device UDI rule must remain');
  assert.ok(!api.includes('SET active'), 'import must never force activation');
  assert.ok(!api.includes("status='active'"), 'import must never force a product status');
  assert.ok(!api.includes('FORCE ROW LEVEL SECURITY'), 'additive RLS rules must not be forced');
  assert.ok(phase1.includes('batchId: options.batchId || null'), 'shared creation audit must carry the batch id');
});

test('Phase 4.3 admin UI keeps preview separate from the write step', () => {
  assert.ok(ui.includes("apiDownload('/api/db/product-import/template')"), 'template download is missing');
  assert.ok(ui.includes("apiRequest('/api/db/product-import/preview'"), 'preview request is missing');
  assert.ok(ui.includes("apiRequest('/api/db/product-import/commit'"), 'commit request is missing');
  assert.ok(ui.includes('setPreviewText(text)'), 'commit must use the exact previewed text');
  assert.ok(ui.includes('disabled={!preview || preview.rejected > 0 || preview.accepted === 0 || busy}'), 'commit must be blocked until all rows are valid');
  assert.ok(ui.includes('className="pi-report"'), 'readable preview report is missing');
  assert.ok(controlCenter.includes("import ProductBatchImportWorkspace from './ProductBatchImportWorkspace'"), 'admin module is not imported');
  assert.ok(controlCenter.includes("{ key: 'product-import', label: 'استيراد دفعات المنتجات'"), 'admin nav entry is missing');
  assert.ok(controlCenter.includes("{module === 'product-import' && <ProductBatchImportWorkspace notify={notify} />}"), 'admin module is not rendered');
  assert.ok(css.includes('.pi-textarea') && css.includes('.pi-errors'), 'import styles are missing');
  assert.ok(docs.includes('- [x] 4.3 — استيراد دفعات CSV بمعاينة تحقق'), 'phase document must be updated');
});

test('Phase 4.3 CSV parser handles BOM, quoted separators and rejects unterminated quotes', () => {
  const { headers, data } = parseProductCSV('\uFEFFSKU,name,الوصف\nA,"اسم, مع quoted","سطر\nثان"\n');
  assert.deepEqual(headers, ['SKU', 'name', 'الوصف']);
  assert.deepEqual(data, [['A', 'اسم, مع quoted', 'سطر\nثان']]);
  assert.throws(() => parseProductCSV('SKU,name\n"unterminated'), /INVALID_CSV/);
});
