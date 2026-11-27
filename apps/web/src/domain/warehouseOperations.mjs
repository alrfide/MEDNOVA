const num = (v) => Number.isFinite(Number(v)) ? Number(v) : 0;
const key = (warehouseId, batchId) => `${warehouseId}::${batchId}`;
const result = (state, ok, code, message, extra={}) => ({ ok, code, message, state, ...extra });

function validIds(...ids) { return ids.every(x => typeof x === 'string' && x.trim().length > 0); }
function available(row) { return Math.max(0, num(row.onHand) - num(row.reserved)); }
function record(state, type, details, timestamp) {
  const movement = { id: `MOV-${state.movements.length+1}`, type, timestamp: timestamp || new Date().toISOString(), ...details };
  state.movements = [movement, ...state.movements]; return movement;
}
export function createWarehouseState({ lots=[], movements=[], reservations=[] }={}) {
  return { lots: lots.map(x=>({...x, onHand:num(x.onHand), reserved:num(x.reserved)})), movements:[...movements], reservations:[...reservations] };
}
export function warehouseBalances(state) {
  return state.lots.map(l=>({warehouseId:l.warehouseId, batchId:l.batchId, productId:l.productId, onHand:num(l.onHand), reserved:num(l.reserved), available:available(l), expiryDate:l.expiryDate||null}));
}
export function receiveLot(state, lot, timestamp) {
  if (!validIds(lot?.warehouseId, lot?.batchId, lot?.productId) || num(lot?.quantity)<=0 || !lot?.expiryDate)
    return result(state,false,'INVALID_RECEIPT','بيانات الاستلام غير مكتملة أو الكمية غير صالحة');
  const found=state.lots.find(l=>key(l.warehouseId,l.batchId)===key(lot.warehouseId,lot.batchId));
  if(found) {
    if(found.productId!==lot.productId || found.expiryDate!==lot.expiryDate) return result(state,false,'LOT_CONFLICT','التشغيلة موجودة ببيانات مختلفة');
    found.onHand+=num(lot.quantity);
  } else state.lots.push({...lot,onHand:num(lot.quantity),reserved:0});
  record(state,'RECEIPT',{warehouseId:lot.warehouseId,batchId:lot.batchId,productId:lot.productId,quantity:num(lot.quantity)},timestamp);
  return result(state,true,'RECEIVED','تم تسجيل الاستلام');
}
export function reserveStock(state,{warehouseId,productId,quantity,orderId},timestamp) {
  const qty=num(quantity); if(!validIds(warehouseId,productId,orderId)||qty<=0) return result(state,false,'INVALID_RESERVATION','بيانات الحجز غير صحيحة');
  const lots=state.lots.filter(l=>l.warehouseId===warehouseId&&l.productId===productId&&available(l)>0&&l.status!=='recalled'&&l.status!=='quarantined').sort((a,b)=>String(a.expiryDate).localeCompare(String(b.expiryDate)));
  if(lots.reduce((s,l)=>s+available(l),0)<qty) return result(state,false,'INSUFFICIENT_AVAILABLE','الكمية المتاحة لا تكفي للحجز');
  let remain=qty; const lines=[];
  for(const lot of lots){const take=Math.min(remain,available(lot));if(take){lot.reserved+=take;remain-=take;lines.push({warehouseId,batchId:lot.batchId,productId,quantity:take});}if(remain<=0)break;}
  const reservation={id:`RSV-${state.reservations.length+1}`,orderId,warehouseId,productId,quantity:qty,lines,status:'active',timestamp:timestamp||new Date().toISOString()};state.reservations.push(reservation);
  record(state,'RESERVATION',{orderId,warehouseId,productId,quantity:qty,lines},timestamp);
  return result(state,true,'RESERVED','تم حجز الكمية',{reservation});
}
export function releaseReservation(state,reservationId,timestamp) {
  const r=state.reservations.find(x=>x.id===reservationId&&x.status==='active');if(!r)return result(state,false,'RESERVATION_NOT_FOUND','الحجز غير موجود أو غير نشط');
  for(const line of r.lines){const lot=state.lots.find(l=>key(l.warehouseId,l.batchId)===key(line.warehouseId,line.batchId));if(lot)lot.reserved=Math.max(0,lot.reserved-num(line.quantity));}
  r.status='released';record(state,'RESERVATION_RELEASE',{reservationId,orderId:r.orderId,quantity:r.quantity},timestamp);return result(state,true,'RELEASED','تم تحرير الحجز',{reservation:r});
}
export function fulfillReservation(state,reservationId,timestamp) {
  const r=state.reservations.find(x=>x.id===reservationId&&x.status==='active');if(!r)return result(state,false,'RESERVATION_NOT_FOUND','الحجز غير موجود أو غير نشط');
  for(const line of r.lines){const lot=state.lots.find(l=>key(l.warehouseId,l.batchId)===key(line.warehouseId,line.batchId));if(!lot||lot.onHand<line.quantity||lot.reserved<line.quantity)return result(state,false,'STOCK_CONFLICT','تعذر تنفيذ الحجز بسبب تغير المخزون');}
  for(const line of r.lines){const lot=state.lots.find(l=>key(l.warehouseId,l.batchId)===key(line.warehouseId,line.batchId));lot.onHand-=line.quantity;lot.reserved-=line.quantity;}
  r.status='fulfilled';record(state,'FULFILLMENT',{reservationId,orderId:r.orderId,quantity:r.quantity,lines:r.lines},timestamp);return result(state,true,'FULFILLED','تم صرف الحجز',{reservation:r});
}
export function transferStock(state,{fromWarehouseId,toWarehouseId,batchId,productId,quantity,transferId},timestamp) {
  const qty=num(quantity);if(!validIds(fromWarehouseId,toWarehouseId,batchId,productId,transferId)||fromWarehouseId===toWarehouseId||qty<=0)return result(state,false,'INVALID_TRANSFER','بيانات النقل غير صحيحة');
  const source=state.lots.find(l=>key(l.warehouseId,batchId)===key(fromWarehouseId,batchId)&&l.productId===productId);
  if(!source||available(source)<qty)return result(state,false,'INSUFFICIENT_AVAILABLE','المخزون المتاح في المستودع المصدر لا يكفي');
  let dest=state.lots.find(l=>key(l.warehouseId,batchId)===key(toWarehouseId,batchId)&&l.productId===productId);
  if(dest&&(dest.expiryDate!==source.expiryDate||dest.status==='recalled'))return result(state,false,'DESTINATION_LOT_CONFLICT','بيانات التشغيلة في المستودع الهدف غير متوافقة');
  source.onHand-=qty;if(!dest){dest={...source,warehouseId:toWarehouseId,onHand:0,reserved:0};state.lots.push(dest);}dest.onHand+=qty;
  record(state,'TRANSFER',{transferId,fromWarehouseId,toWarehouseId,batchId,productId,quantity:qty},timestamp);
  return result(state,true,'TRANSFERRED','تم نقل المخزون',{transferId});
}
export function applyCountAdjustment(state,{warehouseId,batchId,productId,countedQuantity,reason,adjustmentId},timestamp) {
  const lot=state.lots.find(l=>key(l.warehouseId,batchId)===key(warehouseId,batchId)&&l.productId===productId);const count=num(countedQuantity);
  if(!lot||!validIds(warehouseId,batchId,productId,reason,adjustmentId)||count<0)return result(state,false,'INVALID_COUNT','بيانات الجرد غير صحيحة');
  if(count<lot.reserved)return result(state,false,'COUNT_BELOW_RESERVED','الجرد أقل من الكمية المحجوزة');
  const delta=count-lot.onHand;lot.onHand=count;record(state,'COUNT_ADJUSTMENT',{adjustmentId,warehouseId,batchId,productId,previousQuantity:count-delta,countedQuantity:count,delta,reason},timestamp);
  return result(state,true,'ADJUSTED','تمت تسوية الكمية',{delta});
}
export function warehouseHealth(state) {
  return {lotCount:state.lots.length,totalOnHand:state.lots.reduce((s,l)=>s+num(l.onHand),0),totalReserved:state.lots.reduce((s,l)=>s+num(l.reserved),0),totalAvailable:state.lots.reduce((s,l)=>s+available(l),0),activeReservations:state.reservations.filter(r=>r.status==='active').length,movementCount:state.movements.length,warehouses:[...new Set(state.lots.map(l=>l.warehouseId))]};
}
