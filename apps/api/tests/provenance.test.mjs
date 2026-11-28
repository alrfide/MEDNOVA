import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const BASE = (process.env.API_BASE_URL || 'http://localhost:4100').replace(/\/$/, '');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });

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
  try { data = text ? JSON.parse(text) : {}; } catch { /* plain text endpoint */ }
  return { status: response.status, data, cookie, csrf: parseCookie(cookie, 'mednova_csrf') };
}

test('profile values carry editable provenance, evidence and a confirmed-value lock', async () => {
  await db.connect();
  const suffix = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
  const sku = `ZZ-PROV-${suffix}`;
  const profile = (await db.query("SELECT id FROM product_profiles WHERE code='PPE'")).rows[0];
  assert.ok(profile, 'PPE profile must exist');
  const product = (await db.query('INSERT INTO products(sku,name,profile_id) VALUES($1,$2,$3) RETURNING id',
    [sku, `اختبار الإسناد ${suffix}`, profile.id])).rows[0];
  await db.query(`INSERT INTO product_profile_values(product_id,profile_id,field_code,value,value_label,source,verification_status)
    VALUES($1,$2,'PACK','"100 قطعة"'::jsonb,'100 قطعة','legacy','unknown')`, [product.id, profile.id]);

  try {
    const login = await call('/auth/login', { method: 'POST', body: { username: 'admin', password: 'Admin@Mednova2026' } });
    assert.equal(login.status, 200, JSON.stringify(login.data));
    const session = { cookie: login.cookie, csrf: login.csrf };

    const read = await call(`/api/db/products/${product.id}/profile-values`, { session });
    assert.equal(read.status, 200, JSON.stringify(read.data));
    const pack = read.data.values.find((v) => v.field_code === 'PACK');
    assert.equal(pack.source, 'legacy', 'existing rows must stay marked legacy');
    assert.equal(pack.verification_status, 'unknown');

    const edit = await call(`/api/db/products/${product.id}/profile-values/PACK`, {
      method: 'PATCH', session,
      body: { value: '50 قطعة', source: 'manual', confidence: 1, verificationStatus: 'reviewed', sourceRef: 'ملصق اختبار ص.1', reason: 'تحقق من الملصق' },
    });
    assert.equal(edit.status, 200, JSON.stringify(edit.data));
    assert.equal(edit.data.value.value, '50 قطعة');
    assert.equal(edit.data.value.source, 'manual');
    assert.equal(edit.data.value.verification_status, 'reviewed');
    assert.ok(edit.data.evidence.id, 'every edit must create an evidence row');

    const confirm = await call(`/api/db/products/${product.id}/profile-values/PACK/verify`, {
      method: 'POST', session, body: { status: 'confirmed', note: 'تمت المراجعة' },
    });
    assert.equal(confirm.status, 200, JSON.stringify(confirm.data));
    assert.equal(confirm.data.value.verification_status, 'confirmed');

    const blocked = await call(`/api/db/products/${product.id}/profile-values/PACK`, {
      method: 'PATCH', session, body: { value: '60 قطعة', source: 'manual', verificationStatus: 'reviewed' },
    });
    assert.equal(blocked.status, 409, JSON.stringify(blocked.data));
    assert.equal(blocked.data.error, 'CONFIRMED_VALUE_LOCKED');

    const forced = await call(`/api/db/products/${product.id}/profile-values/PACK`, {
      method: 'PATCH', session,
      body: { value: '60 قطعة', source: 'manufacturer_label', confidence: 0.95, verificationStatus: 'reviewed', sourceRef: 'ملصق جديد ص.2', reason: 'ملصق محدث من المصنع', force: true },
    });
    assert.equal(forced.status, 200, JSON.stringify(forced.data));
    assert.equal(forced.data.value.value, '60 قطعة');

    const audit = (await db.query("SELECT action, metadata FROM audit_events WHERE entity_id=$1 AND action LIKE 'product_profile_value_%' ORDER BY created_at", [product.id])).rows;
    assert.ok(audit.length >= 3, 'audit must record edit, verify and forced overwrite');
    assert.equal(audit[0].metadata.oldValue, '100 قطعة');
  } finally {
    await db.query('DELETE FROM audit_events WHERE entity_id=$1', [product.id]);
    await db.query('DELETE FROM product_enrichment_runs WHERE product_id=$1', [product.id]).catch(() => {});
    await db.query('DELETE FROM products WHERE id=$1', [product.id]);
    await db.end();
  }
});
