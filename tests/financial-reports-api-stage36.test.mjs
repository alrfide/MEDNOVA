import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const api=await readFile(new URL('../apps/api/src/index.ts',import.meta.url),'utf8');
const repo=await readFile(new URL('../apps/api/src/db/financialReports.ts',import.meta.url),'utf8');
test('stage36 exposes all requested financial report endpoints',()=>{
 for(const route of ['/trial-balance','/profit-loss','/balance-sheet','/cash-flow','/general-ledger','/organization-ledger/:organizationId','/aging','/inventory-valuation','/inventory-reconciliation']) assert.ok(api.includes(`/api/db/reports${route}`),`missing ${route}`);
});
test('stage36 reports are role protected and date filters validated',()=>{
 assert.match(api,/reports\/trial-balance',auth,allow\('admin','accountant'\)/);
 assert.match(api,/reports\/inventory-valuation',auth,allow\('admin','accountant','warehouse'\)/);
 assert.match(api,/reportQuerySchema=z\.object\(\{from:z\.string\(\)\.date\(\)\.optional\(\),to:z\.string\(\)\.date\(\)\.optional\(\)\}\)/);
});
test('stage36 SQL uses parameterized filters and posted journal entries',()=>{
 assert.match(repo,/je\.status IN \('posted','reversed'\)/); assert.match(repo,/\$1::text IS NULL OR jl\.account_code=\$1/); assert.match(repo,/\$1::uuid IS NULL OR sb\.warehouse_id=\$1/);
});
test('stage36 balance sheet and trial balance use posted balances through the selected date',()=>{
 assert.match(api,/reports\/trial-balance'.*accountBalances\(undefined,range\.to\)/);
 assert.match(api,/reports\/balance-sheet'.*accountBalances\(undefined,range\.to\)/);
});
test('stage36 aging report requires and receives a receivable/payable type',()=>{
 assert.match(api,/reports\/aging'.*req\.query\.type==='purchase'.*req\.query\.type==='sales'/);
 const ui = readFile(new URL('../apps/web/src/features/IntegratedOperations.tsx',import.meta.url),'utf8');
 return ui.then(source=>{
  assert.match(source,/q\.set\('type',\s*agingType\)/);
  assert.match(source,/value="purchase">ذمم الموردين/);
  assert.match(source,/summary\.map/);
 });
});
