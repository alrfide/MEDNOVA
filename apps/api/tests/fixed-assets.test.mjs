import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

// Live end-to-end test for fixed assets (Phase F3): capitalization, straight-line
// depreciation runs and disposal with gain/loss journals. Requires the API on
// API_BASE_URL and a migrated database in DATABASE_URL (migration 042 applied).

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

test('fixed assets: capitalization, depreciation run and disposal journals', async () => {
  const suffix = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
  const created = { asset: null, run: null, disposal: null };
  const journalLines = async entryId => (await db.query(
    'SELECT account_code,debit,credit FROM journal_lines WHERE entry_id=$1 ORDER BY line_no,id', [entryId]
  )).rows.map(line => `${line.account_code}:${Number(line.debit)}/${Number(line.credit)}`).sort();
  const assertLines = async (entryId, expected, label) => {
    assert.ok(entryId, `${label}: journal missing`);
    assert.deepEqual(await journalLines(entryId), expected.slice().sort(), label);
  };

  await db.connect();
  let session;
  try {
    const login = await call('/auth/login', { method: 'POST', body: { username: 'admin', password: 'Admin@Mednova2026' } });
    expect(login, 200, 'login');
    session = { cookie: login.cookie, csrf: login.csrf };

    const categories = expect(await call('/api/db/finance/asset-categories', { session }), 200, 'categories').items;
    const category = categories.find(item => item.code === 'IT') || categories[0];
    assert.ok(category, 'an asset category is required');

    const today = new Date().toISOString().slice(0, 10);
    const year = Number(today.slice(0, 4));
    const month = Number(today.slice(5, 7));

    // --- capitalization -----------------------------------------------------
    const asset = expect(await call('/api/db/finance/fixed-assets', {
      method: 'POST', session,
      body: {
        code: `TEST-FA-${suffix}`, name: `أصل اختبار ${suffix}`, categoryId: category.id,
        acquisitionDate: today, cost: 3600, salvageValue: 0, usefulLifeMonths: 36, paymentAccountCode: '1010',
      },
    }), 201, 'create asset').item;
    created.asset = asset.id;
    assert.equal(asset.net_book_value, 3600);
    assert.equal(asset.monthly_depreciation, 100);

    const acquisition = (await db.query("SELECT * FROM journal_entries WHERE source_type='fixed_asset' AND source_id=$1", [asset.id])).rows[0];
    await assertLines(acquisition?.id, ['1300:3600/0', '1010:0/3600'], 'asset acquisition');

    // --- depreciation preview + posted run ---------------------------------
    const preview = expect(await call(`/api/db/finance/depreciation/preview?year=${year}&month=${month}`, { session }), 200, 'preview');
    const previewLine = preview.items.find(line => line.asset_id === asset.id);
    assert.ok(previewLine, 'asset must appear in the depreciation preview');
    assert.equal(previewLine.amount, 100);

    const run = expect(await call('/api/db/finance/depreciation/runs', {
      method: 'POST', session, body: { year, month, status: 'posted' },
    }), 201, 'post depreciation run').item;
    created.run = run.id;
    assert.equal(run.status, 'posted');
    assert.equal(run.total >= 100, true);
    await assertLines(run.journal_entry_id, [`5300:${run.total}/0`, `1250:0/${run.total}`], 'depreciation journal');

    const detail = expect(await call(`/api/db/finance/fixed-assets/${asset.id}`, { session }), 200, 'asset after run');
    const afterRun = detail.item;
    assert.equal(afterRun.accumulated_depreciation, 100);
    assert.equal(afterRun.net_book_value, 3500);
    assert.equal(detail.history.some(line => line.fiscal_year === year && line.period_month === month && line.amount === 100), true);

    expect(await call('/api/db/finance/depreciation/runs', {
      method: 'POST', session, body: { year, month, status: 'draft' },
    }), 409, 'duplicate run refused');

    // --- disposal with loss -------------------------------------------------
    const disposal = expect(await call(`/api/db/finance/fixed-assets/${asset.id}/dispose`, {
      method: 'POST', session,
      body: { disposalDate: today, proceeds: 3400, paymentAccountCode: '1010', notes: `TEST-${suffix}` },
    }), 201, 'dispose asset').item;
    created.disposal = disposal.id;
    assert.equal(disposal.net_book_value, 3500);
    assert.equal(disposal.gain_loss, -100);
    await assertLines(disposal.journal_entry_id, ['1250:100/0', '1010:3400/0', '5400:100/0', '1300:0/3600'], 'disposal journal');

    const disposed = expect(await call(`/api/db/finance/fixed-assets/${asset.id}`, { session }), 200, 'asset after disposal').item;
    assert.equal(disposed.status, 'disposed');
    expect(await call(`/api/db/finance/fixed-assets/${asset.id}/dispose`, {
      method: 'POST', session, body: { disposalDate: today, proceeds: 1 },
    }), 409, 'double disposal refused');

    const listed = expect(await call('/api/db/finance/fixed-assets?status=disposed', { session }), 200, 'disposed list').items;
    assert.ok(listed.some(item => item.id === asset.id), 'disposed asset must be filterable');
  } finally {
    try {
      if (session) {
        const assetId = created.asset;
        const runId = created.run;
        const disposalId = created.disposal;
        const journalIds = (await db.query(
          `SELECT id FROM journal_entries WHERE (source_type='fixed_asset' AND source_id=$1)
             OR (source_type='asset_disposal' AND source_id=$2)
             OR (source_type='depreciation' AND source_id=$3)`,
          [assetId, disposalId, runId]
        )).rows.map(row => row.id);
        if (disposalId) await db.query('DELETE FROM asset_disposals WHERE id=$1', [disposalId]);
        if (runId) {
          await db.query('DELETE FROM depreciation_lines WHERE run_id=$1', [runId]);
          await db.query('DELETE FROM depreciation_runs WHERE id=$1', [runId]);
        }
        if (journalIds.length) {
          await db.query('UPDATE journal_entries SET reversed_by=NULL,reversal_of=NULL WHERE id=ANY($1::uuid[])', [journalIds]);
          await db.query('DELETE FROM journal_lines WHERE entry_id=ANY($1::uuid[])', [journalIds]);
          await db.query('DELETE FROM journal_entries WHERE id=ANY($1::uuid[])', [journalIds]);
        }
        if (assetId) {
          await db.query('DELETE FROM fixed_assets WHERE id=$1', [assetId]);
          await db.query('DELETE FROM audit_events WHERE entity_id=$1', [assetId]);
        }
        if (disposalId) await db.query('DELETE FROM audit_events WHERE entity_id=$1', [disposalId]);
        if (runId) await db.query('DELETE FROM audit_events WHERE entity_id=$1', [runId]);
      }
    } catch (cleanupError) {
      console.error('CLEANUP_FAILED', cleanupError.message);
    }
    await db.end();
  }
});
