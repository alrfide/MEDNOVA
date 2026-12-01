import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('migration 045 adds payroll after 044', async () => {
  const sql = await read('../apps/api/migrations/045_payroll.sql');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS employees/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS payroll_runs/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS payroll_lines/);
  assert.match(sql, /UNIQUE\(fiscal_year_id,period_month\)/);
  assert.match(sql, /'2150','رواتب مستحقة الدفع'/);
  assert.match(sql, /'5200','مصروف الرواتب والأجور'/);
  const migrate = await read('../apps/api/src/db/migrate.ts');
  assert.ok(migrate.indexOf('044_fiscal_closing') < migrate.indexOf('045_payroll'), '045 registered after 044');
});

test('payroll routes and UI are wired', async () => {
  const routes = await read('../apps/api/src/payrollRoutes.mjs');
  for (const path of [
    '/api/db/finance/employees',
    '/api/db/finance/payroll-runs',
    '/api/db/finance/payroll-runs/:id/approve',
    '/api/db/finance/payroll-runs/:id/pay',
  ]) assert.ok(routes.includes(path), `missing ${path}`);
  assert.match(routes, /accountCode: '5200'/);
  assert.match(routes, /accountCode: '2150'/);
  assert.match(routes, /accountCode: '2160'/);
  assert.match(routes, /accountCode: '2210'/);
  assert.match(routes, /postJournal/);
  assert.match(routes, /buildJournal/);

  const index = await read('../apps/api/src/index.ts');
  assert.match(index, /registerPayrollRoutes/);

  const ui = await read('../apps/web/src/features/PayrollWorkspace.tsx');
  assert.match(ui, /PayrollWorkspace/);
  assert.match(ui, /اعتماد وترحيل/);
  assert.match(ui, /صرف الصافي/);
  const finance = await read('../apps/web/src/features/FinanceCenter.tsx');
  assert.match(finance, /PayrollWorkspace/);
  assert.match(finance, /الرواتب/);
});
