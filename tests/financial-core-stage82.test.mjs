import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  purchaseReceiptJournal,
  supplierInvoiceJournal,
  purchaseReturnJournal,
  salesReturnJournal,
  salesReturnCostJournal,
  paymentJournalForInvoice,
} from '../apps/api/src/services/financialPosting.mjs';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('migration 040 adds the accounting core without touching applied migrations', async () => {
  const sql = await read('../apps/api/migrations/040_financial_core.sql');
  for (const table of ['fiscal_years', 'accounting_periods', 'cost_centers', 'opening_balances', 'document_sequences', 'tax_codes', 'bank_accounts', 'cheques', 'pending_journal_queue']) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}`), `${table} table`);
  }
  for (const column of ['voucher_type', 'period_id', 'reversal_of', 'reversed_by', 'reversal_reason', 'currency', 'exchange_rate']) {
    assert.match(sql, new RegExp(`ADD COLUMN IF NOT EXISTS ${column}`), `journal_entries.${column}`);
  }
  for (const code of ['2100', '4100', '1205', '2200']) {
    assert.match(sql, new RegExp(`'${code}'`), `account ${code} seed`);
  }
  const migrate = await read('../apps/api/src/db/migrate.ts');
  assert.ok(migrate.indexOf('039_user_permissions') < migrate.indexOf('040_financial_core'), '040 registered after 039');
});

test('journal adapter locks periods and supports reversals', async () => {
  const adapter = await read('../apps/api/src/db/financialAdapter.ts');
  assert.match(adapter, /export const resolvePeriod/);
  assert.match(adapter, /ACCOUNTING_PERIOD_CLOSED/);
  assert.match(adapter, /JOURNAL_ACCOUNT_NOT_POSTABLE/);
  assert.match(adapter, /COST_CENTER_UNKNOWN/);
  assert.match(adapter, /export const reverseJournal/);
  assert.match(adapter, /source_type='reversal'|'reversal'/);
});

test('purchase receipt and supplier invoice never double count inventory', () => {
  const receipt = purchaseReceiptJournal({ purchaseOrderId: 'po1', lines: [{ quantity: 2, unitCost: 10 }] });
  assert.deepEqual(receipt.lines.map(line => [line.accountCode, line.debit, line.credit]), [['1200', 20, 0], ['2100', 0, 20]]);
  const invoice = supplierInvoiceJournal({ invoiceId: 'inv1', amount: 20 });
  assert.deepEqual(invoice.lines.map(line => [line.accountCode, line.debit, line.credit]), [['2100', 20, 0], ['2000', 0, 20]]);
});

test('returns post revenue and cost reversals', () => {
  const revenue = salesReturnJournal({ returnId: 'r1', amount: 30 });
  assert.deepEqual(revenue.lines.map(line => [line.accountCode, line.debit, line.credit]), [['4100', 30, 0], ['1100', 0, 30]]);
  const cost = salesReturnCostJournal({ returnId: 'r1', cost: 12 });
  assert.deepEqual(cost.lines.map(line => [line.accountCode, line.debit, line.credit]), [['1200', 12, 0], ['5000', 0, 12]]);
  const purchase = purchaseReturnJournal({ returnId: 'r2', amount: 8 });
  assert.deepEqual(purchase.lines.map(line => [line.accountCode, line.debit, line.credit]), [['2000', 8, 0], ['1200', 0, 8]]);
});

test('payment journals follow the invoice type', () => {
  const supplier = paymentJournalForInvoice({ invoiceType: 'purchase', paymentId: 'p1', amount: 5, method: 'bank' });
  assert.deepEqual(supplier.lines.map(line => [line.accountCode, line.debit, line.credit]), [['2000', 5, 0], ['1010', 0, 5]]);
  const customer = paymentJournalForInvoice({ invoiceType: 'sales', paymentId: 'p2', amount: 5, method: 'cash' });
  assert.deepEqual(customer.lines.map(line => [line.accountCode, line.debit, line.credit]), [['1000', 5, 0], ['1100', 0, 5]]);
});

test('operational workflows post journals inside the stock transaction', async () => {
  const workflows = await read('../apps/api/src/services/transactionalWorkflows.mjs');
  assert.match(workflows, /receivePurchase[\s\S]*postJournal/);
  assert.match(workflows, /fulfillSalesOrder[\s\S]*postJournal/);
  assert.match(workflows, /processReturn[\s\S]*postJournal/);
  const index = await read('../apps/api/src/index.ts');
  assert.match(index, /paymentJournalForInvoice/);
  assert.match(index, /postJournal:async\(tx/);
  assert.doesNotMatch(index, /postJournalTransaction/, 'best-effort posting must be gone');
  assert.match(index, /registerFinancialCoreRoutes/);
});

test('finance routes and UI are wired', async () => {
  const routes = await read('../apps/api/src/financialCoreRoutes.mjs');
  for (const path of ['/api/db/finance/overview', '/api/db/finance/accounts', '/api/db/finance/fiscal-years', '/api/db/finance/journal-entries', '/api/db/finance/opening-balances', '/api/db/finance/account-statement/:code']) {
    assert.ok(routes.includes(path), `${path} route`);
  }
  const main = await read('../apps/web/src/main.tsx');
  assert.match(main, /FinanceCenter/);
  const ui = await read('../apps/web/src/features/FinanceCenter.tsx');
  assert.match(ui, /دليل الحسابات/);
  assert.match(ui, /القيود اليومية/);
});
