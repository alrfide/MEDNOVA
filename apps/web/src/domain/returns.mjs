const num=v=>Number.isFinite(Number(v))?Number(v):0;
const money=v=>Math.round(num(v)*100)/100;
const validId=v=>typeof v==='string'&&v.trim().length>0;
const clone=v=>structuredClone(v);
export const RETURN_TYPES=Object.freeze({sales:'sales_return',purchase:'purchase_return'});
export const RETURN_STATUSES=Object.freeze({draft:'draft',reviewed:'reviewed',approved:'approved',processed:'processed',rejected:'rejected'});
const transitions={draft:['reviewed','rejected'],reviewed:['approved','rejected'],approved:['processed','rejected'],processed:[],rejected:[]};
export function createReturn({id,type,sourceId,customerOrSupplierId,warehouseId,items=[],reason,createdAt=new Date().toISOString()}={}){
 if(!validId(id)||!Object.values(RETURN_TYPES).includes(type)||!validId(sourceId)||!validId(customerOrSupplierId)||!validId(warehouseId)||!Array.isArray(items)||!items.length||!validId(reason))return {ok:false,code:'INVALID_RETURN',message:'بيانات المرتجع الأساسية ناقصة أو غير صحيحة'};
 const clean=[];for(const item of items){const q=Number(item.quantity),price=Number(item.unitPrice);if(!validId(item.productId)||!Number.isFinite(q)||q<=0||!Number.isFinite(price)||price<0)return {ok:false,code:'INVALID_RETURN_ITEM',message:'بيانات صنف المرتجع غير صحيحة'};if(!validId(item.batchId))return {ok:false,code:'BATCH_REQUIRED',message:'يجب تحديد التشغيلة للمرتجع'};clean.push({productId:item.productId,batchId:item.batchId||null,batchNo:item.batchNo||null,quantity:q,unitPrice:price,lineTotal:money(q*price),condition:item.condition||'pending_inspection'});}
 return {ok:true,returnRecord:{id,type,sourceId,customerOrSupplierId,warehouseId,items:clean,total:money(clean.reduce((s,i)=>s+i.lineTotal,0)),reason,status:RETURN_STATUSES.draft,createdAt,history:[{status:'draft',at:createdAt,actor:'system'}],processedAt:null}};
}
export function transitionReturn(record,next,{actor='system',timestamp=new Date().toISOString(),note=''}={}){if(!record||!transitions[record.status])return {ok:false,code:'INVALID_RETURN',message:'سجل المرتجع غير صالح'};if(!transitions[record.status].includes(next))return {ok:false,code:'INVALID_TRANSITION',message:`انتقال غير مسموح: ${record.status} → ${next}`,returnRecord:record};const updated=clone(record);updated.status=next;updated.history=[...(updated.history||[]),{status:next,at:timestamp,actor,note}];if(next==='processed')updated.processedAt=timestamp;return {ok:true,code:'TRANSITIONED',returnRecord:updated};}
export function validateReturnAgainstSource(record,source){
 if(!record||!source)return {valid:false,reason:'source_missing'};
 if(record.type===RETURN_TYPES.sales&&source.customerId!==record.customerOrSupplierId)return {valid:false,reason:'customer_mismatch'};
 if(record.type===RETURN_TYPES.purchase&&source.supplierId!==record.customerOrSupplierId)return {valid:false,reason:'supplier_mismatch'};
 const prior=(source.returns||[]).filter(r=>r.status==='processed').flatMap(r=>r.items||[]);
 const requested=new Map();
 for(const item of record.items||[]){
  const key=`${item.productId}::${record.type===RETURN_TYPES.sales?item.batchId:'*'}`;
  requested.set(key,(requested.get(key)||0)+num(item.quantity));
 }
 for(const [key,qty] of requested){
  const [productId,batchId]=key.split('::');
  const sourceItem=(source.items||[]).find(x=>x.productId===productId&&(record.type!==RETURN_TYPES.sales||x.batchId===batchId));
  if(!sourceItem)return {valid:false,reason:'item_not_in_source',productId,batchId};
  const returned=prior.filter(x=>x.productId===productId&&(record.type!==RETURN_TYPES.sales||x.batchId===batchId)).reduce((sum,x)=>sum+num(x.quantity),0);
  if(qty+returned>num(sourceItem.quantity))return {valid:false,reason:'quantity_exceeds_source',productId,batchId,available:Math.max(0,num(sourceItem.quantity)-returned),requested:qty};
 }
 return {valid:true};
}
export function processSalesReturnInventory(record,batches,{allowRestock=false}={}){
 if(record?.type!==RETURN_TYPES.sales||record.status!=='approved')return {ok:false,code:'RETURN_NOT_APPROVED',message:'مرتجع المبيعات يجب أن يكون معتمدًا',batches};
 if(batches.some(b=>(b.processedReturnIds||[]).includes(record.id)))return {ok:false,code:'RETURN_ALREADY_PROCESSED',message:'تمت معالجة هذا المرتجع مسبقًا',batches};
 const changes=new Map();for(const item of record.items){const batch=batches.find(b=>b.id===item.batchId&&b.productId===item.productId);if(!batch)return {ok:false,code:'BATCH_NOT_FOUND',message:'التشغيلة غير موجودة',batches};if(batch.status!=='active')return {ok:false,code:'BATCH_INACTIVE',message:'التشغيلة غير نشطة',batches};const prior=changes.get(batch.id)||{batchId:batch.id,quantity:0,condition:item.condition,restock:false};prior.quantity+=num(item.quantity);prior.condition=item.condition;prior.restock=allowRestock&&item.condition==='sellable';changes.set(batch.id,prior);}
 const byId=new Map([...changes.values()].filter(c=>c.restock).map(c=>[c.batchId,c.quantity]));const updated=batches.map(b=>({...b,...(byId.has(b.id)?{remaining:num(b.remaining)+byId.get(b.id)}:{}),processedReturnIds:[...(b.processedReturnIds||[]),record.id]}));
 return {ok:true,code:'RETURN_INVENTORY_PROCESSED',message:'تمت معالجة المرتجع مع إبقاء غير الصالح خارج المخزون المتاح',batches:updated,quarantine:[...changes.values()].filter(c=>!c.restock),restocked:[...changes.values()].filter(c=>c.restock)};
}
export function processPurchaseReturn(record,batches){
 if(record?.type!==RETURN_TYPES.purchase||record.status!=='approved')return {ok:false,code:'RETURN_NOT_APPROVED',message:'مرتجع المشتريات يجب أن يكون معتمدًا',batches};
 if(batches.some(b=>(b.processedReturnIds||[]).includes(record.id)))return {ok:false,code:'RETURN_ALREADY_PROCESSED',message:'تمت معالجة هذا المرتجع مسبقًا',batches};
 const reductions=new Map();for(const item of record.items){const b=batches.find(x=>x.id===item.batchId&&x.productId===item.productId);if(!b)return {ok:false,code:'BATCH_NOT_FOUND',message:'التشغيلة غير موجودة',batches};if(b.status!=='active')return {ok:false,code:'BATCH_INACTIVE',message:'التشغيلة غير نشطة',batches};reductions.set(b.id,(reductions.get(b.id)||0)+num(item.quantity));}
 for(const [batchId,qty] of reductions){const b=batches.find(x=>x.id===batchId);if(num(b.remaining)<qty)return {ok:false,code:'INSUFFICIENT_BATCH',message:'كمية التشغيلة غير كافية للمرتجع',batches};}
 const updated=batches.map(b=>({...b,...(reductions.has(b.id)?{remaining:num(b.remaining)-reductions.get(b.id)}:{}),processedReturnIds:[...(b.processedReturnIds||[]),record.id]}));return {ok:true,code:'PURCHASE_RETURN_PROCESSED',message:'تم خصم مرتجع المشتريات من التشغيلات المحددة',batches:updated};
}
export function journalizeReturn(record,{accounts={receivable:'1100',cash:'1000',inventory:'1200',payable:'2000',salesReturns:'4010',purchaseReturns:'5010'},method='cash'}={}){if(record?.status!=='approved')return {valid:false,reason:'return_not_approved'};const total=money(record.total);if(total<=0)return {valid:false,reason:'invalid_amount'};const cashAccount=method==='bank'?'1010':accounts.cash;if(record.type===RETURN_TYPES.sales)return {valid:true,draft:{id:`SR-${record.id}`,date:record.processedAt||record.createdAt,description:`مرتجع مبيعات ${record.id}`,sourceType:'sales_return',sourceId:record.id,lines:[{accountCode:accounts.salesReturns,debit:total,credit:0},{accountCode:record.paidRefund?'cash':accounts.receivable,debit:0,credit:total}]}};if(record.type===RETURN_TYPES.purchase)return {valid:true,draft:{id:`PR-${record.id}`,date:record.processedAt||record.createdAt,description:`مرتجع مشتريات ${record.id}`,sourceType:'purchase_return',sourceId:record.id,lines:[{accountCode:accounts.payable,debit:total,credit:0},{accountCode:accounts.purchaseReturns,debit:0,credit:total}]}};return {valid:false,reason:'unsupported_return_type'};}
export function summarizeReturns(records=[]){const result={count:records.length,totalValue:money(records.reduce((s,r)=>s+num(r.total),0)),byStatus:{},sales:{count:0,total:0},purchases:{count:0,total:0}};for(const status of Object.values(RETURN_STATUSES))result.byStatus[status]=0;for(const r of records){result.byStatus[r.status]=(result.byStatus[r.status]||0)+1;if(r.type===RETURN_TYPES.sales){result.sales.count++;result.sales.total=money(result.sales.total+num(r.total));}else if(r.type===RETURN_TYPES.purchase){result.purchases.count++;result.purchases.total=money(result.purchases.total+num(r.total));}}return result;}
