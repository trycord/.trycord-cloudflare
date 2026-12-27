import {fileURLToPath} from 'node:url';
import {readFileSync,writeFileSync} from 'node:fs';
import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
const root=fileURLToPath(new URL('.',import.meta.url));
export default defineConfig({
 base:'/system-monitor-runtime/',publicDir:false,plugins:[react(),{
  name:'system-monitor-isolated-imports',enforce:'pre',
  resolveId(id,importer){
   if(id==='../platform/config'&&importer?.endsWith('/src/screens/AdminSystemMonitor.tsx'))return root+'hosted-system-monitor/pinned-config.ts';
   if(id==='../platform/legacy'&&importer?.endsWith('/src/ui/Icon.tsx'))return root+'hosted-system-monitor/isolated-icon.ts';
   if(id==='./config'&&importer&&/\/src\/platform\/(?:api|token|backendAvailability)\.ts$/.test(importer))return root+'hosted-system-monitor/pinned-config.ts';
   return null;
  },
  transform(code,id){
    if(id.endsWith('/src/platform/api.ts')){
      const old="...(runningInNativeShell() ? { redirect: 'error' as const } : {}),";
      if(!code.includes(old))this.error('Unrecognized API redirect handling');
      return code.replace(old,"redirect: 'error',")
        .replace("import { backendUrl } from './config';","import { backendUrl, sessionMatches } from './config';")
        .replace("const token = options.auth === false ? null : readToken(backend);","const token = options.auth === false ? null : readToken(backend);\n  if(options.auth!==false&&!sessionMatches(token))throw new ApiError('SESSION_CHANGED','The operator session changed. Reload System Monitor.',401);");
    }
    return null;
  },
  moduleParsed(module){
    if(/[/\\](?:activities|games|aether|relay|three)[/\\]/i.test(module.id)||/[/\\]src[/\\]app[/\\]App\.tsx$/.test(module.id))
      this.error('Non-System Monitor module: '+module.id);
    if(/[/\\]packages[/\\]/.test(module.id)&&! /[/\\]packages[/\\](?:icons|dom|theme)\.js$/.test(module.id))this.error('Non-System Monitor shared adapter: '+module.id);
  },
  closeBundle(){
    // The operator document must remain styled even when Safari/cache/network
    // drops its stylesheet subrequest. Inline the exact emitted CSS; retain
    // its fingerprinted file for earlier documents and release checks.
    const output=root+'dist-system-monitor/';
    const htmlPath=output+'system-monitor-only.html';
    const html=readFileSync(htmlPath,'utf8');
    const link=/<link rel="stylesheet" crossorigin href="(\/system-monitor-runtime\/(assets\/[^"]+\.css))">/.exec(html);
    if(!link)throw new Error('Missing isolated System Monitor stylesheet link');
    const css=readFileSync(output+link[2],'utf8');
    if(/<\/style/i.test(css)||/url\((?!["']?data:)/i.test(css))throw new Error('System Monitor stylesheet cannot be embedded without reviewing URL/style escaping');
    writeFileSync(htmlPath,html.replace(link[0],()=>'<style data-system-monitor-css="'+link[1]+'">'+css+'</style>'));
  },
  generateBundle(_options,bundle){
    const paths=new Set<string>();
    for(const entry of Object.values(bundle))if(entry.type==='chunk')for(const id of Object.keys(entry.modules)){
      if(!id.includes('node_modules')&&!id.startsWith('\0'))paths.add(id.replace(root,''));
    }
    this.emitFile({type:'asset',fileName:'module-inventory.json',source:JSON.stringify([...paths].sort(),null,2)});
  },
 }],build:{outDir:'dist-system-monitor',rollupOptions:{input:root+'system-monitor-only.html'}}
});
