import { roles, can } from '../security/permissions.mjs';
const clean = v => String(v ?? '').trim();
const norm = v => clean(v).toLowerCase();
const validStatuses = ['active','disabled'];
export function validatePasswordPolicy(password){
 const p=String(password??''), errors=[];
 if(p.length<12) errors.push('MIN_LENGTH_12');
 if(!/[a-z]/.test(p)) errors.push('LOWERCASE_REQUIRED');
 if(!/[A-Z]/.test(p)) errors.push('UPPERCASE_REQUIRED');
 if(!/\d/.test(p)) errors.push('NUMBER_REQUIRED');
 if(!/[^A-Za-z0-9]/.test(p)) errors.push('SYMBOL_REQUIRED');
 return {ok:errors.length===0,errors};
}
export function createUser(input,{existing=[]}={}){
 const id=clean(input?.id), username=norm(input?.username), email=norm(input?.email), role=clean(input?.role), errors=[];
 if(!id) errors.push('ID_REQUIRED'); if(username.length<3) errors.push('USERNAME_TOO_SHORT');
 if(email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('EMAIL_INVALID');
 if(!roles.includes(role)) errors.push('ROLE_INVALID');
 if(existing.some(u=>u.id===id)) errors.push('ID_DUPLICATE');
 if(existing.some(u=>norm(u.username)===username)) errors.push('USERNAME_DUPLICATE');
 if(email && existing.some(u=>norm(u.email)===email)) errors.push('EMAIL_DUPLICATE');
 if(errors.length) return {ok:false,errors};
 return {ok:true,user:{id,username,email,displayName:clean(input.displayName)||username,role,status:'active',createdAt:input.createdAt??null,statusHistory:[]}};
}
export function changeUserStatus(user,status,{reason='',actor='',at=null}={}){
 if(!user||!validStatuses.includes(status)) return {ok:false,code:'STATUS_INVALID'};
 if(status==='disabled'&&!clean(reason)) return {ok:false,code:'REASON_REQUIRED'};
 if(user.status===status) return {ok:true,user,changed:false};
 const next={...user,status,statusHistory:[...(user.statusHistory||[]),{from:user.status,to:status,reason:clean(reason),actor:clean(actor),at}]};
 return {ok:true,user:next,changed:true,shouldRevokeSessions:status==='disabled'};
}
export function checkLoginEligibility(user,{attempts=[],now=Date.now(),maxAttempts=5,windowMs=15*60*1000,lockMs=15*60*1000}={}){
 if(!user) return {ok:false,code:'INVALID_CREDENTIALS'};
 if(user.status!=='active') return {ok:false,code:'ACCOUNT_DISABLED'};
 const recent=attempts.filter(a=>a.userId===user.id&&a.success===false&&Number(a.at)>=now-windowMs);
 const latestLock=recent.length>=maxAttempts?Math.max(...recent.map(a=>Number(a.at))):0;
 if(latestLock && now<latestLock+lockMs) return {ok:false,code:'LOCKED',retryAt:latestLock+lockMs};
 return {ok:true,remainingAttempts:Math.max(0,maxAttempts-recent.length)};
}
export function recordAuthAttempt({userId=null,success,at=Date.now(),reason=null,ipTag=null}={}){
 return {userId:userId??null,success:Boolean(success),at:Number(at),reason:success?null:clean(reason)||'AUTH_FAILED',ipTag:ipTag??null};
}
export function createSession({id,userId,role,createdAt=Date.now(),expiresAt, lastActivityAt=createdAt, revokedAt=null}={}){
 if(!clean(id)||!clean(userId)||!roles.includes(role)||!Number.isFinite(Number(expiresAt))||Number(expiresAt)<=Number(createdAt)) return {ok:false,code:'SESSION_INVALID'};
 return {ok:true,session:{id,userId,role,createdAt:Number(createdAt),expiresAt:Number(expiresAt),lastActivityAt:Number(lastActivityAt),revokedAt:revokedAt??null}};
}
export function validateSession(session,{now=Date.now(),idleTimeoutMs=30*60*1000}={}){
 if(!session) return {ok:false,code:'SESSION_MISSING'};
 if(session.revokedAt!=null) return {ok:false,code:'SESSION_REVOKED'};
 if(Number(session.expiresAt)<=now) return {ok:false,code:'SESSION_EXPIRED'};
 if(now-Number(session.lastActivityAt)>idleTimeoutMs) return {ok:false,code:'SESSION_IDLE_TIMEOUT'};
 return {ok:true,userId:session.userId,role:session.role};
}
export function revokeSession(session,{at=Date.now(),actor='',reason='logout'}={}){
 if(!session) return {ok:false,code:'SESSION_MISSING'};
 if(session.revokedAt!=null) return {ok:true,session,changed:false};
 return {ok:true,changed:true,session:{...session,revokedAt:Number(at),revokedBy:clean(actor),revokeReason:clean(reason)}};
}
export function authorizeRole(role,action){ return can(role,action)?{ok:true}:{ok:false,code:'ACCESS_DENIED'}; }
export function userSafeView(user){
 if(!user) return null;
 const {password,passwordHash,hash,secret,token,...safe}=user;
 return safe;
}
