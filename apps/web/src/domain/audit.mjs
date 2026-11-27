const STORAGE_KEY = 'mednova_demo_audit';
const MAX_ENTRIES = 500;
const SENSITIVE_KEYS = /password|token|secret|authorization|card|bank|proof|credential/i;
function cleanValue(value, key='') {
  if (SENSITIVE_KEYS.test(key)) return '[REDACTED]';
  if (value == null || ['string','number','boolean'].includes(typeof value)) return value;
  if (Array.isArray(value)) return value.slice(0,30).map(v=>cleanValue(v));
  if (typeof value === 'object') return Object.fromEntries(Object.entries(value).slice(0,40).map(([k,v])=>[k,cleanValue(v,k)]));
  return String(value);
}
export function createAuditEntry({actor='unknown',role='unknown',action='event',entity='system',entityId='',details={},timestamp=new Date().toISOString()}={}) {
  return {id:`AUD-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,7)}`,actor:String(actor).slice(0,80),role:String(role).slice(0,40),action:String(action).slice(0,120),entity:String(entity).slice(0,80),entityId:String(entityId).slice(0,100),details:cleanValue(details),timestamp};
}
export function appendAudit(entries, entry, limit=MAX_ENTRIES) { return [entry,...(Array.isArray(entries)?entries:[])].slice(0,limit); }
export function auditSummary(entries=[]) { return {total:entries.length,today:entries.filter(e=>String(e.timestamp||'').slice(0,10)===new Date().toISOString().slice(0,10)).length,actors:new Set(entries.map(e=>e.actor)).size,actions:new Set(entries.map(e=>e.action)).size}; }
export function auditSearch(entries=[],query='') { const q=String(query).trim().toLowerCase(); if(!q)return entries; return entries.filter(e=>[e.actor,e.role,e.action,e.entity,e.entityId,JSON.stringify(e.details)].join(' ').toLowerCase().includes(q)); }
export function auditToCSV(entries=[]) { const columns=['timestamp','actor','role','action','entity','entityId','details']; const escape=v=>`"${String(v??'').replaceAll('"','""')}"`;return [columns.join(','),...entries.map(e=>columns.map(k=>escape(k==='details'?JSON.stringify(e[k]):e[k])).join(','))].join('\n'); }
export function loadAudit(storage=globalThis.localStorage){try{const parsed=JSON.parse(storage?.getItem(STORAGE_KEY)||'[]');return Array.isArray(parsed)?parsed:[]}catch{return []}}
export function saveAudit(entries,storage=globalThis.localStorage){try{storage?.setItem(STORAGE_KEY,JSON.stringify(entries.slice(0,MAX_ENTRIES)));return true}catch{return false}}
export const AUDIT_STORAGE_KEY=STORAGE_KEY;
