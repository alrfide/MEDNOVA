const dayMs=86400000;
const isoDate=(v)=>{const d=new Date(`${v}T00:00:00Z`);return Number.isNaN(d.valueOf())?null:d.toISOString().slice(0,10)};
const qty=(v)=>Number.isFinite(Number(v))&&Number(v)>=0?Number(v):0;
export function validateBatch(batch,existing=[]){
 const errors=[]; const batchNo=String(batch.batchNo||'').trim(); const productId=String(batch.productId||'').trim();
 if(!batchNo)errors.push('رقم التشغيلة مطلوب'); if(!productId)errors.push('معرّف المنتج مطلوب');
 if(!isoDate(batch.expiryDate))errors.push('تاريخ انتهاء صالح مطلوب'); if(!isoDate(batch.receivedDate))errors.push('تاريخ استلام صالح مطلوب');
 if(!Number.isFinite(Number(batch.quantity))||Number(batch.quantity)<=0)errors.push('كمية الاستلام يجب أن تكون أكبر من صفر');
 if(existing.some(b=>b.batchNo===batchNo&&b.productId===productId))errors.push('رقم التشغيلة موجود لهذا المنتج');
 return {valid:errors.length===0,errors,batch:errors.length?null:{...batch,batchNo,productId,quantity:Number(batch.quantity),remaining:Number(batch.quantity),receivedDate:isoDate(batch.receivedDate),expiryDate:isoDate(batch.expiryDate),id:batch.id||`B-${Date.now()}-${Math.random().toString(36).slice(2,7)}`,status:'active'}};
}
export function batchStock(batches,productId){return batches.filter(b=>b.productId===productId&&b.status!=='recalled').reduce((s,b)=>s+qty(b.remaining),0)}
export function expiryReport(batches,asOf=new Date(),days=90){const date=isoDate(asOf.toISOString().slice(0,10));return batches.filter(b=>b.status!=='recalled'&&qty(b.remaining)>0&&b.expiryDate).map(b=>{const diff=Math.floor((new Date(`${b.expiryDate}T00:00:00Z`)-new Date(`${date}T00:00:00Z`))/dayMs);return {...b,daysToExpiry:diff}}).filter(b=>b.daysToExpiry<=days).sort((a,b)=>a.daysToExpiry-b.daysToExpiry)}
export function allocateFEFO(batches,productId,requested,asOf=new Date()){
 const amount=Number(requested);if(!Number.isFinite(amount)||amount<=0)return {valid:false,errors:['كمية الصرف يجب أن تكون أكبر من صفر'],allocations:[]};
 const today=isoDate(asOf.toISOString().slice(0,10));const eligible=batches.filter(b=>b.productId===productId&&b.status==='active'&&qty(b.remaining)>0&&b.expiryDate>=today).sort((a,b)=>a.expiryDate.localeCompare(b.expiryDate)||a.receivedDate.localeCompare(b.receivedDate));
 if(eligible.reduce((s,b)=>s+qty(b.remaining),0)<amount)return {valid:false,errors:['المخزون الصالح غير كافٍ'],allocations:[]};
 let left=amount;const allocations=[];for(const b of eligible){if(left<=0)break;const take=Math.min(left,qty(b.remaining));if(take>0){allocations.push({batchId:b.id,batchNo:b.batchNo,productId,quantity:take});left-=take}}
 return {valid:true,errors:[],allocations};
}
export function applyBatchIssue(batches,allocations){const byId=new Map(allocations.map(a=>[a.batchId,a.quantity]));return batches.map(b=>byId.has(b.id)?{...b,remaining:Math.max(0,qty(b.remaining)-qty(byId.get(b.id)))}:b)}
export function traceBatch(batches,transactions,batchNo){const matches=batches.filter(b=>b.batchNo===batchNo);if(!matches.length)return {found:false,batches:[],transactions:[]};const ids=new Set(matches.map(b=>b.id));return {found:true,batches:matches,transactions:transactions.filter(t=>(t.allocations||[]).some(a=>ids.has(a.batchId)||a.batchNo===batchNo))};}
export function recallBatch(batches,batchNo,reason='استدعاء تشغيلة'){let found=false;const updated=batches.map(b=>b.batchNo===batchNo?(found=true,{...b,status:'recalled',recallReason:reason,remaining:0}):b);return {found,batches:updated};}
export function returnToBatch(batches,batchId,amount,reason='مرتجع صالح'){const n=Number(amount);if(!Number.isFinite(n)||n<=0)return {valid:false,errors:['كمية المرتجع غير صالحة'],batches};const batch=batches.find(b=>b.id===batchId);if(!batch)return {valid:false,errors:['التشغيلة غير موجودة'],batches};if(batch.status!=='active')return {valid:false,errors:['لا يمكن إرجاع كمية إلى تشغيلة غير نشطة'],batches};return {valid:true,errors:[],batches:batches.map(b=>b.id===batchId?{...b,remaining:qty(b.remaining)+n,lastReturnReason:reason}:b)}}
export function inventoryHealth(batches,asOf=new Date()){const today=isoDate(asOf.toISOString().slice(0,10));return {totalBatches:batches.length,activeBatches:batches.filter(b=>b.status==='active').length,recalledBatches:batches.filter(b=>b.status==='recalled').length,expiredBatches:batches.filter(b=>b.expiryDate<today&&qty(b.remaining)>0).length,nearExpiryBatches:expiryReport(batches,asOf,90).filter(b=>b.daysToExpiry>=0).length,stockUnits:batches.reduce((s,b)=>s+qty(b.remaining),0)}}
