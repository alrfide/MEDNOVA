import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTrialBalance, buildProfitAndLoss, buildBalanceSheet, buildCashFlow, buildAging, buildInventoryReconciliation } from '../apps/api/src/services/financialReports.mjs';

test('stage36 trial balance aggregates accounts and detects balanced totals',()=>{
 const report=buildTrialBalance([{account_code:'1000',account_name:'Cash',debit:'100',credit:'0'},{account_code:'1000',account_name:'Cash',debit:'0',credit:'20'},{account_code:'2000',account_name:'Payables',debit:'0',credit:'80'}]);
 assert.equal(report.items.length,2); assert.equal(report.total_debit,80); assert.equal(report.total_credit,80); assert.equal(report.items[0].debit_turnover,100); assert.equal(report.items[0].credit_turnover,20); assert.equal(report.balanced,true); assert.equal(report.items[0].net_debit,80);
});
test('stage36 profit and loss calculates revenue less expenses',()=>{
 assert.deepEqual(buildProfitAndLoss([{account_type:'revenue',credit:1000,debit:0},{account_type:'expense',debit:250,credit:0},{account_type:'expense',debit:50,credit:0}]),{revenue:1000,expenses:300,net_profit:700});
});
test('stage36 balance sheet includes current period profit in equity',()=>{
 const result=buildBalanceSheet([{account_type:'asset',normal_balance:'debit',debit:1500,credit:0},{account_type:'liability',normal_balance:'credit',debit:0,credit:300},{account_type:'equity',normal_balance:'credit',debit:0,credit:500},{account_type:'revenue',normal_balance:'credit',debit:0,credit:1000},{account_type:'expense',normal_balance:'debit',debit:300,credit:0}]);
 assert.equal(result.assets,1500); assert.equal(result.current_period_profit,700); assert.equal(result.liabilities_and_equity,1500); assert.equal(result.balanced,true);
});
test('stage36 cash flow separates cash and bank inflows and outflows',()=>{
 const result=buildCashFlow([{account_code:'1000',account_name:'Cash',debit:500,credit:120},{account_code:'1200',account_name:'Inventory',debit:900,credit:0}]);
 assert.equal(result.inflow,500); assert.equal(result.outflow,120); assert.equal(result.net,380); assert.equal(result.items.length,1);
});
test('stage36 aging buckets outstanding balances by invoice age',()=>{
 const report=buildAging([{invoice_no:'A',total:100,paid:20,issued_at:'2026-10-01T00:00:00Z'},{invoice_no:'B',total:50,paid:0,issued_at:'2026-11-20T00:00:00Z'},{invoice_no:'C',total:30,paid:30,issued_at:'2026-09-01T00:00:00Z'}],new Date('2026-11-22T12:00:00Z'));
 assert.equal(report.total,130); assert.equal(report.buckets.days_31_60,80); assert.equal(report.buckets.days_1_30,50); assert.equal(report.items.length,2);
});
test('stage36 inventory reconciliation compares valued stock with GL inventory',()=>{
 const report=buildInventoryReconciliation([{quantity:10,unit_cost:4},{quantity:5,unit_cost:6}],70);
 assert.equal(report.inventory_value,70); assert.equal(report.difference,0); assert.equal(report.reconciled,true); assert.equal(report.items[0].stock_value,40);
});
