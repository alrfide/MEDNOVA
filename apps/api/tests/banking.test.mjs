import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

// Live end-to-end test for banking (Phase F2): bank accounts, statement import,
// line matching/unmatching, reconciliation snapshots and the cheque lifecycle
// with its journals. Requires the API on API_BASE_URL and a migrated database in
// DATABASE_URL (migration 041 applied).

const BASE = (process.env.API_BASE_URL || 'http://localhost:4100').replace(/\/$/, '');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });

const parseCookie = (cookie, name) => {
  const part = String(cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith(`${name}=`));
  return part ? decodeURIComponent(part.slice(name.length + 1)) : '';
};
const mergeCookies = (setCookies, previous = '') => {
  const jar = new Map();
  for (const part of String(previous).split(';')) {
    const i = part.indexOf('=');
    if (i > 0) jar.set(part.slice(0, i).trim(), part.slice(i + 1).trim());
  }
  for (const line of setCookies || []) {
    const pair = String(line).split(';')[0];
    const i = pair.indexOf('=');
    if (i < 0) continue;
    const key = pair.slice(0, i).trim();
    const value = pair.slice(i + 1).trim();
    if (!value || /Max-Age=0/i.test(line)) jar.delete(key); else jar.set(key, value);
  }
  return [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
};

async function call(path, { method = 'GET', body, session } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json; charset=utf-8';
  if (session) {
    if (session.cookie) headers.Cookie = session.cookie;
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && session.csrf) headers['X-CSRF-Token'] = session.csrf;
  }
  const response = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const cookie = mergeCookies(response.headers.getSetCookie?.() || [], session?.cookie || '');
  const text = await response.text();
  let data = text;
  try { data = text ? JSON.parse(text) : {}; } catch { /* ignore */ }
  return { status: response.status, data, cookie, csrf: parseCookie(cookie, 'mednova_csrf') };
}

const expect = (result, status, label) => {
  assert.equal(result.status, status, `${label}: ${result.status} ${JSON.stringify(result.data)}`);
  return result.data;
};

test('banking: statement import, matching, reconciliation and cheque journals', async () => {
  const suffix = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
  const created = { cheques: [], journals: [], reconciliations: [], statementLines: [] };
  const journalLines = async entryId => (await db.query(
    'SELECT account_code,debit,credit FROM journal_lines WHERE entry_id=$1 ORDER BY line_no,id', [entryId]
  )).rows.map(line => `${line.account_code}:${Number(line.debit)}/${Number(line.credit)}`).sort();
  const assertLines = async (entryId, expected, label) => {
    assert.ok(entryId, `${label}: journal missing`);
    assert.deepEqual(await journalLines(entryId), expected.slice().sort(), label);
  };

  await db.connect();
  let session;
  let bank;
  try {
    const login = await call('/auth/login', { method: 'POST', body: { username: 'admin', password: 'Admin@Mednova2026' } });
    expect(login, 200, 'login');
    session = { cookie: login.cookie, csrf: login.csrf };

    // --- bank accounts ------------------------------------------------------
    const banks = expect(await call('/api/db/finance/bank-accounts', { session }), 200, 'bank accounts').items;
    bank = banks.find(item => item.account_code === '1010');
    assert.ok(bank, 'seeded bank account on 1010 required');
    assert.equal(typeof bank.book_balance, 'number');

    const today = new Date().toISOString().slice(0, 10);
    const refA = `STMT-${suffix}-A`;
    const refB = `STMT-${suffix}-B`;

    // --- statement import is idempotent ------------------------------------
    const importBody = {
      batch: `TEST-${suffix}`,
      lines: [
        { valueDate: today, description: 'إيداع اختبار', reference: refA, debit: 250, credit: 0 },
        { valueDate: today, description: 'سحب اختبار', reference: refB, debit: 0, credit: 40 },
      ],
    };
    const imported = expect(await call(`/api/db/finance/bank-accounts/${bank.id}/statement-lines`, {
      method: 'POST', session, body: importBody,
    }), 201, 'import statement').item;
    assert.equal(imported.inserted, 2);
    const replay = expect(await call(`/api/db/finance/bank-accounts/${bank.id}/statement-lines`, {
      method: 'POST', session, body: importBody,
    }), 201, 're-import statement').item;
    assert.equal(replay.inserted, 0, 'statement import must be idempotent');

    let ledger = expect(await call(`/api/db/finance/bank-accounts/${bank.id}/ledger?from=${today}&to=${today}`, { session }), 200, 'ledger');
    const mine = ledger.statement_lines.filter(line => String(line.reference || '').startsWith(`STMT-${suffix}-`));
    assert.equal(mine.length, 2, 'statement lines must be listed');
    created.statementLines.push(...mine.map(line => line.id));
    assert.equal(ledger.summary.unmatched_count >= 2, true);
    assert.equal(ledger.summary.statement_movement, 210);
    assert.equal(ledger.summary.difference, Math.round((ledger.summary.statement_movement - ledger.summary.book_movement) * 100) / 100);

    // --- match a posted journal to a statement line ------------------------
    const manual = expect(await call('/api/db/finance/journal-entries', {
      method: 'POST', session,
      body: { date: today, description: `TEST-BANK-${suffix}`, voucherType: 'manual', status: 'posted', lines: [
        { accountCode: '1010', debit: 250, memo: 'إيداع' },
        { accountCode: '1100', credit: 250, memo: 'إيداع' },
      ] },
    }), 201, 'manual bank journal').item;
    created.journals.push(manual.id);

    const debitLine = mine.find(line => Number(line.debit) === 250);
    assert.ok(debitLine, 'debit statement line required');
    expect(await call(`/api/db/finance/bank-statement-lines/${debitLine.id}/match`, {
      method: 'POST', session, body: { journalEntryId: manual.id },
    }), 200, 'match statement line');
    ledger = expect(await call(`/api/db/finance/bank-accounts/${bank.id}/ledger?from=${today}&to=${today}`, { session }), 200, 'ledger after match');
    const matched = ledger.statement_lines.find(line => line.id === debitLine.id);
    assert.equal(matched.status, 'matched');
    assert.equal(matched.journal_entry_id, manual.id);

    // A second match on the same line is refused.
    expect(await call(`/api/db/finance/bank-statement-lines/${debitLine.id}/match`, {
      method: 'POST', session, body: { journalEntryId: manual.id },
    }), 409, 'double match refused');

    // Unmatch returns it to the pool.
    expect(await call(`/api/db/finance/bank-statement-lines/${debitLine.id}/unmatch`, { method: 'POST', session, body: {} }), 200, 'unmatch');
    ledger = expect(await call(`/api/db/finance/bank-accounts/${bank.id}/ledger?from=${today}&to=${today}`, { session }), 200, 'ledger after unmatch');
    assert.equal(ledger.statement_lines.find(line => line.id === debitLine.id).status, 'unmatched');

    // --- reconciliation snapshot -------------------------------------------
    const reconciliation = expect(await call('/api/db/finance/bank-reconciliations', {
      method: 'POST', session,
      body: { bankAccountId: bank.id, periodStart: today, periodEnd: today, statementOpening: 0, statementClosing: 1000, notes: `TEST-${suffix}` },
    }), 201, 'create reconciliation').item;
    created.reconciliations.push(reconciliation.id);
    assert.equal(reconciliation.book_balance, ledger.summary.book_balance);
    assert.equal(reconciliation.difference, Math.round((1000 - reconciliation.book_balance) * 100) / 100);

    const completed = expect(await call(`/api/db/finance/bank-reconciliations/${reconciliation.id}/complete`, {
      method: 'POST', session, body: {},
    }), 200, 'complete reconciliation').item;
    assert.equal(completed.status, 'completed');
    expect(await call(`/api/db/finance/bank-reconciliations/${reconciliation.id}/complete`, {
      method: 'POST', session, body: {},
    }), 409, 'double completion refused');

    // --- cheque lifecycle ---------------------------------------------------
    const received = expect(await call('/api/db/finance/cheques', {
      method: 'POST', session,
      body: { direction: 'received', chequeNo: `RCV-${suffix}`, amount: 150, dueDate: today, bankAccountId: bank.id },
    }), 201, 'create received cheque').item;
    created.cheques.push(received.id);
    created.journals.push(received.journal_entry_id);
    assert.equal(received.status, 'in_hand');
    await assertLines(received.journal_entry_id, ['1050:150/0', '1100:0/150'], 'received cheque journal');

    expect(await call(`/api/db/finance/cheques/${received.id}/transition`, {
      method: 'POST', session, body: { status: 'paid' },
    }), 409, 'invalid received transition refused');

    const cleared = expect(await call(`/api/db/finance/cheques/${received.id}/transition`, {
      method: 'POST', session, body: { status: 'cleared' },
    }), 200, 'clear received cheque').item;
    created.journals.push(cleared.journal_entry_id);
    assert.equal(cleared.status, 'cleared');
    await assertLines(cleared.journal_entry_id, ['1010:150/0', '1050:0/150'], 'cleared cheque journal');

    const issued = expect(await call('/api/db/finance/cheques', {
      method: 'POST', session,
      body: { direction: 'issued', chequeNo: `ISS-${suffix}`, amount: 80, dueDate: today, bankAccountId: bank.id },
    }), 201, 'create issued cheque').item;
    created.cheques.push(issued.id);
    created.journals.push(issued.journal_entry_id);
    assert.equal(issued.status, 'issued');
    await assertLines(issued.journal_entry_id, ['2000:80/0', '2050:0/80'], 'issued cheque journal');

    const paid = expect(await call(`/api/db/finance/cheques/${issued.id}/transition`, {
      method: 'POST', session, body: { status: 'paid' },
    }), 200, 'pay issued cheque').item;
    created.journals.push(paid.journal_entry_id);
    assert.equal(paid.status, 'paid');
    await assertLines(paid.journal_entry_id, ['1010:0/80', '2050:80/0'], 'paid cheque journal');

    const list = expect(await call(`/api/db/finance/cheques?direction=received&status=cleared`, { session }), 200, 'cheque list').items;
    assert.ok(list.some(item => item.id === received.id), 'cleared cheque must be filterable');
  } finally {
    try {
      if (session) {
        const chequeIds = created.cheques.filter(Boolean);
        const journalIds = [...new Set(created.journals.filter(Boolean))];
        const reconciliationIds = created.reconciliations.filter(Boolean);
        const statementIds = created.statementLines.filter(Boolean);
        if (chequeIds.length) await db.query('DELETE FROM cheques WHERE id=ANY($1::uuid[])', [chequeIds]);
        if (statementIds.length) await db.query('DELETE FROM bank_statement_lines WHERE id=ANY($1::uuid[])', [statementIds]);
        if (reconciliationIds.length) await db.query('DELETE FROM bank_reconciliations WHERE id=ANY($1::uuid[])', [reconciliationIds]);
        if (journalIds.length) {
          await db.query('UPDATE journal_entries SET reversed_by=NULL,reversal_of=NULL WHERE id=ANY($1::uuid[])', [journalIds]);
          await db.query('DELETE FROM journal_lines WHERE entry_id=ANY($1::uuid[])', [journalIds]);
          await db.query('DELETE FROM journal_entries WHERE id=ANY($1::uuid[])', [journalIds]);
        }
        const entities = [...chequeIds, ...reconciliationIds, ...journalIds];
        if (entities.length) await db.query('DELETE FROM audit_events WHERE entity_id=ANY($1::uuid[])', [entities]);
        if (bank) {
          await db.query("DELETE FROM audit_events WHERE action='bank_statement_imported' AND metadata->>'batch'=$1", [`TEST-${suffix}`]);
        }
        // Safety net: any TEST- journal left behind by this run is removed by
        // its unique description, together with its lines.
        const stray = (await db.query('SELECT id FROM journal_entries WHERE description LIKE $1', [`TEST-%${suffix}`])).rows.map(row => row.id);
        if (stray.length) {
          await db.query('UPDATE journal_entries SET reversed_by=NULL,reversal_of=NULL WHERE id=ANY($1::uuid[])', [stray]);
          await db.query('DELETE FROM journal_lines WHERE entry_id=ANY($1::uuid[])', [stray]);
          await db.query('DELETE FROM journal_entries WHERE id=ANY($1::uuid[])', [stray]);
        }
      }
    } catch (cleanupError) {
      console.error('CLEANUP_FAILED', cleanupError.message);
    }
    await db.end();
  }
});
