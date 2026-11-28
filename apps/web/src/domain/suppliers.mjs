const validId = v => typeof v === 'string' && v.trim().length > 0;
const num = v => Number.isFinite(Number(v)) ? Number(v) : NaN;
const clone = v => structuredClone(v);
const fail = (code,message)=>({ok:false,code,message});
const bounded = (v,min,max) => Number.isFinite(num(v)) && num(v)>=min && num(v)<=max;

export const SUPPLIER_STATUSES = Object.freeze({active:'active',inactive:'inactive',blocked:'blocked'});
export function createSupplier({id,name,phone='',email='',registrationNumber='',brands=[],categories=[],paymentTerms='',currency='YER',notes='',status='active',createdAt=new Date().toISOString()}={}){
 if(!validId(id)||!validId(name)||!Object.values(SUPPLIER_STATUSES).includes(status))return fail('INVALID_SUPPLIER','رقم المورد واسمه وحالته مطلوبة');
 return {ok:true,supplier:{id,name:name.trim(),phone,email,registrationNumber,brands:[...new Set(brands.filter(validId))],categories:[...new Set(categories.filter(validId))],paymentTerms,currency,notes,status,createdAt}};
}
export function updateSupplierStatus(supplier,status,{reason='',timestamp=new Date().toISOString(),actor='admin'}={}){
 if(!supplier||!Object.values(SUPPLIER_STATUSES).includes(status))return fail('INVALID_STATUS','حالة المورد غير صالحة');if(status==='blocked'&&!reason.trim())return fail('REASON_REQUIRED','سبب إيقاف المورد مطلوب');const updated=clone(supplier);updated.status=status;updated.statusHistory=[...(supplier.statusHistory||[]),{status,reason,at:timestamp,actor}];return {ok:true,supplier:updated};
}
export function supplierQuote({supplierId,productId,unitCost,currency='YER',validUntil='',minimumQuantity=1,leadDays=null,quotedAt=new Date().toISOString()}={}){
 if(!validId(supplierId)||!validId(productId)||!bounded(unitCost,0,Number.MAX_SAFE_INTEGER)||!bounded(minimumQuantity,1,Number.MAX_SAFE_INTEGER)||(leadDays!==null&&!bounded(leadDays,0,3650)))return fail('INVALID_QUOTE','بيانات عرض السعر غير صحيحة');if(validUntil&&(!/^\d{4}-\d{2}-\d{2}$/.test(validUntil)||validUntil<quotedAt.slice(0,10)))return fail('INVALID_VALIDITY','تاريخ صلاحية عرض السعر غير صحيح');return {ok:true,quote:{supplierId,productId,unitCost:num(unitCost),currency,validUntil,minimumQuantity:num(minimumQuantity),leadDays:leadDays===null?null:num(leadDays),quotedAt}};
}
export function compareSupplierQuotes(quotes,{productId,quantity=1,currency=null,asOf=new Date().toISOString().slice(0,10)}={}){
 if(!Array.isArray(quotes)||!validId(productId)||!bounded(quantity,1,Number.MAX_SAFE_INTEGER))return fail('INVALID_COMPARISON','بيانات المقارنة غير صحيحة');const eligible=quotes.filter(q=>q?.productId===productId&&num(q.unitCost)>=0&&num(q.minimumQuantity)<=num(quantity)&&(!q.validUntil||q.validUntil>=asOf)&&(!currency||q.currency===currency));if(!eligible.length)return {ok:true,quotes:[],bestPrice:null,lowestCost:null};const sorted=[...eligible].sort((a,b)=>num(a.unitCost)-num(b.unitCost)||(num(a.leadDays??9999)-num(b.leadDays??9999)));return {ok:true,quotes:sorted,bestPrice:sorted[0],lowestCost:sorted[0].unitCost};
}
export function supplierPerformance(supplierId,{deliveries=[],returns=[],evaluations=[]}={}){
 if(!validId(supplierId))return fail('INVALID_SUPPLIER','معرف المورد مطلوب');const ds=deliveries.filter(d=>d.supplierId===supplierId),rs=returns.filter(r=>r.supplierId===supplierId),es=evaluations.filter(e=>e.supplierId===supplierId&&bounded(e.score,1,5));const delivered=ds.filter(d=>d.deliveredAt),onTime=ds.filter(d=>d.deliveredAt&&d.expectedAt&&d.deliveredAt<=d.expectedAt).length,late=ds.filter(d=>d.deliveredAt&&d.expectedAt&&d.deliveredAt>d.expectedAt).length,returnUnits=rs.reduce((s,r)=>s+Math.max(0,num(r.quantity)||0),0),receivedUnits=ds.reduce((s,d)=>s+Math.max(0,num(d.quantity)||0),0),avgScore=es.length?es.reduce((s,e)=>s+num(e.score),0)/es.length:null;
 return {supplierId,deliveryCount:ds.length,completedDeliveries:delivered.length,onTimeDeliveries:onTime,lateDeliveries:late,onTimeRate:delivered.length?onTime/delivered.length:null,returnCount:rs.length,returnedUnits:returnUnits,receivedUnits,returnRate:receivedUnits>0?returnUnits/receivedUnits:null,evaluationCount:es.length,averageScore:avgScore};
}
export function supplierRanking(suppliers=[],metricsBySupplier={}){
 return suppliers.filter(s=>s&&s.status==='active').map(s=>{const m=metricsBySupplier[s.id]||{},scoreComponents=[];if(m.onTimeRate!==null&&Number.isFinite(m.onTimeRate))scoreComponents.push(m.onTimeRate*40);if(m.averageScore!==null&&Number.isFinite(m.averageScore))scoreComponents.push((m.averageScore/5)*40);if(m.returnRate!==null&&Number.isFinite(m.returnRate))scoreComponents.push(Math.max(0,20*(1-m.returnRate)));const score=scoreComponents.length?scoreComponents.reduce((a,b)=>a+b,0):null;return {supplierId:s.id,name:s.name,score,metrics:m};}).sort((a,b)=>(b.score??-1)-(a.score??-1));
}
export function supplierPurchasingHistory(supplierId,purchaseOrders=[]){
 if(!validId(supplierId))return fail('INVALID_SUPPLIER','معرف المورد مطلوب');const orders=purchaseOrders.filter(o=>o.supplierId===supplierId);return {supplierId,orderCount:orders.length,totalOrdered:orders.reduce((s,o)=>s+(Number(o.total)||0),0),totalPaid:orders.reduce((s,o)=>s+(Number(o.paidAmount)||0),0),outstanding:orders.reduce((s,o)=>s+Math.max(0,(Number(o.supplierInvoice?.amount)||0)-(Number(o.paidAmount)||0)),0),products:[...new Set(orders.flatMap(o=>o.items||[]).map(i=>i.productId).filter(Boolean))],lastOrderAt:orders.map(o=>o.createdAt).filter(Boolean).sort().at(-1)||null};
}
