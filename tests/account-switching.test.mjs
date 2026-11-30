import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFileSync(path.join(root, relative), 'utf8');

test('Post-Phase 6 admin account switching is server-authorized, audited and reversible', () => {
  const api = read('apps/api/src/index.ts');
  const ui = read('apps/web/src/main.tsx');

  // Server routes and authorization
  assert.ok(api.includes("app.get('/api/admin/account-switch/accounts'"), 'account list endpoint must exist');
  assert.ok(api.includes("app.post('/api/admin/account-switch'"), 'account switch endpoint must exist');
  assert.ok(api.includes("app.post('/api/admin/account-switch/return'"), 'account return endpoint must exist');
  assert.ok(api.includes("auth,allow('admin')"), 'account switch routes must be admin-authorized');

  // The switch is an explicit, short-lived impersonation session, not a forged role.
  assert.ok(api.includes("act:req.user.sub"), 'switched JWT must retain the acting admin id');
  assert.ok(api.includes("imp:true"), 'switched JWT must be marked as impersonation');
  assert.ok(api.includes("expiresIn:'1h'"), 'switched session must be short-lived');
  assert.ok(api.includes('mednova_switch_origin'), 'admin origin session must be preserved in a dedicated cookie');
  assert.ok(api.includes('HttpOnly'), 'session cookies must stay HttpOnly');
  assert.ok(api.includes("ACCOUNT_SWITCH_NESTED"), 'nested switching must be blocked');
  assert.ok(api.includes("SELF_SWITCH_BLOCKED"), 'self switching must be blocked');
  assert.ok(api.includes("'account_switch_started'"), 'switch start must be audited');
  assert.ok(api.includes("'account_switch_returned'"), 'switch return must be audited');
  assert.ok(api.includes('canSwitchAccounts'), 'session payload must expose switch availability');

  // CSRF protection must not be bypassed for account switching.
  assert.ok(!api.includes("req.path==='/api/admin/account-switch'"), 'switch endpoint must not bypass CSRF');
  assert.ok(!api.includes("req.path==='/api/admin/account-switch/return'"), 'return endpoint must not bypass CSRF');

  // Frontend controls and explicit return path.
  assert.ok(ui.includes('AccountSwitchDialog'), 'account switcher dialog must exist');
  assert.ok(ui.includes('openAccountSwitch'), 'admin must be able to open the switcher');
  assert.ok(ui.includes('switchAccount'), 'admin must be able to choose an account');
  assert.ok(ui.includes('returnToAdmin'), 'impersonation must expose an explicit return action');
  assert.ok(ui.includes("apiRequest('/api/admin/account-switch/accounts'"), 'switcher must load accounts from the server');
  assert.ok(ui.includes("apiRequest('/api/admin/account-switch'"), 'switcher must call the switch endpoint');
  assert.ok(ui.includes("apiRequest('/api/admin/account-switch/return'"), 'switcher must call the return endpoint');
  assert.ok(ui.includes('تبديل الحساب'), 'Arabic switch label must be present');
  assert.ok(ui.includes('العودة إلى حساب المدير'), 'Arabic return label must be present');
  assert.ok(ui.includes('وضع تبديل الحساب'), 'Arabic impersonation banner must be present');
  assert.ok(!ui.includes('password_hash'), 'UI must never reference password hashes');
});
