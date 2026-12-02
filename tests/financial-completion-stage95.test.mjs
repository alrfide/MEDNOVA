import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('final financial completion is wired: bounds, cash flow, cost centers and write-off', async () => {
  const migration = await read('../apps/api/migrations/051_inventory_write_off.sql');
  assert.match(migration, /'5500'/);
  assert.match(migration, /خسائر إتلاف المخزون/);
  assert.match(migration, /INSERT INTO chart_accounts/);

  const migrate = await read('../apps/api/src/db/migrate.ts');
  assert.match(migrate, /051_inventory_write_off/);

  const posting = await read('../apps/api/src/services/financialPosting.mjs');
  assert.match(posting, /inventoryWriteOffJournal/);
  assert.match(posting, /sourceType: 'batch_write_off'/);
  assert.match(posting, /accountCode: '5500'/);
  assert.match(posting, /accountCode: '1200'/);

  const index = await read('../apps/api/src/index.ts');
  assert.match(index, /inventoryWriteOffJournal/);
  assert.match(index, /batch_write_off/);
  assert.match(index, /writeOffValue/);
  assert.match(index, /journalEntryId/);
  assert.match(index, /postJournal\(c,journal/);

  const reports = await read('../apps/api/src/closingReportsRoutes.mjs');
  assert.match(reports, /reports\/cash-flow/);
  assert.match(reports, /cashFlowStatement/);
  assert.match(reports, /CASH_ACCOUNTS/);
  assert.match(reports, /operating: sections\.operating/);
  assert.match(reports, /investing: sections\.investing/);
  assert.match(reports, /financing: sections\.financing/);
  assert.match(reports, /CASH_FLOW_FAILED/);
  // Trial balance movement must be bounded by both ends of the range.
  assert.match(reports, /je\.entry_date >= \$1::date AND je\.entry_date < \(\$2::date \+ interval '1 day'\)/);
  assert.match(reports, /\[from, to\]/);

  const org = await read('../apps/api/src/orgStructureRoutes.mjs');
  assert.match(org, /reports\/cost-centers/);
  assert.match(org, /COST_CENTER_REPORT_FAILED/);
  assert.match(org, /LEFT JOIN cost_centers/);

  const reportsUi = await read('../apps/web/src/features/ClosingReportsWorkspace.tsx');
  assert.match(reportsUi, /التدفقات النقدية/);
  assert.match(reportsUi, /reports\/cash-flow/);
  assert.match(reportsUi, /CASH_SECTIONS/);
  assert.match(reportsUi, /opening_cash/);
  assert.match(reportsUi, /closing_cash/);

  const orgUi = await read('../apps/web/src/features/OrgStructureWorkspace.tsx');
  assert.match(orgUi, /reports\/cost-centers/);
  assert.match(orgUi, /مساهمة مراكز التكلفة/);
});
