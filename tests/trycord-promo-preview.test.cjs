const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
async function worker(){return (await import('data:text/javascript;base64,'+Buffer.from(fs.readFileSync(path.join(__dirname,'../cloudflare/worker.js'),'utf8')).toString('base64'))).default;}
const promo='<!doctype html><head><title>Trycord</title><meta property="og:title" content="Original"><meta property="og:image" content="https://trycord.dev/media/trycord-social-card.png"></head><body></body>';
const root='<!doctype html><head><title>Trycord</title><meta name="description" content="Generic"></head><body></body>';
const asset={fetch:async r=>{const p=new URL(r.url).pathname;if(p==='/index.html'||p==='/try.html')return new Response(p==='/try.html'?promo:root,{headers:{'content-type':'text/html'}});return new Response('not found',{status:404});}};
test('homepage unfurl displays the authentic promo metadata and image',async()=>{const r=await (await worker()).fetch(new Request('https://trycord.dev/',{headers:{'Sec-GPC':'1'}}),{ASSETS:asset});const h=await r.text();assert.equal(r.status,200);assert.match(h,/Your community\. Your infrastructure\./);assert.match(h,/https:\/\/trycord\.dev\/media\/trycord-social-card\.png/);assert.match(h,/og:image:width/);assert.equal((h.match(/property="og:title"/g)||[]).length,1);});
test('dedicated static advert does not receive duplicate Open Graph tags',async()=>{for(const route of ['/try','/try.html']){const r=await (await worker()).fetch(new Request('https://trycord.dev'+route),{ASSETS:asset});const h=await r.text();assert.equal(r.status,200);assert.equal((h.match(/property="og:title"/g)||[]).length,1);assert.match(h,/content="Original"/);}});
const inviteShellAsset={fetch:async r=>new URL(r.url).pathname==='/app/index.html'?new Response('<html><head><title>Trycord</title><meta property="og:title" content="old"></head><body>Actual app shell</body></html>',{headers:{'content-type':'text/html','etag':'old'}}):new Response('not found',{status:404})};
test('real invite address unfurls community identity from API, retaining normal app shell',async()=>{
 const original=global.fetch;let calls=0;
 global.fetch=async (url,options)=>{
  calls++;assert.equal(url,'https://api.trycord.dev/api/invites/TEST/social');assert.equal(options.redirect,'error');
  assert.deepEqual(options.headers,{Accept:'application/json'});
  return Response.json({name:'Actual Server',description:'Friends & games',memberCount:41,icon:true,banner:true});
 };
 try{
  const w=await worker();
  const response=await w.fetch(new Request('https://trycord.dev/app/invite/TEST?utm_source=ignored',{headers:{'Cookie':'secret','Authorization':'Bearer secret','User-Agent':'Discordbot'}}),{ASSETS:inviteShellAsset});
  const result=await response.text();
  assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');assert.equal(response.headers.get('etag'),null);
  assert.match(result,/Join Actual Server on Trycord/);assert.match(result,/41 members · Friends &amp; games/);
  assert.match(result,/\/TEST\/social\/banner/);assert.match(result,/\/TEST\/social\/icon/);
  assert.match(result,/Actual app shell/);assert.equal((result.match(/property="og:title"/g)||[]).length,1);
  assert.doesNotMatch(result,/utm_source|secret/);
  const redirect=await w.fetch(new Request('https://trycord.dev/invite/TEST'),{ASSETS:inviteShellAsset});
  assert.equal(redirect.status,302);assert.equal(redirect.headers.get('location'),'https://trycord.dev/app/invite/TEST');
  assert.equal(calls,1);
 }finally{global.fetch=original;}
});
test('private, missing, revoked or API failure unfurls only neutral Trycord card',async()=>{
 const original=global.fetch;
 try{
  const w=await worker();
  for(const testFetch of [async()=>new Response('missing',{status:404}),async()=>{throw Error('offline');}]){
   global.fetch=testFetch;
   const response=await w.fetch(new Request('https://trycord.dev/app/invite/TEST'),{ASSETS:inviteShellAsset});
   const result=await response.text();assert.equal(response.status,200);
   assert.match(result,/You’re invited to Trycord/);assert.doesNotMatch(result,/\/social\/|\/invite\/TEST/);
  }
 }finally{global.fetch=original;}
});
