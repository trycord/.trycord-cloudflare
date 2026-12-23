import { startAnnouncementBanner } from './announcement-banner.js';
import { call,getConfig,selectSession } from './session.js';
const route=/^\/app(?:\/mobile)?\/admin\/announcements\/?$/;
const mobile=location.pathname.startsWith('/app/mobile/');
const node=document.createElement('section');node.className='tc-system-banners';node.hidden=true;node.setAttribute('aria-label','Instance announcements');
let config=null, started=false, lastPin=null, queued=false;
function sync() {
  queued=false;
  // Open the scoped announcement manager instead of letting the pinned older
  // SPA editor silently ignore the new public-audience option.
  if (route.test(location.pathname)) { location.replace(location.pathname);return; }
  const root=document.querySelector(mobile?'#app':'#root');
  const top=mobile?root?.querySelector('.m-chrome__top'):root;
  const signedIn=mobile?!!top && document.documentElement.dataset.session==='in':!!root?.querySelector('.tb-workspace,.tc-owned-workspace');
  if (top && !node.isConnected) {
    if (mobile) top.prepend(node);
    else document.body.insertBefore(node,root);
  }
  if (!signedIn) {node.hidden=true;node.replaceChildren();}
  if (!config || !top || started) return;
  started=true;
  const appMount=mobile?'/app/mobile':'/app';
  const identity=()=>{
    const mount=mobile?document.querySelector('#app .m-chrome__top'):document.querySelector('#root .tb-workspace,#root .tc-owned-workspace');
    if (!mount || (mobile && document.documentElement.dataset.session!=='in')) {lastPin=null;return '';}
    try {lastPin=selectSession(config);return lastPin?lastPin.base+'\n'+lastPin.token:'';}catch{lastPin=null;return '';}
  };
  startAnnouncementBanner(node,{identity,load:()=>call(config,lastPin,'GET','/api/announcements'),
    resolveLink:value=>/^\/(?:admin|c|collections|dms|friends|home|notifications|server[s]?|settings|users|you)(?:[/?#]|$)/.test(value)?appMount+value:value});
}
function queue(){if(!queued){queued=true;requestAnimationFrame(sync);}}
const root=document.querySelector('#root,#app');
if (root) new MutationObserver(queue).observe(root,{childList:true,subtree:true});
document.addEventListener('click',event=>{
  const link=event.target.closest?.('a[href]');
  if (!link || link.origin!==location.origin || !route.test(link.pathname) || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button!==0) return;
  event.preventDefault();event.stopImmediatePropagation();location.assign(link.href);
},true);
addEventListener('popstate',queue);addEventListener('trycord:navigate',queue);
getConfig().then(value=>{config=value;queue();}).catch(()=>{});
queue();
