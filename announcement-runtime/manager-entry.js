import { mountAnnouncementManager } from './announcement-manager.js';
import { call,getConfig,selectSession,matches } from './session.js';
const root=document.getElementById('manager-root');
const mobile=location.pathname.startsWith('/app/mobile/');
const back=document.getElementById('manager-back');back.href=mobile?'/app/mobile/admin':'/app/admin';
const status=document.getElementById('manager-target');
function theme() {
  try {
    const stored=localStorage.getItem('trycord.theme');
    document.documentElement.dataset.theme=stored==='light'?'light':'dark';
  }catch{}
}
theme();
(async()=>{
  try {
    const config=await getConfig();
    const pin=selectSession(config);
    if(!pin) throw new Error('Sign in to a single selected instance in Trycord first. If you have more than one session, choose the instance explicitly in Connection settings.');
    status.textContent='Instance: '+pin.base+' · pinned for this session';
    const api='/api/announcements';
    await mountAnnouncementManager(root,{
      all:()=>call(config,pin,'GET',api+'/all'),
      capabilities:()=>call(config,pin,'GET',api+'/capabilities'),
      create:body=>call(config,pin,'POST',api,body),
      update:(id,body)=>call(config,pin,'PATCH',api+'/'+encodeURIComponent(id),body),
      remove:id=>call(config,pin,'DELETE',api+'/'+encodeURIComponent(id)),
    },{allowLegacy:true});
    const verifySession=()=>{
      if (!matches(config,pin)) { root.replaceChildren(); status.textContent='The instance or session changed. Return to Trycord and reopen the announcement manager.'; }
    };
    addEventListener('storage',verifySession);
    document.addEventListener('visibilitychange',verifySession);
  }catch(error){status.textContent=String(error?.message||'Announcement manager unavailable.');}
})();
