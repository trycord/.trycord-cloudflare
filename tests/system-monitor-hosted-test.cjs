'use strict';
// Local-only fixture: actual product backend behind a test HTTP bridge, exact
// deployed Worker and isolated static assets. Production calls go straight to
// selected API origin; this fixture never touches production.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const http=require('node:http');
const {pathToFileURL}=require('node:url');
const root=path.join(__dirname,'..');
const product=process.env.TRYCORD_TEST_PRODUCT;
if(!product)throw Error('Set TRYCORD_TEST_PRODUCT to the fixture product checkout');
const {startInstance,registerUser}=require(path.join(product,'backend/tests/helpers/instance'));
const {chromium}=require('playwright-core');
const legacy = process.env.TRYCORD_LEGACY_FIXTURE;
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.svg':'image/svg+xml','.woff2':'font/woff2'};
(async()=>{
  const workerCode=await fs.readFile(path.join(root,'cloudflare/worker.js'),'utf8');
  const worker=(await import('data:text/javascript;base64,'+Buffer.from(workerCode).toString('base64'))).default;
  const instance=await startInstance({jobs:true,client:false,publicSite:false,env:{ADMIN_USERNAMES:'observatory_admin',TRYCORD_RESOURCE_PROFILE:'core',JOBS_WORKERS:'4',TRYCORD_METRICS_INTERVAL_MS:'1000'}});
  let browser,server;
  try {
    const owner=await registerUser(instance,'observatory_admin');
    const member=await registerUser(instance,'observatory_member');
    let origin;
    const asset=async req=>{
      const pathname=new URL(req.url).pathname;
      if(pathname==='/app/backend.json')return Response.json({backendUrl:origin,connectionSelector:false});
      if(pathname==='/404.html')return new Response('Not found',{headers:{'Content-Type':'text/html'}});
      const file=path.resolve(root,'dist','.'+pathname);
      if(!file.startsWith(path.resolve(root,'dist')+path.sep))return new Response('Not found',{status:404});
      try{
        const data=await fs.readFile(file);
        return new Response(req.method==='HEAD'?null:data,{headers:{'Content-Type':types[path.extname(file)]||'application/octet-stream'}});
      }catch{
        if(legacy&&/^\/app\/(?:mobile|packages|js|css)\//.test(pathname)){
          try { const data=await fs.readFile(path.join(legacy,'dist',pathname)); return new Response(data,{headers:{'Content-Type':types[path.extname(file)]||'application/octet-stream'}}); } catch{}
        }
        return new Response('Not found',{status:404});
      }
    };
    server=http.createServer(async(req,res)=>{
      try{
        const chunks=[];for await(const chunk of req)chunks.push(chunk);
        const body=chunks.length?Buffer.concat(chunks):undefined;
        const request=new Request(origin+req.url,{method:req.method,headers:req.headers,...(body?{body}:{})});
        let response;
        if(req.url.startsWith('/api/')){
          const headers=new Headers(request.headers);headers.delete('host');headers.delete('origin');
          response=await fetch(instance.baseUrl+req.url,{method:req.method,headers,...(body?{body}:{})});
        }else if(req.url==='/fixture-mobile-admin'){
          response=new Response('<div id="root"></div><script type="module">import {setBase} from "/app/packages/nav.js";import {renderAdmin} from "/app/mobile/js/views/admin.js";setBase("/app/mobile");const view=renderAdmin({page:{id:"admin"}});document.querySelector("#root").append(view.node);await view.onMount();</script>',{headers:{'content-type':'text/html'}});
        }else if(req.url==='/fixture-navigation'){
          response=new Response('<div id="root"></div><script src="/system-monitor-runtime/admin-entry.js"></script>',{headers:{'content-type':'text/html'}});
        }else response=await worker.fetch(request,{ASSETS:{fetch:asset}});
        res.writeHead(response.status,Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));
      }catch(error){res.writeHead(500);res.end(String(error));}
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    origin='http://127.0.0.1:'+server.address().port;
    const target=origin+'/app/admin/system-monitor/';
    const response=await fetch(target);
    assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
    assert.equal(response.headers.get('referrer-policy'),'no-referrer');assert.equal(response.headers.get('x-frame-options'),'DENY');
    assert.ok(response.headers.get('content-security-policy').includes("script-src 'self'"));
    assert.equal((await fetch(origin+'/system-monitor-runtime/system-monitor-only.html')).status,404);
    assert.equal((await fetch(origin+'/system-monitor-runtime/assets/missing.js')).status,404);
    assert.equal((await fetch(origin+'/app/mobile/admin/system-monitor/')).status,200);
    const appHtml=await (await fetch(origin+'/app/')).text();
    assert.ok(appHtml.includes('/system-monitor-runtime/admin-entry.js'));
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_BIN||'/usr/bin/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
    async function open(spec,token,selected=origin,route=target,blockCss=false) {
      const session=await browser.newContext(spec);let requests=[];
      await session.route(u=>u.origin!==origin,route=>route.abort());
      if(blockCss)await session.route('**/system-monitor-runtime/assets/*.css',route=>route.abort());
      await session.addInitScript(({token,origin,selected})=>{
        localStorage.setItem('trycord.backendUrl',selected);
        if(token)localStorage.setItem('trycord.token.'+origin,token);
      },{token,origin,selected});
      const page=await session.newPage();await page.clock.setFixedTime(new Date('2026-12-23T21:55:00Z'));page.on('request',req=>requests.push(req.url()));
      await page.goto(route);
      return {page,session,requests};
    }
    const anonymous=await open({},null);
    await anonymous.page.getByText('Sign in to this instance in Trycord first.').waitFor();
    assert.equal(anonymous.requests.filter(x=>x.includes('/api/')).length,0);
    const denied=await open({},member.token);
    await denied.page.getByText('Platform administrator access is required.').waitFor();
    assert.ok(!denied.requests.some(x=>x.includes('/diagnostics/system-monitor')));
    const wrong=await open({},owner.token,'https://different.example');
    await wrong.page.getByText('Sign in to this instance in Trycord first.').waitFor();
    assert.ok(!wrong.requests.some(x=>x.startsWith('https://different.example/')));
    const desk=await open({viewport:{width:1440,height:1000}},owner.token);
    await desk.page.getByRole('heading',{name:'CPU',exact:true}).waitFor();
    assert.ok(await desk.page.getByRole('heading',{name:'Memory',exact:true}).isVisible());
    assert.equal(await desk.page.getByRole('heading',{name:'System Monitor',exact:true}).count(),1);
    await desk.page.getByRole('img',{name:/CPU utilization, actual measurements/}).waitFor();
    await desk.page.getByRole('button',{name:'Pause',exact:true}).click();
    await desk.page.getByText('Auto-refresh paused').waitFor();
    await desk.page.getByRole('button',{name:'Resume',exact:true}).click();
    assert.ok(desk.requests.some(x=>x.endsWith('/api/admin/diagnostics/system-monitor')));
    await desk.page.getByRole('button',{name:'Minecraft · Trycord SMP'}).click();
    await desk.page.getByText('Unavailable on this backend').waitFor();
    assert.equal(await desk.page.getByRole('button',{name:'Restart',exact:true}).count(),0);
    const phone=await open({viewport:{width:390,height:844},isMobile:true,hasTouch:true},owner.token,origin,origin+'/app/mobile/admin/system-monitor/');
    await phone.page.getByRole('heading',{name:'CPU',exact:true}).waitFor();
    assert.ok(await phone.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
    await phone.page.getByRole('button',{name:'Minecraft · Trycord SMP'}).click();
    await phone.page.getByText('Unavailable on this backend').waitFor();
    assert.ok(await phone.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
    // Fixture-only SMP payload, behind the actual hosted administrator entry.
    // Backend authorization and stopped-process filesystem writes have separate real API tests.
    for(const width of [1440,390]){
      const client=await open({viewport:{width,height:900}},owner.token);let save;
      await client.session.route('**/api/admin/diagnostics/system-monitor/smp**',async route=>{
        const url=new URL(route.request().url()),kind=url.pathname.split('/').at(-1);
        let payload;
        if(kind==='smp')payload={available:true,service:'trycord-smp',status:'stopped',reason:null,pending:false,consoleAvailable:true,gracefulLifecycle:true,logs:['Server stopped']};
        else if(kind==='properties'&&route.request().method()==='POST'){save=route.request().postDataJSON();payload={changed:true,version:'b'.repeat(64),restartRequired:true};}
        else if(kind==='properties')payload={version:'a'.repeat(64),fields:[{key:'max-players',label:'Player limit',group:'Server',value:'10',type:'integer',editable:true,min:1,max:1000}]};
        else payload={whitelist:[{name:'Player'}],banned:[],operators:[]};
        await route.fulfill({json:payload,status:200});
      });
      let grant;
      await client.session.route('**/api/admin/smp-plugins/**',async route=>{
        const url=new URL(route.request().url()),kind=url.pathname.split('/').at(-1);let payload;
        if(kind==='status')payload={stage:true,install:true,tokens:true,status:'stopped',plugins:[],staged:[{id:'a'.repeat(32),filename:'fixture.jar',name:'Fixture',version:'1.0',sha256:'b'.repeat(64),size:1024,at:0}],maxUploadBytes:16*1024*1024};
        else if(kind==='tokens'&&route.request().method()==='POST'){grant=route.request().postDataJSON();payload={token:'fixture-no-real-credential'};}
        else payload={tokens:[]};
        await route.fulfill({json:payload,status:200});
      });
      let backupRequest,hostSave;
      await client.session.route('**/api/admin/smp-backups',async route=>{
        let result={backups:[],job:null,status:'stopped',maxArchiveBytes:256*1024**2};
        if(route.request().method()==='POST'){backupRequest=route.request().postDataJSON();result.job={status:'running',files:0,total:10};}
        await route.fulfill({json:result,status:200});
      });
      const rootFixture={id:'wiki',label:'Wiki',kind:'wiki',mode:'write',allowHtml:true};
      await client.session.route('**/api/admin/host-files/**',async route=>{
        const url=new URL(route.request().url()),kind=url.pathname.split('/').at(-1);let result;
        if(kind==='roots')result={roots:[rootFixture]};
        else if(kind==='list')result={path:'',root:rootFixture,entries:[{name:'index.html',kind:'file',size:15,writable:true,editable:true}],truncated:false};
        else if(kind==='file')result={path:'index.html',textual:true,text:'<h1>Wiki</h1>',editable:true,writable:true,size:15,version:'a'.repeat(64)};
        else if(kind==='save'){hostSave=route.request().postDataJSON();result={saved:true,version:'b'.repeat(64)};}
        await route.fulfill({json:result,status:200});
      });
      await client.page.getByRole('button',{name:'Minecraft · Trycord SMP'}).click();
      await client.page.getByRole('heading',{name:'Server management'}).waitFor();
      await client.page.getByText('Player',{exact:true}).waitFor();
      await client.page.getByRole('button',{name:'Server properties'}).click();
      await client.page.getByRole('spinbutton',{name:/Player limit/}).fill('20');
      assert.ok(await client.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
      await client.page.getByRole('button',{name:'Save configuration'}).click();assert.equal(save,undefined);
      await client.page.getByRole('button',{name:'Confirm save'}).click();
      await client.page.getByText(/Saved. Configuration will be loaded/).waitFor();
      assert.deepEqual(save,{confirmation:'save-properties',version:'a'.repeat(64),changes:{'max-players':'20'}});
      await client.page.getByRole('button',{name:'Plugins',exact:true}).click();
      await client.page.getByRole('heading',{name:'Plugin deployment'}).waitFor();
      await client.page.getByRole('button',{name:'Review installation'}).click();
      await client.page.getByRole('button',{name:'Confirm plugin installation'}).waitFor();
      await client.page.getByRole('button',{name:'Cancel',exact:true}).click();
      assert.ok(await client.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
      await client.page.getByRole('button',{name:'Issue service credential'}).click();assert.equal(grant,undefined);
      await client.page.getByRole('button',{name:'Confirm credential issuance'}).click();
      await client.page.getByRole('textbox',{name:'One-time service credential'}).waitFor();
      assert.deepEqual(grant,{label:'Cloud plugin deployment',minutes:30,scopes:['read'],confirmation:'issue-service-token'});
      await client.page.getByRole('button',{name:'Hide credential'}).click();
      assert.equal(await client.page.getByRole('textbox',{name:'One-time service credential'}).count(),0);
      await client.page.getByRole('button',{name:'Backups',exact:true}).click();
      await client.page.getByText('No archives yet.').waitFor();
      await client.page.getByRole('button',{name:'Create world backup'}).click();
      assert.equal(backupRequest,undefined);
      await client.page.getByRole('button',{name:'Confirm backup'}).click();
      await client.page.waitForTimeout(100);
      assert.deepEqual(backupRequest,{confirmation:'create-world-backup'});
      await client.page.getByRole('button',{name:'Host files',exact:true}).click();
      await client.page.getByRole('button',{name:/index.html/}).click();
      await client.page.getByRole('textbox',{name:'Edit index.html'}).fill('<h1>Updated</h1>');
      assert.ok(await client.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
      await client.page.getByRole('button',{name:'Save file',exact:true}).click();assert.equal(hostSave,undefined);
      await client.page.getByRole('button',{name:'Confirm save',exact:true}).click();
      await client.page.getByText('File saved.').waitFor();
      assert.deepEqual(hostSave,{root:'wiki',path:'index.html',text:'<h1>Updated</h1>',version:'a'.repeat(64),confirmation:'save-file'});


    }
    for(const width of [1440,390]){const home=await open({viewport:{width,height:900}},null,origin,origin+'/');await home.page.getByRole('heading',{name:'We now have a Minecraft server!'}).waitFor();assert.ok(await home.page.getByText('smp.trycord.dev',{exact:true}).isVisible());assert.equal(await home.page.locator('#public-announcements').count(),1);assert.ok(await home.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));}
    console.log('PASS isolated Cloudflare runtime: authorization, desktop/mobile live host charts, missing SMP, refresh controls, homepage notice, stopped-server management desktop/mobile, explicit save, plugin review, one-time scoped credential, offline backups, versioned host file edits and no overflow');
  } finally {await browser?.close();await new Promise(r=>server?server.close(r):r());await instance.stop();}
})().catch(err=>{console.error(err);process.exitCode=1;});
