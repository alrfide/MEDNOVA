const round = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const positive = n => Number.isFinite(Number(n)) && Number(n) > 0;
export function buildJournal({sourceType,sourceId,date=new Date().toISOString(),description,lines}) {
  if(!sourceType || !sourceId || !description || !Array.isArray(lines) || lines.length<2) throw new Error('JOURNAL_SOURCE_INVALID');
  const normalized=lines.map(l=>({accountCode:String(l.accountCode),debit:round(l.debit||0),credit:round(l.credit||0),memo:l.memo||''}));
  if(normalized.some(l=>!l.accountCode || l.debit<0 || l.credit<0 || (l.debit>0)===(l.credit>0))) throw new Error('JOURNAL_LINE_INVALID');
  const debit=round(normalized.reduce((s,l)=>s+l.debit,0)),credit=round(normalized.reduce((s,l)=>s+l.credit,0));
  if(debit<=0 || debit!==credit) throw new Error('JOURNAL_UNBALANCED');
  return {sourceType,sourceId,date,description,lines:normalized,totalDebit:debit,totalCredit:credit};
}
export const purchaseReceiptJournal=(x)=>{const amount=round(x.lines.reduce((s,l)=>s+Number(l.quantity)*Number(l.unitCost),0));if(!positive(amount))throw new Error('PURCHASE_COST_INVALID');return buildJournal({sourceType:'purchase_receipt',sourceId:x.purchaseOrderId,description:`إثبات استلام مشتريات ${x.purchaseOrderId}`,lines:[{accountCode:'1200',debit:amount,memo:'زيادة المخزون'},{accountCode:'2000',credit:amount,memo:'ذمم المورد'}]});};
export const salesCostJournal=(x)=>{const cost=round(x.allocations.reduce((s,l)=>s+Number(l.quantity)*Number(l.unitCost),0));if(!positive(cost))return null;return buildJournal({sourceType:'sales_fulfillment',sourceId:x.salesOrderId,description:`تكلفة بضاعة مباعة ${x.salesOrderId}`,lines:[{accountCode:'5000',debit:cost,memo:'تكلفة البضاعة المباعة'},{accountCode:'1200',credit:cost,memo:'تخفيض المخزون'}]});};
export const customerPaymentJournal=(x)=>{if(!positive(x.amount))throw new Error('PAYMENT_AMOUNT_INVALID');return buildJournal({sourceType:'customer_payment',sourceId:x.paymentId,description:`تحصيل العميل ${x.paymentId}`,lines:[{accountCode:x.method==='bank'?'1010':'1000',debit:x.amount,memo:'استلام دفعة'},{accountCode:'1100',credit:x.amount,memo:'تخفيض ذمم العملاء'}]});};
export const salesInvoiceJournal=(x)=>{if(!positive(x.total))throw new Error('INVOICE_AMOUNT_INVALID');return buildJournal({sourceType:'sales_invoice',sourceId:x.invoiceId,date:x.date||new Date().toISOString(),description:`فاتورة مبيعات ${x.invoiceId}`,lines:[{accountCode:'1100',debit:x.total,memo:'ذمم العملاء'},{accountCode:'4000',credit:x.total,memo:'إيرادات المبيعات'}]});};
export const supplierInvoiceJournal=(x)=>{if(!positive(x.amount))throw new Error('PURCHASE_AMOUNT_INVALID');return buildJournal({sourceType:'purchase_invoice',sourceId:x.invoiceId,description:`فاتورة مشتريات ${x.invoiceId}`,lines:[{accountCode:'1200',debit:x.amount},{accountCode:'2000',credit:x.amount}]});};
export const supplierPaymentJournal=(x)=>{if(!positive(x.amount))throw new Error('SUPPLIER_PAYMENT_INVALID');return buildJournal({sourceType:'supplier_payment',sourceId:x.paymentId,description:`سداد مورد ${x.paymentId}`,lines:[{accountCode:'2000',debit:x.amount},{accountCode:x.method==='bank'?'1010':'1000',credit:x.amount}]});};
