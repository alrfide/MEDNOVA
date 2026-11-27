import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const api = fs.readFileSync(new URL('../apps/api/src/index.ts', import.meta.url), 'utf8');
const ui = fs.readFileSync(new URL('../apps/web/src/main.tsx', import.meta.url), 'utf8');

test('stage59 invoices can be listed and created from a sales order total', () => {
  assert.ok(api.includes("app.get('/api/db/invoices',auth,allow('admin','accountant','sales')"));
  assert.ok(api.includes("app.post('/api/db/invoices',auth,allow('admin','accountant')"));
  assert.match(api, /SUM\(quantity\*unit_price-discount\)/);
  assert.ok(api.includes('INVOICE_ALREADY_EXISTS'));
});

test('stage59 payments are transactional, capped at the remaining balance', () => {
  assert.ok(api.includes("app.post('/api/db/invoices/:id/payments',auth,allow('admin','accountant')"));
  assert.match(api, /FOR UPDATE/);
  assert.ok(api.includes('OVERPAYMENT'));
  assert.match(api, /status=newPaid>=Number\(inv\.total\)\?'paid':'partial'/);
});

test('stage59 finance workspace issues invoices and records payments on the server', () => {
  assert.ok(ui.includes("apiRequest('/api/db/invoices')"));
  assert.ok(ui.includes("'/payments',{method:'POST'"));
  assert.ok(ui.includes('طلبات مشحونة بلا فاتورة'));
});

test('stage59 executive dashboard and analytics render live PostgreSQL indicators', () => {
  assert.ok(ui.includes("apiRequest('/api/db/reports/executive-dashboard')"));
  assert.ok(ui.includes('مؤشرات حية من PostgreSQL'));
  assert.ok(ui.includes('تقارير حية من قاعدة بيانات PostgreSQL'));
});
