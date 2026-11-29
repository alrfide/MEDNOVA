import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { registerSupportRoutes } from '../apps/api/src/supportRoutes.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFileSync(path.join(root, relative), 'utf8');

const migrate = read('apps/api/src/db/migrate.ts');
const sql = read('apps/api/migrations/036_store_support_center.sql');
const routes = read('apps/api/src/supportRoutes.mjs');
const index = read('apps/api/src/index.ts');
const orderPage = read('apps/web/src/features/StoreOrder.tsx');
const adminCenter = read('apps/web/src/features/AdminControlCenter.tsx');
const adminWorkspace = read('apps/web/src/features/StoreSupportWorkspace.tsx');
const publicCss = read('apps/web/src/features/publicStorefront.css');
const adminCss = read('apps/web/src/features/controlCenter.css');

const makeRes = () => ({
  statusCode: 200, body: null,
  status(code) { this.statusCode = code; return this; },
  json(payload) { this.body = payload; return this; },
});

const orderRow = () => ({
  id: '11111111-1111-4111-8111-111111111111',
  order_no: 'MN-261129-ABCDE',
  tracking_token: 'guesttrackingtoken',
  status: 'delivered',
  channel_code: 'WEB',
  buyer_user_id: null,
  organization_id: '22222222-2222-4222-8222-222222222222',
  customer_name: 'Test Customer',
  customer_phone: '770000000',
  customer_email: null,
});

const caseRow = () => ({
  id: '33333333-3333-4333-8333-333333333333',
  case_no: 'SUP-261129-ABCDE',
  order_id: orderRow().id,
  order_no: 'MN-261129-ABCDE',
  order_status: 'delivered',
  tracking_token: 'guesttrackingtoken',
  channel_code: 'WEB',
  organization_id: '22222222-2222-4222-8222-222222222222',
  kind: 'return',
  status: 'open',
  decision: null,
  reason: 'Item arrived damaged',
  resolution_note: null,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
});

function register(query, transaction) {
  const registered = new Map();
  const app = {
    get: (route, ...handlers) => registered.set(`GET ${route}`, handlers.at(-1)),
    post: (route, ...handlers) => registered.set(`POST ${route}`, handlers.at(-1)),
  };
  registerSupportRoutes({
    app, query,
    auth: () => (_req, _res, next) => next?.(),
    allow: () => () => (_req, _res, next) => next?.(),
    optionalAuth: () => (_req, _res, next) => next?.(),
    withTransaction: transaction || (async (fn) => fn({
      query: async () => ({rows: [], rowCount: 0}),
    })),
  });
  return registered;
}

function createTransaction(calls) {
  return async (fn) => fn({
    query: async (statement, params) => {
      calls.push({statement, params});
      if (/INSERT INTO store_support_cases/.test(statement)) {
        return {rows: [{...caseRow(), id: '44444444-4444-4444-8444-444444444444', case_no: 'SUP-261129-NEW01'}]};
      }
      if (/INSERT INTO store_support_messages/.test(statement)) {
        return {rows: [{id: '55555555-5555-4555-8555-555555555555', body: params[2], created_at: new Date().toISOString()}]};
      }
      if (/UPDATE store_support_cases/.test(statement)) {
        return {rows: [{...caseRow(), status: 'resolved', decision: 'approve', resolution_note: 'Approved'}]};
      }
      return {rows: [], rowCount: 1};
    },
  });
}

test('migration 036 adds additive order-linked support tables with tenant scope', () => {
  assert.ok(migrate.includes("version:'036_store_support_center'"), 'migration 036 is not registered');
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS store_support_cases'));
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS store_support_messages'));
  assert.ok(sql.includes('organization_id uuid REFERENCES organizations(id)'), 'cases must carry tenant scope');
  assert.ok(sql.includes("kind text NOT NULL CHECK (kind IN ('return','exchange','refund'))"));
  assert.ok(!/ALTER TABLE|DROP TABLE|TRUNCATE/i.test(sql), 'migration must stay additive');
  const tables = sql.split('CREATE TABLE IF NOT EXISTS store_support_messages')[1] || '';
  assert.ok(!/ip|user_agent|cookie|email.*numeric|query_string/i.test(tables), 'messages must stay bounded');
});

test('support workflow is isolated from returns, stock and accounting', () => {
  assert.ok(index.includes('registerSupportRoutes({app,query,withTransaction,auth,allow,optionalAuth})'));
  assert.ok(index.includes('supportWrite&&tokenProof'), 'guest writes need a narrow token-based CSRF exemption');
  assert.ok(!/processReturn|addStock|addMovement|journalizeReturn|stock_balances/i.test(routes), 'support must not touch return/stock engines');
  assert.ok(routes.includes("action='store_support_case_created'") || routes.includes("'store_support_case_created'"));
  assert.ok(routes.includes("'store_support_case_decided'"), 'decisions must be audited');
  assert.ok(routes.includes('$2::uuid IS NULL OR c.organization_id=$2::uuid'), 'staff reads must be tenant scoped');
});

test('guest can open a case with a tracking token but not without proof', async () => {
  const calls = [];
  const query = async (statement) => {
    if (/FROM store_orders/.test(statement)) return {rows: [orderRow()]};
    if (/FROM store_support_cases/.test(statement)) return {rows: [{n: 0}]};
    return {rows: [], rowCount: 0};
  };
  const registered = register(query, createTransaction(calls));
  const handler = registered.get('POST /api/store/orders/:orderNo/support');
  assert.ok(handler);
  assert.ok(registered.get('GET /api/store/orders/:orderNo/support'));
  assert.ok(registered.get('POST /api/store/support/:caseNo/reply'));

  const denied = makeRes();
  await handler({params: {orderNo: 'MN-261129-ABCDE'}, body: {kind: 'return', reason: 'Broken'}, query: {}, ip: '127.0.0.1'}, denied);
  assert.equal(denied.statusCode, 404);
  assert.equal(denied.body.error, 'ORDER_NOT_FOUND');

  const allowed = makeRes();
  await handler({params: {orderNo: 'MN-261129-ABCDE'}, body: {kind: 'return', reason: 'Item arrived damaged', token: 'guesttrackingtoken'}, query: {}, ip: '127.0.0.1'}, allowed);
  assert.equal(allowed.statusCode, 201);
  assert.match(allowed.body.case.caseNo, /^SUP-\d{6}-[A-Z0-9]{5}$/);
  assert.equal(allowed.body.case.status, 'open');
  assert.equal(allowed.body.case.messages[0].body, 'Item arrived damaged');
  const insert = calls.find((call) => /INSERT INTO store_support_cases/.test(call.statement));
  assert.deepEqual(insert.params.slice(3, 5), [null, orderRow().organization_id]);
  const audit = calls.find((call) => /INSERT INTO audit_events/.test(call.statement));
  assert.ok(audit.statement.includes("'store_support_case_created'"));
});

test('admin decision updates only the support case and writes an audit row', async () => {
  const calls = [];
  const query = async (statement) => {
    if (/FROM store_support_cases c JOIN store_orders/.test(statement)) return {rows: [caseRow()]};
    return {rows: [], rowCount: 0};
  };
  const registered = register(query, createTransaction(calls));
  const handler = registered.get('POST /api/admin/store-support/:caseNo/decision');
  assert.ok(handler);
  assert.ok(registered.get('GET /api/admin/store-support'));
  assert.ok(registered.get('POST /api/admin/store-support/:caseNo/reply'));

  const res = makeRes();
  const req = {
    params: {caseNo: 'SUP-261129-ABCDE'},
    body: {decision: 'approve', note: 'Approved after review'},
    query: {}, ip: '127.0.0.1',
    user: {sub: '99999999-9999-4999-8999-999999999999', role: 'admin'},
  };
  await handler(req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.case.status, 'resolved');
  assert.equal(res.body.case.decision, 'approve');
  const update = calls.find((call) => /UPDATE store_support_cases/.test(call.statement));
  assert.equal(update.params[1], 'resolved');
  const audit = calls.find((call) => /INSERT INTO audit_events/.test(call.statement));
  assert.ok(audit.statement.includes("'store_support_case_decided'"));
  assert.equal(audit.params[0], req.user.sub);
});

test('customer and admin UI expose the request thread and decision controls', () => {
  assert.ok(orderPage.includes("/support${query}`"), 'order page must load linked support cases');
  assert.ok(orderPage.includes("/support`, {"), 'order page must create support cases');
  assert.ok(orderPage.includes("/api/store/support/${encodeURIComponent(caseNo)}/reply`"));
  assert.ok(orderPage.includes('ps-support-thread'), 'customers need to see replies');
  assert.ok(adminCenter.includes("key: 'store-support'"), 'admin needs a support module');
  assert.ok(adminCenter.includes('<StoreSupportWorkspace'));
  assert.ok(adminWorkspace.includes("/api/admin/store-support/${encodeURIComponent(selected)}/decision`"));
  assert.ok(adminWorkspace.includes('ac-support-decisions'), 'admin decisions need a dedicated panel');
  assert.ok(publicCss.includes('.ps-support-case'));
  assert.ok(adminCss.includes('.ac-support-thread'));
});
