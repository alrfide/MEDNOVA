import { query } from './pool.js';
import { buildOperationalAlerts } from '../services/notificationCenter.mjs';
const row=(r:any)=>r.rows;
export const notificationRepository={
 async scanAndCreate({threshold=10,daysToExpiry=90,overdueDays=30}={}){
  const [stock,batches,orders,invoices,payments,purchases]=await Promise.all([
   query(`SELECT sb.warehouse_id,sb.batch_id,sb.quantity,w.name AS warehouse_name,p.name AS product_name FROM stock_balances sb JOIN warehouses w ON w.id=sb.warehouse_id JOIN batches b ON b.id=sb.batch_id JOIN products p ON p.id=b.product_id WHERE sb.quantity <= $1`,[threshold]),
   query(`SELECT b.id AS batch_id,b.expiry_date,b.batch_no,p.name AS product_name,w.id AS warehouse_id,w.name AS warehouse_name FROM batches b JOIN products p ON p.id=b.product_id JOIN stock_balances sb ON sb.batch_id=b.id JOIN warehouses w ON w.id=sb.warehouse_id WHERE b.expiry_date IS NOT NULL AND b.expiry_date <= CURRENT_DATE + ($1::int * INTERVAL '1 day') AND sb.quantity>0`,[daysToExpiry]),
   query(`SELECT id,order_no,status,GREATEST(0,CURRENT_DATE-created_at::date)::int AS age_days FROM sales_orders WHERE status IN ('submitted','confirmed','picking')`,[]),
   query(`SELECT id,invoice_no,total-paid AS balance,GREATEST(0,CURRENT_DATE-issued_at::date)::int AS age_days FROM invoices WHERE type='sales' AND status IN ('unpaid','partial') AND total>paid AND issued_at < CURRENT_DATE - ($1::int * INTERVAL '1 day')`,[overdueDays]),
   query(`SELECT p.id,p.amount,i.invoice_no FROM payments p JOIN invoices i ON i.id=p.invoice_id WHERE p.status='pending_review'`,[]),
   query(`SELECT id,order_no,status FROM purchase_orders WHERE status IN ('submitted','approved','part_received')`,[])
  ]);
  const alerts=buildOperationalAlerts({stock:row(stock),batches:row(batches),orders:row(orders),invoices:row(invoices),payments:row(payments),purchases:row(purchases),threshold,daysToExpiry,overdueDays});
  let created=0;
  for(const a of alerts){const r=await query(`INSERT INTO notifications(type,title,message,priority,source,dedupe_key,audience_roles) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(dedupe_key) DO NOTHING RETURNING id`,[a.type,a.title,a.message,a.priority,a.source,a.dedupeKey,a.audienceRoles]);created+=r.rowCount||0;}
  return {scanned:alerts.length,created};
 },
 async list({userId,role,unreadOnly=false,limit=50}:{userId:string;role:string;unreadOnly?:boolean;limit?:number}){
  return row(await query(`SELECT n.id,n.type,n.title,n.message,n.priority,n.source,n.created_at,(nr.notification_id IS NOT NULL) AS read FROM notifications n LEFT JOIN notification_reads nr ON nr.notification_id=n.id AND nr.user_id=$1 WHERE n.resolved_at IS NULL AND $2=ANY(n.audience_roles) AND ($3::boolean=false OR nr.notification_id IS NULL) ORDER BY n.created_at DESC LIMIT $4`,[userId,role,unreadOnly,Math.max(1,Math.min(limit,100))]));
 },
 async markRead(id:string,userId:string,role:string){return query(`INSERT INTO notification_reads(notification_id,user_id) SELECT id,$2 FROM notifications WHERE id=$1 AND $3=ANY(audience_roles) ON CONFLICT(notification_id,user_id) DO NOTHING RETURNING notification_id`,[id,userId,role]);},
 async markAllRead(userId:string,role:string){return query(`INSERT INTO notification_reads(notification_id,user_id) SELECT n.id,$1 FROM notifications n WHERE n.resolved_at IS NULL AND $2=ANY(n.audience_roles) ON CONFLICT(notification_id,user_id) DO NOTHING`,[userId,role]);}
};
