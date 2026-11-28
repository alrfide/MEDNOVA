import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const repo=await readFile(new URL('../apps/api/src/db/repositories.ts',import.meta.url),'utf8');
const schema=await readFile(new URL('../apps/api/migrations/001_initial.sql',import.meta.url),'utf8');
test('stage 33 exposes repositories for core ERP domains',()=>{
 for(const name of ['organizationRepository','supplierRepository','customerRepository','purchaseOrderRepository','salesOrderRepository','invoiceRepository','paymentRepository','returnRepository','transferRepository','batchRepository','priceRepository','auditRepository','notificationRepository','inventoryRepository','userRepository']) assert.match(repo,new RegExp(`export const ${name}\\s*=`));
});
test('stage 33 repository factory parameterizes values and allowlists filter columns',()=>{
 assert.match(repo,/values\.push\(value\)/); assert.match(repo,/FILTER_NOT_ALLOWED/); assert.match(repo,/fields\.includes\(key\)/); assert.match(repo,/\$\$\{i\+1\}/);
});
test('stage 33 keeps inventory reads batch and warehouse scoped',()=>{
 assert.match(repo,/b\.product_id=\$1 AND sb\.warehouse_id=\$2/);
});
test('stage 33 repairs auth session primary key syntax in initial schema',()=>{
 assert.match(schema,/CREATE TABLE auth_sessions\(id uuid PRIMARY KEY/);
 assert.doesNotMatch(schema,/PRIMARY PRIMARY KEY/);
});
test('stage 33 repositories avoid exposing password hashes in user reads',()=>{
 const userBlock=repo.slice(repo.indexOf('export const userRepository'));
 assert.doesNotMatch(userBlock,/password_hash/);
});
