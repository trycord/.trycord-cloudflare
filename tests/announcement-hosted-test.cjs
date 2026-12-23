'use strict';
// Local fixture only. Real backend and Worker; no production requests.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const http=require('node:http');
const {pathToFileURL}=require('node:url');
const root=path.join(__dirname,'..');
const {startInstance,registerUser}=require(path.join(process.env.TRYCORD_TEST_PRODUCT,'backend/tests/helpers/instance'));
const qa=process.env.TRYCORD_TEST_QA;
const {chromium,devices}=require(path.join(qa,'node_modules/playwright-core'));
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.svg':'image/svg+xml','.woff2':'font/woff2','.png':'image/png','.webp':'image/webp','.mp4':'video/mp4'};
(async()=>{
  const workerCode=await fs.readFile(path.join(root,'cloudflare/worker.js'),'utf8');
  const worker=(await import('data:text/javascript;base64,'+Buffer.from(workerCode).toString('base64'))).default;
  const instance=await startInstance({jobs:false,client:false,publicSite:false,env:{ADMIN_USERNAMES:'announcement_owner'}});
  let browser,server;
  try {
    const owner=await registerUser(instance,'announcement_owner');
    const member=await registerUser(instance,'announcement_member');
    let origin;
    const asset=async req=>{
      const pathname=new URL(req.url).pathname;
      if(['/app/backend.json','/backend.json','/app/mobile/backend.json'].includes(pathname))return Response.json({backendUrl:origin,connectionSelector:false});
      const file=path.resolve(root,'dist','.'+pathname);
      if(!file.startsWith(path.resolve(root,'dist')+path.sep))return new Response('Not found',{status:404});
      try{
        const data=await fs.readFile(file);
        return new Response(req.method==='HEAD'?null:data,{headers:{'Content-Type':types[path.extname(file)]||'application/octet-stream'}});
      }catch{return new Response('Not found',{status:404});}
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
        }else response=await worker.fetch(request,{ASSETS:{fetch:asset}});
        res.writeHead(response.status,Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));
      }catch(error){res.writeHead(500);res.end(String(error));}
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    origin='http://127.0.0.1:'+server.address().port;
    const target=origin+'/app/admin/announcements/';
    for(const route of ['/app/admin/announcements','/app/admin/announcements/','/app/mobile/admin/announcements','/app/mobile/admin/announcements/']){
      const response=await fetch(origin+route);
      assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
      assert.equal(response.headers.get('referrer-policy'),'no-referrer');assert.equal(response.headers.get('x-frame-options'),'DENY');
    }
    assert.equal((await fetch(origin+'/announcement-runtime/manager.html')).status,404);
    const chrome=(await import(pathToFileURL(path.join(qa,'node_modules/@sparticuz/chromium/build/index.js')).href)).default;
    browser=await chromium.launch({executablePath:await chrome.executablePath(),args:chrome.args});
    async function open(spec,token,route=target,selected=origin) {
      const session=await browser.newContext(spec);let requests=[];
      await session.route(u=>u.origin!==origin,route=>route.abort());
      await session.addInitScript(({token,origin,selected})=>{
        localStorage.setItem('trycord.backendUrl',selected);
        if(token)localStorage.setItem('trycord.token.'+origin,token);
      },{token,origin,selected});
      const page=await session.newPage();page.on('request',req=>requests.push(req));
      page.on('pageerror',err=>console.error('pageerror',String(err)));
      await page.goto(route);
      return {page,session,requests};
    }
    const anon=await open({},null);
    await anon.page.getByText(/Sign in to a single selected instance/).waitFor();
    assert.equal(anon.requests.filter(req=>req.url().includes('/api/')).length,0);
    const denied=await open({},member.token);
    await denied.page.getByText(/forbidden|Only platform administrators/i).waitFor();
    assert.equal(await denied.page.getByRole('button',{name:'New announcement'}).count(),0);
    const wrong=await open({},owner.token,target,'https://different.example');
    await wrong.page.getByText(/Sign in to a single selected instance/).waitFor();
    assert.equal(wrong.requests.filter(req=>req.url().includes('/api/')).length,0);

    const desk=await open({viewport:{width:1440,height:1000}},owner.token);
    await desk.page.getByText('Ready to publish.').waitFor();
    await desk.page.getByRole('button',{name:'New announcement'}).click();
    const publicCheckbox=desk.page.getByRole('checkbox',{name:'Also show on the public homepage'});
    assert.equal(await publicCheckbox.isChecked(),false);
    await desk.page.getByLabel('Announcement text').fill('Maintenance <img src=x onerror=window.bad=true>');
    await desk.page.getByLabel('Severity').selectOption('warning');
    await desk.page.getByLabel('Link path (optional)').fill('/status');
    await desk.page.getByLabel('Link label (optional)').fill('Service status');
    await publicCheckbox.check();
    await desk.page.getByRole('button',{name:'Publish announcement'}).click();
    await desk.page.getByText('App + public homepage').waitFor();
    await desk.page.getByRole('button',{name:'New announcement'}).click();
    await desk.page.getByLabel('Announcement text').fill('Signed-in-only maintenance');
    assert.equal(await publicCheckbox.isChecked(),false);
    await desk.page.getByRole('button',{name:'Publish announcement'}).click();
    await desk.page.getByText('Signed-in app only').waitFor();


    // Even when a visitor has a valid token in local storage and cookie, a
    // homepage announcement read is strictly anonymous and leaks no private copy.
    const homepage=await open(devices['iPhone 13'],owner.token,origin+'/');
    await homepage.session.addCookies([{name:'fixture_only',value:'secret',url:origin}]);
    await Promise.all([homepage.page.waitForResponse(resp=>resp.url().endsWith('/api/announcements/public')),homepage.page.reload({waitUntil:'domcontentloaded'})]);
    const banner=homepage.page.locator('#public-announcements');
    const beforeHeader=await homepage.page.locator('.site-header').boundingBox();
    assert.equal(await banner.isVisible(),false);
    await banner.evaluate(node=>{
      const times=window.__toastTimes={started:performance.now()};
      new MutationObserver(()=>{
        const card=node.querySelector('.tc-system-banner');
        if(card && times.shown===undefined)times.shown=performance.now();
        if(card?.dataset.phase==='exit' && times.fading===undefined)times.fading=performance.now();
        if(!card && times.shown!==undefined && times.hidden===undefined)times.hidden=performance.now();
      }).observe(node,{childList:true,subtree:true,attributes:true,attributeFilter:['data-phase','hidden']});
    });
    await homepage.page.waitForTimeout(3000);
    assert.equal(await banner.isVisible(),false);
    await banner.getByText('Maintenance <img src=x onerror=window.bad=true>').waitFor({timeout:3000});
    assert.equal(await banner.evaluate(node=>getComputedStyle(node).position),'fixed');
    const afterHeader=await homepage.page.locator('.site-header').boundingBox();
    assert.equal(afterHeader.y,beforeHeader.y);
    assert.equal(afterHeader.height,beforeHeader.height);
    assert.equal(await banner.getByText('Signed-in-only maintenance').count(),0);
    assert.equal(await banner.locator('img').count(),0);
    assert.equal(await homepage.page.evaluate(()=>window.bad),undefined);
    assert.equal(await banner.getByRole('link',{name:'Service status'}).getAttribute('href'),'/status');
    const publicRequest=homepage.requests.find(req=>req.url().endsWith('/api/announcements/public'));
    const headers=await publicRequest.allHeaders();
    assert.equal(headers.authorization,undefined);assert.equal(headers.cookie,undefined);
    assert.ok(await banner.evaluate(node=>node.getBoundingClientRect().top>=0 && node.getBoundingClientRect().top<80));
    assert.ok(await homepage.page.evaluate(()=>document.documentElement.scrollWidth <= document.documentElement.clientWidth+1));
    if(process.env.TRYCORD_CAPTURE)await homepage.page.screenshot({path:path.join(process.env.TRYCORD_CAPTURE,'xss-escaped-test.png')});
    await banner.waitFor({state:'hidden',timeout:7000});
    const timings=await homepage.page.evaluate(()=>window.__toastTimes);
    assert.ok(timings.shown-timings.started>=3000 && timings.shown-timings.started<=5500,JSON.stringify(timings));
    assert.ok(timings.fading-timings.shown>=4900 && timings.fading-timings.shown<=6500,JSON.stringify(timings));
    assert.ok(timings.hidden-timings.fading>=150 && timings.hidden-timings.fading<=1000,JSON.stringify(timings));
    await homepage.page.evaluate(()=>window.dispatchEvent(new Event('trycord:announcements-changed')));
    await homepage.page.waitForTimeout(4500);
    assert.equal(await banner.isVisible(),false);
    // A readable fictional example for the design preview, separate from the
    // hostile test input. This still writes only to the disposable backend.
    const demo='Example: Scheduled maintenance on Saturday, 02:00–02:15 UTC.';
    const saved=(await owner.get('/api/announcements/all')).data.find(row=>row.showOnHomepage);
    assert.equal((await owner.patch('/api/announcements/'+saved.id,{body:demo,showOnHomepage:true})).status,200);
    await homepage.page.reload();
    await banner.getByText(demo).waitFor();
    if(process.env.TRYCORD_CAPTURE)await homepage.page.screenshot({path:path.join(process.env.TRYCORD_CAPTURE,'mobile-homepage.png')});
    await banner.getByRole('button',{name:'Dismiss announcement'}).click();
    assert.equal(await banner.isVisible(),false);
    await homepage.page.evaluate(()=>window.dispatchEvent(new Event('trycord:announcements-changed')));
    await homepage.page.waitForTimeout(4500);
    assert.equal(await banner.isVisible(),false);
    const publicDesktop=await open({viewport:{width:1440,height:1000}},null,origin+'/');
    await publicDesktop.page.locator('#public-announcements').getByText(demo).waitFor();
    if(process.env.TRYCORD_CAPTURE)await publicDesktop.page.screenshot({path:path.join(process.env.TRYCORD_CAPTURE,'desktop-homepage.png')});
    await desk.page.reload();
    await desk.page.getByText(demo).waitFor();
    if(process.env.TRYCORD_CAPTURE)await desk.page.screenshot({path:path.join(process.env.TRYCORD_CAPTURE,'desktop-manager.png')});

    // Both app surfaces are rendered from the actual pinned product shell;
    // member tokens allow signed-in notices but not the publishing manager.
    const app=await open({viewport:{width:1440,height:1000}},member.token,origin+'/app/dms');
    const appBanner=app.page.locator('body > .tc-system-banners');
    await appBanner.getByText('Signed-in-only maintenance').waitFor({timeout:15000});
    assert.equal(await appBanner.getByText(demo).count(),1);
    if(process.env.TRYCORD_CAPTURE)await app.page.screenshot({path:path.join(process.env.TRYCORD_CAPTURE,'desktop-app.png')});
    const native=await open(devices['iPhone 13'],member.token,origin+'/app/mobile/dms');
    const nativeBanner=native.page.locator('body > .tc-system-banners');
    await nativeBanner.getByText('Signed-in-only maintenance').waitFor({timeout:15000});
    assert.ok(await native.page.evaluate(()=>document.documentElement.scrollWidth <= document.documentElement.clientWidth+1));
    assert.equal(await nativeBanner.evaluate(node=>getComputedStyle(node).position),'fixed');
    if(process.env.TRYCORD_CAPTURE)await native.page.screenshot({path:path.join(process.env.TRYCORD_CAPTURE,'mobile-app.png')});

    const mobile=await open(devices['iPhone 13'],owner.token,origin+'/app/mobile/admin/announcements/');
    await mobile.page.getByText('Ready to publish.').waitFor();
    const publicCard=mobile.page.locator('.tc-announcement-card',{hasText:'App + public homepage'});
    await publicCard.getByRole('button',{name:'Edit'}).click();
    assert.equal(await mobile.page.getByRole('checkbox',{name:'Also show on the public homepage'}).isChecked(),true);
    if(process.env.TRYCORD_CAPTURE)await mobile.page.screenshot({path:path.join(process.env.TRYCORD_CAPTURE,'mobile-manager.png')});
    await mobile.page.getByRole('checkbox',{name:'Also show on the public homepage'}).uncheck();
    await mobile.page.getByRole('button',{name:'Save changes'}).click();
    await mobile.page.waitForFunction(()=>document.querySelectorAll('.tc-announcement-card').length===2 && !document.body.textContent.includes('App + public homepage'));
    await Promise.all([homepage.page.waitForResponse(resp=>resp.url().endsWith('/api/announcements/public')),homepage.page.reload()]);
    assert.equal(await banner.isVisible(),false);
    assert.ok(await mobile.page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1));
    console.log('PASS actual Worker, fixture SQLite API, native desktop and mobile admin, public top banner, signed-in global banners, default privacy, public revocation, strict anonymous HTTP and XSS checks.');
  }finally{if(browser)await browser.close();if(server)await new Promise(r=>server.close(r));await instance.stop();}
})().catch(error=>{console.error(error);process.exitCode=1;});
