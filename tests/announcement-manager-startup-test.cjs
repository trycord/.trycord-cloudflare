'use strict';
// Local fixture only: actual Worker and SQLite backend, plus deliberate
// startup failures. No production requests or operator data.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const http=require('node:http');
const {createHash}=require('node:crypto');
const {pathToFileURL}=require('node:url');
const root=path.join(__dirname,'..');
const {startInstance,registerUser}=require(path.join(process.env.TRYCORD_TEST_PRODUCT,'backend/tests/helpers/instance'));
const qa=process.env.TRYCORD_TEST_QA;
const {chromium,devices}=require(path.join(qa,'node_modules/playwright-core'));
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.svg':'image/svg+xml','.woff2':'font/woff2'};
(async()=>{
  const workerCode=await fs.readFile(path.join(root,'cloudflare/worker.js'),'utf8');
  const worker=(await import('data:text/javascript;base64,'+Buffer.from(workerCode).toString('base64'))).default;
  const instance=await startInstance({jobs:false,client:false,publicSite:false,env:{ADMIN_USERNAMES:'startup_owner'}});
  let browser,server;
  try {
    const owner=await registerUser(instance,'startup_owner');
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
        // A server sends response headers and partial body, then stalls.
        // The client must time out parsing the body, not merely the headers.
        if(req.url==='/app/backend.json'&&req.headers['x-fixture-stall']==='body'){
          res.writeHead(200,{'Content-Type':'application/json'});res.write('{');return;
        }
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
    const url=origin+'/app/admin/announcements';
    const response=await fetch(url);
    const html=await response.text();
    const script=html.match(/<script async src="(\/announcement-runtime\/manager-startup-([a-f0-9]{12})\.js)"><\/script>/);
    assert.ok(script,'one fingerprinted classic startup asset');
    assert.equal(html.includes('type="module"'),false);
    assert.equal(response.headers.get('cache-control'),'no-store');
    assert.ok(response.headers.get('content-security-policy').includes("script-src 'self'"));
    const jsResponse=await fetch(origin+script[1]);
    assert.ok(jsResponse.headers.get('content-type').includes('javascript'));
    const bytes=Buffer.from(await jsResponse.arrayBuffer());
    assert.equal(createHash('sha256').update(bytes).digest('hex').slice(0,12),script[2]);
    assert.equal((await fetch(origin+'/announcement-runtime/manager.html')).status,404);
    const chrome=(await import(pathToFileURL(path.join(qa,'node_modules/@sparticuz/chromium/build/index.js')).href)).default;
    browser=await chromium.launch({executablePath:await chrome.executablePath(),args:chrome.args});
    async function prepare({explicit=true,token=owner.token,route=url,mobile=true,block}={}) {
      const session=await browser.newContext(mobile?devices['iPhone 13']:{viewport:{width:1440,height:960}});
      const requests=[];await session.route(u=>u.origin!==origin,r=>r.abort());
      await session.addInitScript(({explicit,token,origin})=>{
        if(explicit)localStorage.setItem('trycord.backendUrl',origin);
        if(token)localStorage.setItem('trycord.token.'+origin,token);
      },{explicit,token,origin});
      const page=await session.newPage();page.on('request',req=>requests.push(req.url()));
      if(block)await block(page);
      await page.goto(route,{waitUntil:'domcontentloaded'});
      return {page,session,requests};
    }
    const blocked=await prepare({block:page=>page.route('**'+script[1],r=>r.abort())});
    await blocked.page.getByText('The announcement editor is loading.').waitFor();
    assert.ok(await blocked.page.getByText('If the editor does not appear, retry loading or return to Administration.').isVisible());
    assert.ok(await blocked.page.getByRole('link',{name:'Retry loading'}).isVisible());
    assert.equal(blocked.requests.filter(r=>r.includes('/api/announcements')).length,0);
    await blocked.page.unroute('**'+script[1]);
    await blocked.page.getByRole('link',{name:'Retry loading'}).click();
    await blocked.page.getByText('Ready to publish.').waitFor();
    console.log('PASS failed startup script leaves visible recovery link; browser reload succeeds');

    const stalled=await prepare({explicit:false,block:page=>page.route('**/app/backend.json',()=>{})});
    await stalled.page.getByText('Trycord instance configuration did not respond within 6 seconds. Retry loading.').waitFor({timeout:9000});
    assert.equal(stalled.requests.filter(r=>r.includes('/api/announcements')).length,0);
    await stalled.page.unroute('**/app/backend.json');
    await stalled.page.getByRole('link',{name:'Retry loading'}).click();
    await stalled.page.getByText('Ready to publish.').waitFor();
    console.log('PASS hanging config request reaches a bounded error; retry checks real instance');

    const partial=await prepare({explicit:false,block:page=>page.route('**/app/backend.json',r=>r.continue({headers:{...r.request().headers(),'x-fixture-stall':'body'}}))});
    await partial.page.getByText('Trycord instance configuration did not respond within 6 seconds. Retry loading.').waitFor({timeout:9000});
    await partial.session.close();
    console.log('PASS partial config response body cannot stall manager');

    const explicit=await prepare({block:page=>page.route('**/app/backend.json',r=>r.abort())});
    await explicit.page.getByText('Ready to publish.').waitFor();
    assert.equal(explicit.requests.filter(r=>r.endsWith('/app/backend.json')).length,0);
    assert.ok(explicit.requests.some(r=>r.endsWith('/api/announcements/all')));
    assert.equal(explicit.requests.filter(r=>r.includes('/announcement-runtime/')&&r.endsWith('.js')).length,1);
    console.log('PASS explicit selected instance connects without configuration request or imported scripts');

    const hungApi=await prepare({block:page=>page.route('**/api/announcements/all',()=>{})});
    await hungApi.page.getByText('The backend did not respond within 8 seconds. Retry loading.').waitFor({timeout:11000});
    assert.equal(await hungApi.page.getByRole('button',{name:'New announcement'}).count(),0);
    assert.ok(await hungApi.page.getByRole('link',{name:'Retry loading'}).isVisible());
    await hungApi.page.unroute('**/api/announcements/all');
    await hungApi.page.getByRole('link',{name:'Retry loading'}).click();
    await hungApi.page.getByText('Ready to publish.').waitFor();
    console.log('PASS hanging admin API is bounded; no write controls before authorization');

    const changed=await prepare({block:page=>page.route('**/api/announcements/all',async r=>{await new Promise(resolve=>setTimeout(resolve,300));await r.continue();})});
    await changed.page.getByText('Checking publishing access…').waitFor();
    await changed.page.evaluate(base=>{
      localStorage.removeItem('trycord.token.'+base);
      window.dispatchEvent(new StorageEvent('storage',{key:'trycord.token.'+base}));
    },origin);
    await changed.page.getByText('The instance or session changed. Return to Trycord and reopen the announcement manager.').waitFor();
    await changed.page.waitForTimeout(500);
    assert.equal(await changed.page.getByRole('button',{name:'New announcement'}).count(),0);
    console.log('PASS session change during startup never exposes a stale editor');
    console.log('PASS startup browser regressions on actual Worker and disposable backend (iPhone-shaped Chromium).');
  }finally{if(browser)await browser.close();if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}await instance.stop();}
})().catch(err=>{console.error(err);process.exitCode=1;});
