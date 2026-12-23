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
let configPromise;
export function getConfig() {
  if (!configPromise) configPromise=fetch('/app/backend.json',{credentials:'omit',cache:'no-store',redirect:'error'}).then(async response=>{
    if (!response.ok) throw new Error('Unable to load Trycord instance configuration.');
    const config=await response.json();
    const primary=origin(config.backendUrl);
    const candidates=[...new Set([primary,...(Array.isArray(config.fallbackUrls)?config.fallbackUrls.map(origin):[])].filter(Boolean))];
    if (!primary) throw new Error('The configured instance is invalid.');
    return {primary,candidates};
  });
  return configPromise;
}
export function selectSession(config) {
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
}
export function matches(config,pin) {
  const current=selectSession(config);
  return current?.base===pin?.base && current?.token===pin?.token;
}
export async function call(config,pin,method,path,body) {
  if (!pin || !matches(config,pin)) throw new Error('Your selected instance or session changed. Return to Trycord and reopen this page.');
  if (!/^\/api\/announcements(?:\/all|\/capabilities|\/[0-9a-f-]{36})?$/.test(path)) throw new Error('Unexpected announcement endpoint.');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
  try {
    const headers={Authorization:'Bearer '+pin.token};
    if (body!==undefined) headers['Content-Type']='application/json';
    const response=await fetch(pin.base+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal});
    if (!matches(config,pin)) throw new Error('Your selected instance or session changed.');
    const data=response.headers.get('content-type')?.includes('application/json') ? await response.json() : null;
    if (!response.ok) throw new Error(data?.error?.message || (response.status===401 ? 'Sign in again to continue.' : response.status===403 ? 'Only platform administrators can manage announcements.' : 'The backend did not answer the announcement request.'));
    if (!data) throw new Error('The backend did not return an announcement response.');
    return data;
  } finally {clearTimeout(timer);}
}
