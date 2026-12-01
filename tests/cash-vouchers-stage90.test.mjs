import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('migration 047 adds cash vouchers and recurring journals after 046', async () => {
  const migration = await read('../apps/api/migrations/047_cash_vouchers.sql');
  assert.match(migration, /CREATE TABLE IF NOT EXISTS cash_vouchers/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS cash_voucher_lines/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS recurring_journals/);
  assert.match(migration, /CHECK\(kind IN \('receipt','payment'\)\)/);
  assert.match(migration, /uq_cash_voucher_no/);
  const registry = await read('../apps/api/src/db/migrate.ts');
  const index045 = registry.indexOf("047_cash_vouchers");
  const index046 = registry.indexOf("046_tax_reports");
  assert.ok(index046 > 0 && index045 > index046, 'migration 047 must be appended after 046');
});

test('cash voucher routes post balanced journals and recurring runs are wired', async () => {
  const routes = await read('../apps/api/src/cashVouchersRoutes.mjs');
  for (const path of [
    '/api/db/finance/cash-vouchers',
    '/api/db/finance/recurring-journals',
  ]) assert.ok(routes.includes(path), `missing ${path}`);
  assert.match(routes, /sourceType: 'cash_voucher'/);
  assert.match(routes, /sourceType: 'recurring_journal'/);
  assert.match(routes, /reverseJournal/);
  assert.match(routes, /run-due/);
  assert.match(routes, /VOUCHER_SAME_ACCOUNT/);

  const index = await read('../apps/api/src/index.ts');
  assert.match(index, /registerCashVoucherRoutes/);

  const ui = await read('../apps/web/src/features/CashVouchersWorkspace.tsx');
  assert.match(ui, /CashVouchersWorkspace/);
  assert.match(ui, /RecurringJournalsWorkspace/);
  assert.match(ui, /سند قبض/);
  assert.match(ui, /سند صرف/);
  assert.match(ui, /القيود المتكررة/);
  const finance = await read('../apps/web/src/features/FinanceCenter.tsx');
  assert.match(finance, /أذون القبض والصرف/);
  assert.match(finance, /القيود المتكررة/);
});
