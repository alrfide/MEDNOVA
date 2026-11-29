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
  if (session?.cookie) headers.Cookie = session.cookie;
  if (session?.csrf && !['GET', 'HEAD', 'OPTIONS'].includes(method)) headers['X-CSRF-Token'] = session.csrf;
  const response = await fetch(`${BASE}${path}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const cookie = mergeCookies(response.headers.getSetCookie?.() || [], session?.cookie || '');
  const raw = await response.text();
  let data = raw;
  try { data = raw ? JSON.parse(raw) : {}; } catch { /* plain text */ }
  return { status: response.status, data, cookie, csrf: parseCookie(cookie, 'mednova_csrf') };
}
async function login(username, password) {
  const result = await call('/auth/login', {method: 'POST', body: {username, password}});
  assert.equal(result.status, 200, `login failed for ${username}: ${JSON.stringify(result.data)}`);
  return {cookie: result.cookie, csrf: result.csrf, user: result.data.user};
}

test('MEDNOVA support centre: guest, buyer and admin flows stay order-linked and audited', async (t) => {
  const suffix = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
  const orderNo = `MN-SUP-${suffix}`;
  const trackingToken = randomUUID().replace(/-/g, '');
  let orderId = null;
  let caseIds = [];
  let returnsBefore = 0;

  try {
    returnsBefore = Number((await db.query('SELECT count(*)::int AS n FROM returns')).rows[0].n);
    const admin = await login('admin', 'Admin@Mednova2026');
    const buyer = await login('buyer', 'Buyer@Mednova2026');
    assert.ok(buyer.user?.id, 'buyer login must expose a user id');

    const inserted = (await db.query(`INSERT INTO store_orders
      (order_no,tracking_token,channel_code,buyer_user_id,organization_id,customer_name,customer_phone,
       zone_code,zone_name,city,address,payment_method,payment_status,status,subtotal,delivery_fee,
       discount_total,total,currency,locale)
      VALUES($1,$2,'WEB',$3,NULL,'Support Test','770000000','SANAA_CITY','أمانة العاصمة','صنعاء',
       'Test support address','cash_on_delivery','unpaid','delivered',1000,0,0,1000,'YER','ar')
      RETURNING id`, [orderNo, trackingToken, buyer.user.id])).rows[0];
    orderId = inserted.id;

    await t.test('guest opens a case with the tracking token and follows replies', async () => {
      const created = await call(`/api/store/orders/${orderNo}/support`, {
        method: 'POST', body: {kind: 'return', reason: 'الصنف وصل تالفاً — اختبار', token: trackingToken},
      });
      assert.equal(created.status, 201, JSON.stringify(created.data));
      assert.equal(created.data.case.status, 'open');
      assert.equal(created.data.case.messages.length, 1);
      caseIds.push(created.data.case.caseNo);

      const denied = await call(`/api/store/orders/${orderNo}/support`, {
        method: 'POST', body: {kind: 'refund', reason: 'بدون رمز تتبع'},
      });
      assert.ok([403, 404].includes(denied.status), `expected token proof to be required, got ${denied.status}`);

      const list = await call(`/api/store/orders/${orderNo}/support?token=${trackingToken}`);
      assert.equal(list.status, 200);
      assert.equal(list.data.items.length, 1);

      const reply = await call(`/api/store/support/${created.data.case.caseNo}/reply`, {
        method: 'POST', body: {body: 'هل يمكن استبدال الصنف؟', token: trackingToken},
      });
      assert.equal(reply.status, 200);
      assert.equal(reply.data.case.messages.length, 2);
      assert.equal(reply.data.case.messages[1].authorRole, 'customer');
    });

    await t.test('signed-in buyer can open a case without a token but with CSRF', async () => {
      const created = await call(`/api/store/orders/${orderNo}/support`, {
        method: 'POST', session: buyer, body: {kind: 'exchange', reason: 'طلب استبدال اختباري'},
      });
      assert.equal(created.status, 201, JSON.stringify(created.data));
      assert.equal(created.data.case.messages[0].authorRole, 'customer');
      caseIds.push(created.data.case.caseNo);
    });

    let firstCaseNo = '';
    await t.test('admin reviews, replies and decides with an audit trail', async () => {
      firstCaseNo = caseIds[0];
      const list = await call('/api/admin/store-support?limit=100', {session: admin});
      assert.equal(list.status, 200, JSON.stringify(list.data));
      assert.ok(list.data.items.some((item) => item.caseNo === firstCaseNo));

      const detail = await call(`/api/admin/store-support/${firstCaseNo}`, {session: admin});
      assert.equal(detail.status, 200);
      assert.equal(detail.data.case.messages.length, 2);
      assert.equal(detail.data.order.orderNo, orderNo);

      const reply = await call(`/api/admin/store-support/${firstCaseNo}/reply`, {
        method: 'POST', session: admin, body: {body: 'سنتحقق من الصنف لدى المورد.'},
      });
      assert.equal(reply.status, 200);
      assert.equal(reply.data.case.status, 'in_review');

      const decision = await call(`/api/admin/store-support/${firstCaseNo}/decision`, {
        method: 'POST', session: admin, body: {decision: 'approve', note: 'تمت الموافقة على الاستبدال.'},
      });
      assert.equal(decision.status, 200, JSON.stringify(decision.data));
      assert.equal(decision.data.case.status, 'resolved');
      assert.equal(decision.data.case.decision, 'approve');
      assert.equal(decision.data.case.messages.at(-1).authorRole, 'system');
    });

    await t.test('the workflow changes no returns, stock or order state', async () => {
      const order = (await db.query('SELECT status,payment_status FROM store_orders WHERE id=$1', [orderId])).rows[0];
      assert.equal(order.status, 'delivered');
      assert.equal(order.payment_status, 'unpaid');
      const cases = (await db.query('SELECT case_no,status FROM store_support_cases WHERE order_id=$1', [orderId])).rows;
      assert.equal(cases.length, 2);
      assert.ok(cases.some((row) => row.status === 'resolved'));
      const messages = (await db.query(`SELECT count(*)::int AS n FROM store_support_messages m
        JOIN store_support_cases c ON c.id=m.case_id WHERE c.order_id=$1`, [orderId])).rows[0].n;
      assert.ok(Number(messages) >= 5);
      const audit = (await db.query(`SELECT action FROM audit_events WHERE entity_type='store_support_case'
        AND entity_id IN (SELECT id FROM store_support_cases WHERE order_id=$1)`, [orderId])).rows.map((row) => row.action);
      assert.ok(audit.includes('store_support_case_created'));
      assert.ok(audit.includes('store_support_reply_added'));
      assert.ok(audit.includes('store_support_case_decided'));
      const returnsAfter = Number((await db.query('SELECT count(*)::int AS n FROM returns')).rows[0].n);
      assert.equal(returnsAfter, returnsBefore);
    });
  } finally {
    try {
      if (orderId) {
        const ids = (await db.query('SELECT id FROM store_support_cases WHERE order_id=$1', [orderId])).rows.map((row) => row.id);
        if (ids.length) {
          await db.query('DELETE FROM audit_events WHERE entity_type=$1 AND entity_id=ANY($2::uuid[])', ['store_support_case', ids]);
        }
        await db.query('DELETE FROM store_orders WHERE id=$1', [orderId]);
      }
    } finally { await db.end(); }
  }
});
