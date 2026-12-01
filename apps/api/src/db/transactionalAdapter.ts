import { withTransaction } from './pool.js';

/** PostgreSQL adapter for TransactionalWorkflowService. All mutations use the supplied transaction client. */
export const postgresTransaction = withTransaction;
export const postgresWorkflowAdapter = {
  lockPurchaseOrder: async(c:any,id:string)=>(await c.query("SELECT id,supplier_id,warehouse_id,status FROM purchase_orders WHERE id=$1 FOR UPDATE",[id])).rows[0]||null,
  lockPurchaseLine: async(c:any,orderId:string,productId:string,lineId?:string)=>(await c.query("SELECT id,quantity,received_quantity,unit_cost FROM purchase_order_lines WHERE purchase_order_id=$1 AND product_id=$2 AND ($3::uuid IS NULL OR id=$3::uuid) ORDER BY id LIMIT 1 FOR UPDATE",[orderId,productId,lineId||null])).rows[0]||null,
  findOrCreateBatch: async(c:any,x:any)=>{const r=await c.query("INSERT INTO batches(product_id,batch_no,expiry_date,unit_cost,supplier_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT(product_id,batch_no) DO UPDATE SET batch_no=EXCLUDED.batch_no RETURNING id,product_id,batch_no",[x.productId,x.batchNo,x.expiryDate,x.unitCost,x.supplierId]);return r.rows[0];},
  addStock: async(c:any,x:any)=>c.query("INSERT INTO stock_balances(warehouse_id,batch_id,quantity,reserved) VALUES($1,$2,$3,0) ON CONFLICT(warehouse_id,batch_id) DO UPDATE SET quantity=stock_balances.quantity+EXCLUDED.quantity",[x.warehouseId,x.batchId,x.quantity]),
  removeStock: async(c:any,x:any)=>{const r=await c.query("UPDATE stock_balances SET quantity=quantity-$3 WHERE warehouse_id=$1 AND batch_id=$2 AND quantity-reserved >= $3 RETURNING quantity",[x.warehouseId,x.batchId,x.quantity]);if(!r.rowCount)throw new Error('INSUFFICIENT_STOCK');},
  addMovement: async(c:any,x:any)=>c.query("INSERT INTO stock_movements(warehouse_id,batch_id,type,quantity,reference_type,reference_id,actor_id) VALUES($1,$2,$3,$4,$5,$6,$7)",[x.warehouseId,x.batchId,x.type,x.quantity,x.referenceType,x.referenceId,x.actorId]),
  incrementReceived: async(c:any,lineId:string,qty:number)=>c.query("UPDATE purchase_order_lines SET received_quantity=received_quantity+$2 WHERE id=$1",[lineId,qty]),
  refreshPurchaseStatus: async(c:any,id:string)=>{const r=await c.query("UPDATE purchase_orders p SET status=CASE WHEN NOT EXISTS(SELECT 1 FROM purchase_order_lines l WHERE l.purchase_order_id=p.id AND l.received_quantity<l.quantity) THEN 'received' ELSE 'part_received' END WHERE p.id=$1 RETURNING status",[id]);return r.rows[0]?.status;},
  lockSalesOrder: async(c:any,id:string)=>(await c.query("SELECT id,warehouse_id,status FROM sales_orders WHERE id=$1 FOR UPDATE",[id])).rows[0]||null,
  getSalesLines: async(c:any,id:string)=>(await c.query("SELECT id,product_id,quantity FROM sales_order_lines WHERE order_id=$1 ORDER BY id",[id])).rows,
  lockAvailableBatchesFEFO: async(c:any,x:any)=>(await c.query("SELECT b.id,s.quantity,s.reserved,b.expiry_date,b.unit_cost FROM batches b JOIN stock_balances s ON s.batch_id=b.id WHERE s.warehouse_id=$1 AND b.product_id=$2 AND s.quantity>s.reserved AND b.status='active' AND (b.expiry_date IS NULL OR b.expiry_date>=CURRENT_DATE) ORDER BY b.expiry_date ASC NULLS LAST,b.id FOR UPDATE OF s",[x.warehouseId,x.productId])).rows,
  setSalesStatus: async(c:any,id:string,status:string)=>c.query("UPDATE sales_orders SET status=$2 WHERE id=$1",[id,status]),
  getOrderReservations: async(c:any,orderId:string)=>(await c.query("SELECT r.order_line_id,r.warehouse_id,r.batch_id,r.quantity,b.unit_cost FROM sales_order_reservations r JOIN batches b ON b.id=r.batch_id WHERE r.order_id=$1 ORDER BY r.created_at",[orderId])).rows,
  consumeReservedStock: async(c:any,x:any)=>{const r=await c.query("UPDATE stock_balances SET quantity=quantity-$3,reserved=reserved-$3 WHERE warehouse_id=$1 AND batch_id=$2 AND quantity>=$3 AND reserved>=$3 RETURNING quantity",[x.warehouseId,x.batchId,x.quantity]);if(!r.rowCount)throw new Error('INSUFFICIENT_STOCK');},
  clearOrderReservations: async(c:any,orderId:string)=>c.query("DELETE FROM sales_order_reservations WHERE order_id=$1",[orderId]),
  lockTransfer: async(c:any,id:string)=>(await c.query("SELECT id,from_warehouse,to_warehouse,status FROM warehouse_transfers WHERE id=$1 FOR UPDATE",[id])).rows[0]||null,
  getTransferLines: async(c:any,id:string)=>(await c.query("SELECT batch_id,quantity FROM transfer_lines WHERE transfer_id=$1 ORDER BY id",[id])).rows,
  setTransferStatus: async(c:any,id:string,status:string)=>c.query("UPDATE warehouse_transfers SET status=$2 WHERE id=$1",[id,status]),
  lockPayment: async(c:any,id:string)=>(await c.query("SELECT id,invoice_id,amount,status FROM payments WHERE id=$1 FOR UPDATE",[id])).rows[0]||null,
  lockInvoice: async(c:any,id:string)=>(await c.query("SELECT id,total,paid,status FROM invoices WHERE id=$1 FOR UPDATE",[id])).rows[0]||null,
  setPaymentStatus: async(c:any,id:string,status:string,actor:string)=>c.query("UPDATE payments SET status=$2,recorded_by=$3 WHERE id=$1",[id,status,actor]),
  updateInvoicePaid: async(c:any,id:string,paid:number,status:string)=>c.query("UPDATE invoices SET paid=$2,status=$3 WHERE id=$1",[id,paid,status]),
  lockReturn: async(c:any,id:string)=>(await c.query("SELECT id,status,source_invoice_id FROM returns WHERE id=$1 FOR UPDATE",[id])).rows[0]||null,
  getReturnLines: async(c:any,id:string)=>(await c.query("SELECT batch_id,quantity,disposition,unit_cost,unit_price FROM return_lines WHERE return_id=$1 ORDER BY id",[id])).rows,
  setReturnStatus: async(c:any,id:string,status:string)=>c.query("UPDATE returns SET status=$2 WHERE id=$1",[id,status]),
  audit: async(c:any,x:any)=>c.query("INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5::jsonb)",[x.actorId,x.action,x.entityType,x.entityId,JSON.stringify(x.metadata||{})])
};
