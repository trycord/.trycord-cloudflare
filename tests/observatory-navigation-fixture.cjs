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
      if(pathname==='/app/backend.json'||pathname==='/app/mobile/backend.json')return Response.json({backendUrl:origin,connectionSelector:false});
      if(pathname==='/404.html')return new Response('Not found',{headers:{'Content-Type':'text/html'}});
      const file=path.resolve(root,'dist','.'+pathname);
      if(!file.startsWith(path.resolve(root,'dist')+path.sep))return new Response('Not found',{status:404});
      try{
        let data=await fs.readFile(file); if(/\.html$/.test(file)) data=Buffer.from(data.toString().replaceAll('https://api.trycord.dev',origin).replaceAll('https://trycord-api.wispbyte.app',origin));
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
    for(const [name,spec,route] of [['Desktop',{viewport:{width:1440,height:1000}},'/app/admin/'],['Responsive',devices['iPhone 13'],'/app/admin/'],['Legacy mobile',devices['iPhone 13'],'/app/mobile/admin/']]) {
      const test=await open(spec,owner.token,origin,origin+route);const page=test.page;
      const entry = name==='Legacy mobile' ? page.getByText('Observatory',{exact:true}) : page.getByRole('link',{name:'Observatory',exact:true});
      await entry.waitFor(); assert.equal(await entry.count(),1);
      if(name==='Responsive')assert.equal(await page.locator('[data-observatory-native-quick], #tc-observatory-quick').count(),1);
      if(name==='Desktop') assert.equal(await page.locator('a[data-observatory-native]').count(),1);
      await entry.click(); await page.waitForURL('**/admin/observatory/');
      await page.getByRole('button',{name:'Stress lab',exact:true}).waitFor();
      if(name==='Responsive') {
        await page.goto(origin+route); await page.getByRole('link',{name:'Infrastructure',exact:true}).click();
        await page.getByRole('link',{name:'Observatory',exact:true}).waitFor();
        assert.equal(await page.getByRole('link',{name:'Observatory',exact:true}).count(),1);
        assert.equal(await page.locator('#tc-observatory-quick').count(),0);
        await page.getByRole('link',{name:'All admin tools'}).click();await page.locator('[data-observatory-native-quick], #tc-observatory-quick').waitFor();
      }
      console.log('PASS',name,'actual admin menu leads to live Observatory; no duplicate'); await test.session.close();
    }
    // Exercise the same hosted publishing UI on an authenticated disposable
    // account. A one-off rejected write must preserve the draft and session.
    const draft=await open({viewport:{width:1440,height:1000}},owner.token,origin,origin+'/app/admin/pages/privacy');
    const page=draft.page;
    await page.getByLabel('Page source').fill('Fixture-only privacy policy draft.');
    let rejected=false;
    await page.route('**/api/admin/pages/privacy',async route=>{
      if(!rejected&&route.request().method()==='PUT'){
        rejected=true;
        return route.fulfill({status:401,contentType:'application/json',body:JSON.stringify({error:{code:'AUTH_REQUIRED',message:'Transient route refusal'}})});
      }
      return route.continue();
    });
    await page.getByRole('button',{name:'Save draft',exact:true}).click();
    await page.getByText('The instance refused this page operation.',{exact:false}).waitFor();
    assert.equal(await page.getByLabel('Page source').inputValue(),'Fixture-only privacy policy draft.');
    await page.getByRole('button',{name:'Save draft',exact:true}).click();
    await page.getByText('Draft saved on this instance. The public page has not changed.',{exact:true}).waitFor();
    assert.ok(await page.evaluate(origin=>localStorage.getItem('trycord.token.'+origin),origin));
    console.log('PASS draft rejection preserves session and input; retry persists draft');
    await draft.session.close();
    const denied=await open(devices['iPhone 13'],member.token,origin,origin+'/app/admin/');
    await denied.page.waitForTimeout(3000);assert.equal(await denied.page.getByRole('link',{name:'Observatory',exact:true}).count(),0);assert.equal(await denied.page.locator('#tc-observatory-quick').count(),0);await denied.session.close();
    console.log('PASS ordinary member cannot see the admin shortcut');
  }finally{if(browser)await browser.close();if(server)await new Promise(r=>server.close(r));await instance.stop();}
})().catch(error=>{console.error(error);process.exitCode=1;});
