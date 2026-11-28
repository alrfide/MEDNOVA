import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const client=await import('../apps/web/src/api/client.mjs');

test('API client sends authenticated requests and JSON bodies',async()=>{
 const original=globalThis.fetch;let captured;
 globalThis.fetch=async(url,options)=>{captured={url,options};return {ok:true,json:async()=>({items:[]})};};
 try{const result=await client.apiRequest('/api/db/notifications',{token:'signed-token',method:'POST',body:{unread:true}});assert.deepEqual(result,{items:[]});assert.match(captured.url,/\/api\/db\/notifications$/);assert.equal(captured.options.headers.Authorization,undefined);assert.equal(captured.options.credentials,'include');assert.equal(captured.options.headers['Content-Type'],'application/json');assert.equal(captured.options.body,'{"unread":true}');}finally{globalThis.fetch=original;}
});

test('API client surfaces server error codes for UI handling',async()=>{
 const original=globalThis.fetch;globalThis.fetch=async()=>({ok:false,status:403,json:async()=>({error:'FORBIDDEN'})});
 try{await assert.rejects(()=>client.apiRequest('/api/db/notifications/scan',{token:'x',method:'POST',body:{}}),e=>e.status===403&&e.code==='FORBIDDEN');}finally{globalThis.fetch=original;}
});

test('notification workspace uses server list, scan, per-user read and periodic refresh',async()=>{
 const source=await readFile(new URL('../apps/web/src/main.tsx',import.meta.url),'utf8');
 for(const marker of ['/api/db/notifications?limit=100','/api/db/notifications/scan','/api/db/notifications/read-all','setInterval(run,30000)','جلسة الكوكيز'])assert.ok(source.includes(marker),`missing ${marker}`);
});

test('API starts a bounded recurring scan only when database is configured',async()=>{
 const source=await readFile(new URL('../apps/api/src/index.ts',import.meta.url),'utf8');
 assert.match(source,/pool&&process\.env\.NOTIFICATION_SCHEDULER_ENABLED!=='false'/);
 assert.match(source,/Math\.max\(60_000,Math\.min\(Number\(process\.env\.NOTIFICATION_SCAN_INTERVAL_MS\)\|\|300_000,86_400_000\)\)/);
 assert.match(source,/notificationRepository\.scanAndCreate\(\)/);
});
