const finite = v => Number.isFinite(Number(v)) ? Number(v) : 0;
const validDate = v => !Number.isNaN(new Date(v).getTime());
export const DEFAULT_CHART = [
  {code:'1000',name:'الصندوق',type:'asset',normal:'debit'},
  {code:'1010',name:'البنك',type:'asset',normal:'debit'},
  {code:'1100',name:'ذمم العملاء',type:'asset',normal:'debit'},
  {code:'1200',name:'المخزون',type:'asset',normal:'debit'},
  {code:'2000',name:'ذمم الموردين',type:'liability',normal:'credit'},
  {code:'3000',name:'رأس المال',type:'equity',normal:'credit'},
  {code:'4000',name:'إيرادات المبيعات',type:'revenue',normal:'credit'},
  {code:'5000',name:'تكلفة البضاعة المباعة',type:'expense',normal:'debit'},
  {code:'5100',name:'مصروفات تشغيلية',type:'expense',normal:'debit'}
];
export function validateJournalEntry(entry, accounts=DEFAULT_CHART) {
  if(!entry || !entry.id) return {valid:false,reason:'entry_id_required'};
  if(!validDate(entry.date)) return {valid:false,reason:'invalid_date'};
  if(!Array.isArray(entry.lines) || entry.lines.length<2) return {valid:false,reason:'minimum_two_lines'};
  const codes=new Set(accounts.map(a=>a.code));
  let debit=0,credit=0;
  for(const line of entry.lines){
    if(!codes.has(line.accountCode)) return {valid:false,reason:'unknown_account',accountCode:line.accountCode};
    const d=finite(line.debit),c=finite(line.credit);
    if(d<0||c<0) return {valid:false,reason:'negative_amount'};
    if((d>0&&c>0)||(d===0&&c===0)) return {valid:false,reason:'line_must_have_one_side'};
    debit+=d;credit+=c;
  }
  if(Math.round(debit*100)!==Math.round(credit*100)) return {valid:false,reason:'unbalanced',debit,credit};
  if(!entry.description?.trim()) return {valid:false,reason:'description_required'};
  return {valid:true,debit,credit};
}
export function postJournalEntry(entry, existing=[], accounts=DEFAULT_CHART) {
  if(existing.some(e=>e.id===entry?.id)) return {valid:false,reason:'duplicate_entry_id'};
  const validation=validateJournalEntry(entry,accounts);
  if(!validation.valid)return validation;
  return {valid:true,entry:{...entry,status:'posted',postedAt:entry.postedAt||new Date().toISOString(),lines:entry.lines.map(l=>({...l,debit:finite(l.debit),credit:finite(l.credit)})),totalDebit:validation.debit,totalCredit:validation.credit}};
}
export function accountLedger(accountCode, entries=[], accounts=DEFAULT_CHART) {
  const account=accounts.find(a=>a.code===accountCode);
  if(!account)return {account:null,rows:[],debit:0,credit:0,balance:0};
  const rows=[];let debit=0,credit=0;
  for(const e of entries.filter(e=>e.status==='posted').sort((a,b)=>new Date(a.date)-new Date(b.date))){
    for(const line of e.lines||[]){if(line.accountCode!==accountCode)continue;const d=finite(line.debit),c=finite(line.credit);debit+=d;credit+=c;rows.push({entryId:e.id,date:e.date,description:e.description,debit:d,credit:c,balance:account.normal==='debit'?debit-credit:credit-debit});}
  }
  return {account,rows,debit,credit,balance:account.normal==='debit'?debit-credit:credit-debit};
}
export function trialBalance(entries=[], accounts=DEFAULT_CHART) {
  const rows=accounts.map(a=>{const l=accountLedger(a.code,entries,accounts);return {...a,debit:l.debit,credit:l.credit,net:l.balance,trialDebit:a.normal==='debit'?Math.max(0,l.balance):Math.max(0,-l.balance),trialCredit:a.normal==='credit'?Math.max(0,l.balance):Math.max(0,-l.balance)};});
  const debit=rows.reduce((s,r)=>s+r.trialDebit,0),credit=rows.reduce((s,r)=>s+r.trialCredit,0);
  return {rows,totalDebit:debit,totalCredit:credit,balanced:Math.round(debit*100)===Math.round(credit*100)};
}
export function reverseJournalEntry(entry,{id,date,description}={}) {
  if(!entry||entry.status!=='posted')return {valid:false,reason:'entry_not_posted'};
  if(!id||!validDate(date))return {valid:false,reason:'reversal_id_and_date_required'};
  return {valid:true,entry:{id,date,description:description||`عكس القيد ${entry.id}`,status:'draft',reversalOf:entry.id,lines:entry.lines.map(l=>({accountCode:l.accountCode,debit:finite(l.credit),credit:finite(l.debit),memo:`عكس: ${l.memo||''}`}))}};
}
