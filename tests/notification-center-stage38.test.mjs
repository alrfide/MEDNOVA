import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeAlert,buildOperationalAlerts} from '../apps/api/src/services/notificationCenter.mjs';

test('normalizes a valid alert and restricts audience roles',()=>{
 const a=normalizeAlert({type:'stock_low',title:' نقص ',message:' رسالة ',priority:'high',dedupeKey:'s:1',audienceRoles:['admin','buyer','warehouse','admin']});
 assert.equal(a.title,'نقص');assert.equal(a.message,'رسالة');assert.deepEqual(a.audienceRoles,['admin','warehouse']);
});
test('rejects malformed alert payloads',()=>{
 assert.throws(()=>normalizeAlert({type:'unknown',title:'x',message:'y',priority:'low',dedupeKey:'x'}),/INVALID_NOTIFICATION_TYPE/);
 assert.throws(()=>normalizeAlert({type:'stock_low',title:'',message:'y',priority:'low',dedupeKey:'x'}),/INVALID_NOTIFICATION_CONTENT/);
});
test('creates low and zero-stock alerts with appropriate severity',()=>{
 const alerts=buildOperationalAlerts({stock:[{product_name:'دواء أ',warehouse_name:'صنعاء',warehouse_id:'w1',batch_id:'b1',quantity:0},{product_name:'دواء ب',warehouse_name:'عدن',warehouse_id:'w2',batch_id:'b2',quantity:4}],threshold:5});
 assert.equal(alerts.length,2);assert.equal(alerts[0].priority,'critical');assert.equal(alerts[1].priority,'high');
});
test('detects expired and near-expiry batches',()=>{
 const now=new Date('2026-11-22T00:00:00Z');
 const alerts=buildOperationalAlerts({now,batches:[{batch_id:'b1',warehouse_id:'w1',product_name:'أ',batch_no:'A',warehouse_name:'م1',expiry_date:'2026-11-20'},{batch_id:'b2',warehouse_id:'w1',product_name:'ب',batch_no:'B',warehouse_name:'م1',expiry_date:'2026-12-10'}]});
 assert.equal(alerts[0].type,'expiry_overdue');assert.equal(alerts[0].priority,'critical');assert.equal(alerts[1].type,'expiry_near');
});
test('creates role-targeted alerts for orders, overdue invoices, payments and purchases',()=>{
 const alerts=buildOperationalAlerts({orders:[{id:'o1',order_no:'SO1',status:'picking',age_days:3}],invoices:[{id:'i1',invoice_no:'INV1',balance:50,age_days:70}],payments:[{id:'p1',invoice_no:'INV1',amount:20}],purchases:[{id:'po1',order_no:'PO1',status:'approved'}]});
 assert.deepEqual(alerts.map(x=>x.type),['order_delayed','invoice_overdue','payment_pending','purchase_pending']);
 assert.deepEqual(alerts[1].audienceRoles,['admin','accountant']);
});
test('deduplication keys are stable for the same source event',()=>{
 const make=()=>buildOperationalAlerts({payments:[{id:'p1',invoice_no:'I1',amount:10}]})[0].dedupeKey;
 assert.equal(make(),make());
});
