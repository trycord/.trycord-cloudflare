// Pin the same instance and scoped session as the hosted app. Never send a
// token to another origin, choose another server on network failure, or send
// cookies. If multiple automatic-instance sessions exist, require an explicit
// selection before an operator can mutate anything.
function origin(value) {
  try {
    const url=new URL(value);
    const loopback=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
    if ((url.protocol!=='https:' && !(loopback && location.protocol==='http:')) || url.username || url.password || url.pathname!=='/' || url.search || url.hash) return null;
    return url.origin;
  } catch { return null; }
}
const CONFIG_DEADLINE_MS=6000;
const REQUEST_DEADLINE_MS=8000;
// A deadline covers both response headers and body. AbortController usually
// handles this, but also race the timer so a stalled browser/network stack
// can never leave the operator permanently stuck waiting.
async function bounded(operation,ms,message) {
  const controller=new AbortController();
  let timer;
  const deadline=new Promise((_,reject)=>{
    timer=setTimeout(()=>{reject(new Error(message));controller.abort();},ms);
  });
  try {return await Promise.race([Promise.resolve().then(()=>operation(controller.signal)),deadline]);}
  finally {clearTimeout(timer);}
}
let configPromise;
export function getConfig() {
  if (!configPromise) {
    const pending=bounded(async signal=>{
      const response=await fetch('/app/backend.json',{credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal});
      if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) throw new Error('Trycord instance configuration is unavailable. Retry loading.');
      const config=await response.json();
      const primary=origin(config?.backendUrl);
      const candidates=[...new Set([primary,...(Array.isArray(config?.fallbackUrls)?config.fallbackUrls.map(origin):[])].filter(Boolean))];
      if (!primary) throw new Error('The configured instance is invalid. Return to Trycord to check its Connection settings.');
      return {primary,candidates};
    },CONFIG_DEADLINE_MS,'Trycord instance configuration did not respond within 6 seconds. Retry loading.');
    configPromise=pending;
    // A transient error must not poison future attempts in the same document.
    pending.catch(()=>{if(configPromise===pending)configPromise=undefined;});
  }
  return configPromise;
}
export function selectSession(config) {
  try {
    const saved=localStorage.getItem('trycord.backendUrl');
    const getToken=base=>localStorage.getItem('trycord.token.'+base);
    if (saved) {
      const base=origin(saved);
      if (!base) return null;
      const token=getToken(base);
      return token?{base,token}:null;
    }
    const options=config.candidates.map(base=>({base,token:getToken(base)})).filter(item=>item.token);
    return options.length===1 ? options[0] : null;
  }catch{return null;}
}
// An explicit stored instance and its own token already identify the correct
// backend. Do not make an unrelated config request a prerequisite for admin
// access. Automatic mode still requires the deployment's actual config and
// rejects ambiguous saved sessions.
export async function resolveManagerSession() {
  try {
    const saved=localStorage.getItem('trycord.backendUrl');
    if(saved) {
      const base=origin(saved);
      if(!base) throw new Error('The selected instance address is invalid. Return to Connection settings.');
      const config={primary:base,candidates:[base]};
      return {config,pin:selectSession(config)};
    }
  } catch(error) {
    if(error?.name==='SecurityError') throw new Error('Your browser is blocking access to the Trycord session. Open the app and sign in again.');
    throw error;
  }
  const config=await getConfig();
  return {config,pin:selectSession(config)};
}
export function matches(config,pin) {
  const current=selectSession(config);
  return !!pin && current?.base===pin.base && current?.token===pin.token;
}
export async function call(config,pin,method,path,body) {
  if (!pin || !matches(config,pin)) throw new Error('Your selected instance or session changed. Return to Trycord and reopen this page.');
  if (!/^\/api\/announcements(?:\/all|\/capabilities|\/[0-9a-f-]{36})?$/.test(path)) throw new Error('Unexpected announcement endpoint.');
  const message=method==='GET'?'The backend did not respond within 8 seconds. Retry loading.':'The backend did not confirm the change within 8 seconds. Reload the list before trying again.';
  return bounded(async signal=>{
    const headers={Authorization:'Bearer '+pin.token};
    if (body!==undefined) headers['Content-Type']='application/json';
    const response=await fetch(pin.base+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal});
    if (!matches(config,pin)) throw new Error('Your selected instance or session changed.');
    const data=response.headers.get('content-type')?.includes('application/json') ? await response.json() : null;
    if (!matches(config,pin)) throw new Error('Your selected instance or session changed.');
    if (!response.ok) throw new Error(data?.error?.message || (response.status===401 ? 'Sign in again to continue.' : response.status===403 ? 'Only platform administrators can manage announcements.' : 'The backend did not answer the announcement request.'));
    if (!data) throw new Error('The backend did not return an announcement response.');
    return data;
  },REQUEST_DEADLINE_MS,message);
}
