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
  const headers = { 'x-test-client': 'phase4-4-gallery' };
  if (body !== undefined) headers['Content-Type'] = 'application/json; charset=utf-8';
  if (session) {
    if (session.cookie) headers.Cookie = session.cookie;
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && session.csrf) headers['X-CSRF-Token'] = session.csrf;
  }
  const response = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const cookie = mergeCookies(response.headers.getSetCookie?.() || [], session?.cookie || '');
  const text = await response.text();
  let data = text;
  try { data = text ? JSON.parse(text) : {}; } catch { /* plain response */ }
  return { status: response.status, data, cookie, csrf: parseCookie(cookie, 'mednova_csrf') };
}

async function login(username, password) {
  const result = await call('/auth/login', { method: 'POST', body: { username, password } });
  assert.equal(result.status, 200, `login failed for ${username}: ${JSON.stringify(result.data)}`);
  return { cookie: result.cookie, csrf: result.csrf, user: result.data.user };
}

test('MEDNOVA Phase 4.4: generated gallery and anonymous image telemetry', async (t) => {
  const admin = await login('admin', 'Admin@Mednova2026');
  const suffix = randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase();
  const channelCode = `GAL${suffix}`;
  let channelId = null;

  const product = (await db.query(`SELECT p.id::text AS id, p.sku, p.main_image
    FROM products p
    WHERE p.active=true AND p.status='active' AND p.can_sell=true
      AND p.main_image LIKE '/images/products/%.svg'
      AND NOT EXISTS (SELECT 1 FROM vw_noncompliant_products nc WHERE nc.product_id=p.id)
    ORDER BY p.sku LIMIT 1`)).rows[0];
  assert.ok(product, 'a published, compliant generated product is required');

  try {
    const channel = await call('/api/admin/channels', {
      method: 'POST', session: admin,
      body: { code: channelCode, name: `Gallery ${suffix}`, locale: 'ar', active: true },
    });
    assert.equal(channel.status, 201, JSON.stringify(channel.data));
    channelId = channel.data.item.id;

    await t.test('product detail returns generated views with stable sanitized sources', async () => {
      const detail = await call(`/api/store/products/${product.id}?channel=${channelCode}`);
      assert.equal(detail.status, 200, JSON.stringify(detail.data));
      const item = detail.data.item;
      assert.ok(Array.isArray(item.media), 'detail response must include media objects');
      assert.ok(item.media.length >= 3, 'generated hero plus two views are required');
      assert.deepEqual(item.images, item.media.map((entry) => entry.src));
      assert.equal(item.media[0].src, product.main_image, 'hero must remain first');
      const sources = item.media.map((entry) => entry.src);
      assert.ok(sources.includes(`/images/products/${product.sku}-detail.svg`));
      assert.ok(sources.includes(`/images/products/${product.sku}-package.svg`));
      assert.equal(new Set(sources).size, sources.length, 'gallery sources must be unique');
      for (const src of sources) {
        assert.ok(/^https?:\/\/[^\s<>"'\\]+$/i.test(src) || /^\/(?![\/\\])[^\s<>"'\\]*$/.test(src),
          `unsafe gallery source: ${src}`);
      }
      for (const entry of item.media) {
        assert.ok(entry.alt && typeof entry.alt === 'object', 'every gallery asset needs a localized alternative text');
      }
    });

    await t.test('thumbnail selection is counted anonymously and remains admin-visible', async () => {
      const event = await call('/api/store/telemetry', {
        method: 'POST',
        body: { eventType: 'module_click', target: 'image', productId: product.id, channelCode },
      });
      assert.equal(event.status, 201, JSON.stringify(event.data));

      const stored = (await db.query(
        'SELECT count(*)::int AS c FROM storefront_interactions WHERE channel_code=$1 AND event_type=$2 AND target=$3',
        [channelCode, 'module_click', 'image'],
      )).rows[0].c;
      assert.equal(stored, 1, 'exactly one anonymous image event must be persisted');

      const columns = (await db.query(`SELECT column_name FROM information_schema.columns
        WHERE table_name='storefront_interactions'`)).rows.map((row) => row.column_name);
      for (const forbidden of ['ip', 'ip_address', 'user_id', 'cookie', 'url', 'referer']) {
        assert.ok(!columns.includes(forbidden), `telemetry must never persist ${forbidden}`);
      }

      const metrics = await call(`/api/admin/storefront-interactions?productId=${product.id}&days=1`, { session: admin });
      assert.equal(metrics.status, 200, JSON.stringify(metrics.data));
      assert.ok((metrics.data.summary || []).some((row) => row.event_type === 'module_click' && row.target === 'image'),
        'admin interaction summary must show the image target');
    });
  } finally {
    if (channelCode) await db.query('DELETE FROM storefront_interactions WHERE channel_code=$1', [channelCode]);
    if (channelId) await call(`/api/admin/channels/${channelId}`, { method: 'DELETE', session: admin });
    await db.end();
  }
});
