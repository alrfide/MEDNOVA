import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chequeJournal } from '../apps/api/src/services/financialPosting.mjs';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('migration 041 adds banking and cheque support after 040', async () => {
  const sql = await read('../apps/api/migrations/041_banking_and_cheques.sql');
  for (const table of ['bank_statement_lines', 'bank_reconciliations']) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}`), `${table} table`);
  }
  for (const code of ['1050', '2050']) {
    assert.match(sql, new RegExp(`'${code}'`), `account ${code} seed`);
  }
  assert.match(sql, /UNIQUE INDEX IF NOT EXISTS uq_bank_statement_line/, 'idempotent statement import');
  const migrate = await read('../apps/api/src/db/migrate.ts');
  assert.ok(migrate.indexOf('040_financial_core') < migrate.indexOf('041_banking_and_cheques'), '041 registered after 040');
});

test('cheque journals move through clearing and settlement accounts', () => {
  const received = chequeJournal({ chequeId: 'c1', direction: 'received', stage: 'created', amount: 100 });
  assert.deepEqual(received.lines.map(line => [line.accountCode, line.debit, line.credit]), [['1050', 100, 0], ['1100', 0, 100]]);
  const cleared = chequeJournal({ chequeId: 'c1', direction: 'received', stage: 'cleared', amount: 100 });
  assert.deepEqual(cleared.lines.map(line => [line.accountCode, line.debit, line.credit]), [['1010', 100, 0], ['1050', 0, 100]]);
  const bounced = chequeJournal({ chequeId: 'c1', direction: 'received', stage: 'bounced', amount: 100 });
  assert.deepEqual(bounced.lines.map(line => [line.accountCode, line.debit, line.credit]), [['1100', 100, 0], ['1050', 0, 100]]);

  const issued = chequeJournal({ chequeId: 'c2', direction: 'issued', stage: 'created', amount: 40 });
  assert.deepEqual(issued.lines.map(line => [line.accountCode, line.debit, line.credit]), [['2000', 40, 0], ['2050', 0, 40]]);
  const paid = chequeJournal({ chequeId: 'c2', direction: 'issued', stage: 'paid', amount: 40 });
  assert.deepEqual(paid.lines.map(line => [line.accountCode, line.debit, line.credit]), [['2050', 40, 0], ['1010', 0, 40]]);
  assert.throws(() => chequeJournal({ chequeId: 'c3', direction: 'received', stage: 'paid', amount: 1 }), /CHEQUE_STAGE_INVALID/);
});

test('banking routes and finance UI are wired', async () => {
  const routes = await read('../apps/api/src/bankingRoutes.mjs');
  for (const path of [
    '/api/db/finance/bank-accounts',
    '/api/db/finance/bank-accounts/:id/ledger',
    '/api/db/finance/bank-accounts/:id/statement-lines',
    '/api/db/finance/bank-statement-lines/:id/match',
    '/api/db/finance/bank-statement-lines/:id/unmatch',
    '/api/db/finance/bank-reconciliations',
    '/api/db/finance/cheques',
    '/api/db/finance/cheques/:id/transition',
  ]) assert.ok(routes.includes(path), `${path} route`);
  assert.match(routes, /ACCOUNTING_PERIOD_CLOSED|postJournal/, 'posting is delegated to the ledger');

  const index = await read('../apps/api/src/index.ts');
  assert.match(index, /registerBankingRoutes/);

  const ui = await read('../apps/web/src/features/BankingWorkspace.tsx');
  assert.match(ui, /BankingWorkspace/);
  assert.match(ui, /ChequesWorkspace/);
  const finance = await read('../apps/web/src/features/FinanceCenter.tsx');
  assert.match(finance, /BankingWorkspace/);
  assert.match(finance, /ChequesWorkspace/);
  assert.match(finance, /البنوك والمطابقة/);
  assert.match(finance, /الشيكات/);
});
