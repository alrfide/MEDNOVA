import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('migration 043 adds budgets after 042', async () => {
  const sql = await read('../apps/api/migrations/043_budgets.sql');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS budgets/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS budget_lines/);
  assert.match(sql, /fiscal_year_id uuid NOT NULL REFERENCES fiscal_years/);
  assert.match(sql, /status IN \('draft','approved'\)/);
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS uq_budget_line/);
  const migrate = await read('../apps/api/src/db/migrate.ts');
  assert.ok(migrate.indexOf('042_fixed_assets') < migrate.indexOf('043_budgets'), '043 registered after 042');
});

test('budget routes and UI are wired', async () => {
  const routes = await read('../apps/api/src/budgetsRoutes.mjs');
  for (const path of [
    '/api/db/finance/budgets',
    '/api/db/finance/budgets/:id',
    '/api/db/finance/budgets/:id/approve',
    '/api/db/finance/budgets/:id/variance',
  ]) assert.ok(routes.includes(path), `${path} route`);
  assert.match(routes, /normal_balance === 'debit'/);
  assert.match(routes, /BUDGET_APPROVED_CANNOT_DELETE/);

  const index = await read('../apps/api/src/index.ts');
  assert.match(index, /registerBudgetRoutes/);

  const ui = await read('../apps/web/src/features/BudgetsWorkspace.tsx');
  assert.match(ui, /BudgetsWorkspace/);
  const finance = await read('../apps/web/src/features/FinanceCenter.tsx');
  assert.match(finance, /BudgetsWorkspace/);
  assert.match(finance, /الميزانيات/);
});
