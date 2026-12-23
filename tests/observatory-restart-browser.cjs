'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const http=require('node:http');
const crypto=require('node:crypto');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');
const {pathToFileURL}=require('node:url');
const root=path.join(__dirname,'..'), product=process.env.TRYCORD_TEST_PRODUCT, qa=process.env.TRYCORD_TEST_QA;
const {freePort,apiClient,registerUser}=require(path.join(product,'backend/tests/helpers/instance'));
const {chromium,devices}=require(path.join(qa,'node_modules/playwright-core'));
(async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'trycord-browser-restart-'));
  const apiPort=await freePort(),baseUrl='http://127.0.0.1:'+apiPort;
  const env={NODE_ENV:'test',PATH:process.env.PATH,HOME:dir,HOST:'127.0.0.1',PORT:String(apiPort),SERVER_HOST_TYPE:'express',TRYCORD_INSTANCE_ID:'restart-browser-fixture',TRYCORD_APP_MOUNT:'',TRYCORD_DB_ENV_ONLY:'1',DB_CLIENT:'sqlite',DB_FILE:path.join(dir,'instance.db'),TRYCORD_DB_CONFIG_FILE:path.join(dir,'database.json'),DOTENV_CONFIG_PATH:path.join(dir,'unused.env'),JWT_SECRET:crypto.randomBytes(32).toString('hex'),UPLOAD_DIR:path.join(dir,'uploads'),STORAGE_DRIVER:'local',MAIL_MODE:'disabled',COMMUNITY_DISCOVERY_ENABLED:'off',CONTINUUM_ENABLED:'off',REGISTRATION_ENABLED:'on',EMAIL_VERIFICATION_REQUIRED:'off',VOICE_VIDEO_ENABLED:'off',PUSH_NOTIFICATIONS_ENABLED:'off',ADMIN_USERNAMES:'owner',JOBS_WORKERS:'1',TRYCORD_SELF_RESTART:'systemd',INVOCATION_ID:'a'.repeat(32)};
  // Deliberately simulated external supervisor; only relaunch exit 75.
  const children=[]; let browser,server,origin;
  async function launch(){
    const child=spawn(process.execPath,[path.join(product,'backend/src/server.js')],{cwd:dir,env,stdio:'ignore'});children.push(child);
    for(let i=0;i<100;i++){if(child.exitCode!==null)throw Error('fixture exited '+child.exitCode);try{const r=await apiClient(baseUrl).get('/api/health');if(r.status===200&&r.data.db==='ok')return child;}catch{}await delay(100);}
    throw Error('not ready');
  }
  const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2'};
  try{
    const first=await launch(),exited=once(first,'exit');
    const owner=await registerUser({baseUrl},'owner');
    const endpoint='/api/admin/diagnostics/restart';
    assert.equal((await owner.put(endpoint+'/policy',{enabled:false})).status,200);
    const worker=(await import('data:text/javascript;base64,'+Buffer.from(await fs.readFile(path.join(root,'cloudflare/worker.js'),'utf8')).toString('base64'))).default;
    const asset=async req=>{
      const pathname=new URL(req.url).pathname;
      if(pathname==='/app/backend.json')return Response.json({backendUrl:origin,connectionSelector:false});
      const file=path.resolve(root,'dist','.'+pathname);
      if(!file.startsWith(path.resolve(root,'dist')+path.sep))return new Response('Not found',{status:404});
      try{return new Response(await fs.readFile(file),{headers:{'Content-Type':types[path.extname(file)]||'application/octet-stream'}});}catch{return new Response('Not found',{status:404});}
    };
    server=http.createServer(async(req,res)=>{
      try{const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=chunks.length?Buffer.concat(chunks):undefined;const headers=new Headers(req.headers);
        let response;
        if(req.url.startsWith('/api/')){headers.delete('host');headers.delete('origin');response=await fetch(baseUrl+req.url,{method:req.method,headers,...(body?{body}:{})});}
        else response=await worker.fetch(new Request(origin+req.url,{method:req.method,headers,...(body?{body}:{})}),{ASSETS:{fetch:asset}});
        res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
      }catch{res.writeHead(502);res.end('Fixture restarting');}
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));origin='http://127.0.0.1:'+server.address().port;
    const chrome=(await import(pathToFileURL(path.join(qa,'node_modules/@sparticuz/chromium/build/index.js')).href)).default;
    browser=await chromium.launch({executablePath:await chrome.executablePath(),args:chrome.args});
    const context=await browser.newContext(devices['iPhone 13']);await context.route(u=>u.origin!==origin,r=>r.abort());
    await context.addInitScript(({token,origin})=>{localStorage.setItem('trycord.backendUrl',origin);localStorage.setItem('trycord.token.'+origin,token);},{token:owner.token,origin});
    const page=await context.newPage();await page.goto(origin+'/app/mobile/admin/observatory/');
    await page.getByRole('button',{name:'Maintenance',exact:true}).click();
    const policy=page.getByRole('switch',{name:'Enable supervised restarts'});await policy.waitFor();assert.equal(await policy.getAttribute('aria-checked'),'false');
    assert.equal(await page.getByRole('button',{name:'Restart backend',exact:true}).count(),0);
    await policy.click();await page.getByText('Supervised restarts enabled. You can now restart the backend.').waitFor();
    assert.equal(await policy.getAttribute('aria-checked'),'true');assert.equal((await owner.get(endpoint)).data.enabled,true);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
    if(process.env.TRYCORD_CAPTURE)await page.screenshot({path:path.join(process.env.TRYCORD_CAPTURE,'restart-mobile-enabled.png')});
    await page.getByRole('button',{name:'Restart backend',exact:true}).click();await page.getByRole('button',{name:'Cancel'}).click();assert.equal(first.exitCode,null);
    await page.getByRole('button',{name:'Restart backend',exact:true}).click();await page.getByRole('button',{name:'Confirm backend restart'}).click();
    await page.getByText(/Restart requested/).waitFor();assert.deepEqual(await exited,[75,null]);
    const second=await launch();assert.notEqual(first.pid,second.pid);assert.equal((await owner.get(endpoint)).data.enabled,true);
    await page.reload();await page.getByRole('button',{name:'Maintenance',exact:true}).click();await page.getByRole('button',{name:'Restart backend',exact:true}).waitFor();assert.equal(await page.getByRole('switch',{name:'Enable supervised restarts'}).getAttribute('aria-checked'),'true');
    console.log('PASS actual mobile Maintenance enable/disable, stored policy, explicit user confirmation, graceful exit 75, external fixture relaunch, session and policy restored. PM2 daemon itself not tested.');
  }finally{await browser?.close();if(server)await new Promise(r=>server.close(r));for(const child of children){if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await once(child,'exit');}}await fs.rm(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
