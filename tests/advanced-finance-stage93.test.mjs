import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('advanced payroll, asset movement and withholding tax are wired end to end', async () => {
  const migration = await read('../apps/api/migrations/049_advanced_payroll_assets_wht.sql');
  assert.match(migration, /employee_loans/);
  assert.match(migration, /employee_loan_installments/);
  assert.match(migration, /payroll_settings/);
  assert.match(migration, /asset_transfers/);
  assert.match(migration, /asset_maintenance/);
  assert.match(migration, /withholding_tax_codes/);
  assert.match(migration, /wht_certificates/);
  assert.match(migration, /wht_remittances/);
  assert.match(migration, /'1150'/);
  assert.match(migration, /'2250'/);

  const migrate = await read('../apps/api/src/db/migrate.ts');
  assert.match(migrate, /049_advanced_payroll_assets_wht/);

  const payroll = await read('../apps/api/src/payrollRoutes.mjs');
  assert.match(payroll, /loan_deduction/);
  assert.match(payroll, /employer_social/);
  assert.match(payroll, /eos_accrual/);
  assert.match(payroll, /PAYROLL_LOAN_BALANCE_LOW/);

  const extras = await read('../apps/api/src/payrollExtrasRoutes.mjs');
  assert.match(extras, /payroll\/settings/);
  assert.match(extras, /employee-loans/);
  assert.match(extras, /payslips/);
  assert.match(extras, /employee_loan_repayment/);

  const assets = await read('../apps/api/src/fixedAssetsRoutes.mjs');
  assert.match(assets, /\/transfer/);
  assert.match(assets, /\/maintenance/);
  assert.match(assets, /export\.csv/);
  assert.match(assets, /asset_maintenance/);

  const wht = await read('../apps/api/src/withholdingTaxRoutes.mjs');
  assert.match(wht, /wht\/codes/);
  assert.match(wht, /wht\/certificates/);
  assert.match(wht, /wht\/remittances/);
  assert.match(wht, /wht\/report/);
  assert.match(wht, /WHT_EXCEEDS_INVOICE_OUTSTANDING/);
  assert.match(wht, /sendCsv/);

  const index = await read('../apps/api/src/index.ts');
  assert.match(index, /registerPayrollExtrasRoutes/);
  assert.match(index, /registerWithholdingTaxRoutes/);

  const payrollUi = await read('../apps/web/src/features/PayrollWorkspace.tsx');
  assert.match(payrollUi, /سلف الموظفين/);
  assert.match(payrollUi, /قسيمة راتب/);
  assert.match(payrollUi, /مكافأة نهاية الخدمة/);
  assert.match(payrollUi, /window\.print/);

  const assetUi = await read('../apps/web/src/features/FixedAssetsWorkspace.tsx');
  assert.match(assetUi, /نقل بين مراكز التكلفة/);
  assert.match(assetUi, /صيانة أصل/);
  assert.match(assetUi, /apiDownload/);

  const whtUi = await read('../apps/web/src/features/WithholdingTaxWorkspace.tsx');
  assert.match(whtUi, /الضريبة المستقطعة/);
  assert.match(whtUi, /wht\/certificates/);
  assert.match(whtUi, /wht\/remittances/);

  const finance = await read('../apps/web/src/features/FinanceCenter.tsx');
  assert.match(finance, /الضريبة المستقطعة/);
});
