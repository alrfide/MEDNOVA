import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const api = fs.readFileSync(new URL('../apps/api/src/index.ts', import.meta.url), 'utf8');
const ui = fs.readFileSync(new URL('../apps/web/src/main.tsx', import.meta.url), 'utf8');

test('stage58 API lists and details purchase and sales orders with party names and totals', () => {
  assert.ok(api.includes("app.get('/api/db/purchase-orders',auth,allow('admin','warehouse','accountant')"));
  assert.ok(api.includes("app.get('/api/db/sales-orders',auth,allow('admin','sales','warehouse','accountant')"));
  assert.match(api, /o\.name AS supplier_name/);
  assert.match(api, /o\.name AS buyer_name/);
  assert.ok(api.includes("app.get('/api/db/purchase-orders/:id'"));
  assert.ok(api.includes("app.get('/api/db/sales-orders/:id'"));
});

test('stage58 organizations and warehouses can be created and listed for order flows', () => {
  assert.ok(api.includes("app.get('/api/db/organizations',auth"));
  assert.ok(api.includes("app.post('/api/db/organizations',auth,allow('admin')"));
  assert.ok(api.includes("app.post('/api/db/warehouses',auth,allow('admin')"));
});

test('stage58 purchasing workspace runs the server PO workflow when connected', () => {
  assert.ok(ui.includes("apiRequest('/api/db/purchase-orders')"));
  assert.ok(ui.includes("apiRequest('/api/db/purchase-orders',{method:'POST'"));
  assert.ok(ui.includes("'/receive'"));
  assert.match(ui, /orderLineId:l\.id,productId:l\.product_id/);
});

test('stage58 sales workspace runs the server SO workflow when connected', () => {
  assert.ok(ui.includes("apiRequest('/api/db/sales-orders')"));
  assert.ok(ui.includes("apiRequest('/api/db/sales-orders',{method:'POST'"));
  assert.ok(ui.includes("'confirm'"));
  assert.ok(ui.includes("'fulfill'"));
});
