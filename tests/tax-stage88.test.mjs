import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('migration 046 adds tax returns after 045', async () => {
  const sql = await read('../apps/api/migrations/046_tax_reports.sql');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS tax_returns/);
  assert.match(sql, /tax_code text NOT NULL REFERENCES tax_codes/);
  assert.match(sql, /status IN \('draft','filed','paid'\)/);
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS uq_tax_return_period/);
  const migrate = await read('../apps/api/src/db/migrate.ts');
  assert.ok(migrate.indexOf('045_payroll') < migrate.indexOf('046_tax_reports'), '046 registered after 045');
});

test('tax routes and UI are wired', async () => {
  const routes = await read('../apps/api/src/taxReportsRoutes.mjs');
  for (const path of [
    '/api/db/finance/tax/codes',
    '/api/db/finance/tax/summary',
    '/api/db/finance/tax/returns',
    '/api/db/finance/tax/returns/:id/file',
    '/api/db/finance/tax/returns/:id/pay',
  ]) assert.ok(routes.includes(path), `missing ${path}`);
  assert.match(routes, /const OUTPUT_ACCOUNT = '2200'/);
  assert.match(routes, /const INPUT_ACCOUNT = '1205'/);
  assert.match(routes, /voucher_type <> 'closing'/);
  assert.match(routes, /sourceType: 'tax_payment'/);

  const index = await read('../apps/api/src/index.ts');
  assert.match(index, /registerTaxReportRoutes/);

  const ui = await read('../apps/web/src/features/TaxWorkspace.tsx');
  assert.match(ui, /TaxWorkspace/);
  assert.match(ui, /ضريبة المخرجات/);
  assert.match(ui, /تقديم/);
  const finance = await read('../apps/web/src/features/FinanceCenter.tsx');
  assert.match(finance, /TaxWorkspace/);
  assert.match(finance, /الضرائب/);
});
