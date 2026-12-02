import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('branches, profit centers, approvals and dividends are wired end to end', async () => {
  const migration = await read('../apps/api/migrations/050_branches_profit_centers_approvals_dividends.sql');
  assert.match(migration, /CREATE TABLE IF NOT EXISTS branches/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS profit_centers/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS approval_requests/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS partners/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS dividend_declarations/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS dividend_lines/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS branch_id/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS profit_center_id/);
  assert.match(migration, /'2260'/);
  assert.match(migration, /'3200'/);
  assert.match(migration, /BR-MAIN/);
  assert.match(migration, /PC-GEN/);

  const migrate = await read('../apps/api/src/db/migrate.ts');
  assert.match(migrate, /050_branches_profit_centers_approvals_dividends/);

  const posting = await read('../apps/api/src/services/financialPosting.mjs');
  assert.match(posting, /branchId/);
  assert.match(posting, /profitCenterId/);

  const adapter = await read('../apps/api/src/db/financialAdapter.ts');
  assert.match(adapter, /BRANCH_UNKNOWN/);
  assert.match(adapter, /PROFIT_CENTER_UNKNOWN/);
  assert.match(adapter, /branch_id/);
  assert.match(adapter, /profit_center_id/);

  const core = await read('../apps/api/src/financialCoreRoutes.mjs');
  assert.match(core, /branchId: uuid\.nullable\(\)\.optional\(\)/);
  assert.match(core, /profitCenterId: uuid\.nullable\(\)\.optional\(\)/);
  assert.match(core, /LEFT JOIN branches/);
  assert.match(core, /LEFT JOIN profit_centers/);

  const org = await read('../apps/api/src/orgStructureRoutes.mjs');
  assert.match(org, /finance\/branches/);
  assert.match(org, /finance\/profit-centers/);
  assert.match(org, /reports\/branches/);
  assert.match(org, /reports\/profit-centers/);
  assert.match(org, /branch_created/);

  const approvals = await read('../apps/api/src/approvalDividendRoutes.mjs');
  assert.match(approvals, /finance\/approvals/);
  assert.match(approvals, /approvals\/:id\/approve/);
  assert.match(approvals, /approvals\/:id\/reject/);
  assert.match(approvals, /finance\/partners/);
  assert.match(approvals, /finance\/dividends/);
  assert.match(approvals, /dividend_declaration/);
  assert.match(approvals, /dividend_payment/);
  assert.match(approvals, /APPROVAL_ALREADY_PENDING/);
  assert.match(approvals, /DIVIDEND_NOT_POSTED/);

  const index = await read('../apps/api/src/index.ts');
  assert.match(index, /registerOrgStructureRoutes/);
  assert.match(index, /registerApprovalDividendRoutes/);

  const orgUi = await read('../apps/web/src/features/OrgStructureWorkspace.tsx');
  assert.match(orgUi, /الفروع ومراكز الربح/);
  assert.match(orgUi, /reports\/branches/);
  assert.match(orgUi, /reports\/profit-centers/);

  const approvalsUi = await read('../apps/web/src/features/ApprovalsDividendsWorkspace.tsx');
  assert.match(approvalsUi, /الموافقات والأرباح الموزعة/);
  assert.match(approvalsUi, /finance\/approvals/);
  assert.match(approvalsUi, /finance\/dividends/);
  assert.match(approvalsUi, /توزيع أرباح جديد/);

  const finance = await read('../apps/web/src/features/FinanceCenter.tsx');
  assert.match(finance, /OrgStructureWorkspace/);
  assert.match(finance, /ApprovalsDividendsWorkspace/);
  assert.match(finance, /الفروع ومراكز الربح/);
  assert.match(finance, /الموافقات والأرباح/);
  assert.match(finance, /profitCenterId/);
});
