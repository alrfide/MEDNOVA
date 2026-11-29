import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const api = fs.readFileSync(new URL('../apps/api/src/index.ts', import.meta.url), 'utf8');
const ui = fs.readFileSync(new URL('../apps/web/src/main.tsx', import.meta.url), 'utf8');
const migrate = fs.readFileSync(new URL('../apps/api/src/db/migrate.ts', import.meta.url), 'utf8');
const migration7 = fs.readFileSync(new URL('../apps/api/migrations/007_password_reset.sql', import.meta.url), 'utf8');
const migration3 = fs.readFileSync(new URL('../apps/api/migrations/003_notifications.sql', import.meta.url), 'utf8');
const apiPkg = JSON.parse(fs.readFileSync(new URL('../apps/api/package.json', import.meta.url), 'utf8'));

test('stage56 password reset migration stores only hashes with expiry and single-use marker', () => {
  assert.match(migration7, /CREATE TABLE IF NOT EXISTS password_reset_tokens/);
  assert.match(migration7, /token_hash text NOT NULL UNIQUE/);
  assert.match(migration7, /expires_at timestamptz NOT NULL/);
  assert.match(migration7, /used_at timestamptz/);
  assert.ok(migrate.includes("'007_password_reset'"));
  assert.ok(migrate.indexOf("'006_transaction_unit_snapshots'") < migrate.indexOf("'007_password_reset'"));
});

test('stage56 password reset endpoints are rate-limited, policy-checked and revoke sessions', () => {
  assert.ok(api.includes("app.post('/auth/password-reset/request',authThrottle,"));
  assert.ok(api.includes("app.post('/auth/password-reset/confirm',authThrottle,"));
  assert.match(api, /hashSessionToken\(token\)/);
  assert.match(api, /password_reset_completed/);
  assert.match(api, /UPDATE auth_sessions SET revoked_at=now\(\) WHERE user_id=\$1 AND revoked_at IS NULL/);
  assert.ok(api.includes('PASSWORD_RESET_DELIVERY_URL'));
  assert.ok(api.includes("process.env.PASSWORD_RESET_DEBUG_RETURN_TOKEN==='true'"));
});

test('stage56 auth routes use the throttle middleware, never the raw limiter', () => {
  assert.doesNotMatch(api, /,authLimit,/);
  assert.ok(api.includes("app.post('/auth/login',authThrottle,"));
  assert.ok(api.includes("app.post('/auth/demo-login',authThrottle,"));
});

test('stage56 demo login looks up the user by the parsed role value', () => {
  assert.ok(api.includes('await demoUser(parsed.data.role)'), 'parsed role must be the demo lookup key');
  assert.match(api, /async function demoUser\(role:string\)[\s\S]*?WHERE username=\$1 AND status=\$2/, 'demo users must come from the database');
  assert.doesNotMatch(api, /demoUsers\.find\(u=>u\.role===parsed\.data\)/);
});

test('stage56 notifications migration reconciles the legacy 001 table before indexing', () => {
  assert.match(migration3, /ADD COLUMN IF NOT EXISTS resolved_at/);
  assert.match(migration3, /ADD COLUMN IF NOT EXISTS dedupe_key/);
  assert.ok(migration3.indexOf('ADD COLUMN IF NOT EXISTS resolved_at') < migration3.indexOf('notifications_unresolved_idx'));
});

test('stage56 API build copies the .mjs runtime modules into dist', () => {
  assert.match(apiPkg.scripts.build, /copy-runtime\.mjs/);
  assert.ok(fs.existsSync(new URL('../apps/api/scripts/copy-runtime.mjs', import.meta.url)));
});

test('stage56 web entry screen offers password recovery and token confirmation', () => {
  assert.ok(ui.includes('نسيت كلمة المرور؟'));
  assert.ok(ui.includes("apiRequest('/auth/password-reset/request'"));
  assert.ok(ui.includes("apiRequest('/auth/password-reset/confirm'"));
  assert.ok(ui.includes("get('reset_token')"));
});
