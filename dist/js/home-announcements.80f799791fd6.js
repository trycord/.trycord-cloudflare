import { startAnnouncementBanner } from './announcement-banner.7c153fcac3fc.js';
const node = document.getElementById('public-announcements');
if (node && window.TrycordApi) {
  // Always the site's configured instance, never a visitor's saved instance
  // or account token. Anonymous requests omit cookies and reject redirects.
  const endpoint = window.TrycordApi.apiBase();
  startAnnouncementBanner(node,{identity:()=> 'public-homepage',load:async()=>{
    const base=await endpoint,origin=new URL(base);
    if (!['https:','http:'].includes(origin.protocol) || origin.username || origin.password || origin.pathname!=='/' || origin.search || origin.hash) return [];
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),6000);
    try {
      const response=await fetch(origin.origin+'/api/announcements/public',{credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal});
      return response.ok && response.headers.get('content-type')?.includes('application/json') ? await response.json() : [];
    } finally {clearTimeout(timer);}
  }});
}
