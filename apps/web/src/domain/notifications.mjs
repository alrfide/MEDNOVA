export const notificationTypes = ['stock_low','expiry_near','order_new','order_approval','order_ready','invoice_unpaid','collection_overdue','purchase_received','transfer_created'];
export const notificationPriorities = ['low','medium','high','critical'];
const validDate = (value) => !Number.isNaN(new Date(value).getTime());
export function createNotification(input, existing = []) {
  const errors=[];
  if(!input || !notificationTypes.includes(input.type)) errors.push('نوع الإشعار غير صحيح');
  if(!input || !String(input.title||'').trim()) errors.push('عنوان الإشعار مطلوب');
  if(!input || !String(input.message||'').trim()) errors.push('نص الإشعار مطلوب');
  if(input && input.priority && !notificationPriorities.includes(input.priority)) errors.push('درجة الأولوية غير صحيحة');
  if(input && input.date && !validDate(input.date)) errors.push('التاريخ غير صحيح');
  const key=input?.key ? String(input.key) : '';
  if(key && existing.some(n=>n.key===key && n.type===input.type)) errors.push('الإشعار مسجل مسبقًا');
  if(errors.length) return {valid:false,errors};
  return {valid:true,notification:{id:input.id||`NT-${Date.now()}-${Math.random().toString(36).slice(2,7)}`,type:input.type,title:String(input.title).trim(),message:String(input.message).trim(),priority:input.priority||'medium',date:input.date||new Date().toISOString(),key:key||null,read:Boolean(input.read),source:input.source||null}};
}
export function markNotificationRead(list,id){return list.map(n=>n.id===id?{...n,read:true}:n)}
export function markAllRead(list){return list.map(n=>({...n,read:true}))}
export function notificationSummary(list){return {total:list.length,unread:list.filter(n=>!n.read).length,critical:list.filter(n=>!n.read&&n.priority==='critical').length,high:list.filter(n=>!n.read&&n.priority==='high').length}}
export function generateInventoryAlerts({stock=[],products=[],batches=[],threshold=10,daysToExpiry=90,now=new Date()}={}){
 const alerts=[];
 for(const s of stock){if(Number(s.quantity)<=threshold){const p=products.find(x=>x.sku===s.sku);const key=`low:${s.warehouse}:${s.sku}`;const r=createNotification({type:'stock_low',key,title:'انخفاض المخزون',message:`${p?.name||s.sku}: الرصيد ${s.quantity} في ${s.warehouse}`,priority:Number(s.quantity)<=0?'critical':'high',date:now.toISOString(),source:s.warehouse});if(r.valid)alerts.push(r.notification)}}
 for(const b of batches){if(!b.expiryDate)continue;const expiry=new Date(b.expiryDate);if(!validDate(b.expiryDate))continue;const diff=Math.ceil((expiry-now)/(1000*60*60*24));if(diff<=daysToExpiry){const p=products.find(x=>x.sku===b.sku);const key=`expiry:${b.warehouse}:${b.sku}:${b.batch||''}:${b.expiryDate}`;const r=createNotification({type:'expiry_near',key,title:diff<0?'دفعة منتهية الصلاحية':'اقتراب انتهاء الصلاحية',message:`${p?.name||b.sku} — التشغيلة ${b.batch||'غير محددة'} — ${diff<0?`منتهية منذ ${Math.abs(diff)} يوم`:`تنتهي خلال ${diff} يوم`}`,priority:diff<0?'critical':diff<=30?'high':'medium',date:now.toISOString(),source:b.warehouse});if(r.valid)alerts.push(r.notification)}}
 return alerts;
}
