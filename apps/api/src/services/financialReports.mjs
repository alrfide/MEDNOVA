const money = value => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
const sum = rows => money(rows.reduce((total, row) => total + Number(row.amount || 0), 0));

export function buildTrialBalance(rows = []) {
  const accounts = new Map();
  for (const row of rows) {
    const code = String(row.account_code);
    const item = accounts.get(code) || { account_code: code, account_name: row.account_name, debit: 0, credit: 0 };
    item.debit += Number(row.debit || 0);
    item.credit += Number(row.credit || 0);
    accounts.set(code, item);
  }
  const items = [...accounts.values()].map(item => {
    const net = money(item.debit - item.credit);
    return {
      ...item,
      debit_turnover: money(item.debit),
      credit_turnover: money(item.credit),
      debit: Math.max(0, net),
      credit: Math.max(0, -net),
      net_debit: net,
    };
  }).sort((a,b) => a.account_code.localeCompare(b.account_code));
  const totalDebit = sum(items.map(x => ({amount:x.debit})));
  const totalCredit = sum(items.map(x => ({amount:x.credit})));
  return {
    items,
    total_debit: totalDebit,
    total_credit: totalCredit,
    total_debit_turnover: sum(items.map(x => ({amount:x.debit_turnover}))),
    total_credit_turnover: sum(items.map(x => ({amount:x.credit_turnover}))),
    balanced: money(totalDebit-totalCredit) === 0,
  };
}

export function buildProfitAndLoss(rows = []) {
  const revenue = sum(rows.filter(x => x.account_type === 'revenue').map(x => ({amount:Number(x.credit||0)-Number(x.debit||0)})));
  const expenses = sum(rows.filter(x => x.account_type === 'expense').map(x => ({amount:Number(x.debit||0)-Number(x.credit||0)})));
  return { revenue, expenses, net_profit: money(revenue-expenses) };
}

export function buildBalanceSheet(rows = []) {
  const total = type => sum(rows.filter(x=>x.account_type===type).map(x=>({amount: x.normal_balance==='debit' ? Number(x.debit||0)-Number(x.credit||0) : Number(x.credit||0)-Number(x.debit||0)})));
  const assets=total('asset'), liabilities=total('liability'), equity=total('equity');
  const netProfit=buildProfitAndLoss(rows).net_profit;
  return { assets, liabilities, equity:money(equity+netProfit), current_period_profit:netProfit, liabilities_and_equity:money(liabilities+equity+netProfit), balanced:money(assets-liabilities-equity-netProfit)===0 };
}

export function buildCashFlow(rows = []) {
  const cashCodes = new Set(['1000','1010']);
  const items = rows.filter(x=>cashCodes.has(String(x.account_code))).map(x=>({account_code:String(x.account_code),account_name:x.account_name,inflow:money(x.credit ? Number(x.debit||0) : Number(x.debit||0)),outflow:money(x.credit||0),net:money(Number(x.debit||0)-Number(x.credit||0))}));
  return { items, inflow:sum(items.map(x=>({amount:x.inflow}))), outflow:sum(items.map(x=>({amount:x.outflow}))), net:sum(items.map(x=>({amount:x.net}))) };
}

export function buildAging(rows = [], asOf = new Date()) {
  const buckets = { current:0, days_1_30:0, days_31_60:0, days_61_90:0, over_90:0 };
  const date = new Date(asOf); date.setHours(0,0,0,0);
  const items = rows.map(row=>{
    const outstanding=money(Math.max(0,Number(row.total||0)-Number(row.paid||0)));
    const issued=new Date(row.issued_at); const age=Math.max(0,Math.floor((date-issued)/(24*60*60*1000)));
    const bucket=age===0?'current':age<=30?'days_1_30':age<=60?'days_31_60':age<=90?'days_61_90':'over_90';
    buckets[bucket]=money(buckets[bucket]+outstanding);
    return {...row,outstanding,age_days:age,aging_bucket:bucket};
  }).filter(x=>x.outstanding>0);
  return { as_of:date.toISOString().slice(0,10), buckets, total:sum(Object.values(buckets).map(amount=>({amount}))), items };
}

export function buildInventoryReconciliation(rows = [], ledgerBalance = 0) {
  const inventoryValue=sum(rows.map(row=>({amount:Number(row.quantity||0)*Number(row.unit_cost||0)})));
  const gl=money(ledgerBalance);
  return { inventory_value:inventoryValue, general_ledger_inventory:gl, difference:money(inventoryValue-gl), reconciled:money(inventoryValue-gl)===0, items:rows.map(row=>({...row,stock_value:money(Number(row.quantity||0)*Number(row.unit_cost||0))})) };
}
