import { query } from './pool.js';

const range=(from?:string,to?:string)=>[from||'1900-01-01',to||'2999-12-31'];
export const executiveDashboardRepository={
 summary:async(from?:string,to?:string)=>{
  const [a,b]=range(from,to);
  const [sales,purchases,receivables,payables,orders,stock,expiry]=await Promise.all([
   query(`SELECT COUNT(*)::int AS invoice_count,COALESCE(SUM(total),0)::numeric AS total FROM invoices WHERE type='sales' AND status<>'void' AND issued_at >= $1::date AND issued_at < ($2::date + INTERVAL '1 day')`,[a,b]),
   query(`SELECT COUNT(*)::int AS invoice_count,COALESCE(SUM(total),0)::numeric AS total FROM invoices WHERE type='purchase' AND status<>'void' AND issued_at >= $1::date AND issued_at < ($2::date + INTERVAL '1 day')`,[a,b]),
   query(`SELECT COALESCE(SUM(total-paid),0)::numeric AS total FROM invoices WHERE type='sales' AND status IN ('unpaid','partial') AND status<>'void' AND issued_at < ($1::date + INTERVAL '1 day')`,[b]),
   query(`SELECT COALESCE(SUM(total-paid),0)::numeric AS total FROM invoices WHERE type='purchase' AND status IN ('unpaid','partial') AND status<>'void' AND issued_at < ($1::date + INTERVAL '1 day')`,[b]),
   query(`SELECT COUNT(*) FILTER (WHERE status IN ('submitted','confirmed','picking'))::int AS pending,COUNT(*) FILTER (WHERE status='delivered')::int AS delivered FROM sales_orders WHERE created_at >= $1::date AND created_at < ($2::date + INTERVAL '1 day')`,[a,b]),
   query(`SELECT COUNT(DISTINCT p.id)::int AS product_count,COALESCE(SUM(sb.quantity),0)::numeric AS units,COUNT(*) FILTER (WHERE sb.quantity=0)::int AS zero_balance_rows FROM products p LEFT JOIN batches bt ON bt.product_id=p.id LEFT JOIN stock_balances sb ON sb.batch_id=bt.id WHERE p.active=true`,[]),
   query(`SELECT COUNT(*) FILTER (WHERE expiry_date<CURRENT_DATE)::int AS expired,COUNT(*) FILTER (WHERE expiry_date>=CURRENT_DATE AND expiry_date<CURRENT_DATE+INTERVAL '90 days')::int AS expiring FROM batches WHERE expiry_date IS NOT NULL`,[])
  ]);
  return {sales:sales.rows[0],purchases:purchases.rows[0],receivables:receivables.rows[0],payables:payables.rows[0],orders:orders.rows[0],stock:stock.rows[0],expiry:expiry.rows[0]};
 },
 salesTrend:async(from?:string,to?:string)=>{const [a,b]=range(from,to);return (await query(`SELECT issued_at::date AS day,COUNT(*)::int AS invoice_count,COALESCE(SUM(total),0)::numeric AS sales FROM invoices WHERE type='sales' AND status<>'void' AND issued_at >= $1::date AND issued_at < ($2::date + INTERVAL '1 day') GROUP BY issued_at::date ORDER BY day`,[a,b])).rows;},
 topProducts:async(from?:string,to?:string,limit=5)=>{const [a,b]=range(from,to);return (await query(`SELECT p.id,p.sku,p.name,SUM(sol.quantity)::numeric AS quantity,SUM(sol.quantity*sol.unit_price)::numeric AS revenue FROM sales_order_lines sol JOIN sales_orders so ON so.id=sol.order_id JOIN products p ON p.id=sol.product_id WHERE so.status<>'cancelled' AND so.created_at >= $1::date AND so.created_at < ($2::date + INTERVAL '1 day') GROUP BY p.id,p.sku,p.name ORDER BY revenue DESC LIMIT $3`,[a,b,Math.max(1,Math.min(Number(limit)||5,20))])).rows;},
 warehouseStock:async()=> (await query(`SELECT w.id,w.code,w.name,COALESCE(SUM(sb.quantity),0)::numeric AS units,COUNT(DISTINCT sb.batch_id)::int AS batches FROM warehouses w LEFT JOIN stock_balances sb ON sb.warehouse_id=w.id GROUP BY w.id,w.code,w.name ORDER BY w.name`)).rows
};
