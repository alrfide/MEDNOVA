import { DEFAULT_CHART, postJournalEntry } from './accounting.mjs';
const n = v => Number.isFinite(Number(v)) ? Number(v) : 0;
const money = v => Math.round(n(v) * 100) / 100;
const make = (id,date,description,lines,meta={}) => ({id,date,description,sourceType:meta.sourceType,sourceId:meta.sourceId,lines});
const line = (accountCode,debit=0,credit=0,memo='') => ({accountCode,debit:money(debit),credit:money(credit),memo});
function validateSource({id,date,description,amount}) {
 if(!id)return {valid:false,reason:'source_id_required'};
 if(!date || Number.isNaN(new Date(date).getTime()))return {valid:false,reason:'invalid_date'};
 if(!description?.trim())return {valid:false,reason:'description_required'};
 if(!Number.isFinite(Number(amount)) || n(amount)<=0)return {valid:false,reason:'invalid_amount'};
 return {valid:true};
}
function finish(draft,existing=[],accounts=DEFAULT_CHART){
 const posted=postJournalEntry(draft,existing,accounts);
 return posted.valid?{valid:true,entry:{...posted.entry,sourceType:draft.sourceType,sourceId:draft.sourceId}}:posted;
}
export function journalizeSalesInvoice(invoice,{existing=[],accounts=DEFAULT_CHART}={}){
 const total=money(invoice?.total),cost=money(invoice?.costOfGoods);
 const v=validateSource({id:invoice?.id,date:invoice?.date,description:invoice?.description||`فاتورة مبيعات ${invoice?.id}`,amount:total});if(!v.valid)return v;
 if(cost<0)return {valid:false,reason:'invalid_cost'};
 const lines=[line('1100',total,0,'إثبات ذمم العميل'),line('4000',0,total,'إثبات إيراد المبيعات')];
 if(cost>0)lines.push(line('5000',cost,0,'تكلفة البضاعة المباعة'),line('1200',0,cost,'تخفيض المخزون'));
 const draft=make(`SI-${invoice.id}`,invoice.date,`ترحيل فاتورة مبيعات ${invoice.id}`,lines,{sourceType:'sales_invoice',sourceId:invoice.id});return finish(draft,existing,accounts);
}
export function journalizeCustomerPayment(payment,{existing=[],accounts=DEFAULT_CHART}={}){
 const v=validateSource({id:payment?.id,date:payment?.date,description:payment?.description||`تحصيل العميل ${payment?.id}`,amount:payment?.amount});if(!v.valid)return v;
 const cashAccount=payment?.method==='bank'?'1010':'1000';const draft=make(`CP-${payment.id}`,payment.date,`تحصيل ${payment.id}`,[line(cashAccount,payment.amount,0,'إيداع التحصيل'),line('1100',0,payment.amount,'تخفيض ذمم العميل')],{sourceType:'customer_payment',sourceId:payment.id});return finish(draft,existing,accounts);
}
export function journalizePurchase(purchase,{existing=[],accounts=DEFAULT_CHART}={}){
 const v=validateSource({id:purchase?.id,date:purchase?.date,description:purchase?.description||`فاتورة شراء ${purchase?.id}`,amount:purchase?.total});if(!v.valid)return v;
 const draft=make(`PI-${purchase.id}`,purchase.date,`ترحيل فاتورة شراء ${purchase.id}`,[line('1200',purchase.total,0,'إضافة المخزون'),line('2000',0,purchase.total,'إثبات ذمم المورد')],{sourceType:'purchase_invoice',sourceId:purchase.id});return finish(draft,existing,accounts);
}
export function journalizeSupplierPayment(payment,{existing=[],accounts=DEFAULT_CHART}={}){
 const v=validateSource({id:payment?.id,date:payment?.date,description:payment?.description||`سداد المورد ${payment?.id}`,amount:payment?.amount});if(!v.valid)return v;
 const cashAccount=payment?.method==='bank'?'1010':'1000';const draft=make(`SP-${payment.id}`,payment.date,`سداد ${payment.id}`,[line('2000',payment.amount,0,'تخفيض ذمم المورد'),line(cashAccount,0,payment.amount,'صرف مبلغ السداد')],{sourceType:'supplier_payment',sourceId:payment.id});return finish(draft,existing,accounts);
}
export function journalizeExpense(expense,{existing=[],accounts=DEFAULT_CHART}={}){
 const v=validateSource({id:expense?.id,date:expense?.date,description:expense?.description,amount:expense?.amount});if(!v.valid)return v;
 const draft=make(`EX-${expense.id}`,expense.date,`مصروف: ${expense.description}`,[line(expense.accountCode||'5100',expense.amount,0,expense.description),line(expense.method==='bank'?'1010':'1000',0,expense.amount,'صرف المصروف')],{sourceType:'expense',sourceId:expense.id});return finish(draft,existing,accounts);
}
export function batchJournalize(transactions=[],options={}){
 let existing=[...(options.existing||[])];const results=[];
 for(const tx of transactions){const type=tx.type;const payload=tx.data||{};let result;
  if(type==='sales_invoice')result=journalizeSalesInvoice(payload,{...options,existing});
  else if(type==='customer_payment')result=journalizeCustomerPayment(payload,{...options,existing});
  else if(type==='purchase_invoice')result=journalizePurchase(payload,{...options,existing});
  else if(type==='supplier_payment')result=journalizeSupplierPayment(payload,{...options,existing});
  else if(type==='expense')result=journalizeExpense(payload,{...options,existing});
  else result={valid:false,reason:'unsupported_transaction_type'};
  results.push({type,sourceId:payload.id,...result});if(result.valid)existing.push(result.entry);
 }
 return {results,posted:results.filter(r=>r.valid).length,rejected:results.filter(r=>!r.valid).length,entries:existing};
}
