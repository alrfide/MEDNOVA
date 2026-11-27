const SENSITIVE=/password|token|secret|authorization|credential|hash|proof|card|bank/i;
export function redactAudit(value,key=''){
 if(SENSITIVE.test(key))return '[REDACTED]';
 if(value===null||value===undefined||['string','number','boolean'].includes(typeof value))return value;
 if(Array.isArray(value))return value.slice(0,50).map(v=>redactAudit(v));
 if(typeof value==='object')return Object.fromEntries(Object.entries(value).slice(0,50).map(([k,v])=>[k,redactAudit(v,k)]));
 return String(value);
}
export function normalizeAuditFilters(input={}){
 const limit=Math.max(1,Math.min(100,Number.parseInt(input.limit,10)||50));
 const offset=Math.max(0,Number.parseInt(input.offset,10)||0);
 const from=input.from||undefined,to=input.to||undefined;
 if(from&&!/^\d{4}-\d{2}-\d{2}$/.test(from))throw new Error('INVALID_FROM_DATE');
 if(to&&!/^\d{4}-\d{2}-\d{2}$/.test(to))throw new Error('INVALID_TO_DATE');
 if(from&&to&&from>to)throw new Error('INVALID_DATE_RANGE');
 return {limit,offset,from,to,actorId:input.actorId||undefined,action:input.action||undefined,entityType:input.entityType||undefined};
}
export function safeAuditRow(row={}){
 let metadata=row.metadata||{};if(typeof metadata==='string'){try{metadata=JSON.parse(metadata)}catch{metadata={}}}
 return {...row,metadata:redactAudit(metadata),actorName:row.actor_name||row.actor_username||'—'};
}
const csvCell=v=>`"${String(v??'').replaceAll('"','""')}"`;
export function auditRowsToCSV(rows=[]){const cols=['created_at','actor_name','actor_username','actor_role','action','entity_type','entity_id','metadata'];return [cols.join(','),...rows.map(r=>cols.map(c=>csvCell(c==='metadata'?JSON.stringify(redactAudit(r.metadata)):r[c])).join(','))].join('\n');}
