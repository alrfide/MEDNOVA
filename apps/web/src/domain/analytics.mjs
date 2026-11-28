const num = (v) => Number.isFinite(Number(v)) ? Number(v) : 0;
const sum = (rows, fn) => rows.reduce((a, r) => a + num(fn(r)), 0);

/** Pure demo analytics. Inputs must be explicitly supplied; it never fabricates source records. */
export function buildAnalytics({ orders = [], purchases = [], stock = [], products = [], payments = [], previousOrders = [] } = {}) {
  const safeOrders = Array.isArray(orders) ? orders : [];
  const safePurchases = Array.isArray(purchases) ? purchases : [];
  const safeStock = Array.isArray(stock) ? stock : [];
  const safeProducts = Array.isArray(products) ? products : [];
  const safePayments = Array.isArray(payments) ? payments : [];
  const safePrevious = Array.isArray(previousOrders) ? previousOrders : [];
  const revenue = sum(safeOrders, o => o.total ?? (o.items || []).reduce((s, i) => s + num(i.price) * num(i.quantity), 0));
  const previousRevenue = sum(safePrevious, o => o.total ?? (o.items || []).reduce((s, i) => s + num(i.price) * num(i.quantity), 0));
  const purchaseValue = sum(safePurchases, p => p.total ?? num(p.quantity) * num(p.unitCost));
  const collected = sum(safePayments, p => p.amount);
  const grossProfit = safeOrders.reduce((total, order) => total + (order.items || []).reduce((s, item) => {
    const product = safeProducts.find(p => p.sku === item.sku);
    if (product == null || product.cost == null) return s;
    return s + (num(item.price) - num(product.cost)) * num(item.quantity);
  }, 0), 0);
  const productSales = new Map();
  for (const order of safeOrders) for (const item of order.items || []) {
    const current = productSales.get(item.sku) || { sku: item.sku, name: item.name || item.sku, quantity: 0, revenue: 0 };
    current.quantity += num(item.quantity); current.revenue += num(item.price) * num(item.quantity); productSales.set(item.sku, current);
  }
  const topProducts = [...productSales.values()].sort((a,b)=>b.quantity-a.quantity).slice(0,5);
  const slowMovers = safeProducts.map(p => ({sku:p.sku,name:p.name,stock:num(p.stock),sold:num(productSales.get(p.sku)?.quantity)}))
    .filter(p=>p.stock>0).sort((a,b)=>a.sold-b.sold).slice(0,5);
  const warehouseTotals = new Map();
  for (const row of safeStock) warehouseTotals.set(row.warehouse, (warehouseTotals.get(row.warehouse)||0)+num(row.quantity));
  const warehousePerformance = [...warehouseTotals.entries()].map(([warehouse,quantity])=>({warehouse,quantity})).sort((a,b)=>b.quantity-a.quantity);
  return { orderCount:safeOrders.length, revenue, previousRevenue, revenueChange:previousRevenue===0?null:((revenue-previousRevenue)/previousRevenue)*100,
    purchaseCount:safePurchases.length, purchaseValue, collected, grossProfit, grossProfitAvailable:safeOrders.some(o=>(o.items||[]).some(i=>safeProducts.find(p=>p.sku===i.sku)?.cost!=null)),
    receivablesEstimate:Math.max(0,revenue-collected), topProducts, slowMovers, warehousePerformance };
}
