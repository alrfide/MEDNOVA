import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('migration 048 adds currencies, rates and revaluation tables after 047', async () => {
  const migration = await read('../apps/api/migrations/048_multi_currency.sql');
  assert.match(migration, /CREATE TABLE IF NOT EXISTS currencies/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS exchange_rates/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS fx_revaluations/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS fx_revaluation_lines/);
  assert.match(migration, /ALTER TABLE journal_lines ADD COLUMN IF NOT EXISTS foreign_debit/);
  assert.match(migration, /uq_exchange_rate_day/);
  assert.match(migration, /'YER'/);

  const registry = await read('../apps/api/src/db/migrate.ts');
  const index047 = registry.indexOf('047_cash_vouchers');
  const index048 = registry.indexOf('048_multi_currency');
  assert.ok(index047 > 0 && index048 > index047, 'migration 048 must be appended after 047');
});

test('FX routes, foreign journal lines and the currency tab are wired', async () => {
  const routes = await read('../apps/api/src/fxRoutes.mjs');
  for (const path of [
    '/api/db/finance/currencies',
    '/api/db/finance/exchange-rates',
    '/api/db/finance/fx/positions',
    '/api/db/finance/fx/revaluations',
  ]) assert.ok(routes.includes(path), `missing ${path}`);
  assert.match(routes, /sourceType: 'fx_revaluation'/);
  assert.match(routes, /reverseJournal/);
  assert.match(routes, /FX_REVALUATION_EXISTS/);
  assert.match(routes, /foreign_balance/);

  const posting = await read('../apps/api/src/services/financialPosting.mjs');
  assert.match(posting, /JOURNAL_FX_INVALID/);
  assert.match(posting, /foreignDebit/);

  const adapter = await read('../apps/api/src/db/financialAdapter.ts');
  assert.match(adapter, /foreign_debit/);
  assert.match(adapter, /exchange_rate/);

  const index = await read('../apps/api/src/index.ts');
  assert.match(index, /registerFxRoutes/);

  const ui = await read('../apps/web/src/features/CurrencyWorkspace.tsx');
  assert.match(ui, /CurrencyWorkspace/);
  assert.match(ui, /أسعار صرف/);
  assert.match(ui, /إعادة تقييم/);
  const finance = await read('../apps/web/src/features/FinanceCenter.tsx');
  assert.match(finance, /العملات وإعادة التقييم/);
});
