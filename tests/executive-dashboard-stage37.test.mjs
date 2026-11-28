import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildExecutiveDashboard } from '../apps/web/src/domain/executiveDashboard.mjs';

test('executive dashboard maps financial, sales, stock and expiry indicators safely',()=>{
 const result=buildExecutiveDashboard({summary:{sales:{total:'1250',invoice_count:4},purchases:{total:'500',invoice_count:2},receivables:{total:'300'},payables:{total:'100'},orders:{pending:3,delivered:5},stock:{product_count:12,units:'900'},expiry:{expired:2,expiring:4}},salesTrend:[{day:'2026-11-20',sales:'500',invoice_count:2}],topProducts:[{id:'p1',sku:'A',name:'Product A',quantity:'8',revenue:'80'}],warehouseStock:[{id:'w1',code:'WH1',name:'Main',units:'100',batches:3}]});
 assert.equal(result.kpis.sales,1250);assert.equal(result.kpis.receivables,300);assert.equal(result.kpis.pendingOrders,3);assert.equal(result.kpis.expiringBatches,4);assert.equal(result.salesTrend[0].sales,500);assert.equal(result.topProducts[0].quantity,8);assert.equal(result.warehouses[0].units,100);
});
test('executive dashboard tolerates missing and malformed collection inputs',()=>{
 const result=buildExecutiveDashboard({summary:{sales:{total:'bad'}},salesTrend:null,topProducts:'bad',warehouseStock:[]});
 assert.equal(result.kpis.sales,0);assert.deepEqual(result.salesTrend,[]);assert.deepEqual(result.topProducts,[]);assert.deepEqual(result.warehouses,[]);
});
test('executive dashboard API is authenticated, role-limited and date-filtered',()=>{
 const source=fs.readFileSync(new URL('../apps/api/src/index.ts',import.meta.url),'utf8');
 assert.match(source,/\/api\/db\/reports\/executive-dashboard',auth,allow\('admin','accountant'\)/);
 assert.match(source,/executiveDashboardRepository\.summary\(range\.from,range\.to\)/);
 assert.match(source,/executiveDashboardRepository\.salesTrend\(range\.from,range\.to\)/);
});
test('dashboard SQL uses parameterized dates and bounded product limit',()=>{
 const source=fs.readFileSync(new URL('../apps/api/src/db/executiveDashboard.ts',import.meta.url),'utf8');
 assert.match(source,/issued_at >= \$1::date/);assert.match(source,/issued_at < \(\$2::date \+ INTERVAL '1 day'\)/);assert.match(source,/Math\.min\(Number\(limit\)\|\|5,20\)/);
});
