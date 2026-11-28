import test from 'node:test'; import assert from 'node:assert/strict';
import {createAuditEntry,appendAudit,auditSummary,auditSearch,auditToCSV,loadAudit,saveAudit} from '../apps/web/src/domain/audit.mjs';
test('audit entry has identity and timestamp',()=>{const e=createAuditEntry({actor:'مدير',action:'تعديل سعر',entity:'product',entityId:'SKU-1'});assert.ok(e.id.startsWith('AUD-'));assert.ok(e.timestamp);assert.equal(e.actor,'مدير')});
test('sensitive fields are redacted',()=>{const e=createAuditEntry({details:{password:'abc',token:'xyz',price:12}});assert.equal(e.details.password,'[REDACTED]');assert.equal(e.details.token,'[REDACTED]');assert.equal(e.details.price,12)});
test('append is newest-first and bounded',()=>{const out=appendAudit([{id:'old'}],{id:'new'},1);assert.deepEqual(out.map(x=>x.id),['new'])});
test('summary counts actors and actions',()=>{const entries=[{actor:'a',action:'x',timestamp:new Date().toISOString()},{actor:'b',action:'y',timestamp:'2000-01-01'}];const s=auditSummary(entries);assert.equal(s.total,2);assert.equal(s.actors,2);assert.equal(s.actions,2);assert.equal(s.today,1)});
test('search finds audit events',()=>{assert.equal(auditSearch([{action:'create order',entityId:'ORD-9'}],'ord-9').length,1)});
test('CSV quotes fields containing commas and JSON details safely',()=>{const csv=auditToCSV([{timestamp:'t',actor:'A, B',details:{note:'a,b'}}]);assert.ok(csv.includes('\"A, B\"'));assert.ok(csv.includes('\"\"note\"\"'));});
test('storage safely loads and saves',()=>{const m=new Map();const storage={getItem:k=>m.get(k),setItem:(k,v)=>m.set(k,v)};assert.deepEqual(loadAudit(storage),[]);assert.equal(saveAudit([{id:'x'}],storage),true);assert.equal(loadAudit(storage)[0].id,'x')});
