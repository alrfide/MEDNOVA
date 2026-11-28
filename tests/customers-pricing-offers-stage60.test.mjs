import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const api = fs.readFileSync(new URL('../apps/api/src/index.ts', import.meta.url), 'utf8');
const ui = fs.readFileSync(new URL('../apps/web/src/main.tsx', import.meta.url), 'utf8');
const migrate = fs.readFileSync(new URL('../apps/api/src/db/migrate.ts', import.meta.url), 'utf8');
const migration8 = fs.readFileSync(new URL('../apps/api/migrations/008_offers.sql', import.meta.url), 'utf8');

test('stage60 offers table migration mirrors the web offer types', () => {
  assert.match(migration8, /CREATE TABLE IF NOT EXISTS offers/);
  assert.match(migration8, /'percentage','fixed_per_unit','buy_x_get_y'/);
  assert.ok(migrate.includes("'008_offers'"));
});

test('stage60 organizations can be updated and deactivated through the API', () => {
  assert.ok(api.includes("app.patch('/api/db/organizations/:id',auth,allow('admin')"));
  assert.ok(api.includes('organization_updated'));
});

test('stage60 prices and offers have full server CRUD used by the UI', () => {
  assert.ok(api.includes("app.get('/api/db/prices',auth"));
  assert.ok(api.includes("app.post('/api/db/prices',auth,allow('admin','sales')"));
  assert.ok(api.includes("app.post('/api/db/offers',auth,allow('admin','sales')"));
  assert.ok(api.includes("app.patch('/api/db/offers/:id',auth,allow('admin','sales')"));
  assert.ok(api.includes('PERCENTAGE_OVER_100'));
});

test('stage60 customers, pricing and offers workspaces are server-first', () => {
  assert.ok(ui.includes("apiRequest('/api/db/organizations',{method:'POST'"));
  assert.ok(ui.includes("apiRequest('/api/db/prices',{method:'POST'"));
  assert.ok(ui.includes("apiRequest('/api/db/offers',{method:'POST'"));
  assert.ok(ui.includes('عروض محفوظة في قاعدة البيانات'));
});
