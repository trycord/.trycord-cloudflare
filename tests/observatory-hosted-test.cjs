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
const qa=process.env.TRYCORD_TEST_QA;
if(!product||!qa)throw Error('Set fixture-only product and QA paths');
const {startInstance,registerUser}=require(path.join(product,'backend/tests/helpers/instance'));
const {chromium,devices}=require(path.join(qa,'node_modules/playwright-core'));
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
    const chrome=(await import(pathToFileURL(path.join(qa,'node_modules/@sparticuz/chromium/build/index.js')).href)).default;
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
    assert.ok(!denied.requests.some(x=>x.includes('/diagnostics/resources')));
    const wrong=await open({},owner.token,'https://different.example');
    await wrong.page.getByText('Sign in to this instance in Trycord first.').waitFor();
    assert.ok(!wrong.requests.some(x=>x.startsWith('https://different.example/')));
    const desk=await open({viewport:{width:1440,height:1000}},owner.token);
    const page=desk.page;
    await page.getByRole('region',{name:'Live resource graphs'}).waitFor();
    assert.equal(await page.getByRole('region',{name:'Live utilization charts'}).getByRole('img').count(),4);
    assert.equal(await page.evaluate(()=>document.documentElement.dataset.appearancePreset),'frost');
    assert.ok(await page.locator('.tc-app-winter').isVisible());
    await page.locator('.observatory-brand img').evaluate(img=>img.decode());
    if(process.env.TRYCORD_CAPTURE)await page.screenshot({path:path.join(process.env.TRYCORD_CAPTURE,'frost-overview.png')});
    assert.equal(await page.evaluate(()=>localStorage.getItem('trycord.appearance.visual.v2')),null);
    assert.equal(await page.evaluate(()=>localStorage.getItem('trycord.appearance.theme')),null);
    const expand=page.getByRole('button',{name:'Expand CPU utilization'});
    await expand.click();
    assert.equal(await page.getByRole('button',{name:'Collapse CPU utilization'}).getAttribute('aria-pressed'),'true');
    await page.getByRole('button',{name:'Collapse CPU utilization'}).click();
    // Same preference keys and same actual app implementation, no writes by the console.
    await page.evaluate(()=>{
      localStorage.setItem('trycord.appearance.preset','paper');
      localStorage.setItem('trycord.appearance.visual.v2',JSON.stringify({panels:'solid',motion:'reduced',effects:'minimal',contrast:'high'}));
      window.dispatchEvent(new StorageEvent('storage',{key:'trycord.appearance.preset'}));
    });
    await page.waitForFunction(()=>document.documentElement.dataset.theme==='light'&&document.documentElement.dataset.visualPanels==='solid');
    assert.equal(await page.locator('.observatory-ambient').isVisible(),false);
    assert.equal(await page.locator('.tc-app-winter').isVisible(),false);
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('trycord.appearance.visual.v2')).panels),'solid');
    if(process.env.TRYCORD_CAPTURE)await page.screenshot({path:path.join(process.env.TRYCORD_CAPTURE,'paper-high-contrast.png')});
    await page.evaluate(()=>{
      localStorage.setItem('trycord.appearance.preset','ember');
      localStorage.removeItem('trycord.appearance.visual.v2');
      window.dispatchEvent(new StorageEvent('storage',{key:'trycord.appearance.preset'}));
    });
    await page.waitForFunction(()=>document.documentElement.dataset.appearancePreset==='ember'&&document.documentElement.dataset.visualPanels==='soft');
    if(process.env.TRYCORD_CAPTURE)await page.screenshot({path:path.join(process.env.TRYCORD_CAPTURE,'ember-overview.png')});

    await page.getByRole('button',{name:'Maintenance',exact:true}).click();
    assert.ok(await page.getByRole('heading',{name:'Backend maintenance'}).isVisible());
    await page.getByRole('switch',{name:'Enable supervised restarts'}).waitFor();
    assert.equal(await page.getByRole('switch',{name:'Enable supervised restarts'}).isEnabled(),false);
    assert.equal(await page.getByRole('button',{name:'Restart backend',exact:true}).count(),0);
    await page.getByRole('button',{name:'Performance settings',exact:true}).click();
    assert.ok(await page.getByRole('region',{name:'CPU execution',exact:true}).isVisible());
    assert.equal(await page.getByRole('combobox',{name:'Configuration area'}).count(),0);
    if(process.env.TRYCORD_CAPTURE)await page.screenshot({path:path.join(process.env.TRYCORD_CAPTURE,'desktop-settings.png'),fullPage:false});
    await page.getByRole('switch',{name:'Multithread CPU work'}).click();
    await page.getByRole('button',{name:'Save multithread cpu work'}).click();
    await page.getByText(/Multithread CPU work saved.*Restart required/).waitFor();
    assert.equal((await owner.get('/api/admin/settings')).data.categories.find(c=>c.id==='limits').settings.find(s=>s.key==='cpu.multithreading').value,true);
    await page.getByRole('button',{name:'Live overview',exact:true}).click();
    await page.waitForTimeout(2500);assert.equal(await page.getByRole('region',{name:'Live resource graphs'}).getByRole('img').count(),6);
    const mobile=await open(devices['iPhone 13'],owner.token,origin,origin+'/app/mobile/admin/observatory/',true);
    await mobile.page.getByRole('region',{name:'Live resource graphs'}).waitFor();
    assert.equal(await mobile.page.evaluate(()=>document.documentElement.dataset.appearancePreset),'frost');
    assert.ok(await mobile.page.locator('.tc-app-winter').isVisible());
    // Simulate a Safari cache/network stylesheet failure. The exact emitted
    // CSS lives in the document and does not rely on a separate request.
    assert.equal(await mobile.page.locator('.observatory-top').evaluate(el=>getComputedStyle(el).display),'flex');
    assert.doesNotMatch(await mobile.page.evaluate(()=>getComputedStyle(document.body).fontFamily),/Times New Roman/);
    assert.equal(await mobile.page.locator('style[data-observatory-css]').count(),1);
    assert.ok(!mobile.requests.some(url=>/observatory-runtime\/assets\/.*\.css(?:\?|$)/.test(url)));
    const mobileFilter=await mobile.page.locator('.observatory-top').evaluate(el=>getComputedStyle(el).backdropFilter);
    assert.equal(mobileFilter,'none');

    assert.equal(await mobile.page.getByRole('link',{name:'Trycord Admin'}).getAttribute('href'),'/app/mobile/admin');
    assert.equal(await desk.page.getByRole('link',{name:'Trycord Admin'}).getAttribute('href'),'/app/admin');
    await mobile.page.getByRole('button',{name:'Performance settings',exact:true}).click();
    assert.equal(await mobile.page.getByRole('switch',{name:'Multithread CPU work'}).isChecked(),true);
    await mobile.page.getByRole('switch',{name:'Multithread CPU work'}).click();
    await mobile.page.getByRole('button',{name:/Maintenance/}).click();
    assert.ok(await mobile.page.getByText('Save or discard your pending settings edits first.').isVisible());
    await mobile.page.getByRole('button',{name:/Performance settings/}).click();
    assert.equal(await mobile.page.getByRole('switch',{name:'Multithread CPU work'}).isChecked(),false);
    await mobile.page.getByRole('button',{name:'Discard edits',exact:true}).click();
    assert.equal(await mobile.page.getByRole('switch',{name:'Multithread CPU work'}).isChecked(),true);
    if(process.env.TRYCORD_CAPTURE)await mobile.page.screenshot({path:path.join(process.env.TRYCORD_CAPTURE,'mobile-settings.png'),fullPage:false});
    await mobile.page.getByRole('button',{name:'Live overview',exact:true}).click();
    for(const [name,target] of [['desktop',desk],['mobile',mobile]]){
      const p=target.page;assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
      if(process.env.TRYCORD_CAPTURE)await p.screenshot({path:path.join(process.env.TRYCORD_CAPTURE,name+'-observatory.png'),fullPage:false});
    }
    // A changed instance must unmount the operator surface, not silently use it.
    await page.evaluate(()=>window.dispatchEvent(new StorageEvent('storage',{key:'trycord.backendUrl',newValue:'https://different.example'})));
    await page.getByText('The selected instance or session changed. Reload this page before continuing.').waitFor();
    assert.equal(await page.getByRole('region',{name:'Live resource graphs'}).count(),0);
    // Verify navigation-only entry on an app-rendered configuration section.
    const navigation=await browser.newPage();await navigation.goto(origin+'/fixture-navigation');
    await navigation.evaluate(()=>{history.pushState(null,'','/app/admin/settings?area=limits');const section=document.createElement('section');section.setAttribute('aria-label','Limits and performance');document.querySelector('#root').append(section); const rail=document.createElement('nav');rail.setAttribute('aria-label','Administration sections');rail.innerHTML='<ul><li><a href="/app/admin/diagnostics" aria-label="Diagnostics"><span><strong>Diagnostics</strong></span></a></li></ul>';document.querySelector('#root').append(rail);});
    const link=navigation.getByRole('link',{name:'Open live Observatory'});await link.waitFor();
    assert.equal(await link.getAttribute('href'),'/app/admin/observatory/');
    const tool=navigation.getByRole('link',{name:'Observatory',exact:true});await tool.waitFor();assert.equal(await tool.getAttribute('href'),'/app/admin/observatory/');
    await navigation.evaluate(()=>document.querySelector('[aria-label="Diagnostics"]').closest('li').remove());await tool.waitFor({state:'detached'});
    await navigation.evaluate(()=>{history.pushState(null,'','/app/home');document.querySelector('#root').append(document.createElement('div'));});
    await link.waitFor({state:'detached'});
    if(legacy){
      const onPhone=await open(devices['iPhone 13'],owner.token,origin,origin+'/fixture-mobile-admin');
      const native=onPhone.page.getByRole('button',{name:/Observatory/});await native.waitFor();
      await native.click();await onPhone.page.waitForURL('**/app/mobile/admin/observatory/');await onPhone.page.getByRole('region',{name:'Live resource graphs'}).waitFor();
      const notAdmin=await open(devices['iPhone 13'],member.token,origin,origin+'/fixture-mobile-admin');
      await notAdmin.page.getByText('Not your console').waitFor();
      assert.equal(await notAdmin.page.getByRole('button',{name:/Observatory/}).count(),0);
    }
    console.log('PASS actual product backend, exact isolated Worker route, no authentication bypass, selected instance pin, settings save, four donuts/six graphs, desktop/mobile, navigation link, private headers and missing assets.');
  }finally{await browser?.close();await instance.stop();if(server)await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
