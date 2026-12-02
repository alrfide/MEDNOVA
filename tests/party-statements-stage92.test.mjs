import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('party subledger routes, CSV export and equity statement are wired', async () => {
  const routes = await read('../apps/api/src/partyRoutes.mjs');
  assert.match(routes, /\/api\/db\/finance\/parties/);
  assert.match(routes, /statement/);
  assert.match(routes, /format.*csv|format\) === 'csv'/);
  assert.match(routes, /opening/);

  const csv = await read('../apps/api/src/services/csvExport.mjs');
  assert.match(csv, /\\uFEFF/);
  assert.match(csv, /sendCsv/);

  const reports = await read('../apps/api/src/closingReportsRoutes.mjs');
  assert.match(reports, /equity-statement/);
  assert.match(reports, /sendCsv/);
  assert.match(reports, /trial-balance-/);

  const index = await read('../apps/api/src/index.ts');
  assert.match(index, /registerPartyRoutes/);

  const ui = await read('../apps/web/src/features/PartyStatementsWorkspace.tsx');
  assert.match(ui, /PartyStatementsWorkspace/);
  assert.match(ui, /كشف حساب/);
  assert.match(ui, /قائمة حقوق الملكية/);
  assert.match(ui, /apiDownload/);
  assert.match(ui, /window\.print/);

  const finance = await read('../apps/web/src/features/FinanceCenter.tsx');
  assert.match(finance, /كشوفات الأطراف والتصدير/);

  const styles = await read('../apps/web/src/styles.css');
  assert.match(styles, /@media print/);
});
