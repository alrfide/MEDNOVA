import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import http from 'node:http';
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

async function call(path, { method = 'GET', body, session, idem, headers = {} } = {}) {
  const requestHeaders = { ...headers };
  if (body !== undefined) requestHeaders['Content-Type'] = 'application/json; charset=utf-8';
  if (session) {
    if (session.cookie) requestHeaders.Cookie = session.cookie;
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && session.csrf) requestHeaders['X-CSRF-Token'] = session.csrf;
  }
  if (idem) requestHeaders['Idempotency-Key'] = idem;
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: requestHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const cookie = mergeCookies(response.headers.getSetCookie?.() || [], session?.cookie || '');
  const text = await response.text();
  let data = text;
  try { data = text ? JSON.parse(text) : {}; } catch { /* plain text endpoint */ }
  return { status: response.status, data, cookie, csrf: parseCookie(cookie, 'mednova_csrf') };
}

async function login(username, password) {
  const result = await call('/auth/login', { method: 'POST', body: { username, password } });
  assert.equal(result.status, 200, `login failed for ${username}: ${JSON.stringify(result.data)}`);
  return { cookie: result.cookie, csrf: result.csrf, user: result.data.user };
}

const hashToken = (token) => createHash('sha256').update(String(token)).digest('hex');

test('MEDNOVA integration: public storefront, safety and control plane', async (t) => {
  const suffix = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
  const cleanups = [];
  const cleanup = (fn) => cleanups.push(fn);
  let webhookServer;

  try {
    await t.test('health and metrics expose live counters', async () => {
      const health = await call('/health');
      assert.equal(health.status, 200);
      assert.equal(health.data.database, 'connected');
      const metrics = await call('/metrics');
      assert.equal(metrics.status, 200);
      assert.match(String(metrics.data), /mednova_requests_total/);
    });

    const admin = await login('admin', 'Admin@Mednova2026');
    const buyer = await login('buyer', 'Buyer@Mednova2026');

    await t.test('admin account switching is admin-only, audited and reversible', async () => {
      const list = await call('/api/admin/account-switch/accounts', { session: admin });
      assert.equal(list.status, 200, JSON.stringify(list.data));
      assert.equal(list.data.currentUserId, admin.user.id);
      assert.ok(list.data.items.some((user) => user.id === buyer.user.id), 'buyer must be selectable');
      assert.ok(!('password_hash' in (list.data.items[0] || {})), 'account list must not expose password hashes');

      const forbidden = await call('/api/admin/account-switch', {
        method: 'POST', session: buyer, body: { userId: admin.user.id },
      });
      assert.equal(forbidden.status, 403);

      const self = await call('/api/admin/account-switch', {
        method: 'POST', session: admin, body: { userId: admin.user.id },
      });
      assert.equal(self.status, 409);
      assert.equal(self.data.error, 'SELF_SWITCH_BLOCKED');

      const disabled = (await db.query(
        "INSERT INTO app_users(username,full_name,password_hash,role,status) SELECT $1,$2,password_hash,'buyer','disabled' FROM app_users WHERE id=$3 RETURNING id",
        [`itestdisabled${suffix.toLowerCase()}`, 'Disabled Test Account', buyer.user.id],
      )).rows[0];
      cleanup(() => db.query('DELETE FROM app_users WHERE id=$1', [disabled.id]));
      const withDisabled = await call('/api/admin/account-switch/accounts', { session: admin });
      assert.equal(withDisabled.status, 200, JSON.stringify(withDisabled.data));
      assert.ok(withDisabled.data.items.some((user) => user.id === disabled.id && user.status === 'disabled'), 'disabled accounts must still be listed');
      const disabledSwitch = await call('/api/admin/account-switch', {
        method: 'POST', session: admin, body: { userId: disabled.id },
      });
      assert.equal(disabledSwitch.status, 409);
      assert.equal(disabledSwitch.data.error, 'USER_INACTIVE');

      const started = await call('/api/admin/account-switch', {
        method: 'POST', session: admin, body: { userId: buyer.user.id },
      });
      assert.equal(started.status, 200, JSON.stringify(started.data));
      assert.equal(started.data.user.id, buyer.user.id);
      assert.equal(started.data.user.role, 'buyer');
      assert.ok(started.data.switchId);
      const switched = { cookie: started.cookie, csrf: started.csrf };

      const me = await call('/auth/me', { session: switched });
      assert.equal(me.status, 200, JSON.stringify(me.data));
      assert.equal(me.data.user.role, 'buyer');
      assert.equal(me.data.canSwitchAccounts, false);
      assert.equal(me.data.impersonation.actor.id, admin.user.id);
      assert.equal(me.data.impersonation.switchId, started.data.switchId);

      const nested = await call('/api/admin/account-switch', {
        method: 'POST', session: switched, body: { userId: admin.user.id },
      });
      assert.equal(nested.status, 403);

      const noCsrf = await call('/api/admin/account-switch/return', {
        method: 'POST', session: { cookie: switched.cookie },
      });
      assert.equal(noCsrf.status, 403);

      const returned = await call('/api/admin/account-switch/return', {
        method: 'POST', session: switched,
      });
      assert.equal(returned.status, 200, JSON.stringify(returned.data));
      assert.equal(returned.data.user.id, admin.user.id);
      const restored = { cookie: returned.cookie, csrf: returned.csrf };
      const meAgain = await call('/auth/me', { session: restored });
      assert.equal(meAgain.status, 200, JSON.stringify(meAgain.data));
      assert.equal(meAgain.data.user.role, 'admin');
      assert.equal(meAgain.data.canSwitchAccounts, true);
      assert.equal(meAgain.data.impersonation, null);

      const audits = (await db.query(
        "SELECT action FROM audit_events WHERE metadata->>'switchId'=$1 ORDER BY created_at ASC, action DESC",
        [started.data.switchId],
      )).rows.map((row) => row.action);
      assert.deepEqual(audits, ['account_switch_started', 'account_switch_returned']);
      cleanup(() => db.query("DELETE FROM audit_events WHERE metadata->>'switchId'=$1", [started.data.switchId]));

      // Logging out during an active switch must revoke both the switched
      // session and the administrator's preserved origin session. Use a
      // separate admin login so the shared session above stays usable.
      const admin2 = await login('admin', 'Admin@Mednova2026');
      const started2 = await call('/api/admin/account-switch', {
        method: 'POST', session: admin2, body: { userId: buyer.user.id },
      });
      assert.equal(started2.status, 200, JSON.stringify(started2.data));
      const switched2 = { cookie: started2.cookie, csrf: started2.csrf };
      const loggedOut = await call('/auth/logout', { method: 'POST', session: switched2 });
      assert.equal(loggedOut.status, 200, JSON.stringify(loggedOut.data));
      const afterLogout = await call('/auth/me', { session: admin2 });
      assert.equal(afterLogout.status, 401, 'logout during a switch must revoke the origin admin session');
      cleanup(() => db.query("DELETE FROM audit_events WHERE metadata->>'switchId'=$1", [started2.data.switchId]));
    });

    await t.test('per-user workspace permissions are admin-managed, audited and reversible', async () => {
      await db.query('DELETE FROM user_permissions WHERE user_id=$1', [buyer.user.id]);
      cleanup(() => db.query('DELETE FROM user_permissions WHERE user_id=$1', [buyer.user.id]));
      cleanup(() => db.query("DELETE FROM audit_events WHERE action='user_permissions_updated' AND entity_id=$1", [buyer.user.id]));

      const keys = await call('/api/admin/permission-keys', { session: admin });
      assert.equal(keys.status, 200, JSON.stringify(keys.data));
      assert.ok(keys.data.items.includes('الكتالوج'), 'buyer catalog page must be a valid permission key');
      assert.ok(keys.data.items.includes('المستخدمون والصلاحيات'), 'admin users page must be a valid permission key');
      assert.deepEqual(keys.data.roleDefaults.buyer, ['الرئيسية', 'الكتالوج', 'عروض الأسعار', 'طلباتي', 'الفواتير', 'حساب المنشأة', 'المفضلة', 'الإعدادات']);

      const initial = await call(`/api/admin/users/${buyer.user.id}/permissions`, { session: admin });
      assert.equal(initial.status, 200, JSON.stringify(initial.data));
      assert.equal(initial.data.usingRoleDefaults, true);
      assert.deepEqual(initial.data.permissions, keys.data.roleDefaults.buyer);

      const forbidden = await call(`/api/admin/users/${buyer.user.id}/permissions`, { session: buyer });
      assert.equal(forbidden.status, 403, 'only administrators may read another user permission set');

      const invalid = await call(`/api/admin/users/${buyer.user.id}/permissions`, {
        method: 'PUT', session: admin, body: { permissions: ['صفحة غير موجودة'] },
      });
      assert.equal(invalid.status, 400);
      assert.equal(invalid.data.error, 'UNKNOWN_PERMISSION_KEYS');

      const custom = ['الكتالوج', 'طلباتي', 'الفواتير'];
      const saved = await call(`/api/admin/users/${buyer.user.id}/permissions`, {
        method: 'PUT', session: admin, body: { permissions: [...custom, custom[0]] },
      });
      assert.equal(saved.status, 200, JSON.stringify(saved.data));
      assert.deepEqual(saved.data.permissions, custom, 'duplicate keys must be removed');
      assert.equal(saved.data.usingRoleDefaults, false);

      const me = await call('/auth/me', { session: buyer });
      assert.equal(me.status, 200, JSON.stringify(me.data));
      assert.deepEqual([...me.data.permissions].sort(), [...custom].sort(), '/auth/me must return the explicit allow-list');

      const relogin = await call('/auth/login', { method: 'POST', body: { username: 'buyer', password: 'Buyer@Mednova2026' } });
      assert.equal(relogin.status, 200, JSON.stringify(relogin.data));
      assert.deepEqual([...relogin.data.permissions].sort(), [...custom].sort(), 'login must apply the explicit allow-list immediately');
      await call('/auth/logout', { method: 'POST', session: { cookie: relogin.cookie, csrf: relogin.csrf } });

      const audit = (await db.query(
        "SELECT metadata FROM audit_events WHERE action='user_permissions_updated' AND entity_id=$1 ORDER BY created_at DESC LIMIT 1",
        [buyer.user.id],
      )).rows[0];
      assert.ok(audit, 'permission updates must be audited');
      assert.deepEqual(audit.metadata.permissions, custom);

      const reset = await call(`/api/admin/users/${buyer.user.id}/permissions`, {
        method: 'PUT', session: admin, body: { permissions: [] },
      });
      assert.equal(reset.status, 200, JSON.stringify(reset.data));
      assert.equal(reset.data.usingRoleDefaults, true);
      assert.deepEqual(reset.data.permissions, keys.data.roleDefaults.buyer);

      const meAfterReset = await call('/auth/me', { session: buyer });
      assert.equal(meAfterReset.status, 200, JSON.stringify(meAfterReset.data));
      assert.deepEqual(meAfterReset.data.permissions, keys.data.roleDefaults.buyer, 'an empty allow-list must restore role defaults');
    });

    await t.test('published-only pages, preview token hashing, revocation and expiry', async () => {
      const slug = `test-page-${suffix.toLowerCase()}`;
      const created = await call('/api/admin/pages', {
        method: 'POST', session: admin,
        body: { code: `TESTPAGE_${suffix}`, slug, title: 'صفحة اختبار', pageType: 'content' },
      });
      assert.equal(created.status, 201, JSON.stringify(created.data));
      const pageId = created.data.item.id;
      const marker = `DRAFT_ONLY_${suffix}`;
      const hasMarker = (blocks = []) => blocks.some((block) => {
        const config = typeof block.config === 'string' ? JSON.parse(block.config) : (block.config || {});
        return config.title === marker || config.ar?.title === marker || block.title === marker;
      });
      cleanup(() => db.query('DELETE FROM preview_tokens WHERE page_id=$1', [pageId]));
      cleanup(() => db.query('DELETE FROM page_publications WHERE page_id=$1', [pageId]));
      cleanup(() => db.query('DELETE FROM store_pages WHERE id=$1', [pageId]));

      const block = await call(`/api/admin/pages/${pageId}/blocks`, {
        method: 'POST', session: admin,
        body: { blockType: 'hero', code: `HERO_${suffix}`, title: 'مسودة', config: { title: marker }, sortOrder: 0 },
      });
      assert.equal(block.status, 201, JSON.stringify(block.data));

      const bootstrap = await call('/api/store/bootstrap');
      assert.equal(bootstrap.status, 200);
      assert.ok(!bootstrap.data.pages.some((page) => page.slug === slug), 'draft page leaked in bootstrap');
      const draftRead = await call(`/api/store/pages/${slug}`);
      assert.equal(draftRead.status, 404, 'draft page was served publicly');

      const previewHeaders = { 'X-Test-Client': suffix.toLowerCase() };
      const issued = await call(`/api/admin/pages/${pageId}/preview`, { method: 'POST', session: admin, body: {} });
      assert.equal(issued.status, 200, JSON.stringify(issued.data));
      const preview = await call(`/api/store/preview/${issued.data.token}`, { headers: previewHeaders });
      assert.equal(preview.status, 200);
      assert.equal(preview.data.preview, true);
      assert.ok(hasMarker(preview.data.blocks), 'preview did not expose draft block config');

      const stored = await db.query('SELECT token,revoked_at FROM preview_tokens WHERE token=$1', [hashToken(issued.data.token)]);
      assert.equal(stored.rowCount, 1, 'raw preview token was persisted instead of its hash');
      assert.equal(stored.rows[0].token, hashToken(issued.data.token));

      await db.query("UPDATE preview_tokens SET expires_at=now()-interval '1 minute' WHERE token=$1", [hashToken(issued.data.token)]);
      const expired = await call(`/api/store/preview/${issued.data.token}`, { headers: previewHeaders });
      assert.equal(expired.status, 404);

      const issued2 = await call(`/api/admin/pages/${pageId}/preview`, { method: 'POST', session: admin, body: {} });
      assert.equal(issued2.status, 200);
      const publish = await call(`/api/admin/pages/${pageId}/publish`, { method: 'POST', session: admin, body: {} });
      assert.equal(publish.status, 200, JSON.stringify(publish.data));
      const revoked = await call(`/api/store/preview/${issued2.data.token}`, { headers: previewHeaders });
      assert.equal(revoked.status, 404, 'preview token survived publishing');
      const published = await call(`/api/store/pages/${slug}`);
      assert.equal(published.status, 200, 'published page could not be read');
      assert.ok(hasMarker(published.data.blocks), 'published snapshot did not expose block config');
    });

    await t.test('public visibility flag is controlled from the admin panel', async () => {
      const before = await call('/api/store/bootstrap');
      const wasVisible = before.data.settings.some((item) => item.key === 'store_slogan');
      const next = !wasVisible;
      const saved = await call('/api/admin/settings/store_slogan', {
        method: 'PUT', session: admin, body: { publicVisible: next },
      });
      assert.equal(saved.status, 200, JSON.stringify(saved.data));
      cleanup(() => call('/api/admin/settings/store_slogan', {
        method: 'PUT', session: admin, body: { publicVisible: wasVisible },
      }));
      const after = await call('/api/store/bootstrap');
      assert.equal(after.data.settings.some((item) => item.key === 'store_slogan'), next);
    });

    await t.test('storefront menu links resolve and facets are unique and usable', async () => {
      const bootstrap = await call('/api/store/bootstrap?channel=WEB');
      assert.equal(bootstrap.status, 200);
      const header = bootstrap.data.menus.find((menu) => menu.location === 'header');
      assert.ok(header, 'header menu is missing');
      const home = header.items.find((item) => item.label === 'الرئيسية');
      const products = header.items.find((item) => item.label === 'كل المنتجات');
      assert.equal(home?.linkType, 'page', 'published page code must resolve to a page link');
      assert.equal(home?.linkValue, '/', 'HOME must resolve to the published home slug');
      assert.equal(products?.linkType, 'url', 'unpublished catalog target must not stay a dead page link');
      assert.equal(products?.linkValue, '/store', 'catalog link must point at the public catalog');
      assert.equal((await call('/api/store/pages/HOME')).status, 404, 'page codes must not bypass published slugs');

      const codes = bootstrap.data.facets.map((facet) => String(facet.field_code || '').toUpperCase());
      assert.equal(new Set(codes).size, codes.length, 'duplicate facets leaked into the public catalog');
      assert.ok(codes.length > 0 && codes.length <= 5, 'only the surviving configured facets should be published');
      for (const facet of bootstrap.data.facets) {
        assert.ok(Array.isArray(facet.config?.options), 'facet options must be normalized into config');
      }
      assert.ok(bootstrap.data.facets.some((facet) => facet.config.options.length > 0), 'no usable facet values were published');
    });

    await t.test('block content is localized by the active sales channel', async () => {
      const channelCode = `TESTEN_${suffix}`;
      const channel = await call('/api/admin/channels', {
        method: 'POST', session: admin,
        body: { code: channelCode, name: 'قناة اختبار إنجليزية', kind: 'web', locale: 'en', currency: 'USD', active: true },
      });
      assert.equal(channel.status, 201, JSON.stringify(channel.data));
      cleanup(() => call(`/api/admin/channels/${channel.data.item.id}`, { method: 'DELETE', session: admin }));

      const slug = `i18n-page-${suffix.toLowerCase()}`;
      const created = await call('/api/admin/pages', {
        method: 'POST', session: admin,
        body: { code: `I18N_${suffix}`, slug, title: 'صفحة ثنائية اللغة', pageType: 'content' },
      });
      assert.equal(created.status, 201, JSON.stringify(created.data));
      const pageId = created.data.item.id;
      cleanup(() => db.query('DELETE FROM page_publications WHERE page_id=$1', [pageId]));
      cleanup(() => db.query('DELETE FROM store_pages WHERE id=$1', [pageId]));

      const block = await call(`/api/admin/pages/${pageId}/blocks`, {
        method: 'POST', session: admin,
        body: {
          blockType: 'hero', code: `HERO_I18N_${suffix}`, sortOrder: 0,
          config: { title: { ar: 'عنوان عربي', en: 'English title' }, text: { ar: 'نص عربي', en: 'English copy' } },
        },
      });
      assert.equal(block.status, 201, JSON.stringify(block.data));
      const published = await call(`/api/admin/pages/${pageId}/publish`, { method: 'POST', session: admin, body: {} });
      assert.equal(published.status, 200, JSON.stringify(published.data));

      const arabic = await call(`/api/store/pages/${slug}?channel=WEB`);
      const english = await call(`/api/store/pages/${slug}?channel=${channelCode}`);
      assert.equal(arabic.status, 200, JSON.stringify(arabic.data));
      assert.equal(english.status, 200, JSON.stringify(english.data));
      assert.equal(arabic.data.channel.locale, 'ar');
      assert.equal(english.data.channel.locale, 'en');
      const cfgOf = (payload) => payload.blocks.find((b) => b.code === `HERO_I18N_${suffix}`).config;
      assert.equal(cfgOf(arabic.data).title.ar, 'عنوان عربي');
      assert.equal(cfgOf(english.data).title.en, 'English title');
      assert.notEqual(cfgOf(arabic.data).title.ar, cfgOf(english.data).title.en);
    });

    await t.test('sellable stock view excludes unsafe batches and matches both catalogs', async () => {
      const unsafe = await db.query(`SELECT count(*)::int AS c FROM vw_sellable_stock
        WHERE expiry_date<CURRENT_DATE OR batch_status<>'active' OR quality_status<>'available'`);
      assert.equal(unsafe.rows[0].c, 0, 'unsafe batch appeared in sellable stock');

      const buyerCatalog = await call('/api/db/store/catalog', { session: buyer });
      assert.equal(buyerCatalog.status, 200, JSON.stringify(buyerCatalog.data));
      const candidate = (buyerCatalog.data.items || []).find((item) => Number(item.available) > 0 && item.price !== null);
      assert.ok(candidate, 'no sellable product available for comparison');
      const publicCatalog = await call(`/api/store/products?q=${encodeURIComponent(candidate.sku)}`);
      assert.equal(publicCatalog.status, 200);
      const publicItem = publicCatalog.data.items.find((item) => item.id === candidate.id);
      assert.ok(publicItem, 'public catalog did not return the sellable product');
      assert.equal(Number(publicItem.available), Number(candidate.available));
    });

    await t.test('discovery search ranks, filters and scopes results without leaving the public gate', async () => {
      const catalog = await call('/api/store/products?limit=1');
      const candidate = catalog.data.items?.[0];
      assert.ok(candidate?.sku && candidate?.name, 'no published product available for discovery');

      const bySku = await call(`/api/store/search?q=${encodeURIComponent(candidate.sku)}&sort=relevance&limit=5`);
      assert.equal(bySku.status, 200, JSON.stringify(bySku.data));
      assert.equal(bySku.data.items[0]?.sku, candidate.sku, 'exact SKU hits must rank first');

      const byName = await call(`/api/store/search?q=${encodeURIComponent(candidate.name)}&limit=5`);
      assert.equal(byName.status, 200);
      assert.ok(byName.data.items.some((item) => item.id === candidate.id), 'full name search missed the product');

      const bootstrap = await call('/api/store/bootstrap?channel=WEB');
      const productType = (bootstrap.data.filterOptions?.productType || []).find((option) => option.count > 0)?.value;
      assert.ok(productType, 'no product type filter option was published');
      const filtered = await call(`/api/store/search?filters=${encodeURIComponent(`productType:${productType}`)}&limit=10`);
      assert.equal(filtered.status, 200, JSON.stringify(filtered.data));
      assert.ok(filtered.data.items.length > 0, 'product type filter returned no products');
      assert.ok(filtered.data.items.every((item) => item.product_type === productType), 'product type filter leaked other types');

      const categories = await call(`/api/store/categories?channel=WEB`);
      const parent = categories.data.categories?.[0];
      assert.ok(parent?.id, 'no published section was available for a temporary subsection');
      const scopedProducts = (await call('/api/store/products?limit=2')).data.items;
      assert.ok(scopedProducts.length >= 2, 'no public products were available for subsection scoping');
      const childId = randomUUID();
      const grandchildId = randomUUID();
      const originalCategories = scopedProducts.map((item) => item.category_id);
      await db.query('INSERT INTO categories(id,name,code,parent_id,active) VALUES($1,$2,$3,$4,true)',
        [childId, `SUB${suffix}`, `SUB${suffix}`, parent.id]);
      cleanup(() => db.query('DELETE FROM categories WHERE id=$1', [childId]));
      await db.query('INSERT INTO categories(id,name,code,parent_id,active) VALUES($1,$2,$3,$4,true)',
        [grandchildId, `GRAND${suffix}`, `GRAND${suffix}`, childId]);
      cleanup(() => db.query('DELETE FROM categories WHERE id=$1', [grandchildId]));
      try {
        await db.query('UPDATE products SET category_id=$1 WHERE id=$2', [childId, scopedProducts[0].id]);
        await db.query('UPDATE products SET category_id=$1 WHERE id=$2', [grandchildId, scopedProducts[1].id]);
        const scoped = await call(`/api/store/search?subcategoryId=${encodeURIComponent(childId)}&limit=10`);
        assert.equal(scoped.status, 200, JSON.stringify(scoped.data));
        const scopedIds = new Set(scoped.data.items.map((item) => String(item.id)));
        assert.ok(scopedIds.has(String(scopedProducts[0].id)), 'direct subsection product was missing');
        assert.ok(scopedIds.has(String(scopedProducts[1].id)), 'descendant subsection product was missing');
        const allowed = await db.query(`WITH RECURSIVE descendants(id) AS (
            SELECT $1::uuid
            UNION SELECT c.id FROM categories c JOIN descendants d ON c.parent_id=d.id
          ) SELECT id FROM descendants`, [childId]);
        const allowedIds = new Set(allowed.rows.map((row) => String(row.id)));
        assert.ok(scoped.data.items.every((item) => allowedIds.has(String(item.category_id))), 'subsection filter leaked other sections');
      } finally {
        await db.query('UPDATE products SET category_id=$1 WHERE id=$2', [originalCategories[0], scopedProducts[0].id]);
        await db.query('UPDATE products SET category_id=$1 WHERE id=$2', [originalCategories[1], scopedProducts[1].id]);
        await db.query('DELETE FROM categories WHERE id=$1', [grandchildId]);
        await db.query('DELETE FROM categories WHERE id=$1', [childId]);
      }

      const noncompliant = await db.query(`SELECT p.id,p.sku FROM products p
        JOIN vw_noncompliant_products nc ON nc.product_id=p.id
        WHERE p.active=true AND p.status='active' AND p.can_sell=true LIMIT 1`);
      if (noncompliant.rowCount) {
        const unsafe = noncompliant.rows[0];
        const unsafeSearch = await call(`/api/store/search?q=${encodeURIComponent(unsafe.sku)}&limit=20`);
        assert.ok(!unsafeSearch.data.items.some((item) => item.id === unsafe.id), 'discovery search leaked a non-compliant product');
        const unsafeSuggest = await call(`/api/store/suggest?q=${encodeURIComponent(unsafe.sku)}&limit=12`);
        assert.ok(!unsafeSuggest.data.items.some((item) => item.id === unsafe.id), 'suggestions leaked a non-compliant product');
      }
    });

    await t.test('channel price list is used by the public store', async () => {
      const buyerCatalog = await call('/api/db/store/catalog', { session: buyer });
      const product = buyerCatalog.data.items.find((item) => item.price !== null);
      assert.ok(product, 'no priced product available');
      const priceListId = randomUUID();
      const listCode = `PL${suffix}`;
      await db.query('INSERT INTO price_lists(id,code,name,currency) VALUES($1,$2,$3,$4)', [priceListId, listCode, `Test ${suffix}`, 'YER']);
      cleanup(() => db.query('DELETE FROM price_lists WHERE id=$1', [priceListId]));
      const testPrice = Number(product.price) + 137.5;
      await db.query('INSERT INTO product_prices(product_id,price_list_id,price,valid_from) VALUES($1,$2,$3,CURRENT_DATE)', [product.id, priceListId, testPrice]);
      cleanup(() => db.query('DELETE FROM product_prices WHERE price_list_id=$1', [priceListId]));

      const channelCode = `TEST${suffix}`;
      const channel = await call('/api/admin/channels', {
        method: 'POST', session: admin,
        body: { code: channelCode, name: `Test ${suffix}`, priceListId },
      });
      assert.equal(channel.status, 201, JSON.stringify(channel.data));
      cleanup(() => db.query('DELETE FROM store_channels WHERE id=$1', [channel.data.item.id]));

      const priced = await call(`/api/store/products?channel=${channelCode}&q=${encodeURIComponent(product.sku)}`);
      assert.equal(priced.status, 200);
      const item = priced.data.items.find((entry) => entry.id === product.id);
      assert.ok(item, 'priced product missing from channel response');
      assert.equal(Number(item.price), testPrice);
      assert.equal(item.price_source, 'channel_price_list');
    });

    await t.test('buyer checkout can read active warehouses', async () => {
      const warehouses = await call('/api/db/store/checkout/warehouses', { session: buyer });
      assert.equal(warehouses.status, 200, JSON.stringify(warehouses.data));
      assert.ok(Array.isArray(warehouses.data.items));
      assert.ok(warehouses.data.items.length > 0);
    });

    await t.test('store order idempotency key replays one order', async () => {
      const users = await db.query("SELECT id FROM app_users WHERE username='buyer' LIMIT 1");
      const buyerUserId = users.rows[0]?.id || buyer.user.id;
      let orgId = (await db.query('SELECT organization_id FROM user_organizations WHERE user_id=$1 LIMIT 1', [buyerUserId])).rows[0]?.organization_id;
      if (!orgId) {
        const org = await db.query("INSERT INTO organizations(name,type,registration_no) VALUES($1,'pharmacy',$2) RETURNING id",
          [`Test Buyer ${suffix}`, suffix]);
        orgId = org.rows[0].id;
        await db.query('INSERT INTO user_organizations(user_id,organization_id) VALUES($1,$2)', [buyerUserId, orgId]);
        cleanup(async () => {
          await db.query('DELETE FROM user_organizations WHERE user_id=$1 AND organization_id=$2', [buyerUserId, orgId]);
          await db.query('DELETE FROM organizations WHERE id=$1', [orgId]);
        });
      }
      const warehouses = await call('/api/db/store/checkout/warehouses', { session: buyer });
      const warehouseId = warehouses.data.items[0].id;
      const catalog = await call('/api/db/store/catalog', { session: buyer });
      const item = catalog.data.items.find((entry) => Number(entry.available) > 0 && entry.price !== null);
      assert.ok(item, 'no orderable product available');
      const key = `ITEST-${suffix}`;
      const body = { warehouseId, lines: [{ productId: item.id, enteredQuantity: 1 }] };
      const first = await call('/api/db/store/orders', { method: 'POST', session: buyer, body, idem: key });
      assert.equal(first.status, 201, JSON.stringify(first.data));
      const orderId = first.data.order.id;
      cleanup(async () => {
        await db.query('DELETE FROM sales_order_reservations WHERE order_id=$1', [orderId]);
        await db.query('DELETE FROM sales_order_lines WHERE order_id=$1', [orderId]);
        await db.query('DELETE FROM sales_orders WHERE id=$1', [orderId]);
        await db.query('DELETE FROM idempotency_keys WHERE key=$1', [key]);
      });
      const replay = await call('/api/db/store/orders', { method: 'POST', session: buyer, body, idem: key });
      assert.equal(replay.status, 200, JSON.stringify(replay.data));
      assert.equal(replay.data.order.id, orderId);
      const count = await db.query('SELECT count(*)::int AS c FROM sales_orders WHERE order_no=$1', [first.data.order.order_no]);
      assert.equal(count.rows[0].c, 1);
    });

    await t.test('reviews stay hidden until moderated, then become public', async () => {
      const catalog = await call('/api/store/products?limit=1');
      const productId = catalog.data.items?.[0]?.id;
      assert.ok(productId, 'no published product for review test');
      const body = { productId, rating: 4, body: `Integration review ${suffix}`, channelCode: 'WEB' };
      const created = await call('/api/store/reviews', { method: 'POST', session: buyer, body });
      assert.equal(created.status, 201, JSON.stringify(created.data));
      const reviewId = created.data.item.id;
      cleanup(async () => {
        await db.query('DELETE FROM product_review_votes WHERE review_id=$1', [reviewId]);
        await db.query('DELETE FROM product_reviews WHERE id=$1', [reviewId]);
      });
      const before = await call(`/api/store/products/${productId}/reviews?channel=WEB`);
      assert.equal(before.status, 200);
      assert.equal(before.data.summary.count, 0, 'unmoderated review leaked publicly');
      const duplicate = await call('/api/store/reviews', { method: 'POST', session: buyer, body });
      assert.equal(duplicate.status, 409, 'duplicate review was accepted');
      const moderated = await call(`/api/admin/reviews/${reviewId}/moderate`, {
        method: 'POST', session: admin, body: { status: 'published' },
      });
      assert.equal(moderated.status, 200, JSON.stringify(moderated.data));
      const after = await call(`/api/store/products/${productId}/reviews?channel=WEB`);
      assert.ok(after.data.items.some((item) => item.id === reviewId), 'published review missing');
      assert.equal(after.data.summary.count >= 1, true);
    });

    await t.test('search suggestions, payment methods and SSR metadata are public and bounded', async () => {
      const catalog = await call('/api/store/products?limit=1');
      const sku = catalog.data.items?.[0]?.sku;
      assert.ok(sku);
      const suggest = await call(`/api/store/suggest?q=${encodeURIComponent(sku)}&limit=8`);
      assert.equal(suggest.status, 200);
      assert.ok(suggest.data.items.length > 0);
      assert.ok(suggest.data.items.length <= 8);
      const methods = await call('/api/store/payment-methods');
      assert.equal(methods.status, 200);
      assert.ok(methods.data.items.some((item) => item.code === 'bank_transfer'));
      const robots = await call('/robots.txt');
      assert.equal(robots.status, 200);
      assert.match(String(robots.data), /Sitemap:/);
      assert.match(String(robots.data), /Disallow: \/store\/preview\//);
      const sitemap = await call('/sitemap.xml');
      assert.equal(sitemap.status, 200);
      assert.doesNotMatch(String(sitemap.data), /preview/);
      const canonicalOrigin = String(process.env.PUBLIC_STORE_URL || process.env.STORE_BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
      const store = await call('/store');
      assert.equal(store.status, 200);
      const html = String(store.data);
      assert.ok(html.includes(`<link rel="canonical" href="${canonicalOrigin}/store"/>`));
      assert.ok(html.includes(`hreflang="ar" href="${canonicalOrigin}/store"`));
      assert.ok(html.includes(`hreflang="en" href="${canonicalOrigin}/store?lang=en"`));
      assert.ok(html.includes(`hreflang="x-default" href="${canonicalOrigin}/store"`));
      assert.ok(html.includes(`<meta property="og:title" content="MEDNOVA | التجارة الطبية الذكية"/>`));
      assert.ok(html.includes(`<meta property="og:description" content="متجر المستلزمات الطبية"/>`));
      assert.ok(html.includes(`<meta property="og:url" content="${canonicalOrigin}/store"/>`));
      assert.match(html, /application\/ld\+json/);
      assert.match(html, /<title>MEDNOVA \| التجارة الطبية الذكية<\/title>/);
      assert.doesNotMatch(html, /\/api\/store\/preview\//);
      const storeEn = await call('/store?lang=en');
      assert.equal(storeEn.status, 200);
      const enHtml = String(storeEn.data);
      assert.match(enHtml, /<title>MEDNOVA \| Home<\/title>/);
      assert.ok(enHtml.includes(`<meta property="og:title" content="MEDNOVA | Home"/>`));
      assert.ok(enHtml.includes(`hreflang="en" href="${canonicalOrigin}/store?lang=en"`));
      assert.doesNotMatch(enHtml, /التجارة الطبية الذكية/);
      const section = await call('/store/section/dev?lang=en');
      assert.equal(section.status, 200);
      const sectionHtml = String(section.data);
      assert.match(sectionHtml, /<title>MEDNOVA \| Medical Devices<\/title>/);
      assert.match(sectionHtml, /class="ps-page-title">Medical Devices</);
      assert.doesNotMatch(sectionHtml, /\/api\/store\/preview\//);
      assert.match(String(sitemap.data), /\/store\/section\/dev/);
      assert.doesNotMatch(String(sitemap.data), /\/store\/page\/%2Fproducts/);
      assert.match(String(robots.data), /Disallow: \/store\/checkout/);
    });

    await t.test('store buyer registration creates a buyer session', async () => {
      const username = `itestreg${suffix.toLowerCase()}`;
      const phone = `77${String(parseInt(suffix.slice(0, 6), 16)).padStart(7, '0').slice(-7)}`;
      const result = await call('/auth/register', {
        method: 'POST',
        body: { username, password: 'TestPass123!@#', full_name: 'Integration Test Buyer', email: `${username}@test.com`, phone },
      });
      assert.equal(result.status, 201, JSON.stringify(result.data));
      assert.equal(result.data.user.role, 'buyer');
      assert.equal(result.data.user.status, 'active');
      assert.ok(result.cookie.includes('mednova_session'), 'registration must set a session cookie');
      assert.ok(result.cookie.includes('mednova_csrf'), 'registration must set a CSRF cookie');
      // Cleanups run in reverse order: audit rows first, then sessions, then the
      // user, because audit_events.actor_id has no cascade.
      cleanup(() => db.query('DELETE FROM app_users WHERE id=$1', [result.data.user.id]));
      cleanup(() => db.query('DELETE FROM auth_sessions WHERE user_id=$1', [result.data.user.id]));
      cleanup(() => db.query('DELETE FROM audit_events WHERE actor_id=$1', [result.data.user.id]));
    });

    await t.test('store checkout requires authentication', async () => {
      const result = await call('/api/store/checkout', {
        method: 'POST',
        body: { channelCode: 'WEB', zoneCode: 'SANAA_CITY', lines: [], customerName: 'Test', customerPhone: '770000123', city: 'صنعاء', address: 'Test', paymentMethod: 'cash_on_delivery' },
      });
      assert.equal(result.status, 401, JSON.stringify(result.data));
    });

    await t.test('bank transfer payment is idempotent and admin-confirmed', async () => {
      const users = await db.query("SELECT id FROM app_users WHERE username='buyer' LIMIT 1");
      const buyerUserId = users.rows[0]?.id || buyer.user.id;
      const orgId = (await db.query('SELECT organization_id FROM user_organizations WHERE user_id=$1 LIMIT 1', [buyerUserId])).rows[0]?.organization_id;
      assert.ok(orgId, 'buyer is not linked to an organization');
      const warehouses = await call('/api/db/store/checkout/warehouses', { session: buyer });
      const catalog = await call('/api/db/store/catalog', { session: buyer });
      const item = catalog.data.items.find((entry) => Number(entry.available) > 0 && entry.price !== null);
      assert.ok(item, 'no orderable product for payment test');
      const order = await call('/api/db/store/orders', {
        method: 'POST', session: buyer,
        body: { warehouseId: warehouses.data.items[0].id, lines: [{ productId: item.id, enteredQuantity: 1 }] },
      });
      assert.equal(order.status, 201, JSON.stringify(order.data));
      const orderId = order.data.order.id;
      cleanup(async () => {
        await db.query('DELETE FROM payment_events WHERE attempt_id IN (SELECT id FROM payment_attempts WHERE order_id=$1)', [orderId]);
        await db.query('DELETE FROM payment_attempts WHERE order_id=$1', [orderId]);
        await db.query('DELETE FROM sales_order_reservations WHERE order_id=$1', [orderId]);
        await db.query('DELETE FROM sales_order_lines WHERE order_id=$1', [orderId]);
        await db.query('DELETE FROM sales_orders WHERE id=$1', [orderId]);
      });
      const first = await call(`/api/account/orders/${orderId}/payments`, {
        method: 'POST', session: buyer, body: { providerCode: 'bank_transfer' },
      });
      assert.equal(first.status, 201, JSON.stringify(first.data));
      assert.equal(first.data.attempt.status, 'awaiting_payment');
      assert.ok(first.data.attempt.reference, 'bank reference missing');
      const attemptId = first.data.attempt.id;
      const replay = await call(`/api/account/orders/${orderId}/payments`, {
        method: 'POST', session: buyer, body: { providerCode: 'bank_transfer' },
      });
      assert.equal(replay.status, 200);
      assert.equal(replay.data.attempt.id, attemptId);
      const denied = await call(`/api/admin/payments/${attemptId}/confirm`, {
        method: 'POST', session: buyer, body: { status: 'succeeded' },
      });
      assert.equal(denied.status, 403, 'buyer could confirm a payment');
      const confirmed = await call(`/api/admin/payments/${attemptId}/confirm`, {
        method: 'POST', session: admin, body: { status: 'succeeded' },
      });
      assert.equal(confirmed.status, 200, JSON.stringify(confirmed.data));
      const status = await call(`/api/account/orders/${orderId}/payment`, { session: buyer });
      assert.equal(status.data.order.payment_status, 'paid');
      const log = await call('/api/admin/payments', { session: admin });
      assert.ok(log.data.items.some((item) => item.id === attemptId), 'payment missing from admin log');
    });

    await t.test('tenant context helper blocks cross-tenant access', async () => {
      const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
      await client.connect();
      try {
        const other = randomUUID();
        await client.query('BEGIN');
        await client.query('SELECT set_config($1,$2,true)', ['app.tenant_id', other]);
        await client.query('SELECT set_config($1,NULL,true)', ['app.user_id']);
        await client.query('SELECT set_config($1,$2,true)', ['app.bypass_tenant', 'false']);
        const blocked = (await client.query('SELECT app_can_access_tenant($1) AS ok', [randomUUID()])).rows[0].ok;
        const allowed = (await client.query('SELECT app_can_access_tenant($1) AS ok', [other])).rows[0].ok;
        assert.equal(blocked, false);
        assert.equal(allowed, true);
        await client.query('SELECT set_config($1,$2,true)', ['app.bypass_tenant', 'true']);
        const bypassed = (await client.query('SELECT app_can_access_tenant($1) AS ok', [randomUUID()])).rows[0].ok;
        assert.equal(bypassed, true);
        await client.query('ROLLBACK');
      } finally {
        await client.end();
      }
    });

    await t.test('webhook worker signs and delivers queued jobs', async () => {
      const received = [];
      webhookServer = http.createServer((req, res) => {
        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', () => {
          received.push({ headers: req.headers, body });
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          res.end('ok');
        });
      });
      await new Promise((resolve) => webhookServer.listen(0, '127.0.0.1', resolve));
      const port = webhookServer.address().port;
      const event = `test.event_${suffix.toLowerCase()}`;
      const secret = `whsec_${suffix}`;
      const hook = await call('/api/admin/webhooks', {
        method: 'POST', session: admin,
        body: { name: `Test ${suffix}`, url: `http://127.0.0.1:${port}/hook`, events: [event], secret },
      });
      assert.equal(hook.status, 201, JSON.stringify(hook.data));
      cleanup(async () => {
        await db.query('DELETE FROM webhooks WHERE id=$1', [hook.data.item.id]);
        if (webhookServer) await new Promise((resolve) => webhookServer.close(resolve));
      });
      const job = await call('/api/admin/jobs', {
        method: 'POST', session: admin, body: { kind: event, payload: { hello: 'world' } },
      });
      assert.equal(job.status, 201, JSON.stringify(job.data));
      cleanup(() => db.query('DELETE FROM admin_jobs WHERE id=$1', [job.data.item.id]));

      // The API also runs a background poller. It may claim/deliver the job
      // first, or briefly hold the worker mutex so this call is skipped. Poll
      // the observable delivery instead of assuming one manual run wins the race.
      const deadline = Date.now() + 8000;
      let run;
      while (Date.now() < deadline && received.length === 0) {
        run = await call('/api/admin/jobs/run', { method: 'POST', session: admin, body: {} });
        assert.equal(run.status, 200, JSON.stringify(run.data));
        if (received.length === 0) await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.equal(received.length, 1, `webhook was not delivered: ${JSON.stringify(run?.data)}`);
      const expected = createHmac('sha256', secret).update(received[0].body).digest('hex');
      assert.equal(received[0].headers['x-mednova-signature'], `sha256=${expected}`);
    });

    await t.test('curated knowledge suggests editable attributes and smart create records them', async () => {
      const code = `TEST_KNOWLEDGE_${suffix}`;
      const entry = await call('/api/admin/product-knowledge', {
        method: 'POST', session: admin,
        body: {
          code, canonicalName: `قفاز نيتريل ${suffix}`, canonicalNameEn: 'Test nitrile gloves',
          aliases: ['قفاز نيتريل', `nitrile ${suffix.toLowerCase()}`], profileCode: 'PPE', productType: 'consumable',
          baseFields: { requiresBatch: true, requiresExpiry: true, description: 'قفاز اختبار' },
          profileValues: { TYPE: 'نيتريل' },
          attributes: [{ code: 'TEST_PROP', label: 'خاصية اختبار', labelEn: 'Test property', value: 'ok', valueLabel: 'موافق' }],
          confidence: 0.95,
        },
      });
      assert.equal(entry.status, 201, JSON.stringify(entry.data));
      cleanup(() => db.query('DELETE FROM product_knowledge_entries WHERE id=$1', [entry.data.item.id]));
      const knowledgePatch = await call(`/api/admin/product-knowledge/${entry.data.item.id}`, {
        method: 'PATCH', session: admin, body: { confidence: 0.96 },
      });
      assert.equal(knowledgePatch.status, 200, JSON.stringify(knowledgePatch.data));
      assert.equal(knowledgePatch.data.item.confidence, 0.96);

      const suggested = await call('/api/admin/product-knowledge/suggest', {
        method: 'POST', session: admin, body: { name: `قفاز نيتريل ${suffix}` },
      });
      assert.equal(suggested.status, 200, JSON.stringify(suggested.data));
      assert.equal(suggested.data.suggestion?.code, code);
      assert.ok(suggested.data.suggestion.coverage.some((f) => f.status === 'suggested'));
      assert.ok(suggested.data.suggestion.customAttributes.some((a) => a.code === 'TEST_PROP' && a.value === 'ok'));

      const unit = (await db.query('SELECT id FROM units WHERE active=true ORDER BY code LIMIT 1')).rows[0];
      assert.ok(unit, 'no active unit available for product creation');
      const created = await call('/api/db/products/smart', {
        method: 'POST', session: admin,
        body: {
          sku: `ENR-${suffix}`, name: `قفاز نيتريل ${suffix}`, baseUnitId: unit.id, profileCode: 'PPE',
          values: { TYPE: 'نيتريل' }, enrichmentCode: code,
          customAttributes: [{ code: 'TEST_PROP', label: 'خاصية اختبار', value: 'ok', valueLabel: 'موافق', source: 'enrichment' }],
        },
      });
      assert.equal(created.status, 201, JSON.stringify(created.data));
      const productId = created.data.product.id;
      cleanup(() => db.query('DELETE FROM products WHERE id=$1', [productId]));

      const detail = await call(`/api/db/products/${productId}/detail`, { session: admin });
      assert.equal(detail.status, 200);
      const attribute = detail.data.customAttributes.find((a) => a.code === 'TEST_PROP');
      assert.ok(attribute, 'enrichment attribute was not stored on the product');
      assert.equal(attribute.value, 'ok', 'attribute value did not round-trip');
      const updated = await call(`/api/admin/product-custom-attributes/${attribute.id}`, {
        method: 'PATCH', session: admin, body: { label: 'خاصية معدّلة', valueLabel: ' modified ' },
      });
      assert.equal(updated.status, 200, JSON.stringify(updated.data));
      assert.equal(updated.data.item.label, 'خاصية معدّلة');
      assert.equal(updated.data.item.value, 'ok');
      const removed = await call(`/api/admin/product-custom-attributes/${attribute.id}`, { method: 'DELETE', session: admin });
      assert.equal(removed.status, 200, JSON.stringify(removed.data));

      const runs = await call('/api/admin/product-enrichment/runs?limit=20', { session: admin });
      assert.equal(runs.status, 200);
      assert.ok(runs.data.items.some((run) => run.productId === productId && run.status === 'accepted'));
    });

    await t.test('regulated products need approved evidence and dispensing authorisation', async () => {
      const sku = `RX-${suffix}`;
      const unit = (await db.query('SELECT id FROM units WHERE active=true ORDER BY code LIMIT 1')).rows[0];
      assert.ok(unit, 'no active unit available for product creation');
      const badGtin = await call('/api/db/products/full', {
        method: 'POST', session: admin,
        body: { sku: `RXBAD-${suffix}`, name: 'GTIN غير صالح', baseUnitId: unit.id, barcode: '5901234123458' },
      });
      assert.equal(badGtin.status, 400, JSON.stringify(badGtin.data));
      assert.equal(badGtin.data.error, 'INVALID_GTIN');

      const udi = `UDI-${suffix}`;
      const productBody = {
        name: `دواء مقيد ${suffix}`, baseUnitId: unit.id, barcode: '5901234123457', price: 10,
        registrationNo: `REG-${suffix}`, registrationStatus: 'verified', rxRequired: true,
        controlledSchedule: 'controlled', deviceClass: 'IIa', udiDi: udi,
        leafletRequired: true, warnings: 'تحذير اختبار',
      };
      const created = await call('/api/db/products/full', {
        method: 'POST', session: admin, body: { ...productBody, sku },
      });
      assert.equal(created.status, 201, JSON.stringify(created.data));
      const productId = created.data.product.id;
      // New prices default to the database's local CURRENT_DATE; the pricing
      // engine compares against a UTC day. Align the fixture to keep this test
      // about compliance rather than the pre-existing timezone edge case.
      await db.query("UPDATE product_prices SET valid_from='2020-01-01' WHERE product_id=$1", [productId]);
      const duplicateUdi = await call('/api/db/products/full', {
        method: 'POST', session: admin, body: { ...productBody, sku: `RXDUP-${suffix}`, barcode: undefined },
      });
      assert.equal(duplicateUdi.status, 409, 'duplicate UDI-DI was accepted');
      cleanup(async () => {
        await db.query('DELETE FROM sales_order_reservations WHERE order_id IN (SELECT order_id FROM sales_order_lines WHERE product_id=$1)', [productId]);
        await db.query('DELETE FROM sales_order_lines WHERE product_id=$1', [productId]);
        await db.query('DELETE FROM controlled_dispense_authorizations WHERE product_id=$1', [productId]);
        await db.query('DELETE FROM product_documents WHERE product_id=$1', [productId]);
        await db.query('DELETE FROM stock_balances WHERE batch_id IN (SELECT id FROM batches WHERE product_id=$1)', [productId]);
        await db.query('DELETE FROM batches WHERE product_id=$1', [productId]);
        await db.query('DELETE FROM product_prices WHERE product_id=$1', [productId]);
        await db.query('DELETE FROM product_quantity_prices WHERE product_id=$1', [productId]);
        await db.query('DELETE FROM product_units WHERE product_id=$1', [productId]);
        await db.query('DELETE FROM product_variants WHERE product_id=$1', [productId]);
        await db.query("DELETE FROM barcodes WHERE entity_type='product' AND entity_id=$1", [productId]);
        await db.query('DELETE FROM products WHERE id=$1', [productId]);
      });

      const hidden = await call(`/api/store/products/${productId}`);
      assert.equal(hidden.status, 404, 'product without an approved leaflet was published');
      const queue = await call('/api/admin/compliance/queue', { session: admin });
      assert.equal(queue.status, 200, JSON.stringify(queue.data));
      const queueRow = queue.data.items.find((row) => row.id === productId);
      assert.ok(queueRow, 'product missing from the compliance queue');
      assert.ok(queueRow.reasons.includes('REQUIRED_LEAFLET_MISSING'));

      const draft = await call(`/api/admin/compliance/products/${productId}/documents`, {
        method: 'POST', session: admin,
        body: { docType: 'leaflet', language: 'ar', version: '1', title: 'نشرة دوائية', url: 'https://example.org/leaflet.pdf' },
      });
      assert.equal(draft.status, 201, JSON.stringify(draft.data));
      const publicBefore = await call(`/api/store/products/${productId}/documents`);
      assert.equal(publicBefore.status, 200);
      assert.equal(publicBefore.data.items.length, 0, 'draft document leaked to the public');
      const approved = await call(`/api/admin/compliance/documents/${draft.data.item.id}`, {
        method: 'PATCH', session: admin, body: { approvalStatus: 'approved', publicVisible: true },
      });
      assert.equal(approved.status, 200, JSON.stringify(approved.data));
      const publicAfter = await call(`/api/store/products/${productId}/documents`);
      assert.equal(publicAfter.data.items.length, 1, 'approved public document was not published');
      const visible = await call(`/api/store/products/${productId}`);
      assert.equal(visible.status, 200, JSON.stringify(visible.data));
      assert.equal(visible.data.item.rx_required, true);
      assert.equal(visible.data.item.documents.length, 1);

      const warehouseId = (await call('/api/db/store/checkout/warehouses', { session: buyer })).data.items[0].id;
      const batch = (await db.query(
        "INSERT INTO batches(product_id,batch_no,expiry_date,status) VALUES($1,$2,'2035-01-01','active') RETURNING id",
        [productId, `RXB-${suffix}`],
      )).rows[0];
      await db.query(
        "INSERT INTO stock_balances(warehouse_id,batch_id,quantity,reserved,quality_status) VALUES($1,$2,5,0,'available')",
        [warehouseId, batch.id],
      );
      const orderBody = { warehouseId, lines: [{ productId, enteredQuantity: 1 }] };
      const blocked = await call('/api/db/store/orders', {
        method: 'POST', session: buyer, body: orderBody, idem: `RXBLOCK-${suffix}`,
      });
      assert.equal(blocked.status, 409, JSON.stringify(blocked.data));
      assert.equal(blocked.data.error, 'RX_AUTHORIZATION_REQUIRED');

      const auth = await call('/api/admin/compliance/authorizations', {
        method: 'POST', session: admin,
        body: { productId, authorizationRef: `AUTH-${suffix}`, prescriber: 'د. اختبار', patientRef: 'P-1' },
      });
      assert.equal(auth.status, 201, JSON.stringify(auth.data));
      const decided = await call(`/api/admin/compliance/authorizations/${auth.data.item.id}/decision`, {
        method: 'POST', session: admin, body: { decision: 'approved' },
      });
      assert.equal(decided.status, 200, JSON.stringify(decided.data));
      const allowed = await call('/api/db/store/orders', {
        method: 'POST', session: buyer, body: orderBody, idem: `RXOK-${suffix}`,
      });
      assert.equal(allowed.status, 201, JSON.stringify(allowed.data));
      const orderId = allowed.data.order.id;
      cleanup(async () => {
        await db.query('DELETE FROM sales_order_reservations WHERE order_id=$1', [orderId]);
        await db.query('DELETE FROM sales_order_lines WHERE order_id=$1', [orderId]);
        await db.query('DELETE FROM idempotency_keys WHERE key=$1', [`RXOK-${suffix}`]);
        await db.query('DELETE FROM idempotency_keys WHERE key=$1', [`RXBLOCK-${suffix}`]);
        await db.query('DELETE FROM sales_orders WHERE id=$1', [orderId]);
      });

      const excursion = await call(`/api/admin/compliance/batches/${batch.id}/excursion`, {
        method: 'POST', session: admin, body: { minTemperature: 12, reason: 'اختبار انحراف حراري' },
      });
      assert.equal(excursion.status, 201, JSON.stringify(excursion.data));
      const hiddenAgain = await call(`/api/store/products/${productId}`);
      assert.equal(hiddenAgain.status, 404, 'product with an open cold excursion was published');
      const resolved = await call(`/api/admin/compliance/batches/${batch.id}/excursion/resolve`, {
        method: 'POST', session: admin, body: { decision: 'مقبول بعد مراجعة الاختبار' },
      });
      assert.equal(resolved.status, 200, JSON.stringify(resolved.data));
      const visibleAgain = await call(`/api/store/products/${productId}`);
      assert.equal(visibleAgain.status, 200);
    });

    await t.test('product rich content is draft-safe, published-only and telemetry is anonymous', async () => {
      const unit = (await db.query('SELECT id FROM units WHERE active=true ORDER BY code LIMIT 1')).rows[0];
      assert.ok(unit, 'no active unit available for product creation');
      const created = await call('/api/db/products/full', {
        method: 'POST', session: admin,
        body: { sku: `CONTENT-${suffix}`, name: `محتوى ${suffix}`, baseUnitId: unit.id, price: 12 },
      });
      assert.equal(created.status, 201, JSON.stringify(created.data));
      const productId = created.data.product.id;
      await db.query("UPDATE product_prices SET valid_from='2020-01-01' WHERE product_id=$1", [productId]);
      cleanup(async () => {
        await db.query('DELETE FROM storefront_interactions WHERE product_id=$1', [productId]);
        await db.query('DELETE FROM preview_tokens WHERE product_id=$1', [productId]);
        await db.query('DELETE FROM product_content_modules WHERE product_id=$1', [productId]);
        await db.query('DELETE FROM product_documents WHERE product_id=$1', [productId]);
        await db.query('DELETE FROM product_prices WHERE product_id=$1', [productId]);
        await db.query('DELETE FROM product_quantity_prices WHERE product_id=$1', [productId]);
        await db.query('DELETE FROM product_units WHERE product_id=$1', [productId]);
        await db.query('DELETE FROM product_variants WHERE product_id=$1', [productId]);
        await db.query("DELETE FROM barcodes WHERE entity_type='product' AND entity_id=$1", [productId]);
        await db.query('DELETE FROM products WHERE id=$1', [productId]);
      });

      const code = `BODY_${suffix}`;
      const marker = `DRAFT_BODY_${suffix}`;
      const edited = `EDITED_BODY_${suffix}`;
      const module = await call(`/api/admin/products/${productId}/content`, {
        method: 'POST', session: admin,
        body: { moduleType: 'rich_text', code, title: 'تعليمات الاستخدام', config: { body: marker }, sortOrder: 1 },
      });
      assert.equal(module.status, 201, JSON.stringify(module.data));
      const moduleId = module.data.item.id;
      const beforePublish = await call(`/api/store/products/${productId}`);
      assert.equal(beforePublish.status, 200, JSON.stringify(beforePublish.data));
      assert.equal(beforePublish.data.item.contentModules.length, 0, 'draft content leaked publicly');

      const published = await call(`/api/admin/product-content/${moduleId}/publish`, { method: 'POST', session: admin, body: {} });
      assert.equal(published.status, 200, JSON.stringify(published.data));
      const afterPublish = await call(`/api/store/products/${productId}`);
      const bodyModule = afterPublish.data.item.contentModules.find((entry) => entry.code === code);
      assert.ok(bodyModule, 'published module missing from public detail');
      assert.equal(bodyModule.config.body, marker);
      assert.equal(bodyModule.publishedVersion, 1);

      // Editing a draft must not change the immutable published snapshot.
      const patched = await call(`/api/admin/product-content/${moduleId}`, {
        method: 'PATCH', session: admin, body: { config: { body: edited } },
      });
      assert.equal(patched.status, 200, JSON.stringify(patched.data));
      const snapshot = await call(`/api/store/products/${productId}`);
      assert.equal(snapshot.data.item.contentModules.find((entry) => entry.code === code).config.body, marker);

      const draftPreview = await call(`/api/admin/product-content/${moduleId}/preview`, { method: 'POST', session: admin, body: {} });
      assert.equal(draftPreview.status, 201, JSON.stringify(draftPreview.data));
      // A second draft created after issuance must stay outside the token.
      const otherDraft = await call(`/api/admin/products/${productId}/content`, {
        method: 'POST', session: admin,
        body: { moduleType: 'safety', code: `OTHER_${suffix}`, config: { body: `OTHER_DRAFT_${suffix}` } },
      });
      assert.equal(otherDraft.status, 201, JSON.stringify(otherDraft.data));
      const tokenRow = await db.query('SELECT token,product_id,module_id FROM preview_tokens WHERE token=$1', [hashToken(draftPreview.data.token)]);
      assert.equal(tokenRow.rowCount, 1, 'raw product preview token was persisted instead of its hash');
      assert.equal(tokenRow.rows[0].token, hashToken(draftPreview.data.token));
      assert.equal(tokenRow.rows[0].product_id, productId);
      assert.equal(tokenRow.rows[0].module_id, moduleId, 'preview token must be scoped to one module');
      const previewHeaders = { 'X-Test-Client': `content-${suffix.toLowerCase()}` };
      const preview = await call(`/api/store/preview/${draftPreview.data.token}`, { headers: previewHeaders });
      assert.equal(preview.status, 200, JSON.stringify(preview.data));
      assert.equal(preview.data.preview, true);
      assert.equal(preview.data.productId, productId);
      assert.ok(preview.data.contentModules.some((entry) => entry.config.body === edited), 'preview hid the draft edit');
      assert.equal(preview.data.contentModules.length, 1, 'preview token leaked another module draft');
      assert.ok(!JSON.stringify(preview.data).includes(`OTHER_DRAFT_${suffix}`), 'unscoped draft body leaked into preview');
      assert.equal((preview.data.blocks || []).length, 0, 'content modules leaked into the generic page renderer');

      const republished = await call(`/api/admin/product-content/${moduleId}/publish`, { method: 'POST', session: admin, body: {} });
      assert.equal(republished.status, 200);
      assert.equal(republished.data.item.published_version, 2);
      const revoked = await call(`/api/store/preview/${draftPreview.data.token}`, { headers: previewHeaders });
      assert.equal(revoked.status, 404, 'preview survived product content publication');
      const updatedPublic = await call(`/api/store/products/${productId}`);
      assert.equal(updatedPublic.data.item.contentModules.find((entry) => entry.code === code).config.body, edited);

      const badVideo = await call(`/api/admin/products/${productId}/content`, {
        method: 'POST', session: admin,
        body: { moduleType: 'video', code: `BADVIDEO_${suffix}`, config: { provider: 'youtube', videoId: 'javascript:alert(1)' } },
      });
      assert.equal(badVideo.status, 400);
      assert.equal(badVideo.data.error, 'INVALID_VIDEO_REFERENCE');
      const badGuide = await call(`/api/admin/products/${productId}/content`, {
        method: 'POST', session: admin,
        body: { moduleType: 'guide', code: `BADGUIDE_${suffix}`, config: { documentId: randomUUID() } },
      });
      assert.equal(badGuide.status, 400);
      assert.equal(badGuide.data.error, 'INVALID_GUIDE_DOCUMENT');
      const badImage = await call(`/api/admin/products/${productId}/content`, {
        method: 'POST', session: admin,
        body: { moduleType: 'image', code: `BADIMG_${suffix}`, config: { src: '//evil.example/track.png' } },
      });
      assert.equal(badImage.status, 400);
      assert.equal(badImage.data.error, 'INVALID_IMAGE_URL', 'protocol-relative images must be rejected');

      const video = await call(`/api/admin/products/${productId}/content`, {
        method: 'POST', session: admin,
        body: { moduleType: 'video', code: `VIDEO_${suffix}`, config: { provider: 'youtube', videoId: 'dQw4w9WgXcQ' } },
      });
      assert.equal(video.status, 201, JSON.stringify(video.data));
      const videoPublish = await call(`/api/admin/product-content/${video.data.item.id}/publish`, { method: 'POST', session: admin, body: {} });
      assert.equal(videoPublish.status, 200);
      const document = await call(`/api/admin/compliance/products/${productId}/documents`, {
        method: 'POST', session: admin,
        body: { docType: 'ifu', language: 'ar', version: '1', title: 'دليل الاستخدام', url: 'https://example.org/guide.pdf' },
      });
      assert.equal(document.status, 201, JSON.stringify(document.data));
      const approved = await call(`/api/admin/compliance/documents/${document.data.item.id}`, {
        method: 'PATCH', session: admin,
        body: { approvalStatus: 'approved', publicVisible: true },
      });
      assert.equal(approved.status, 200, JSON.stringify(approved.data));
      const guide = await call(`/api/admin/products/${productId}/content`, {
        method: 'POST', session: admin,
        body: { moduleType: 'guide', code: `GUIDE_${suffix}`, config: { documentId: document.data.item.id, label: 'الدليل' } },
      });
      assert.equal(guide.status, 201, JSON.stringify(guide.data));
      const guidePublish = await call(`/api/admin/product-content/${guide.data.item.id}/publish`, { method: 'POST', session: admin, body: {} });
      assert.equal(guidePublish.status, 200, JSON.stringify(guidePublish.data));
      const withEmbed = await call(`/api/store/products/${productId}`);
      const videoModule = withEmbed.data.item.contentModules.find((entry) => entry.code === `VIDEO_${suffix}`);
      assert.equal(videoModule.config.embedUrl, 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
      const guideModule = withEmbed.data.item.contentModules.find((entry) => entry.code === `GUIDE_${suffix}`);
      assert.equal(guideModule.config.href, 'https://example.org/guide.pdf');

      const channelCode = `CONTENTEN_${suffix}`;
      const channel = await call('/api/admin/channels', {
        method: 'POST', session: admin,
        body: { code: channelCode, name: `Content EN ${suffix}`, locale: 'en', active: true },
      });
      assert.equal(channel.status, 201, JSON.stringify(channel.data));
      cleanup(() => call(`/api/admin/channels/${channel.data.item.id}`, { method: 'DELETE', session: admin }));
      const overrideCode = `CHANNEL_${suffix}`;
      const override = await call(`/api/admin/products/${productId}/content`, {
        method: 'POST', session: admin,
        body: { moduleType: 'rich_text', code, channelId: channel.data.item.id, config: { body: overrideCode } },
      });
      assert.equal(override.status, 201, JSON.stringify(override.data));
      const overridePublish = await call(`/api/admin/product-content/${override.data.item.id}/publish`, { method: 'POST', session: admin, body: {} });
      assert.equal(overridePublish.status, 200);
      const channelDetail = await call(`/api/store/products/${productId}?channel=${channelCode}`);
      assert.equal(channelDetail.status, 200);
      assert.equal(channelDetail.data.item.contentModules.find((entry) => entry.code === code).config.body, overrideCode);
      const generalDetail = await call(`/api/store/products/${productId}`);
      assert.equal(generalDetail.data.item.contentModules.find((entry) => entry.code === code).config.body, edited);

      // Every public-facing metadata field is frozen until a new publish.
      const metaCode = `META_${suffix}`;
      const meta = await call(`/api/admin/products/${productId}/content`, {
        method: 'POST', session: admin,
        body: { moduleType: 'rich_text', code: metaCode, title: 'العنوان الأصلي', config: { body: `META_BODY_${suffix}` }, sortOrder: 2 },
      });
      assert.equal(meta.status, 201, JSON.stringify(meta.data));
      assert.equal((await call(`/api/admin/product-content/${meta.data.item.id}/publish`, {
        method: 'POST', session: admin, body: {},
      })).status, 200);
      const metaPatch = await call(`/api/admin/product-content/${meta.data.item.id}`, {
        method: 'PATCH', session: admin,
        body: { title: 'عنوان مسودة جديد', code: `RENAMED_${suffix}`, sortOrder: 91, visible: false },
      });
      assert.equal(metaPatch.status, 200, JSON.stringify(metaPatch.data));
      const drift = await call(`/api/store/products/${productId}`);
      const driftModule = drift.data.item.contentModules.find((entry) => entry.id === meta.data.item.id);
      assert.ok(driftModule, 'a draft visibility edit removed a published module');
      assert.equal(driftModule.title, 'العنوان الأصلي', 'draft title leaked into the public snapshot');
      assert.equal(driftModule.code, metaCode, 'draft code leaked into the public snapshot');
      assert.equal(driftModule.sortOrder, 2, 'draft order leaked into the public snapshot');
      const pendingEvent = await call('/api/store/telemetry', {
        method: 'POST', body: { eventType: 'module_click', productId, moduleId: meta.data.item.id, channelCode: 'WEB', target: 'module' },
      });
      assert.equal(pendingEvent.status, 201, 'a hidden draft flag invalidated a still-public module');
      assert.equal((await call(`/api/admin/product-content/${meta.data.item.id}/publish`, {
        method: 'POST', session: admin, body: {},
      })).status, 200);
      const hidden = await call(`/api/store/products/${productId}`);
      assert.ok(!hidden.data.item.contentModules.some((entry) => entry.id === meta.data.item.id), 'hidden snapshot stayed public');
      assert.equal((await call(`/api/admin/product-content/${meta.data.item.id}`, {
        method: 'PATCH', session: admin, body: { visible: true },
      })).status, 200);
      assert.equal((await call(`/api/admin/product-content/${meta.data.item.id}/publish`, {
        method: 'POST', session: admin, body: {},
      })).status, 200);
      const republishedMeta = await call(`/api/store/products/${productId}`);
      const freshModule = republishedMeta.data.item.contentModules.find((entry) => entry.id === meta.data.item.id);
      assert.equal(freshModule.title, 'عنوان مسودة جديد');
      assert.equal(freshModule.code, `RENAMED_${suffix}`);
      assert.equal(freshModule.sortOrder, 91);
      // Channel targeting is snapshot-bound too: a draft patch cannot move a
      // live module into another channel before it is published again.
      assert.equal((await call(`/api/admin/product-content/${meta.data.item.id}`, {
        method: 'PATCH', session: admin, body: { channelId: channel.data.item.id },
      })).status, 200);
      const beforeChannelPublish = await call(`/api/store/products/${productId}?channel=${channelCode}`);
      const generalBeforePublish = await call(`/api/store/products/${productId}`);
      assert.equal(beforeChannelPublish.data.item.contentModules.find((entry) => entry.id === meta.data.item.id)?.channelId, null,
        'draft channel targeting leaked before publish');
      assert.ok(generalBeforePublish.data.item.contentModules.some((entry) => entry.id === meta.data.item.id),
        'draft channel targeting removed the general module before publish');
      assert.equal((await call(`/api/admin/product-content/${meta.data.item.id}/publish`, {
        method: 'POST', session: admin, body: {},
      })).status, 200);
      const afterChannelPublish = await call(`/api/store/products/${productId}?channel=${channelCode}`);
      assert.equal(afterChannelPublish.data.item.contentModules.find((entry) => entry.id === meta.data.item.id)?.channelId,
        channel.data.item.id, 'published channel targeting did not take effect');
      assert.ok(!(await call(`/api/store/products/${productId}`)).data.item.contentModules.some((entry) => entry.id === meta.data.item.id),
        'channel-specific module leaked into the general storefront');

      // Telemetry is the only anonymous POST: bounded tokens, no identity.
      const event = await call('/api/store/telemetry', {
        method: 'POST', body: { eventType: 'product_view', productId, channelCode: 'WEB' },
      });
      assert.equal(event.status, 201, JSON.stringify(event.data));
      const moduleEvent = await call('/api/store/telemetry', {
        method: 'POST', body: { eventType: 'module_click', productId, moduleId, channelCode: 'WEB', target: 'module' },
      });
      assert.equal(moduleEvent.status, 201, JSON.stringify(moduleEvent.data));
      const invalidTarget = await call('/api/store/telemetry', {
        method: 'POST', body: { eventType: 'video_play', productId, channelCode: 'WEB', target: 'https://evil.example/x' },
      });
      assert.equal(invalidTarget.status, 400);
      const invalidChannel = await call('/api/store/telemetry', {
        method: 'POST', body: { eventType: 'product_view', productId, channelCode: 'UNKNOWNCHANNEL' },
      });
      assert.equal(invalidChannel.status, 400);
      assert.equal(invalidChannel.data.error, 'INVALID_CHANNEL', 'unknown channel codes must not pollute aggregates');
      const columns = await db.query("SELECT column_name FROM information_schema.columns WHERE table_name='storefront_interactions'");
      const columnNames = columns.rows.map((row) => row.column_name);
      assert.ok(!columnNames.includes('ip') && !columnNames.includes('user_id') && !columnNames.includes('payload'), 'telemetry persisted identity or free-form data');
      const buyerAggregate = await call(`/api/admin/storefront-interactions?productId=${productId}`, { session: buyer });
      assert.equal(buyerAggregate.status, 403, 'buyer could read interaction aggregates');
      const adminAggregate = await call(`/api/admin/storefront-interactions?productId=${productId}`, { session: admin });
      assert.equal(adminAggregate.status, 200, JSON.stringify(adminAggregate.data));
      assert.ok(adminAggregate.data.total >= 2);
      assert.ok(adminAggregate.data.summary.some((row) => row.event_type === 'product_view'));
    });

    await t.test('Phase 4.2 selections flow from public options into quotes and orders', async () => {
      const found = (await db.query(`SELECT p.id AS product_id,p.sku,v.id AS variant_id,v.sku AS variant_sku,v.sale_price
        FROM products p JOIN product_variants v ON v.product_id=p.id
        LEFT JOIN vw_sellable_stock_by_product s ON s.product_id=p.id
        WHERE p.active=true AND p.status='active' AND p.can_sell=true
          AND v.active=true AND v.status='active' AND v.sale_price>0
          AND COALESCE(s.available,0)>0
          AND NOT EXISTS (SELECT 1 FROM vw_noncompliant_products nc WHERE nc.product_id=p.id)
        ORDER BY p.sku,v.id LIMIT 1`)).rows[0];
      assert.ok(found, 'no published product with an active priced variant');
      const { product_id: productId, variant_id: variantId, variant_sku: variantSku } = found;

      const detail = await call(`/api/store/products/${productId}?channel=WEB`);
      assert.equal(detail.status, 200, JSON.stringify(detail.data));
      const options = detail.data.item.purchaseOptions;
      assert.ok(Array.isArray(options) && options.length >= 2, 'public detail must expose purchasable options');
      const variantOption = options.find((option) => option.variantId === variantId);
      assert.ok(variantOption, 'the active variant is missing from public options');
      assert.equal(Number(variantOption.price), Number(found.sale_price), 'option price must come from the server');

      const quoted = await call('/api/store/checkout/quote', {
        method: 'POST',
        body: { channelCode: 'WEB', zoneCode: 'SANAA_CITY', lines: [{ productId, quantity: 1, variantId }] },
      });
      assert.equal(quoted.status, 200, JSON.stringify(quoted.data));
      const quotedLine = quoted.data.lines.find((line) => line.productId === productId);
      assert.equal(quotedLine.variantId, variantId, 'quote must echo the validated variant');
      assert.equal(quotedLine.variantSku, variantSku, 'quote must carry the variant SKU');
      assert.ok(Number(quotedLine.unitPrice) > 0, 'quote must be priced server-side');

      const rejected = await call('/api/store/checkout/quote', {
        method: 'POST',
        body: { channelCode: 'WEB', zoneCode: 'SANAA_CITY', lines: [{ productId, quantity: 1, variantId: randomUUID() }] },
      });
      assert.equal(rejected.status, 409, 'an invalid variant must be rejected');
      assert.equal(rejected.data.error, 'VARIANT_NOT_AVAILABLE');

      const org = (await db.query(`SELECT id FROM organizations WHERE active=true
        AND type IN ('pharmacy','hospital','clinic','medical_center','distributor','other') ORDER BY name LIMIT 1`)).rows[0];
      assert.ok(org, 'no active quotation organisation');
      const guestCsrf = randomUUID().replace(/-/g, '');
      const guestSession = { cookie: `mednova_csrf=${guestCsrf}`, csrf: guestCsrf };
      const rfq = await call('/api/store/quotes', {
        method: 'POST', session: guestSession,
        body: { organizationId: org.id, lines: [{ productId, quantity: 2, variantId }] },
      });
      assert.equal(rfq.status, 201, JSON.stringify(rfq.data));
      cleanup(() => db.query('DELETE FROM quote_request_lines WHERE request_id=$1', [rfq.data.quote.id]));
      cleanup(() => db.query('DELETE FROM quote_requests WHERE id=$1', [rfq.data.quote.id]));
      const stored = (await db.query(`SELECT variant_id,variant_sku,pack_label FROM quote_request_lines WHERE request_id=$1`, [rfq.data.quote.id])).rows[0];
      assert.equal(stored.variant_id, variantId, 'quote request must persist the chosen variant');
      assert.equal(stored.variant_sku, variantSku, 'quote request must persist the variant SKU');
      assert.ok(stored.pack_label, 'quote request must persist a readable pack label');

      const idem = `P42-${suffix}`;
      const placed = await call('/api/store/checkout', {
        method: 'POST',
        session: buyer,
        idem,
        body: {
          channelCode: 'WEB', zoneCode: 'SANAA_CITY',
          lines: [{ productId, quantity: 1, variantId }],
          customerName: 'Phase 4.2 Test', customerPhone: '770000123',
          city: 'صنعاء', address: 'Test address for pack selection',
          paymentMethod: 'cash_on_delivery', locale: 'en',
        },
      });
      assert.equal(placed.status, 201, JSON.stringify(placed.data));
      const orderId = placed.data.order.id;
      cleanup(() => db.query('DELETE FROM store_order_lines WHERE order_id=$1', [orderId]));
      cleanup(() => db.query('DELETE FROM store_order_events WHERE order_id=$1', [orderId]));
      cleanup(() => db.query('DELETE FROM store_orders WHERE id=$1', [orderId]));
      cleanup(() => db.query('DELETE FROM idempotency_keys WHERE key=$1', [idem]));
      const orderLine = placed.data.order.lines.find((line) => line.productId === productId);
      assert.equal(orderLine.variantId, variantId, 'placed order must persist the chosen variant');
      assert.equal(orderLine.variantSku, variantSku, 'placed order must persist the variant SKU');
      assert.ok(orderLine.packLabel, 'placed order must expose a readable pack label');

      const tracked = await call(`/api/store/orders/${encodeURIComponent(placed.data.order.orderNo)}?token=${encodeURIComponent(placed.data.trackingToken)}`);
      assert.equal(tracked.status, 200, JSON.stringify(tracked.data));
      const trackedLine = tracked.data.order.lines.find((line) => line.productId === productId);
      assert.equal(trackedLine.variantId, variantId, 'guest tracking must return the selected variant');
      assert.ok(trackedLine.packLabel, 'guest tracking must return the pack label');
    });

    await t.test('invalid preview tokens are rate limited per caller', async () => {
      const headers = { 'X-Test-Client': `limit-${suffix.toLowerCase()}` };
      let last;
      for (let i = 0; i < 11; i += 1) last = await call(`/api/store/preview/${'b'.repeat(48)}`, { headers });
      assert.equal(last.status, 429, 'preview token limiter did not engage');
    });
  } finally {
    for (const fn of cleanups.reverse()) await fn().catch(() => {});
    if (webhookServer?.listening) await new Promise((resolve) => webhookServer.close(resolve));
    await db.end();
  }
});
