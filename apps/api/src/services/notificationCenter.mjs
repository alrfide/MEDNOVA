export const notificationRoles = ['admin','accountant','warehouse','sales'];
export const notificationPriorities = ['low','medium','high','critical'];
const validTypes = ['stock_low','expiry_near','expiry_overdue','order_new','order_delayed','invoice_overdue','payment_pending','purchase_pending'];
export function normalizeAlert(input) {
  if (!input || !validTypes.includes(input.type)) throw new Error('INVALID_NOTIFICATION_TYPE');
  if (!notificationPriorities.includes(input.priority)) throw new Error('INVALID_NOTIFICATION_PRIORITY');
  const title=String(input.title||'').trim(), message=String(input.message||'').trim(), dedupeKey=String(input.dedupeKey||'').trim();
  if(!title||!message||!dedupeKey) throw new Error('INVALID_NOTIFICATION_CONTENT');
  const audienceRoles=[...new Set((input.audienceRoles||['admin']).filter(r=>notificationRoles.includes(r)))];
  if(!audienceRoles.length) throw new Error('INVALID_NOTIFICATION_AUDIENCE');
  return {type:input.type,title,message,priority:input.priority,source:input.source||null,dedupeKey,audienceRoles};
}
export function buildOperationalAlerts({stock=[],batches=[],orders=[],invoices=[],payments=[],purchases=[],threshold=10,daysToExpiry=90,overdueDays=30,now=new Date()}={}) {
 const alerts=[]; const add=(a)=>alerts.push(normalizeAlert(a));
 for(const s of stock) if(Number(s.quantity)<=threshold) add({type:'stock_low',title:'انخفاض المخزون',message:`${s.product_name} — ${s.warehouse_name}: المتاح ${s.quantity}`,priority:Number(s.quantity)<=0?'critical':'high',source:s.warehouse_name,dedupeKey:`stock:${s.warehouse_id}:${s.batch_id}`,audienceRoles:['admin','warehouse']});
 for(const b of batches){if(!b.expiry_date)continue;const days=Math.ceil((new Date(b.expiry_date)-now)/86400000);if(days<=daysToExpiry)add({type:days<0?'expiry_overdue':'expiry_near',title:days<0?'دفعة منتهية الصلاحية':'اقتراب انتهاء الصلاحية',message:`${b.product_name} — التشغيلة ${b.batch_no}: ${days<0?`منتهية منذ ${Math.abs(days)} يوم`:`تنتهي خلال ${days} يوم`}`,priority:days<0?'critical':days<=30?'high':'medium',source:b.warehouse_name,dedupeKey:`expiry:${b.batch_id}:${b.warehouse_id}:${b.expiry_date}`,audienceRoles:['admin','warehouse']});}
 for(const o of orders)add({type:o.age_days>=2?'order_delayed':'order_new',title:o.age_days>=2?'طلب بيع متأخر':'طلب بيع جديد',message:`الطلب ${o.order_no} — الحالة ${o.status} — منذ ${o.age_days} يوم`,priority:o.age_days>=2?'high':'medium',source:'المبيعات',dedupeKey:`order:${o.id}:${o.status}`,audienceRoles:['admin','sales','warehouse']});
 for(const i of invoices)add({type:'invoice_overdue',title:'فاتورة متأخرة السداد',message:`الفاتورة ${i.invoice_no}: المتبقي ${i.balance} — عمرها ${i.age_days} يوم`,priority:i.age_days>=60?'critical':'high',source:'المالية',dedupeKey:`invoice:${i.id}:${i.balance}`,audienceRoles:['admin','accountant']});
 for(const p of payments)add({type:'payment_pending',title:'دفعة بانتظار المراجعة',message:`دفعة بقيمة ${p.amount} للفاتورة ${p.invoice_no}`,priority:'high',source:'المالية',dedupeKey:`payment:${p.id}`,audienceRoles:['admin','accountant']});
 for(const p of purchases)add({type:'purchase_pending',title:'أمر شراء يحتاج متابعة',message:`أمر الشراء ${p.order_no} — الحالة ${p.status}`,priority:'medium',source:'المشتريات',dedupeKey:`purchase:${p.id}:${p.status}`,audienceRoles:['admin','warehouse']});
 return alerts;
}
