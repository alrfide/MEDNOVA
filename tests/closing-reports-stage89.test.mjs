import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('closing report routes expose year-aware statements', async () => {
  const routes = await read('../apps/api/src/closingReportsRoutes.mjs');
  for (const path of [
    '/api/db/finance/reports/trial-balance',
    '/api/db/finance/reports/income-statement',
    '/api/db/finance/reports/balance-sheet',
    '/api/db/finance/reports/closing-summary',
  ]) assert.ok(routes.includes(path), `missing ${path}`);
  assert.match(routes, /fiscalYearId/);
  assert.match(routes, /retained_earnings/);
  assert.match(routes, /excludeClosing/);
  assert.match(routes, /trial_balance_balanced/);

  const index = await read('../apps/api/src/index.ts');
  assert.match(index, /registerClosingReportRoutes/);

  const ui = await read('../apps/web/src/features/ClosingReportsWorkspace.tsx');
  assert.match(ui, /ClosingReportsWorkspace/);
  assert.match(ui, /ميزان المراجعة/);
  assert.match(ui, /قائمة الدخل/);
  assert.match(ui, /الميزانية العمومية/);
  assert.match(ui, /ملخص الإقفال/);
  const finance = await read('../apps/web/src/features/FinanceCenter.tsx');
  assert.match(finance, /ClosingReportsWorkspace/);
  assert.match(finance, /تقارير الإقفال/);
});
