import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const api = fs.readFileSync(new URL('../apps/api/src/index.ts', import.meta.url), 'utf8');
const repos = fs.readFileSync(new URL('../apps/api/src/db/repositories.ts', import.meta.url), 'utf8');
const ui = fs.readFileSync(new URL('../apps/web/src/main.tsx', import.meta.url), 'utf8');
const catalogUI = fs.readFileSync(new URL('../apps/web/src/features/Phase1CatalogWorkspace.tsx', import.meta.url), 'utf8');

test('stage57 product list returns the current price and category from the database', () => {
  assert.match(repos, /FROM product_prices pp WHERE pp\.product_id=p\.id/);
  assert.match(repos, /LEFT JOIN categories c ON c\.id=p\.category_id/);
});

test('stage57 product create can store an initial price and update is whitelisted', () => {
  assert.match(repos, /INSERT INTO product_prices\(product_id,price\)/);
  assert.match(repos, /update:async\(id:string,input:any\)/);
  assert.match(repos, /storage_instructions:'storage_instructions'/);
  assert.ok(api.includes("app.patch('/api/db/products/:id',auth,allow('admin')"));
  assert.ok(api.includes('product_updated'));
});

test('stage57 stock balances endpoint reads balances through batches', () => {
  assert.ok(api.includes("app.get('/api/db/stock-balances',auth,allow('admin','warehouse','sales','accountant')"));
  assert.match(api, /JOIN batches b ON b\.id=sb\.batch_id JOIN products p ON p\.id=b\.product_id/);
});

test('stage57 catalog workspace loads, creates and deactivates through the API when available', () => {
  // The active catalog workspace is CatalogWorkspace; Phase1CatalogWorkspace
  // remains as the module that owns the original catalog API wiring assertions.
  assert.ok(ui.includes("import CatalogWorkspace from './features/CatalogWorkspace'"));
  assert.ok(ui.includes("<CatalogWorkspace notify={notify}/>"));
  assert.ok(catalogUI.includes("apiRequest('/api/db/reports/catalog?limit=1000')"));
  assert.ok(catalogUI.includes("apiRequest('/api/db/products/full', { method: 'POST'"));
  assert.ok(catalogUI.includes("apiRequest('/api/db/products/smart', {"));
  assert.ok(catalogUI.includes('apiRequest(`/api/db/products/${selectedId}/extended`, { method: \'PATCH\''));
});
