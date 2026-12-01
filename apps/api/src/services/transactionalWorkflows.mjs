/** Transaction-safe ERP workflows. All writes for one business operation share one DB transaction. */
const positive = (v, code) => { const n=Number(v); if(!Number.isFinite(n)||n<=0) throw new Error(code); return n; };
const required = (v, code) => { const s=String(v??'').trim(); if(!s) throw new Error(code); return s; };

export class TransactionalWorkflowService {
  constructor({ transaction, adapter, clock=()=>new Date() }={}) {
    if(typeof transaction!=='function'||!adapter) throw new Error('TRANSACTION_DEPENDENCIES_REQUIRED');
    this.transaction=transaction; this.db=adapter; this.clock=clock;
  }
  receivePurchase(input={}) {
    required(input.purchaseOrderId,'PURCHASE_ORDER_REQUIRED'); required(input.actorId,'ACTOR_REQUIRED');
    if(!Array.isArray(input.lines)||!input.lines.length) throw new Error('RECEIPT_LINES_REQUIRED');
    for(const l of input.lines){required(l.productId,'PRODUCT_REQUIRED');required(l.batchNo,'BATCH_REQUIRED');positive(l.quantity,'QUANTITY_INVALID');}
    return this.transaction(async tx=>{
      const order=await this.db.lockPurchaseOrder(tx,input.purchaseOrderId);
      if(!order||!['approved','part_received'].includes(order.status)) throw new Error('PURCHASE_NOT_RECEIVABLE');
      const journalLines=[];
      for(const line of input.lines){
        const orderLine=await this.db.lockPurchaseLine(tx,input.purchaseOrderId,line.productId,line.orderLineId);
        if(!orderLine) throw new Error('PURCHASE_LINE_NOT_FOUND');
        if(Number(orderLine.received_quantity)+Number(line.quantity)>Number(orderLine.quantity)) throw new Error('PURCHASE_OVER_RECEIPT');
        const batch=await this.db.findOrCreateBatch(tx,{productId:line.productId,batchNo:line.batchNo,expiryDate:line.expiryDate??null,unitCost:Number(orderLine.unit_cost),supplierId:order.supplier_id});
        await this.db.addStock(tx,{warehouseId:order.warehouse_id,batchId:batch.id,quantity:Number(line.quantity)});
        await this.db.addMovement(tx,{warehouseId:order.warehouse_id,batchId:batch.id,type:'receipt',quantity:Number(line.quantity),referenceType:'purchase_order',referenceId:input.purchaseOrderId,actorId:input.actorId});
        await this.db.incrementReceived(tx,orderLine.id,Number(line.quantity));
        journalLines.push({quantity:Number(line.quantity),unitCost:Number(orderLine.unit_cost)});
      }
      const status=await this.db.refreshPurchaseStatus(tx,input.purchaseOrderId);
      // The journal is posted inside the same transaction: stock and ledger
      // either both move or neither does.
      if(typeof input.postJournal==='function') await input.postJournal(tx,{purchaseOrderId:input.purchaseOrderId,lines:journalLines});
      await this.db.audit(tx,{actorId:input.actorId,action:'purchase.received',entityType:'purchase_order',entityId:input.purchaseOrderId,metadata:{lines:input.lines.length}});
      return {purchaseOrderId:input.purchaseOrderId,status};
    });
  }
  fulfillSalesOrder(input={}) {
    required(input.salesOrderId,'SALES_ORDER_REQUIRED');required(input.actorId,'ACTOR_REQUIRED');
    return this.transaction(async tx=>{
      const order=await this.db.lockSalesOrder(tx,input.salesOrderId);
      if(!order||!['confirmed','picking'].includes(order.status)) throw new Error('SALES_NOT_FULFILLABLE');
      const lines=await this.db.getSalesLines(tx,input.salesOrderId);
      if(!lines.length) throw new Error('SALES_LINES_REQUIRED');
      const allocations=[];
      const reservedRows=this.db.getOrderReservations?await this.db.getOrderReservations(tx,input.salesOrderId):[];
      const reservedByLine=new Map();
      for(const r of reservedRows){const key=String(r.order_line_id);if(!reservedByLine.has(key))reservedByLine.set(key,[]);reservedByLine.get(key).push(r);}
      for(const line of lines){
        const held=reservedByLine.get(String(line.id))||[];
        for(const r of held){
          await this.db.consumeReservedStock(tx,{warehouseId:r.warehouse_id,batchId:r.batch_id,quantity:Number(r.quantity)});
          await this.db.addMovement(tx,{warehouseId:r.warehouse_id,batchId:r.batch_id,type:'issue',quantity:Number(r.quantity),referenceType:'sales_order',referenceId:input.salesOrderId,actorId:input.actorId});
          allocations.push({productId:line.product_id,batchId:r.batch_id,quantity:Number(r.quantity),reserved:true,unitCost:Number(r.unit_cost||0)});
          line.quantity=Number(line.quantity)-Number(r.quantity);
        }
      }
      if(reservedRows.length&&this.db.clearOrderReservations) await this.db.clearOrderReservations(tx,input.salesOrderId);
      for(const line of lines){
        let remaining=Number(line.quantity);
        const batches=await this.db.lockAvailableBatchesFEFO(tx,{warehouseId:order.warehouse_id,productId:line.product_id});
        for(const batch of batches){if(remaining<=0)break;const available=Number(batch.quantity)-Number(batch.reserved);const take=Math.min(available,remaining);if(take<=0)continue;
          await this.db.removeStock(tx,{warehouseId:order.warehouse_id,batchId:batch.id,quantity:take});
          await this.db.addMovement(tx,{warehouseId:order.warehouse_id,batchId:batch.id,type:'issue',quantity:take,referenceType:'sales_order',referenceId:input.salesOrderId,actorId:input.actorId});
          allocations.push({productId:line.product_id,batchId:batch.id,quantity:take,unitCost:Number(batch.unit_cost||0)});remaining-=take;
        }
        if(remaining>0) throw new Error('INSUFFICIENT_STOCK');
      }
      await this.db.setSalesStatus(tx,input.salesOrderId,'shipped');
      if(typeof input.postJournal==='function') await input.postJournal(tx,{salesOrderId:input.salesOrderId,allocations});
      await this.db.audit(tx,{actorId:input.actorId,action:'sales.fulfilled',entityType:'sales_order',entityId:input.salesOrderId,metadata:{allocations}});
      return {salesOrderId:input.salesOrderId,status:'shipped',allocations};
    });
  }
  executeTransfer(input={}) {
    required(input.transferId,'TRANSFER_REQUIRED');required(input.actorId,'ACTOR_REQUIRED');
    return this.transaction(async tx=>{
      const transfer=await this.db.lockTransfer(tx,input.transferId);
      if(!transfer||!['approved','in_transit'].includes(transfer.status)) throw new Error('TRANSFER_NOT_RECEIVABLE');
      if(transfer.from_warehouse===transfer.to_warehouse) throw new Error('TRANSFER_WAREHOUSES_INVALID');
      const lines=await this.db.getTransferLines(tx,input.transferId);if(!lines.length)throw new Error('TRANSFER_LINES_REQUIRED');
      for(const line of lines){
        await this.db.removeStock(tx,{warehouseId:transfer.from_warehouse,batchId:line.batch_id,quantity:Number(line.quantity)});
        await this.db.addStock(tx,{warehouseId:transfer.to_warehouse,batchId:line.batch_id,quantity:Number(line.quantity)});
        for(const [warehouseId,type] of [[transfer.from_warehouse,'transfer_out'],[transfer.to_warehouse,'transfer_in']]) await this.db.addMovement(tx,{warehouseId,batchId:line.batch_id,type,quantity:Number(line.quantity),referenceType:'warehouse_transfer',referenceId:input.transferId,actorId:input.actorId});
      }
      await this.db.setTransferStatus(tx,input.transferId,'received');
      await this.db.audit(tx,{actorId:input.actorId,action:'warehouse_transfer.received',entityType:'warehouse_transfer',entityId:input.transferId,metadata:{lines:lines.length}});
      return {transferId:input.transferId,status:'received'};
    });
  }
  approvePayment(input={}) {
    required(input.paymentId,'PAYMENT_REQUIRED');required(input.actorId,'ACTOR_REQUIRED');
    return this.transaction(async tx=>{
      const payment=await this.db.lockPayment(tx,input.paymentId);
      if(!payment||payment.status!=='pending_review')throw new Error('PAYMENT_NOT_PENDING');
      const invoice=await this.db.lockInvoice(tx,payment.invoice_id);
      if(!invoice||invoice.status==='void')throw new Error('INVOICE_NOT_PAYABLE');
      const amount=Number(payment.amount), paid=Number(invoice.paid), total=Number(invoice.total);
      if(!Number.isFinite(amount)||amount<=0||paid+amount>total)throw new Error('PAYMENT_EXCEEDS_BALANCE');
      await this.db.setPaymentStatus(tx,input.paymentId,'approved',input.actorId);
      const newPaid=paid+amount;const status=newPaid===total?'paid':'partial';
      await this.db.updateInvoicePaid(tx,invoice.id,newPaid,status);
      await this.db.audit(tx,{actorId:input.actorId,action:'payment.approved',entityType:'payment',entityId:input.paymentId,metadata:{invoiceId:invoice.id,amount}});
      return {paymentId:input.paymentId,invoiceId:invoice.id,paid:newPaid,status};
    });
  }
  processReturn(input={}) {
    required(input.returnId,'RETURN_REQUIRED');required(input.actorId,'ACTOR_REQUIRED');
    return this.transaction(async tx=>{
      const ret=await this.db.lockReturn(tx,input.returnId);
      if(!ret||ret.status!=='approved')throw new Error('RETURN_NOT_APPROVED');
      const lines=await this.db.getReturnLines(tx,input.returnId);if(!lines.length)throw new Error('RETURN_LINES_REQUIRED');
      if(lines.some(line=>line.disposition==='restock')) required(input.warehouseId,'RETURN_WAREHOUSE_REQUIRED');
      for(const line of lines){if(line.disposition==='restock'){
        await this.db.addStock(tx,{warehouseId:input.warehouseId,batchId:line.batch_id,quantity:Number(line.quantity)});
        await this.db.addMovement(tx,{warehouseId:input.warehouseId,batchId:line.batch_id,type:'return',quantity:Number(line.quantity),referenceType:'return',referenceId:input.returnId,actorId:input.actorId});
      }}
      const invoiceType=input.invoiceType==='purchase'?'purchase':'sales';
      if(typeof input.postJournal==='function'){
        const amount=lines.reduce((s,l)=>s+Number(l.quantity)*Number(invoiceType==='purchase'?(l.unit_cost||0):(l.unit_price||0)),0);
        const cost=lines.filter(l=>l.disposition==='restock').reduce((s,l)=>s+Number(l.quantity)*Number(l.unit_cost||0),0);
        await input.postJournal(tx,{returnId:input.returnId,invoiceType,amount,cost});
      }
      await this.db.setReturnStatus(tx,input.returnId,'received');
      await this.db.audit(tx,{actorId:input.actorId,action:'return.received',entityType:'return',entityId:input.returnId,metadata:{lines:lines.length}});
      return {returnId:input.returnId,status:'received'};
    });
  }
}
