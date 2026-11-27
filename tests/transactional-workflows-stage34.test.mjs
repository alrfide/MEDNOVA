import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { TransactionalWorkflowService } from '../apps/api/src/services/transactionalWorkflows.mjs';

function harness(seed={}) {
 const calls=[]; const db={
  lockPurchaseOrder:async()=>seed.purchase||{id:'po1',supplier_id:'sup1',warehouse_id:'wh1',status:'approved'},
  lockPurchaseLine:async()=>seed.purchaseLine||{id:'pol1',quantity:10,received_quantity:0},
  findOrCreateBatch:async()=>({id:'batch1'}),addStock:async(_t,x)=>calls.push(['addStock',x]),
  addMovement:async(_t,x)=>calls.push(['movement',x]),incrementReceived:async()=>calls.push(['increment']),refreshPurchaseStatus:async()=> 'received',
  lockSalesOrder:async()=>({id:'so1',warehouse_id:'wh1',status:'confirmed'}),getSalesLines:async()=>[{product_id:'prod1',quantity:5}],
  lockAvailableBatchesFEFO:async()=>seed.batches??[{id:'b1',quantity:3,reserved:0},{id:'b2',quantity:4,reserved:0}],
  removeStock:async(_t,x)=>calls.push(['removeStock',x]),setSalesStatus:async()=>calls.push(['salesStatus']),
  lockTransfer:async()=>({id:'tr1',from_warehouse:'wh1',to_warehouse:'wh2',status:'approved'}),getTransferLines:async()=>[{batch_id:'b1',quantity:2}],setTransferStatus:async()=>calls.push(['transferStatus']),
  lockPayment:async()=>({id:'pay1',invoice_id:'inv1',amount:30,status:'pending_review'}),lockInvoice:async()=>({id:'inv1',total:100,paid:50,status:'partial'}),setPaymentStatus:async()=>calls.push(['paymentStatus']),updateInvoicePaid:async(_t,...x)=>calls.push(['invoicePaid',...x]),
  lockReturn:async()=>({id:'ret1',status:'approved'}),getReturnLines:async()=>[{batch_id:'b1',quantity:1,disposition:'restock'}],setReturnStatus:async()=>calls.push(['returnStatus']),audit:async(_t,x)=>calls.push(['audit',x])
 };
 let committed=false,rolledBack=false;
 const transaction=async fn=>{try{const result=await fn({});committed=true;return result;}catch(e){rolledBack=true;throw e;}};
 return {service:new TransactionalWorkflowService({transaction,adapter:db}),calls,state:()=>({committed,rolledBack})};
}

test('purchase receipt atomically creates batch, increases stock, movement and received quantity',async()=>{
 const h=harness();const r=await h.service.receivePurchase({purchaseOrderId:'po1',actorId:'u1',lines:[{productId:'p1',batchNo:'LOT-1',quantity:4,unitCost:2,expiryDate:'2027-12-31'}]});
 assert.equal(r.status,'received');assert.equal(h.calls.filter(x=>x[0]==='addStock').length,1);assert.equal(h.calls.filter(x=>x[0]==='movement').length,1);assert.equal(h.calls.filter(x=>x[0]==='increment').length,1);assert.equal(h.state().committed,true);
});
test('purchase receipt rejects over-receipt and rolls back',async()=>{const h=harness({purchaseLine:{id:'l1',quantity:2,received_quantity:2}});await assert.rejects(h.service.receivePurchase({purchaseOrderId:'po1',actorId:'u1',lines:[{productId:'p1',batchNo:'L',quantity:1,unitCost:0}]}),/PURCHASE_OVER_RECEIPT/);assert.equal(h.state().rolledBack,true);});
test('sales fulfillment allocates FEFO batches and rejects insufficient stock',async()=>{const h=harness();const r=await h.service.fulfillSalesOrder({salesOrderId:'so1',actorId:'u1'});assert.equal(r.allocations[0].batchId,'b1');assert.equal(r.allocations[0].quantity,3);assert.equal(r.allocations[1].batchId,'b2');assert.equal(r.allocations[1].quantity,2);const low=harness({batches:[{id:'b1',quantity:1,reserved:0}]});await assert.rejects(low.service.fulfillSalesOrder({salesOrderId:'so1',actorId:'u1'}),/INSUFFICIENT_STOCK/);assert.equal(low.state().rolledBack,true);});
test('warehouse transfer moves the same batch between warehouses with paired movements',async()=>{const h=harness();const r=await h.service.executeTransfer({transferId:'tr1',actorId:'u1'});assert.equal(r.status,'received');assert.equal(h.calls.filter(x=>x[0]==='removeStock').length,1);assert.equal(h.calls.filter(x=>x[0]==='addStock').length,1);assert.equal(h.calls.filter(x=>x[0]==='movement').length,2);});
test('payment approval updates payment and invoice balance in one transaction',async()=>{const h=harness();const r=await h.service.approvePayment({paymentId:'pay1',actorId:'accountant1'});assert.equal(r.paid,80);assert.equal(r.status,'partial');assert.equal(h.calls.some(x=>x[0]==='paymentStatus'),true);assert.deepEqual(h.calls.find(x=>x[0]==='invoicePaid').slice(1),['inv1',80,'partial']);});
test('payment cannot exceed invoice total',async()=>{const h=harness();h.service.db.lockPayment=async()=>({id:'pay1',invoice_id:'inv1',amount:60,status:'pending_review'});await assert.rejects(h.service.approvePayment({paymentId:'pay1',actorId:'u1'}),/PAYMENT_EXCEEDS_BALANCE/);assert.equal(h.state().rolledBack,true);});
test('return restock requires a warehouse and creates a stock movement',async()=>{const h=harness();await assert.rejects(h.service.processReturn({returnId:'ret1',actorId:'u1'}),/RETURN_WAREHOUSE_REQUIRED/);const r=await h.service.processReturn({returnId:'ret1',actorId:'u1',warehouseId:'wh1'});assert.equal(r.status,'received');assert.equal(h.calls.filter(x=>x[0]==='addStock').length,1);assert.equal(h.calls.filter(x=>x[0]==='movement').length,1);});
test('stage 34 PostgreSQL adapter uses row locks, guarded stock updates and audit writes',async()=>{const s=await readFile(new URL('../apps/api/src/db/transactionalAdapter.ts',import.meta.url),'utf8');assert.match(s,/FOR UPDATE/);assert.match(s,/quantity-reserved >= \$3/);assert.match(s,/ON CONFLICT\(warehouse_id,batch_id\)/);assert.match(s,/INSERT INTO audit_events/);assert.match(s,/ORDER BY b\.expiry_date ASC/);});
