const n = v => Number.isFinite(Number(v)) ? Number(v) : 0;
const dateOf = v => { const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d; };
export function invoiceBalance(invoice, payments = []) {
  const paid = payments.filter(p => p.invoiceId === invoice.id).reduce((s,p)=>s+n(p.amount),0);
  return { total:n(invoice.total), paid, balance:Math.max(0,n(invoice.total)-paid), overpaid:Math.max(0,paid-n(invoice.total)) };
}
export function validatePayment({amount, invoice, payments=[]}) {
  const value=n(amount);
  if (!invoice) return {valid:false, reason:'invoice_missing'};
  if (!Number.isFinite(Number(amount)) || value<=0) return {valid:false, reason:'invalid_amount'};
  const balance=invoiceBalance(invoice,payments).balance;
  if(value>balance) return {valid:false,reason:'exceeds_balance',balance};
  return {valid:true,balance,remaining:balance-value};
}
export function customerStatement(customer, invoices=[], payments=[]) {
  const rows=invoices.filter(i=>i.customer===customer).map(i=>{
    const linked=payments.filter(p=>p.invoiceId===i.id);
    const b=invoiceBalance(i,payments);
    return {invoiceId:i.id,date:i.date,total:b.total,paid:b.paid,balance:b.balance,payments:linked};
  }).sort((a,b)=>(dateOf(a.date)?.getTime()||0)-(dateOf(b.date)?.getTime()||0));
  return {customer,invoiceCount:rows.length,total:rows.reduce((s,r)=>s+r.total,0),paid:rows.reduce((s,r)=>s+r.paid,0),balance:rows.reduce((s,r)=>s+r.balance,0),rows};
}
export function receivablesAging(invoices=[], payments=[], asOf=new Date()) {
  const buckets={current:0,days1to30:0,days31to60:0,days61to90:0,over90:0,invalidDate:0};
  for(const invoice of invoices){const balance=invoiceBalance(invoice,payments).balance;if(balance<=0)continue;const date=dateOf(invoice.date);if(!date){buckets.invalidDate+=balance;continue;}const days=Math.max(0,Math.floor((asOf-date)/(86400000)));
    if(days===0)buckets.current+=balance;else if(days<=30)buckets.days1to30+=balance;else if(days<=60)buckets.days31to60+=balance;else if(days<=90)buckets.days61to90+=balance;else buckets.over90+=balance;
  }
  return {...buckets,total:Object.values(buckets).reduce((s,v)=>s+v,0)};
}
export function supplierBalance(purchase, supplierPayments=[]) {
  const paid=supplierPayments.filter(p=>p.purchaseId===purchase.id).reduce((s,p)=>s+n(p.amount),0);
  return {total:n(purchase.total),paid,balance:Math.max(0,n(purchase.total)-paid),overpaid:Math.max(0,paid-n(purchase.total))};
}
export function validateSupplierPayment({amount,purchase,supplierPayments=[]}) {
  const value=n(amount);if(!purchase)return {valid:false,reason:'purchase_missing'};if(!Number.isFinite(Number(amount))||value<=0)return {valid:false,reason:'invalid_amount'};
  const balance=supplierBalance(purchase,supplierPayments).balance;if(value>balance)return {valid:false,reason:'exceeds_balance',balance};return {valid:true,balance,remaining:balance-value};
}
export function financialSummary(invoices=[],payments=[],purchases=[],supplierPayments=[]) {
  const receivable=invoices.reduce((s,i)=>s+invoiceBalance(i,payments).balance,0);
  const collected=payments.reduce((s,p)=>s+n(p.amount),0);
  const payable=purchases.reduce((s,p)=>s+supplierBalance(p,supplierPayments).balance,0);
  const paidSuppliers=supplierPayments.reduce((s,p)=>s+n(p.amount),0);
  return {receivable,collected,payable,paidSuppliers,invoicesTotal:invoices.reduce((s,i)=>s+n(i.total),0),purchaseTotal:purchases.reduce((s,p)=>s+n(p.total),0)};
}
