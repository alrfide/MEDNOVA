import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const source=fs.readFileSync(new URL('../apps/web/src/main.tsx',import.meta.url),'utf8');
test('stage42 admin user workspace is wired into admin navigation',()=>{assert.match(source,/function UserManagementWorkspace\(/);assert.match(source,/role==='admin'&&page==='المستخدمون والصلاحيات'&&<UserManagementWorkspace notify=\{notify\}\/>/);});
test('stage42 user workspace calls protected API for list and create',()=>{assert.match(source,/apiRequest\('\/api\/db\/users'\)/);assert.match(source,/apiRequest\('\/api\/db\/users',\{method:'POST',body:\{\.\.\.form/);});
test('stage42 user workspace remains API-backed and stage43 supersedes its former limitation',()=>{assert.match(source,/apiRequest\('\/api\/db\/users/);assert.match(source,/تعديل/);assert.match(source,/إلغاء الجلسات/);});
