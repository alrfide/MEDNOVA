const n=v=>Number.isFinite(Number(v))?Number(v):0;
export function buildExecutiveDashboard({summary={},salesTrend=[],topProducts=[],warehouseStock=[]}={}){
 const sales=summary.sales||{},purchases=summary.purchases||{},orders=summary.orders||{},stock=summary.stock||{},expiry=summary.expiry||{};
 const trend=(Array.isArray(salesTrend)?salesTrend:[]).map(x=>({day:String(x.day),sales:n(x.sales),invoiceCount:n(x.invoice_count)}));
 const warehouses=(Array.isArray(warehouseStock)?warehouseStock:[]).map(x=>({id:x.id,code:x.code,name:x.name,units:n(x.units),batches:n(x.batches)}));
 const products=(Array.isArray(topProducts)?topProducts:[]).map(x=>({id:x.id,sku:x.sku,name:x.name,quantity:n(x.quantity),revenue:n(x.revenue)}));
 return {kpis:{sales:n(sales.total),salesInvoices:n(sales.invoice_count),purchases:n(purchases.total),purchaseInvoices:n(purchases.invoice_count),receivables:n(summary.receivables?.total),payables:n(summary.payables?.total),pendingOrders:n(orders.pending),deliveredOrders:n(orders.delivered),activeProducts:n(stock.product_count),stockUnits:n(stock.units),expiredBatches:n(expiry.expired),expiringBatches:n(expiry.expiring)},salesTrend:trend,topProducts:products,warehouses};
}
