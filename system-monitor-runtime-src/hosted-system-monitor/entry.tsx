import {useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {initializeBackend} from './pinned-config';
import {readToken,originOf,observeSessionRejection,tokenKey} from '../src/platform/token';
import {platformAdminApi as api,allowed} from '../src/platform/platformAdminApi';
import {AdminSystemMonitor} from '../src/screens/AdminSystemMonitor';
import {storedAppearancePreset,renderAppearancePreset,WINTER_FROST_START,WINTER_FROST_END} from '../src/platform/appearancePreset';
import {storedDensity} from '../src/platform/appearance';
import {applyTheme,storedTheme} from '../src/platform/theme';
import {applyVisualPreferences,storedVisualPreferences} from '../src/platform/visualPreferences';
import {applyPersonalPalette,readPersonalPalette} from '../src/platform/personalPalette';
import {WinterAppDecor} from '../src/features/appearance/WinterAppDecor';
import '../src/styles/tokens.css';
import '../src/styles/base.css';
import '../src/styles/visual-preferences.css';
import '../src/styles/appearance-presets.css';
import '../src/styles/frosted.css';
import '../src/styles/personal-palette.css';
import '../src/styles/touch-inputs.css';
import '../src/styles/emberglass.css';
import '../src/features/appearance/ember-glow.css';
import './surface.css';

// Read the actual app's appearance choices without writing defaults back or
// touching instance/session state. Respond to settings from another app tab.
const media=typeof matchMedia==='function'?matchMedia('(prefers-color-scheme: light)'):null;
let appearanceTimer:ReturnType<typeof setTimeout>;
function syncAppearance(){
 const root=document.documentElement;
 const preset=storedAppearancePreset();
 renderAppearancePreset(preset,root);
 root.dataset.density=storedDensity(undefined,preset);
 applyTheme(storedTheme(),root,media?.matches,false);
 applyVisualPreferences(storedVisualPreferences(),root,false);
 applyPersonalPalette(readPersonalPalette(),root);
 clearTimeout(appearanceTimer);
 const now=Date.now(),next=now<WINTER_FROST_START?WINTER_FROST_START:now<WINTER_FROST_END?WINTER_FROST_END:null;
 if(next!==null)appearanceTimer=setTimeout(syncAppearance,Math.min(next-now,2_147_483_647));
}
syncAppearance();
media?.addEventListener('change',syncAppearance);
window.addEventListener('storage',e=>{if(e.key===null||e.key.startsWith('trycord.appearance.')||e.key.startsWith('trycord.density'))syncAppearance();});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)syncAppearance();});

type State={origin:string;ready:boolean;message:string};
function SystemMonitor(){
 const mount=location.pathname.startsWith('/app/mobile/')?'/app/mobile':'/app';
 const [state,setState]=useState<State>({origin:'',ready:false,message:'Checking instance and administrator session…'});
 useEffect(()=>{
   let stopped=false;const controller=new AbortController();let boundOrigin='',boundToken:string|null=null;
   const close=(message:string)=>{if(!stopped)setState({origin:boundOrigin,ready:false,message});};
   function changed(e:StorageEvent){
     if(e.key===null||e.key==='trycord.backendUrl'||(boundOrigin && e.key===tokenKey(boundOrigin))){
       // The instance is pinned for the lifetime of the console. Never carry
       // a pending operation over to another account or backend.
       close('The selected instance or session changed. Reload this page before continuing.');
       controller.abort();
     }
   }
   window.addEventListener('storage',changed);
   observeSessionRejection(()=>close('Your session expired. Return to Trycord and sign in again.'));
   void (async()=>{
     try {
       boundOrigin=await initializeBackend();
       boundToken=readToken(boundOrigin);
       if(!boundToken){close('Sign in to this instance in Trycord first.');return;}
       const identity=await api.identity(controller.signal);
       if(!allowed(identity,'platform.admin')){close('Platform administrator access is required.');return;}
       if(!stopped&&!controller.signal.aborted&&readToken(boundOrigin)===boundToken)setState({origin:originOf(boundOrigin),ready:true,message:''});
     }catch(e){if(!controller.signal.aborted)close(e && typeof e==='object' && 'status' in e && e.status===403?'Platform administrator access is required.':'Could not connect to this instance. Verify the API is online and sign in again if needed.');}
   })();
   return ()=>{stopped=true;controller.abort();window.removeEventListener('storage',changed);observeSessionRejection(()=>{});};
 },[]);
 return <><div className="observatory-ambient eg-glow-window" data-placement="stage" aria-hidden="true"><div className="eg-glow-gradient"/><div className="eg-glow-glass"/></div><WinterAppDecor/><main className="observatory-shell">
  <header className="observatory-top" data-eg-material="smoked-glass"><a className="observatory-brand" href={mount+'/admin'}><span aria-hidden="true">←</span><img src="/assets/trycord-assets/app/trycord-app-icon.svg" alt="" width="24" height="24"/> Trycord Admin</a><span className="observatory-top-label">Infrastructure / System Monitor</span></header>
  <div className="observatory-intro"><p className="tb-kicker">Whole-system monitoring</p><h1>System Monitor</h1>{state.origin?<p className="observatory-origin">Instance: <code>{state.origin}</code> · pinned for this session</p>:null}</div>
  {state.ready?<AdminSystemMonitor />:<section className="observatory-gate" role="status"><p>{state.message}</p><a className="ui-button ui-button--quiet" href={mount+'/'}>Return to Trycord</a><button type="button" className="ui-button ui-button--quiet" onClick={()=>location.reload()}>Retry</button></section>}
 </main></>;
}
createRoot(document.getElementById('root')!).render(<SystemMonitor/>);
