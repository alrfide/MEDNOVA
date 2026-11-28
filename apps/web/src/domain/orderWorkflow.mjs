const money = value => Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0;
const validId = value => typeof value === 'string' && value.trim().length > 0;
const clone = value => structuredClone(value);
const result = (ok, code, message, order=null) => ({ok,code,message,order});

export const ORDER_STATUSES = Object.freeze({
  draft:'draft', submitted:'submitted', reviewed:'reviewed', reserved:'reserved', preparing:'preparing', fulfilled:'fulfilled', delivered:'delivered', cancelled:'cancelled'
});
const transitions = {
  draft:['submitted','cancelled'], submitted:['reviewed','cancelled'], reviewed:['reserved','cancelled'], reserved:['preparing','cancelled'], preparing:['fulfilled','cancelled'], fulfilled:['delivered'], delivered:[], cancelled:[]
};
export function createOrder({id,customerId,warehouseId,items=[],createdAt=new Date().toISOString()}={}) {
  if(!validId(id)||!validId(customerId)||!validId(warehouseId)||!Array.isArray(items)||!items.length) return {ok:false,code:'INVALID_ORDER',message:'بيانات الطلب الأساسية أو الأصناف غير صحيحة'};
  const clean=[];
  for(const item of items){const quantity=Number(item.quantity), unitPrice=Number(item.unitPrice);
    if(!validId(item.productId)||!Number.isFinite(quantity)||quantity<=0||!Number.isFinite(unitPrice)||unitPrice<0) return {ok:false,code:'INVALID_ITEM',message:'بيانات أحد الأصناف غير صحيحة'};
    clean.push({productId:item.productId,name:String(item.name||item.productId),quantity,unitPrice,lineTotal:quantity*unitPrice});
  }
  return {ok:true,order:{id,customerId,warehouseId,items:clean,total:clean.reduce((s,x)=>s+x.lineTotal,0),status:ORDER_STATUSES.draft,createdAt,history:[{status:'draft',at:createdAt,actor:'system'}],reservationId:null,invoiceId:null}};
}
export function transitionOrder(order,nextStatus,{actor='system',timestamp=new Date().toISOString(),note=''}={}) {
  if(!order||!transitions[order.status]) return result(false,'INVALID_ORDER','الطلب غير صالح');
  if(!transitions[order.status].includes(nextStatus)) return result(false,'INVALID_TRANSITION',`لا يمكن الانتقال من ${order.status} إلى ${nextStatus}`,order);
  const updated=clone(order);updated.status=nextStatus;updated.history=[...(updated.history||[]),{status:nextStatus,at:timestamp,actor,note}];
  return result(true,'TRANSITIONED','تم تحديث حالة الطلب',updated);
}
export function attachReservation(order,reservation,{actor='warehouse',timestamp=new Date().toISOString()}={}) {
  if(order?.status!=='reviewed') return result(false,'ORDER_NOT_REVIEWED','يجب مراجعة الطلب قبل الحجز',order);
  if(!reservation||reservation.status!=='active'||reservation.orderId!==order.id) return result(false,'INVALID_RESERVATION','الحجز غير مرتبط بالطلب أو غير نشط',order);
  const t=transitionOrder(order,'reserved',{actor,timestamp});if(!t.ok)return t;t.order.reservationId=reservation.id;return t;
}
export function createInvoiceFromOrder(order,{invoiceId,timestamp=new Date().toISOString()}={}) {
  if(!order||!validId(invoiceId)) return {ok:false,code:'INVALID_INVOICE',message:'بيانات الفاتورة غير صحيحة'};
  if(!['fulfilled','delivered'].includes(order.status)) return {ok:false,code:'ORDER_NOT_FULFILLED',message:'لا تصدر فاتورة قبل صرف الطلب'};
  if(order.invoiceId) return {ok:false,code:'INVOICE_EXISTS',message:'سبق إصدار فاتورة لهذا الطلب'};
  return {ok:true,invoice:{id:invoiceId,orderId:order.id,customerId:order.customerId,items:clone(order.items),total:order.total,paid:0,balance:order.total,status:'unpaid',createdAt:timestamp}};
}
export function validateOrderForReservation(order,availableByProduct={}) {
  if(!order||order.status!=='reviewed') return {ok:false,code:'ORDER_NOT_REVIEWED',message:'الطلب ليس في حالة المراجعة'};
  for(const item of order.items){const available=money(availableByProduct[item.productId]);if(available<item.quantity)return {ok:false,code:'INSUFFICIENT_STOCK',message:`المخزون غير كاف للصنف ${item.productId}`,productId:item.productId,required:item.quantity,available};}
  return {ok:true,code:'STOCK_OK',message:'المخزون كاف للحجز'};
}
export function summarizeOrderPipeline(orders=[]) {
  const summary={total:orders.length,totalValue:orders.reduce((s,o)=>s+money(o.total),0),byStatus:{}};
  for(const status of Object.values(ORDER_STATUSES))summary.byStatus[status]=orders.filter(o=>o.status===status).length;
  return summary;
}
