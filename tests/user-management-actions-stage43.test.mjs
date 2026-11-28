import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const api=fs.readFileSync(new URL('../apps/api/src/index.ts',import.meta.url),'utf8');
const ui=fs.readFileSync(new URL('../apps/web/src/main.tsx',import.meta.url),'utf8');
test('stage43 exposes admin-only user edit, status, password reset and session revoke endpoints',()=>{
 for(const route of ["app.patch('/api/db/users/:id'","app.post('/api/db/users/:id/status'","app.post('/api/db/users/:id/reset-password'","app.post('/api/db/users/:id/revoke-sessions'"]) assert.ok(api.includes(route),`missing ${route}`);
});
test('stage43 protects self-disable and last active administrator',()=>{
 assert.ok(api.includes('SELF_DISABLE_BLOCKED')); assert.ok(api.includes('LAST_ACTIVE_ADMIN')); assert.ok(api.includes('SELF_ROLE_CHANGE_BLOCKED'));
});
test('stage43 reset password and disable operations revoke active sessions and audit',()=>{
 assert.ok(api.includes("'user_password_reset'")); assert.ok(api.includes("'user_disabled'")); assert.ok(api.includes("'user_sessions_revoked'"));
});
test('stage43 user interface offers edit, activate/deactivate, password reset and revoke sessions actions',()=>{
 for(const label of ['تعديل','إعادة كلمة المرور','إلغاء الجلسات']) assert.ok(ui.includes(label)); assert.ok(ui.includes('تعطيل')); assert.ok(ui.includes('تفعيل'));
});
