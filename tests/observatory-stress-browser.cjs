'use strict';
// Local-only fixture: actual product backend behind a test HTTP bridge, exact
// deployed Worker and isolated static assets. Production calls go straight to
// selected API origin; this fixture never touches production.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const http=require('node:http');
const root=path.join(__dirname,'..');
const product=process.env.TRYCORD_TEST_PRODUCT;
const qa=process.env.TRYCORD_TEST_QA;
if(!product||!qa)throw Error('Set fixture-only product and QA paths');
const {startInstance,registerUser}=require(path.join(product,'backend/tests/helpers/instance'));
const {chromium,devices}=require(path.join(qa,'node_modules/playwright-core'));
const legacy = process.env.TRYCORD_LEGACY_FIXTURE;
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.svg':'image/svg+xml','.woff2':'font/woff2'};
(async()=>{
  const workerCode=await fs.readFile(path.join(root,'cloudflare/worker.js'),'utf8');
  const worker=(await import('data:text/javascript;base64,'+Buffer.from(workerCode).toString('base64'))).default;
  const instance=await startInstance({jobs:true,client:false,publicSite:false,env:{ADMIN_USERNAMES:'observatory_admin',TRYCORD_METRICS_INTERVAL_MS:'1000'}});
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
          response=new Response('<div id="root"></div><script src="/observatory-runtime/admin-entry.js"></script>',{headers:{'content-type':'text/html'}});
        }else response=await worker.fetch(request,{ASSETS:{fetch:asset}});
        res.writeHead(response.status,Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));
      }catch(error){res.writeHead(500);res.end(String(error));}
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    origin='http://127.0.0.1:'+server.address().port;
    const target=origin+'/app/admin/observatory/';
    const response=await fetch(target);
    assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
    assert.equal(response.headers.get('referrer-policy'),'no-referrer');assert.equal(response.headers.get('x-frame-options'),'DENY');
    assert.ok(response.headers.get('content-security-policy').includes("script-src 'self'"));
    assert.equal((await fetch(origin+'/observatory-runtime/observatory-only.html')).status,404);
    assert.equal((await fetch(origin+'/observatory-runtime/assets/missing.js')).status,404);
    assert.equal((await fetch(origin+'/app/mobile/admin/observatory/')).status,200);
    const appHtml=await (await fetch(origin+'/app/')).text();
    assert.ok(appHtml.includes('/observatory-runtime/admin-entry.js'));
    const chrome=(await import(require('node:url').pathToFileURL(path.join(qa,'node_modules/@sparticuz/chromium/build/index.js')).href)).default;
    browser=await chromium.launch({executablePath:await chrome.executablePath(),args:chrome.args});
    async function open(spec,token,selected=origin,route=target,blockCss=false) {
      const session=await browser.newContext(spec);let requests=[];
      await session.route(u=>u.origin!==origin,route=>route.abort());
      if(blockCss)await session.route('**/observatory-runtime/assets/*.css',route=>route.abort());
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
    assert.ok(!denied.requests.some(x=>x.includes('/diagnostics/stress-test')));
    const desk=await open({viewport:{width:1440,height:1000}},owner.token);
    const page=desk.page;
    await page.getByRole('button',{name:'Stress lab',exact:true}).click();
    await page.getByText('Ready',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Start stress test'}).click();
    await page.getByRole('button',{name:'Cancel',exact:true}).click();
    assert.equal((await owner.get('/api/admin/diagnostics/stress-test')).data.run,null);
    await page.getByLabel('Duration').selectOption('10');
    await page.getByRole('button',{name:'Start stress test'}).click();
    await page.getByRole('button',{name:'Confirm stress test'}).click();
    await page.getByRole('button',{name:'Emergency stop'}).waitFor();
    await page.getByRole('img',{name:'Measured benchmark throughput over elapsed time'}).waitFor();
    const measuring=(await owner.get('/api/admin/diagnostics/stress-test')).data;
    assert.ok(measuring.run.operations>0);
    if(process.env.TRYCORD_CAPTURE)await page.screenshot({path:path.join(process.env.TRYCORD_CAPTURE,'desktop-stress-running.png'),fullPage:true});
    // A second signed-in administrator surface shows the same actual run,
    // with an independent stop action. No mock or local-only button.
    const mobile=await open(devices['iPhone 13'],owner.token,origin,origin+'/app/mobile/admin/observatory/',true);
    await mobile.page.getByRole('button',{name:'Stress lab',exact:true}).click();
    await mobile.page.getByRole('button',{name:'Emergency stop'}).waitFor();
    assert.equal(await mobile.page.locator('style[data-observatory-css]').count(),1);
    assert.ok(await mobile.page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1));
    if(process.env.TRYCORD_CAPTURE)await mobile.page.screenshot({path:path.join(process.env.TRYCORD_CAPTURE,'mobile-stress-running.png'),fullPage:true});
    await mobile.page.getByRole('button',{name:'Emergency stop'}).click();
    await mobile.page.getByText('Stopped by administrator.',{exact:true}).waitFor();
    await mobile.page.getByText(/^STOPPED ·/).waitFor();
    assert.equal((await owner.get('/api/admin/diagnostics/stress-test')).data.run.state,'stopped');
    await page.getByText('Stopped by administrator.',{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Start stress test'}).isEnabled(),false);
    // Boost is the real saved settings, not a placebo or hardware mutation.
    await page.getByRole('button',{name:'Performance settings',exact:true}).click();
    const settings=()=>owner.get('/api/admin/settings').then(r=>r.data.categories.find(c=>c.id==='limits').settings);
    const before=await settings();
    await page.getByRole('button',{name:'Stage performance boost'}).click();
    assert.equal((await settings()).find(x=>x.key==='cpu.runtime_profile').value,before.find(x=>x.key==='cpu.runtime_profile').value);
    await page.getByText('2 unsaved changes',{exact:true}).waitFor();
    if(process.env.TRYCORD_CAPTURE)await page.screenshot({path:path.join(process.env.TRYCORD_CAPTURE,'desktop-boost-draft.png')});
    await page.getByRole('button',{name:'Save all'}).click();
    await page.getByRole('button',{name:/Confirm save/}).click();
    await page.getByText(/2 settings saved.*Restart required/).waitFor();
    const after=await settings();
    assert.equal(after.find(x=>x.key==='cpu.runtime_profile').value,'performance');
    assert.equal(after.find(x=>x.key==='cpu.multithreading').value,true);
    assert.equal(after.find(x=>x.key==='cpu.worker_count').value,before.find(x=>x.key==='cpu.worker_count').value);
    // Legacy backend explicitly unavailable, no start is offered.
    const legacyTab=await open({viewport:{width:390,height:844}},owner.token);
    await legacyTab.session.route('**/api/admin/diagnostics/stress-test',r=>r.fulfill({status:404,contentType:'application/json',body:JSON.stringify({error:{code:'NOT_FOUND',message:'not found'}})}));
    await legacyTab.page.getByRole('button',{name:'Stress lab',exact:true}).click();
    await legacyTab.page.getByText(/update the backend to enable stress testing/).waitFor();
    assert.equal(await legacyTab.page.getByRole('button',{name:'Start stress test'}).isEnabled(),false);
    console.log('PASS actual Worker desktop + iPhone-sized mobile, real CPU work and cross-tab emergency stop, legacy gating, confirmed boost settings. No live Pi.');
  }finally{if(browser)await browser.close();if(server)await new Promise(r=>server.close(r));await instance.stop();}
})().catch(error=>{console.error(error);process.exitCode=1;});
