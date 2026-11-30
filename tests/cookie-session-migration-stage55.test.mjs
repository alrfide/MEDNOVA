import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const ui = fs.readFileSync(new URL('../apps/web/src/main.tsx', import.meta.url), 'utf8');
const api = fs.readFileSync(new URL('../apps/api/src/index.ts', import.meta.url), 'utf8');
const clientSource = fs.readFileSync(new URL('../apps/web/src/api/client.mjs', import.meta.url), 'utf8');
const client = await import('../apps/web/src/api/client.mjs');

test('stage55 web UI has no manual token entry or stored API token anywhere', () => {
  assert.doesNotMatch(ui, /mednova_api_token/);
  assert.doesNotMatch(ui, /Bearer/);
  assert.doesNotMatch(ui, /رمز JWT/);
  assert.doesNotMatch(ui, /\{token,/);
  assert.doesNotMatch(ui, /\{token\}/);
  assert.doesNotMatch(ui, /token:token/);
});

test('stage55 user management auto-loads through the cookie session', () => {
  assert.ok(ui.includes("apiRequest('/api/db/users')"));
  assert.ok(ui.includes("apiRequest('/api/db/users',{method:'POST',body:{...form"));
  assert.ok(ui.includes('useEffect(()=>{load();},[]);'));
  assert.ok(ui.includes('متصل بجلسة الكوكيز الموثقة الحالية'));
});

test('stage55 notifications use the authenticated session, not a pasted token or a second demo login', () => {
  assert.ok(ui.includes("apiRequest('/api/db/notifications?limit=100')"));
  assert.ok(ui.includes("apiRequest('/api/db/notifications/scan',{method:'POST',body:{}})"));
  assert.ok(ui.includes('المصادقة بجلسة الكوكيز الحالية'));
  assert.ok(ui.includes('setInterval(run,30000)'));
});

test('stage55 audit workspace loads and exports through the cookie session', () => {
  assert.ok(ui.includes('apiDownload(`/api/db/audit/export?${q}`)'));
  assert.ok(ui.includes('سجل مركزي من الخادم'));
});

test('stage55 API authenticates from the session cookie only', () => {
  assert.doesNotMatch(api, /Bearer/);
  assert.doesNotMatch(api, /req\.headers\.authorization/);
  assert.ok(api.includes("const token=cookies[SESSION_COOKIE]||'';"));
});

test('stage55 API applies CSRF protection to all mutating cookie-authenticated routes', () => {
  assert.ok(api.includes('app.use(csrfGuard);'));
  assert.doesNotMatch(api, /app\.use\('\/auth',csrfGuard\)/);
  assert.ok(api.includes("req.path==='/auth/login'||req.path==='/auth/register'||req.path==='/auth/demo-login'"));
  assert.ok(api.includes('CSRF_VALIDATION_FAILED'));
});

test('stage55 CORS no longer advertises the Authorization header', () => {
  assert.ok(api.includes("allowedHeaders:['Content-Type','Idempotency-Key','X-CSRF-Token']"));
});

test('stage55 API client ignores legacy token options and never sends Authorization', async () => {
  const original = globalThis.fetch; let captured;
  globalThis.fetch = async (url, options) => { captured = { url, options }; return { ok: true, json: async () => ({ items: [] }) }; };
  try {
    await client.apiRequest('/api/db/users', { token: 'legacy-token', method: 'POST', body: { a: 1 } });
    assert.equal(captured.options.headers.Authorization, undefined);
    assert.equal(captured.options.credentials, 'include');
    assert.equal(captured.options.method, 'POST');
  } finally { globalThis.fetch = original; }
});

test('stage55 API client download uses credentials and returns a blob', async () => {
  const original = globalThis.fetch; let captured;
  globalThis.fetch = async (url, options) => { captured = { url, options }; return { ok: true, blob: async () => 'csv-blob' }; };
  try {
    const blob = await client.apiDownload('/api/db/audit/export?limit=1');
    assert.equal(blob, 'csv-blob');
    assert.equal(captured.options.credentials, 'include');
    assert.equal(captured.options.headers.Authorization, undefined);
  } finally { globalThis.fetch = original; }
});

test('stage55 client source exposes apiDownload and a token-free apiRequest signature', () => {
  assert.ok(clientSource.includes('export async function apiDownload('));
  assert.ok(clientSource.includes("export async function apiRequest(path,{method='GET',body,signal}={})"));
});
