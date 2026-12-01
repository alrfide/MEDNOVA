import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFileSync(path.join(root, relative), 'utf8');

const roleKeys = ['admin', 'accountant', 'warehouse', 'sales', 'buyer'];

function serverDefaults(api) {
  const block = api.match(/const roleDefaultPermissions:Record<string,string\[\]>=\{([\s\S]*?)\n\};/);
  assert.ok(block, 'server must declare roleDefaultPermissions');
  return Object.fromEntries(roleKeys.map((role) => {
    const match = block[1].match(new RegExp(`\\n\\s*${role}:\\[(.*?)\\]`, 's'));
    assert.ok(match, `server defaults must exist for ${role}`);
    return [role, [...match[1].matchAll(/'([^']+)'/g)].map((item) => item[1])];
  }));
}

function webNav(ui) {
  const block = ui.match(/const nav:Record<Role,\{label:string;icon:any\}\[\]>=\{([\s\S]*?)\n\};/);
  assert.ok(block, 'web must declare the role navigation');
  return Object.fromEntries(roleKeys.map((role) => {
    const match = block[1].match(new RegExp(`\\n\\s*${role}:\\[(.*?)\\]`, 's'));
    assert.ok(match, `web navigation must exist for ${role}`);
    return [role, [...match[1].matchAll(/label:'([^']+)'/g)].map((item) => item[1])];
  }));
}

test('Phase 8.1 migration stores per-user permissions with an auditable grant source', () => {
  const migration = read('apps/api/migrations/039_user_permissions.sql');
  const migrate = read('apps/api/src/db/migrate.ts');

  assert.match(migration, /CREATE TABLE IF NOT EXISTS user_permissions/);
  assert.match(migration, /user_id uuid NOT NULL REFERENCES app_users\(id\) ON DELETE CASCADE/);
  assert.match(migration, /permission_key text NOT NULL/);
  assert.match(migration, /granted boolean NOT NULL DEFAULT true/);
  assert.match(migration, /granted_by uuid REFERENCES app_users\(id\)/);
  assert.match(migration, /PRIMARY KEY \(user_id, permission_key\)/);
  assert.match(migration, /idx_user_permissions_user/);

  assert.ok(
    migrate.indexOf("version:'039_user_permissions'") > migrate.indexOf("version:'038_store_order_pack_selection'"),
    'migration 039 must run after 038',
  );
});

test('Phase 8.1 server catalog matches the real role navigation', () => {
  const api = read('apps/api/src/index.ts');
  const ui = read('apps/web/src/main.tsx');
  const defaults = serverDefaults(api);
  const nav = webNav(ui);

  for (const role of roleKeys) {
    assert.deepEqual(defaults[role], nav[role], `${role} defaults must match the navigation labels`);
  }

  const catalog = [...new Set(Object.values(defaults).flat())];
  assert.deepEqual([...catalog].sort(), [...new Set(Object.values(nav).flat())].sort());
  assert.ok(api.includes('const permissionKeySet=new Set(permissionKeyCatalog)'));
});

test('Phase 8.1 permissions are returned by every session entry point', () => {
  const api = read('apps/api/src/index.ts');

  // /auth/me uses the shared resolver and the resolver falls back to role defaults.
  assert.ok(api.includes('safeEffectivePermissions(req.user.sub,String(result.rows[0].role))'));
  assert.ok(api.includes('async function safeEffectivePermissions'));
  assert.ok(api.includes('async function effectivePermissions'));
  assert.ok(api.includes("SELECT permission_key FROM user_permissions WHERE user_id=$1 AND granted=true"));

  // Login, registration and demo login must not leave the UI with an empty
  // permission list until the next page reload.
  assert.match(api, /res\.json\(\{user:safeUser\(user\),expiresAt:expires\.toISOString\(\),canSwitchAccounts:user\.role==='admin',permissions\}\)/);
  assert.match(api, /res\.status\(201\)\.json\(\{user:safeUser\(user\),expiresAt:expires\.toISOString\(\),permissions:defaultPermissions\('buyer'\)\}\)/);
  assert.match(api, /demo:true,permissions\}\)/);
});

test('Phase 8.1 admin permission endpoints validate, audit and reset safely', () => {
  const api = read('apps/api/src/index.ts');

  assert.ok(api.includes("app.get('/api/admin/permission-keys',auth,allow('admin')"));
  assert.ok(api.includes("app.get('/api/admin/users/:id/permissions',auth,allow('admin')"));
  assert.ok(api.includes("app.put('/api/admin/users/:id/permissions',auth,allow('admin')"));

  assert.ok(api.includes("error:'INVALID_USER_ID'"));
  assert.ok(api.includes("error:'USER_NOT_FOUND'"));
  assert.ok(api.includes("error:'INVALID_PERMISSIONS'"));
  assert.ok(api.includes("error:'UNKNOWN_PERMISSION_KEYS'"));
  assert.ok(api.includes('const keys=[...new Set(parsed.data.permissions)]'), 'duplicate keys must be removed');
  assert.ok(api.includes("await client.query('DELETE FROM user_permissions WHERE user_id=$1'"), 'updates must replace the explicit allow-list');
  assert.ok(api.includes("'user_permissions_updated'"), 'permission changes must be audited');
  assert.ok(api.includes('usingRoleDefaults'), 'API must expose whether the role defaults are in effect');
  assert.ok(api.includes('granted_by'), 'the granting admin must be recorded');
  assert.ok(!api.includes("res.json({items:permissionKeyCatalog})"), 'permission catalog must expose role defaults too');
});

test('Phase 8.1 UI filters navigation and edits permissions through a real dialog', () => {
  const ui = read('apps/web/src/main.tsx');
  const css = read('apps/web/src/styles.css');

  // Session permissions are kept on both /auth/me and the login response.
  assert.ok(ui.includes('permissions:Array.isArray(data.permissions)?data.permissions:[]'));
  assert.ok(ui.includes('session.permissions.includes(n.label)'), 'navigation must be filtered by the user permissions');
  assert.ok(ui.includes('items.length===0'), 'an account with no allowed pages must get a safe empty state');
  assert.ok(ui.includes('لا توجد صفحات مسموحة'), 'the empty state must be user-facing');

  // The old comma-separated prompt is replaced by a checkbox dialog.
  assert.ok(ui.includes('function PermissionEditor'));
  assert.ok(!ui.includes('أدخل صلاحيات مفصولة بفاصلة'), 'permissions must not be edited through prompt()');
  assert.ok(ui.includes("apiRequest('/api/admin/permission-keys')"));
  assert.ok(ui.includes('usingRoleDefaults'));
  assert.ok(ui.includes('permission-grid'));
  assert.ok(ui.includes('استخدام صلاحيات الدور الافتراضية'));
  assert.ok(ui.includes('تخصيص فردي'));

  // The dialog only offers pages that exist in the target user's role.
  assert.ok(ui.includes('const roleLabels=new Set((nav[user.role as Role]||[]).map(item=>item.label))'));

  assert.ok(css.includes('.permission-grid'));
  assert.ok(css.includes('.permission-option.checked'));
});
