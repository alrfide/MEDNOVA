import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const BASE = (process.env.API_BASE_URL || 'http://localhost:4100').replace(/\/$/, '');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();

const parseCookie = (cookie, name) => {
  const part = String(cookie || '').split(';').map((x) => x.trim()).find((x) => x.startsWith(`${name}=`));
  return part ? decodeURIComponent(part.slice(name.length + 1)) : '';
};
const mergeCookies = (setCookies, previous = '') => {
  const jar = new Map();
  for (const part of String(previous).split(';')) {
    const i = part.indexOf('=');
    if (i > 0) jar.set(part.slice(0, i).trim(), part.slice(i + 1).trim());
  }
  for (const line of setCookies || []) {
    const pair = String(line).split(';')[0];
    const i = pair.indexOf('=');
    if (i < 0) continue;
    const key = pair.slice(0, i).trim();
    const value = pair.slice(i + 1).trim();
    if (!value || /Max-Age=0/i.test(line)) jar.delete(key);
    else jar.set(key, value);
  }
  return [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
};

async function call(path, { method = 'GET', body, session } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json; charset=utf-8';
  if (session) {
    if (session.cookie) headers.Cookie = session.cookie;
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && session.csrf) headers['X-CSRF-Token'] = session.csrf;
  }
  const response = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const cookie = mergeCookies(response.headers.getSetCookie?.() || [], session?.cookie || '');
  const text = await response.text();
  let data = text;
  try { data = text ? JSON.parse(text) : {}; } catch { /* plain CSV response */ }
  return { status: response.status, data, cookie, csrf: parseCookie(cookie, 'mednova_csrf') };
}

async function login(username, password) {
  const result = await call('/auth/login', { method: 'POST', body: { username, password } });
  assert.equal(result.status, 200, `login failed for ${username}: ${JSON.stringify(result.data)}`);
  return { cookie: result.cookie, csrf: result.csrf, user: result.data.user };
}

const cell = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
const csv = (headers, rows) => [headers, ...rows].map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';

test('MEDNOVA Phase 4.3: CSV batch import preview and audited commit', async (t) => {
  const sku = `IMP${randomUUID().replace(/-/g, '').slice(0, 9).toUpperCase()}`;
  const batchId = randomUUID();
  const updateBatchId = randomUUID();
  let createdProductId = null;

  try {
    const admin = await login('admin', 'Admin@Mednova2026');
    const buyer = await login('buyer', 'Buyer@Mednova2026');
    const category = (await db.query("SELECT coalesce(nullif(code,''),name) AS value FROM categories WHERE active=true ORDER BY name LIMIT 1")).rows[0]?.value || '';

    await t.test('template is admin-only and includes the canonical Arabic columns', async () => {
      const denied = await call('/api/db/product-import/template', { session: buyer });
      assert.equal(denied.status, 403);
      const template = await call('/api/db/product-import/template', { session: admin });
      assert.equal(template.status, 200);
      assert.match(String(template.data), /SKU/);
      assert.match(String(template.data), /اسم الصنف/);
    });

    const validText = csv(['SKU', 'name', 'سعر البيع', 'المجموعة'], [[sku, 'صنف استيراد تجريبي', 12345, category]]);
    const invalidText = csv(['SKU', 'name', 'سعر البيع', 'المجموعة'], [['', '', 'غير رقم', 'مجموعة غير موجودة']]);

    await t.test('preview reports readable row errors and never writes', async () => {
      const denied = await call('/api/db/product-import/preview', { method: 'POST', session: buyer, body: { text: validText } });
      assert.equal(denied.status, 403);

      const invalid = await call('/api/db/product-import/preview', { method: 'POST', session: admin, body: { text: invalidText } });
      assert.equal(invalid.status, 200);
      assert.equal(invalid.data.rejected, 1);
      assert.ok(invalid.data.rejectedRows[0].errors.some((error) => String(error).includes('SKU مطلوب')));
      assert.ok(invalid.data.rejectedRows[0].errors.some((error) => String(error).includes('قيمة رقمية غير صالحة')));

      const preview = await call('/api/db/product-import/preview', { method: 'POST', session: admin, body: { text: validText } });
      assert.equal(preview.status, 200);
      assert.equal(preview.data.dryRun, true);
      assert.equal(preview.data.writes, 0);
      assert.equal(preview.data.accepted, 1);
      assert.equal(preview.data.rejected, 0);
      assert.equal(preview.data.acceptedRows[0].action, 'create');
      assert.ok(preview.data.recognizedColumns.includes('SKU'));
      assert.equal((await db.query('SELECT 1 FROM products WHERE sku=$1', [sku])).rowCount, 0);
    });

    await t.test('commit is atomic, idempotent and audited', async () => {
      const denied = await call('/api/db/product-import/commit', {
        method: 'POST', session: buyer, body: { text: validText, batchId },
      });
      assert.equal(denied.status, 403);

      const stale = await call('/api/db/product-import/commit', {
        method: 'POST', session: admin, body: { text: invalidText, batchId: randomUUID() },
      });
      assert.equal(stale.status, 400);
      assert.equal(stale.data.error, 'INVALID_IMPORT_BATCH');

      const result = await call('/api/db/product-import/commit', {
        method: 'POST', session: admin, body: { text: validText, batchId, fileName: 'batch.csv' },
      });
      assert.equal(result.status, 200, JSON.stringify(result.data));
      assert.equal(result.data.created, 1);
      assert.equal(result.data.updated, 0);
      assert.equal(result.data.rows[0].sku, sku);
      createdProductId = result.data.rows[0].productId;

      const product = (await db.query('SELECT id,name,sku FROM products WHERE id=$1', [createdProductId])).rows[0];
      assert.equal(product.sku, sku);
      assert.equal(product.name, 'صنف استيراد تجريبي');
      const price = (await db.query('SELECT price::text FROM product_prices WHERE product_id=$1 ORDER BY valid_from DESC LIMIT 1', [createdProductId])).rows[0];
      assert.equal(Number(price.price), 12345);

      const audits = (await db.query("SELECT action FROM audit_events WHERE metadata->>'batchId'=$1 ORDER BY action", [batchId])).rows.map((row) => row.action).sort();
      assert.deepEqual(audits, ['product_batch_import_created', 'product_batch_imported']);

      const repeated = await call('/api/db/product-import/commit', {
        method: 'POST', session: admin, body: { text: validText, batchId },
      });
      assert.equal(repeated.status, 409);
      assert.equal(repeated.data.error, 'BATCH_ALREADY_APPLIED');
    });

    await t.test('existing SKUs are updated without changing compliance or unit fields', async () => {
      const updateText = csv(['SKU', 'name', 'سعر البيع'], [[sku, 'صنف استيراد محدّث', 15000]]);
      const preview = await call('/api/db/product-import/preview', { method: 'POST', session: admin, body: { text: updateText } });
      assert.equal(preview.status, 200);
      assert.equal(preview.data.acceptedRows[0].action, 'update');

      const result = await call('/api/db/product-import/commit', {
        method: 'POST', session: admin, body: { text: updateText, batchId: updateBatchId },
      });
      assert.equal(result.status, 200, JSON.stringify(result.data));
      assert.equal(result.data.updated, 1);
      assert.equal((await db.query('SELECT name FROM products WHERE id=$1', [createdProductId])).rows[0].name, 'صنف استيراد محدّث');
      assert.equal(Number((await db.query('SELECT price FROM product_prices WHERE product_id=$1 ORDER BY valid_from DESC LIMIT 1', [createdProductId])).rows[0].price), 15000);

      const blockedText = csv(['SKU', 'name', 'rxRequired'], [[sku, 'صنف استيراد محدّث', 'true']]);
      const blocked = await call('/api/db/product-import/preview', { method: 'POST', session: admin, body: { text: blockedText } });
      assert.equal(blocked.status, 200);
      assert.equal(blocked.data.rejected, 1);
      assert.ok(blocked.data.rejectedRows[0].errors.some((error) => String(error).includes('لا يمكن تعديل')));
    });
  } finally {
    if (createdProductId) {
      await db.query("DELETE FROM audit_events WHERE metadata->>'batchId'=ANY($1::text[]) OR metadata->>'sku'=$2 OR entity_id=$3",
        [[batchId, updateBatchId].map(String), sku, createdProductId]);
      await db.query('DELETE FROM product_prices WHERE product_id=$1', [createdProductId]);
      await db.query('DELETE FROM product_units WHERE product_id=$1', [createdProductId]);
      await db.query('DELETE FROM variant_attribute_values WHERE variant_id IN (SELECT id FROM product_variants WHERE product_id=$1)', [createdProductId]);
      await db.query('DELETE FROM product_variants WHERE product_id=$1', [createdProductId]);
      await db.query("DELETE FROM barcodes WHERE entity_type='product' AND entity_id=$1", [createdProductId]);
      await db.query('DELETE FROM products WHERE id=$1', [createdProductId]);
    }
    await db.end();
  }
});
