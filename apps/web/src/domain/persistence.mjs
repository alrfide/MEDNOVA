/** Pure persistence boundary helpers; actual database transactions belong to the API layer. */
export function createIdempotencyRecord({key,scope,response=null,createdAt=new Date().toISOString()}={}) {
  if(typeof key!=='string'||key.trim().length<8) return {ok:false,code:'INVALID_KEY'};
  if(typeof scope!=='string'||!scope.trim()) return {ok:false,code:'INVALID_SCOPE'};
  return {ok:true,record:{key:key.trim(),scope:scope.trim(),response,createdAt}};
}
export function resolveIdempotency(records=[],key,scope) {
  if(!key||!scope) return {ok:false,code:'KEY_AND_SCOPE_REQUIRED'};
  const existing=records.find(r=>r.key===key);
  if(!existing) return {ok:true,action:'execute'};
  if(existing.scope!==scope) return {ok:false,code:'KEY_SCOPE_CONFLICT'};
  return {ok:true,action:'replay',response:existing.response};
}
export function validateTransactionPlan(steps=[]) {
  if(!Array.isArray(steps)||steps.length===0) return {ok:false,code:'EMPTY_TRANSACTION'};
  if(steps.some(s=>!s||typeof s.name!=='string'||!s.name.trim()||typeof s.execute!=='function')) return {ok:false,code:'INVALID_STEP'};
  return {ok:true,steps:steps.map((s,i)=>({name:s.name.trim(),index:i}))};
}
export async function executeTransactionPlan(steps,transaction) {
  const valid=validateTransactionPlan(steps); if(!valid.ok) return valid;
  if(typeof transaction!=='function') return {ok:false,code:'TRANSACTION_ADAPTER_REQUIRED'};
  try {
    const result=await transaction(async tx=>{
      const outputs=[];
      for(const step of steps) outputs.push(await step.execute(tx));
      return outputs;
    });
    return {ok:true,result};
  } catch(error) { return {ok:false,code:'TRANSACTION_FAILED',errorName:error?.name||'Error'}; }
}
