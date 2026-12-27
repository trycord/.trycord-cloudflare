let pinned: string | null = null;
let initialToken:string|null=null;
export function sessionMatches(token:string|null){return token!==null&&token===initialToken;}
function pinSession(){initialToken=localStorage.getItem("trycord.token."+pinned);return pinned!;}
export function backendUrl(): string {
  if (!pinned) throw new Error('Choose a Trycord instance first.');
  return pinned;
}
function origin(value:unknown):string|null {
  if(typeof value!=='string')return null;
  try {
    const u=new URL(value);
    const loopback=['localhost','127.0.0.1','[::1]'].includes(u.hostname);
    if(u.protocol!=='https:' && !(loopback && location.protocol==='http:'))return null;
    if(u.username||u.password||u.pathname!=='/'||u.search||u.hash)return null;
    return u.origin;
  }catch{return null;}
}
export async function initializeBackend():Promise<string>{
  if(pinned)return pinned;
  // Do not redirect a privileged operator to the standby automatically.
  // Read the same explicit instance choice as the existing Trycord app.
  const stored=localStorage.getItem('trycord.backendUrl');
  if(stored) {
    pinned=origin(stored);
    if(!pinned)throw new Error('The saved instance address is invalid. Return to Trycord and choose an instance.');
    return pinSession();
  }
  const r=await fetch('/app/backend.json',{cache:'no-store',credentials:'omit',redirect:'error'});
  if(!r.ok)throw new Error('Unable to load the hosted instance configuration.');
  pinned=origin((await r.json()).backendUrl);
  if(!pinned)throw new Error('The default instance address is invalid.');
  return pinSession();
}
