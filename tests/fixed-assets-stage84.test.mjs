import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { assetAcquisitionJournal, assetDisposalJournal, depreciationJournal } from '../apps/api/src/services/financialPosting.mjs';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('migration 042 adds fixed assets and depreciation after 041', async () => {
  const sql = await read('../apps/api/migrations/042_fixed_assets.sql');
  for (const table of ['fixed_asset_categories', 'fixed_assets', 'depreciation_runs', 'depreciation_lines', 'asset_disposals']) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}`), `${table} table`);
  }
  assert.match(sql, /UNIQUE\(fiscal_year,period_month\)/, 'one depreciation run per month');
  assert.match(sql, /UNIQUE\(run_id,asset_id\)/, 'one line per asset per run');
  const migrate = await read('../apps/api/src/db/migrate.ts');
  assert.ok(migrate.indexOf('041_banking_and_cheques') < migrate.indexOf('042_fixed_assets'), '042 registered after 041');
});

test('asset journals capitalize, depreciate and dispose with gain or loss', () => {
  const acquisition = assetAcquisitionJournal({ assetId: 'a1', code: 'FA-1', cost: 1200, date: '2026-01-01' });
  assert.deepEqual(acquisition.lines.map(line => [line.accountCode, line.debit, line.credit]), [['1300', 1200, 0], ['1010', 0, 1200]]);

  const depreciation = depreciationJournal({ runId: 'r1', year: 2026, month: 1, total: 100, date: '2026-01-31' });
  assert.deepEqual(depreciation.lines.map(line => [line.accountCode, line.debit, line.credit]), [['5300', 100, 0], ['1250', 0, 100]]);
  assert.equal(depreciationJournal({ runId: 'r2', year: 2026, month: 2, total: 0 }), null);

  const loss = assetDisposalJournal({ disposalId: 'd1', cost: 1000, accumulated: 400, proceeds: 500, date: '2026-02-01' });
  assert.deepEqual(loss.lines.map(line => [line.accountCode, line.debit, line.credit]), [
    ['1250', 400, 0], ['1010', 500, 0], ['5400', 100, 0], ['1300', 0, 1000],
  ]);

  const gain = assetDisposalJournal({ disposalId: 'd2', cost: 1000, accumulated: 400, proceeds: 700, date: '2026-02-01' });
  assert.deepEqual(gain.lines.map(line => [line.accountCode, line.debit, line.credit]), [
    ['1250', 400, 0], ['1010', 700, 0], ['4300', 0, 100], ['1300', 0, 1000],
  ]);

  const scrapped = assetDisposalJournal({ disposalId: 'd3', cost: 1000, accumulated: 1000, proceeds: 0, date: '2026-02-01' });
  assert.deepEqual(scrapped.lines.map(line => [line.accountCode, line.debit, line.credit]), [
    ['1250', 1000, 0], ['1300', 0, 1000],
  ]);
});

test('fixed asset routes and UI are wired', async () => {
  const routes = await read('../apps/api/src/fixedAssetsRoutes.mjs');
  for (const path of [
    '/api/db/finance/asset-categories',
    '/api/db/finance/fixed-assets',
    '/api/db/finance/fixed-assets/:id',
    '/api/db/finance/fixed-assets/:id/dispose',
    '/api/db/finance/depreciation/preview',
    '/api/db/finance/depreciation/runs',
    '/api/db/finance/depreciation/runs/:id/post',
  ]) assert.ok(routes.includes(path), `${path} route`);

  const index = await read('../apps/api/src/index.ts');
  assert.match(index, /registerFixedAssetRoutes/);

  const ui = await read('../apps/web/src/features/FixedAssetsWorkspace.tsx');
  assert.match(ui, /FixedAssetsWorkspace/);
  const finance = await read('../apps/web/src/features/FinanceCenter.tsx');
  assert.match(finance, /FixedAssetsWorkspace/);
  assert.match(finance, /الأصول الثابتة/);
});
