// Manager bootstrap. Published as a single fingerprinted classic script to
// avoid the multi-request ESM dependency waterfall on slow mobile networks.
// Rebuild with the product frontend's pinned rolldown:
// rolldown announcement-runtime/manager-entry.js --format iife --platform browser --transform.target safari15 --file /tmp/announcement-manager-startup.js
// Name the resulting asset manager-startup-<first 12 SHA256 hex>.js and update
// manager.html. The Worker copies the checked-in runtime verbatim.
import { mountAnnouncementManager } from './announcement-manager.js';
import { call,resolveManagerSession,matches } from './session.js';

const root=document.getElementById('manager-root');
const mobile=location.pathname.startsWith('/app/mobile/');
const back=document.getElementById('manager-back');
if(back)back.href=mobile?'/app/mobile/admin':'/app/admin';
const status=document.getElementById('manager-target');
const help=document.getElementById('manager-help');
function say(text,kind='loading') {
  if(status){status.textContent=text;status.dataset.state=kind;}
  if(help)help.hidden=kind==='connected';
}
function theme() {
  try {
    const stored=localStorage.getItem('trycord.theme');
    document.documentElement.dataset.theme=stored==='light'?'light':'dark';
  }catch{}
}
theme();
(async()=>{
  if (!root || !status) return;
  say('Checking your selected Trycord instance…');
  try {
    const {config,pin}=await resolveManagerSession();
    if(!pin) throw new Error('Sign in to a single selected instance in Trycord first. If you have more than one session, choose the instance explicitly in Connection settings.');
    say('Contacting '+pin.base+'…');
    const api='/api/announcements';
    let connected=false,invalidated=false;
    const verifySession=()=>{
      if (!matches(config,pin)) {
        invalidated=true;
        root.replaceChildren();
        say('The instance or session changed. Return to Trycord and reopen the announcement manager.','error');
      }
    };
    addEventListener('storage',verifySession);
    document.addEventListener('visibilitychange',verifySession);
    // Keep the mounted manager out of the document if the operator switches
    // account while either startup GET is outstanding.
    const host=document.createElement('div');
    root.append(host);
    await mountAnnouncementManager(host,{
      all:async()=>{
        const result=await call(config,pin,'GET',api+'/all');
        connected=Array.isArray(result);
        return result;
      },
      capabilities:()=>call(config,pin,'GET',api+'/capabilities'),
      create:body=>call(config,pin,'POST',api,body),
      update:(id,body)=>call(config,pin,'PATCH',api+'/'+encodeURIComponent(id),body),
      remove:id=>call(config,pin,'DELETE',api+'/'+encodeURIComponent(id)),
    },{allowLegacy:true});
    verifySession();
    if(!invalidated)say('Instance: '+pin.base+' · pinned for this session',connected?'connected':'error');
  }catch(error){say(String(error?.message||'Announcement manager unavailable. Retry loading.'),'error');}
})();
