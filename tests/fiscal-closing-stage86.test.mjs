import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('migration 044 adds fiscal year closings after 043', async () => {
  const sql = await read('../apps/api/migrations/044_fiscal_closing.sql');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS fiscal_year_closings/);
  assert.match(sql, /fiscal_year_id uuid NOT NULL REFERENCES fiscal_years/);
  assert.match(sql, /revenue_total numeric\(14,2\)/);
  assert.match(sql, /net_profit numeric\(14,2\)/);
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS uq_active_year_closing/);
  assert.match(sql, /WHERE reversed_at IS NULL/);
  const migrate = await read('../apps/api/src/db/migrate.ts');
  assert.ok(migrate.indexOf('043_budgets') < migrate.indexOf('044_fiscal_closing'), '044 registered after 043');
});

test('closing routes compute retained earnings and guard reopen', async () => {
  const routes = await read('../apps/api/src/fiscalClosingRoutes.mjs');
  assert.match(routes, /\/api\/db\/finance\/fiscal-years\/:id\/closing/);
  assert.match(routes, /\/api\/db\/finance\/fiscal-years\/:id\/close-year/);
  assert.match(routes, /\/api\/db\/finance\/fiscal-years\/:id\/reopen-year/);
  assert.match(routes, /const RETAINED_EARNINGS = '3100'/);
  assert.match(routes, /sourceType: 'year_close'/);
  assert.match(routes, /voucherType: 'closing'/);
  assert.match(routes, /YEAR_HAS_DRAFT_ENTRIES/);
  assert.match(routes, /LATER_FISCAL_YEAR_CLOSED/);
  assert.match(routes, /reverseJournal/);

  const index = await read('../apps/api/src/index.ts');
  assert.match(index, /registerFiscalClosingRoutes/);

  const ui = await read('../apps/web/src/features/FiscalClosingWorkspace.tsx');
  assert.match(ui, /FiscalClosingWorkspace/);
  assert.match(ui, /إقفال السنة/);
  assert.match(ui, /إعادة فتح السنة/);
  const finance = await read('../apps/web/src/features/FinanceCenter.tsx');
  assert.match(finance, /FiscalClosingWorkspace/);
  assert.match(finance, /الإقفال السنوي/);
});
