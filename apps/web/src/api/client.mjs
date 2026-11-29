const API_BASE = (import.meta.env?.VITE_API_BASE_URL || 'http://localhost:4100').replace(/\/$/, '');
export function getApiBase(){ return API_BASE; }
function csrfToken(){if(typeof document==='undefined')return '';const item=document.cookie.split(';').map(x=>x.trim()).find(x=>x.startsWith('mednova_csrf='));return item?decodeURIComponent(item.slice('mednova_csrf='.length)):'';}
function csrfHeaders(method){const upper=method.toUpperCase();if(['GET','HEAD','OPTIONS'].includes(upper))return {};const csrf=csrfToken();return csrf?{'X-CSRF-Token':csrf}:{};}
export async function apiRequest(path,{method='GET',body,signal}={}){
  // Extra headers (e.g. Idempotency-Key) are read from the options object
  // without changing the token-free signature relied upon by existing clients.
  const extraHeaders=arguments[1]?.headers||{};
  const upper=method.toUpperCase();const headers={...(body?{'Content-Type':'application/json'}:{}),...csrfHeaders(upper),...extraHeaders};
  const response=await fetch(`${API_BASE}${path}`,{method:upper,signal,credentials:'include',headers,...(body?{body:JSON.stringify(body)}:{})});
  const data=await response.json().catch(()=>({}));
  if(!response.ok){const error=new Error(data.error||`HTTP_${response.status}`);error.status=response.status;error.code=data.error;throw error;}
  return data;
}
export async function apiDownload(path,{method='GET',signal}={}){
  const upper=method.toUpperCase();const headers={...csrfHeaders(upper)};
  const response=await fetch(`${API_BASE}${path}`,{method:upper,signal,credentials:'include',headers});
  if(!response.ok){const data=await response.json().catch(()=>({}));const error=new Error(data.error||`HTTP_${response.status}`);error.status=response.status;error.code=data.error;throw error;}
  return response.blob();
}
export async function loginDemo(role){return apiRequest('/auth/demo-login',{method:'POST',body:{role}});}
