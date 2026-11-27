import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const api=fs.readFileSync(new URL('../apps/api/src/index.ts',import.meta.url),'utf8');
const migration=fs.readFileSync(new URL('../apps/api/migrations/003_notifications.sql',import.meta.url),'utf8');
const runner=fs.readFileSync(new URL('../apps/api/src/db/migrate.ts',import.meta.url),'utf8');
test('notification API requires authentication and role-scoped access',()=>{
 assert.match(api,/get\('\/api\/db\/notifications',auth,allow\('admin','accountant','warehouse','sales'\)/);
 assert.match(api,/post\('\/api\/db\/notifications\/scan',auth,allow\('admin','accountant'\)/);
 assert.match(api,/post\('\/api\/db\/notifications\/:id\/read',auth,allow\('admin','accountant','warehouse','sales'\)/);
 assert.doesNotMatch(api,/notifications[^\n]*allow\([^)]*'buyer'/);
});
test('notification migration persists events, audience and per-user read state',()=>{
 assert.match(migration,/CREATE TABLE IF NOT EXISTS notifications/);
 assert.match(migration,/dedupe_key text NOT NULL UNIQUE/);
 assert.match(migration,/audience_roles text\[\]/);
 assert.match(migration,/CREATE TABLE IF NOT EXISTS notification_reads/);
 assert.match(migration,/PRIMARY KEY\(notification_id,user_id\)/);
});
test('migration runner applies notifications after accounting',()=>{
 assert.ok(runner.indexOf("version:'002_accounting'")<runner.indexOf("version:'003_notifications'"));
});
test('scan endpoint validates bounded thresholds and time windows',()=>{
 assert.match(api,/threshold:z\.number\(\)\.int\(\)\.min\(0\)\.max\(100000\)/);
 assert.match(api,/daysToExpiry:z\.number\(\)\.int\(\)\.min\(1\)\.max\(365\)/);
 assert.match(api,/overdueDays:z\.number\(\)\.int\(\)\.min\(1\)\.max\(3650\)/);
});
