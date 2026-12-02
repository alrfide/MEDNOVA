import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { toCsv } from '../src/services/csvExport.mjs';

// Live test for party subledger statements, equity statement and CSV export
// (Phase F11). Invoice/payment rows are inserted directly because this phase
// reads existing operational tables; the test removes everything it creates.

const BASE = (process.env.API_BASE_URL || 'http://localhost:4100').replace(/\/$/, '');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
const YEAR = 2093;

const parseCookie = (cookie, name) => {
  const part = String(cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith(`${name}=`));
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
    if (!value || /Max-Age=0/i.test(line)) jar.delete(key); else jar.set(key, value);
  }
  return [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
};

async function call(path, { method = 'GET', body, session, raw = false } = {}) {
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
  try { data = text ? JSON.parse(text) : {}; } catch { /* csv */ }
  return { status: response.status, data, cookie, csrf: parseCookie(cookie, 'mednova_csrf'), raw: raw ? text : undefined };
}

const expect = (result, status, label) => {
  assert.equal(result.status, status, `${label}: ${result.status} ${JSON.stringify(result.data)}`);
  return result.data;
};

test('party statements: balances, opening, running lines, CSV and equity statement', async () => {
  await db.connect();
  const suffix = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
  let session;
  let organizationId;
  try {
    const login = await call('/auth/login', { method: 'POST', body: { username: 'admin', password: 'Admin@Mednova2026' } });
    expect(login, 200, 'login');
    session = { cookie: login.cookie, csrf: login.csrf };

    organizationId = (await db.query(
      `INSERT INTO organizations(name,type,registration_no,phone) VALUES($1,'supplier',$2,'777000111') RETURNING id`,
      [`TEST-F11-${suffix}`, `F11-${suffix}`]
    )).rows[0].id;
    const first = (await db.query(
      `INSERT INTO invoices(invoice_no,organization_id,tenant_id,type,total,paid,status,issued_at)
       VALUES($1,$2,$2,'purchase',1000,400,'partial',$3::date) RETURNING id`,
      [`TEST-F11-A-${suffix}`, organizationId, `${YEAR}-02-01`]
    )).rows[0].id;
    const second = (await db.query(
      `INSERT INTO invoices(invoice_no,organization_id,tenant_id,type,total,paid,status,issued_at)
       VALUES($1,$2,$2,'purchase',500,500,'paid',$3::date) RETURNING id`,
      [`TEST-F11-B-${suffix}`, organizationId, `${YEAR}-04-05`]
    )).rows[0].id;
    await db.query(
      `INSERT INTO payments(invoice_id,tenant_id,amount,method,reference,status,created_at)
       VALUES($1,$5,400,'bank','PAY-A','approved',$2::date),
             ($3,$5,500,'bank','PAY-B','approved',$4::date),
             ($1,$5,100,'cash','PAY-REJECTED','rejected',$2::date)`,
      [first, `${YEAR}-03-01`, second, `${YEAR}-04-10`, organizationId]
    );

    const parties = expect(await call(`/api/db/finance/parties?type=supplier&search=${encodeURIComponent(`TEST-F11-${suffix}`)}`, { session }), 200, 'party list');
    assert.equal(parties.items.length, 1);
    const party = parties.items[0];
    assert.equal(party.id, organizationId);
    assert.equal(party.invoice_count, 2);
    assert.equal(party.invoiced, 1500);
    assert.equal(party.paid, 900);
    assert.equal(party.balance, 600);

    const statement = expect(await call(
      `/api/db/finance/parties/${organizationId}/statement?type=supplier&from=${YEAR}-01-01&to=${YEAR}-12-31`,
      { session }
    ), 200, 'full statement');
    assert.equal(statement.party_type, 'supplier');
    assert.equal(statement.opening, 0);
    assert.deepEqual(statement.lines.map(line => [line.kind, line.debit, line.credit, line.balance]), [
      ['invoice', 1000, 0, 1000],
      ['payment', 0, 400, 600],
      ['invoice', 500, 0, 1100],
      ['payment', 0, 500, 600],
    ]);
    assert.equal(statement.closing, 600);
    assert.deepEqual(statement.totals, { debit: 1500, credit: 900 });

    // A later start date rolls the earlier movement into the opening balance.
    const period = expect(await call(
      `/api/db/finance/parties/${organizationId}/statement?type=supplier&from=${YEAR}-03-15&to=${YEAR}-12-31`,
      { session }
    ), 200, 'period statement');
    assert.equal(period.opening, 600);
    assert.deepEqual(period.lines.map(line => [line.kind, line.balance]), [
      ['invoice', 1100],
      ['payment', 600],
    ]);
    assert.equal(period.closing, 600);

    const csv = await call(
      `/api/db/finance/parties/${organizationId}/statement?type=supplier&from=${YEAR}-01-01&to=${YEAR}-12-31&format=csv`,
      { session, raw: true }
    );
    assert.equal(csv.status, 200);
    assert.match(csv.raw, /"التاريخ","المستند","البيان","مدين","دائن","الرصيد"/);
    // fetch's text decoding strips a leading BOM, so the BOM is asserted on the
    // writer itself.
    assert.ok(toCsv([{ key: 'a', label: 'أ' }], [{ a: 1 }]).startsWith('\uFEFF'));

    const equity = expect(await call(`/api/db/finance/reports/equity-statement?from=${YEAR}-01-01&to=${YEAR}-12-31`, { session }), 200, 'equity statement');
    assert.ok(Array.isArray(equity.items));
    assert.equal(typeof equity.total_equity, 'number');
    assert.equal(typeof equity.current_period_profit, 'number');

    const equityCsv = await call(`/api/db/finance/reports/equity-statement?from=${YEAR}-01-01&to=${YEAR}-12-31&format=csv`, { session, raw: true });
    assert.equal(equityCsv.status, 200);
    assert.match(equityCsv.raw, /"رمز الحساب","اسم الحساب","رصيد افتتاحي","مدين","دائن","رصيد دائن"/);

    const trialCsv = await call(`/api/db/finance/reports/trial-balance?from=${YEAR}-01-01&to=${YEAR}-12-31&format=csv`, { session, raw: true });
    assert.equal(trialCsv.status, 200);
    assert.match(trialCsv.raw, /"رمز الحساب","اسم الحساب","النوع"/);
  } finally {
    if (organizationId) {
      await db.query(
        `DELETE FROM payments WHERE invoice_id IN (SELECT id FROM invoices WHERE organization_id=$1)`,
        [organizationId]
      ).catch(() => {});
      await db.query('DELETE FROM invoices WHERE organization_id=$1', [organizationId]).catch(() => {});
      await db.query('DELETE FROM organizations WHERE id=$1', [organizationId]).catch(() => {});
    }
    await db.end();
  }
});
