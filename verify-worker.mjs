// Exercise the real worker with the deployed asset-binding settings.
// In automatic HTML mode Cloudflare redirects /docs.html to /docs; a worker
// mapping /docs back to /docs.html would create a redirect loop.

import fs from 'fs';
import path from 'path';
import http from 'http';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'url';
import config from './wrangler-config.js';

// The tree this repository holds, wherever the repository is.
//
// It used to be a fixed path on one machine, so the check could only run
// there - and the build failed everywhere else with a missing directory.
const ROOT = process.env.CF_STAGE || path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(ROOT, 'dist');
const { assets } = config.readWranglerConfig(path.join(ROOT, 'wrangler.jsonc'));
const autoHtml = assets.html_handling !== 'none';
const PORT = 9988;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.png': 'image/png', '.webp': 'image/webp', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.ico': 'image/x-icon', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.map': 'application/json', '.txt': 'text/plain',
};

// Serve exact assets when HTML handling is off; model its redirects when on.
const files = new Map();
(function walk(dir, rel) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, e.name);
    const r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) walk(abs, r);
    else files.set('/' + r, abs);
  }
})(DIST, '');

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  const send = (status, body, type) => {
    res.writeHead(status, { 'Content-Type': type || 'text/plain' });
    res.end(body || '');
  };
  if (autoHtml) {
    const normalized = p.endsWith('/index.html') && files.has(p) ? p.slice(0, -10)
      : p.endsWith('.html') && files.has(p) ? p.slice(0, -5)
      : files.has(p + '/index.html') ? p + '/' : null;
    if (normalized) {
      res.writeHead(307, { Location: normalized });
      return res.end();
    }
  }
  const exact = files.get(p) || (autoHtml && (files.get(p + '.html') || (p.endsWith('/') && files.get(p + 'index.html'))));
  if (!exact) return send(404, 'Not Found');
  const ext = path.extname(exact).toLowerCase();
  return send(200, fs.readFileSync(exact), MIME[ext] || 'application/octet-stream');
});
await new Promise((r) => server.listen(PORT, r));

// env.ASSETS.fetch, backed by the simulation above.
// A backend location must not change which frontend is served.
const env = {
  BACKEND_ORIGIN: 'https://unused.invalid',
  ASSETS: {
    async fetch(input) {
      const u = new URL(typeof input === 'string' ? input : input.url);
      // Return the binding response rather than following redirects.
      const res = await fetch(`http://127.0.0.1:${PORT}${u.pathname}`, { redirect: 'manual' });
      return new Response(res.ok && res.status < 300 ? await res.arrayBuffer() : null, {
        status: res.status, headers: res.headers,
      });
    },
  },
};

// The invite verifier must never query live server metadata using dummy codes.
const localFetch = globalThis.fetch;
globalThis.fetch = async (input, options) => {
  const url = new URL(typeof input === 'string' ? input : input.url);
  if (url.origin === 'https://api.trycord.dev' && /^\/api\/invites\/[A-Za-z0-9-]+\/social$/.test(url.pathname)) {
    return new Response(null, {status:404});
  }
  return localFetch(input, options);
};
const worker = (await import(path.join(ROOT, 'cloudflare', 'worker.js'))).default;

async function hit(pathname) {
  const req = new Request('https://trycord.dev' + pathname);
  const res = await worker.fetch(req, env);
  const body = res.status === 200 ? await res.text() : '';
  return {
    status: res.status,
    body,
    location: res.headers.get('location') || '',
    // The Desktop entry carries `id="app"` on its mount node and no platform
    // attribute; the Mobile entry declares `data-platform="mobile"`. They are
    // two documents, so the checks below tell them apart the way a reader does.
    desktop: body.includes('<meta name="trycord-auth" content="app"') && body.includes('id="root"'),
    mobile: body.includes('data-platform="mobile"'),
    base: (body.match(/<base href="[^"]*">/) || [''])[0],
    type: res.headers.get('content-type') || '',
    cache: res.headers.get('cache-control') || '',
    referrer: res.headers.get('referrer-policy') || '',
    robots: res.headers.get('x-robots-tag') || '',
    csp: res.headers.get('content-security-policy') || '',
    frame: res.headers.get('x-frame-options') || '',
  };
}

const ok = (c, m) => console.log((c ? '  PASS  ' : '  FAIL  ') + m);
let bad = 0;
const fail = (m) => { ok(false, m); bad++; };

{
  const fallbackEnv = { ...env, ASSETS: { async fetch(input) {
    const target = new URL(input.url);
    if (target.pathname === '/app/index.html') throw new Error('test app document unavailable');
    return env.ASSETS.fetch(input);
  } } };
  const page = await worker.fetch(new Request('https://trycord.dev/app/'), fallbackEnv);
  const marker = await page.text();
  if (page.status !== 503 || page.headers.get('cache-control') !== 'no-store' ||
      page.headers.get('retry-after') !== '5' || page.headers.get('x-robots-tag') !== 'noindex' ||
      !marker.includes('We’ll be right back') || !marker.includes('<style>') || /rel=["']stylesheet["']/.test(marker)) fail('Missing app shell must be a branded 503.');
  else ok(true, 'upstream app document failure returns the branded 503');
  const errorAsset = await worker.fetch(new Request('https://trycord.dev/_errors/unavailable.html'), env);
  if (errorAsset.status !== 404) fail('Error response template must not be a public 200 page.');
  else ok(true, 'error response template is not an indexable page');
}

console.log('\n--- reusable bot install pages ---');
for (const code of ['a'.repeat(43), 'tcbi_' + 'b'.repeat(43), 'tcba_' + 'c'.repeat(43)]) {
  const route = '/app/bot-install/' + code;
  const install = await hit(route);
  const script = install.body.match(/src="(\/install-runtime\/assets\/[^"]+\.js)"/)?.[1];
  if (install.status !== 200 || !script || install.robots !== 'noindex' || install.referrer !== 'no-referrer' ||
      (await hit(script)).status !== 200 || (await hit('/bot-install/' + code)).location !== 'https://trycord.dev' + route)
    fail('Bot install page or alias failed.');
}
console.log('\n--- homepage Trycord SMP notice ---');
{
  const page=await hit('/');
  if(page.status!==200||!page.body.includes('We now have a Minecraft server!')||!page.body.includes('smp.trycord.dev')||!page.body.includes('No pay-to-win.')||(page.body.match(/id="public-announcements"/g)||[]).length!==1||!page.body.includes('data-home-style="smp-announcement.')) fail('Trycord SMP notice or independent live announcement container missing.');
  else ok(true,'Homepage community SMP notice preserves independent public announcement container');
}
console.log('\n--- isolated System Monitor administration runtime ---');
{
  const runtime='/system-monitor-runtime/';
  const metadata=JSON.parse((await hit(runtime+'build-info.json')).body);
  if(!/^[a-f0-9]{40}$/.test(metadata.productCommit)||!metadata.sha256) fail('System Monitor build manifest invalid.');
  for(const [name,hash] of Object.entries(metadata.sha256)){
    const asset=files.get(runtime+name);
    if(!asset||createHash('sha256').update(fs.readFileSync(asset)).digest('hex')!==hash) fail('System Monitor checksum mismatch: '+name);
  }
  for(const route of ['/app/admin/system-monitor','/app/admin/system-monitor/','/app/mobile/admin/system-monitor','/app/mobile/admin/system-monitor/']){
    const page=await hit(route),script=page.body.match(/src="(\/system-monitor-runtime\/assets\/[^"\s]+\.js)"/)?.[1],inline=page.body.match(/<style data-system-monitor-css="(\/system-monitor-runtime\/assets\/[^"\s]+\.css)">([\s\S]*?)<\/style>/);
    if(page.status!==200||!script||!inline||page.cache!=='no-store'||page.robots!=='noindex, nofollow'||page.referrer!=='no-referrer'||page.frame!=='DENY'||!page.csp.includes("frame-ancestors 'none'")||!page.csp.includes("script-src 'self'")||/src="[^"]*\/app\/assets\//.test(page.body)) fail('System Monitor isolated private admin route invalid: '+route);
    else if((await hit(script)).status!==200||(await hit(inline[1])).status!==200||createHash('sha256').update(inline[2]).digest('hex')!==metadata.sha256[inline[1].slice(runtime.length)])fail('System Monitor runtime assets invalid: '+route);
    else ok(true,'System Monitor route and privacy headers '+route);
  }
  if((await hit(runtime+'system-monitor-only.html')).status!==404||(await hit(runtime+'assets/missing-monitor.js')).status!==404)fail('System Monitor raw HTML or missing assets must not return a shell.');
  for(const route of ['/app/','/app/mobile/'])if(!(await hit(route)).body.includes('src="'+runtime+'admin-entry.js"'))fail('Missing System Monitor navigation script: '+route);
  const inventory=JSON.parse((await hit(runtime+'module-inventory.json')).body);
  if(inventory.some(name=>/(?:^|\/)(?:activities|games|aether|relay|three)(?:\/|$)/i.test(name)))fail('Unrelated game assets in System Monitor runtime.');
}
console.log('\n--- isolated Observatory administration runtime ---');
{
  const before = bad;
  const runtime = '/observatory-runtime/';
  const raw = runtime + 'observatory-only.html';
  const marker = await hit(runtime + 'build-info.json');
  let hashes = {};
  try {
    const metadata = JSON.parse(marker.body);
    hashes = metadata.sha256 || {};
    if (marker.status !== 200 || !/^[a-f0-9]{40}$/.test(metadata.productCommit) ||
        !/^[a-f0-9]{40}$/.test(metadata.navigationProductCommit)) fail('Observatory build marker missing or invalid.');
  } catch {
    fail('Observatory build marker is not valid JSON.');
  }
  const exactHtml = files.get(raw);
  if (!exactHtml || !hashes['observatory-only.html']) fail('Observatory document or checksum missing.');
  for (const [file, hash] of Object.entries(hashes)) {
    const pathname = runtime + file;
    const asset = files.get(pathname);
    if (!asset || !/^[a-f0-9]{64}$/.test(hash) ||
        createHash('sha256').update(fs.readFileSync(asset)).digest('hex') !== hash) {
      fail('Observatory staged checksum mismatch: ' + pathname);
    }
  }
  for (const route of ['/app/admin/observatory', '/app/admin/observatory/',
                       '/app/mobile/admin/observatory', '/app/mobile/admin/observatory/']) {
    const page = await hit(route);
    const script = page.body.match(/src="(\/observatory-runtime\/assets\/[^"]+\.js)"/)?.[1];
    const inline = page.body.match(/<style data-observatory-css="(\/observatory-runtime\/assets\/[^"]+\.css)">([\s\S]*?)<\/style>/);
    const css = inline?.[1];
    if (page.status !== 200 || !exactHtml || page.body !== fs.readFileSync(exactHtml, 'utf8') ||
        !script || !css || !hashes[script.slice(runtime.length)] || !hashes[css.slice(runtime.length)] ||
        !inline || createHash('sha256').update(inline[2]).digest('hex') !== hashes[css.slice(runtime.length)] ||
        !page.csp.includes("style-src 'self' 'unsafe-inline'") ||
        !page.type.includes('text/html') || page.cache !== 'no-store' ||
        page.robots !== 'noindex, nofollow' || page.referrer !== 'no-referrer' || page.frame !== 'DENY' ||
        !page.csp.includes("script-src 'self'") || !page.csp.includes("frame-ancestors 'none'") ||
        /src="[^"]*\/app\/assets\//.test(page.body)) {
      fail('Observatory document, assets or privacy headers invalid: ' + route);
      continue;
    }
    const js = await hit(script), style = await hit(css);
    if (js.status !== 200 || !js.type.includes('javascript') ||
        style.status !== 200 || !style.type.includes('text/css') ||
        createHash('sha256').update(js.body).digest('hex') !== hashes[script.slice(runtime.length)] ||
        createHash('sha256').update(style.body).digest('hex') !== hashes[css.slice(runtime.length)]) {
      fail('Observatory served script or stylesheet invalid: ' + route);
    }
  }
  if ((await hit(raw)).status !== 404 ||
      (await hit(runtime + 'assets/missing-observatory.js')).status !== 404) {
    fail('Observatory raw document and missing assets must not return a shell.');
  }
  for (const route of ['/app/', '/app/mobile/']) {
    if (!(await hit(route)).body.includes('src="' + runtime + 'admin-entry.js"')) fail('Missing Observatory navigation script: ' + route);
  }
  const entry = await hit(runtime + 'admin-entry.js');
  const native = await hit('/app/mobile/js/views/admin.js');
  if (entry.status !== 200 || !entry.type.includes('javascript') ||
      createHash('sha256').update(entry.body).digest('hex') !== hashes['admin-entry.js'] ||
      native.status !== 200 || !native.body.includes('observatoryCard') ||
      !native.body.includes('platform.admin') || !native.body.includes('/admin/observatory/')) fail('Missing or invalid Observatory navigation assets.');
  ok(bad === before, 'four Observatory routes, isolated asset checksums, privacy headers and desktop/mobile navigation');
}
console.log('\n--- standalone developer portal ---');
{
  const paths = ['/developers/','/developers/console','/developers/console/applications','/developers/console/keys','/developers/console/webhooks'];
  for (const route of paths) {
    const response = await hit(route);
    const script = response.body.match(/src="(\/portal-runtime\/assets\/[^"]+\.js)"/)?.[1];
    if (response.status !== 200 || !script || response.base !== '<base href="/app/">' ||
        response.cache !== 'no-store' || response.robots !== 'noindex' || response.referrer !== 'no-referrer' ||
        /src="[^"]*\/app\/assets\//.test(response.body) || (await hit(script)).status !== 200)
      fail('Standalone portal entry did not serve its isolated assets: ' + route);
  }
  const mainApp = await hit('/app/');
  if (!mainApp.desktop || mainApp.body.includes('/portal-runtime/assets/')) fail('Portal bundles must not alter /app.');
  for (const [oldPath, nextPath] of [
    ['/developers', '/developers/'],
    ['/applications', '/developers/console/applications'],
    ['/app/developer', '/developers/console/applications'],
    ['/developer', '/developers/console/applications'],
    ['/app/home/developer/keys', '/developers/console/keys'],
    ['/app/developer/webhooks', '/developers/console/webhooks'],
  ]) {
    const response = await hit(oldPath);
    if (response.status !== 302 || response.location !== 'https://trycord.dev' + nextPath) fail('Stale portal URL: ' + oldPath);
  }
  ok(true, 'checked standalone portal documents and legacy redirects');
}
{
  const metadata = JSON.parse(fs.readFileSync(path.join(DIST, 'build-info.json'), 'utf8'));
  if (!/^\d+\.\d+\.\d+(-[a-z0-9.-]+)?$/i.test(metadata.releaseVersion)) fail('Missing staged product release version.');
  for (const track of ['ember-room','quiet-orbit','first-light']) {
    const asset = '/app/assets/music/' + track + '.mp3';
    const response = await worker.fetch(new Request('https://trycord.dev' + asset), env);
    if (response.status !== 200 || response.headers.get('content-type') !== 'audio/mpeg' ||
        (await response.arrayBuffer()).byteLength < 1000) fail('Bundled audio missing at ' + asset);
  }
  ok(true, 'checked product version metadata and all bundled ambient audio');
  if (metadata.rc4Commit) {
    if (metadata.releaseVersion !== (metadata.rc14Commit ? '1.0.0-rc14' : metadata.rc13Commit ? '1.0.0-rc13' : metadata.rc12Commit ? '1.0.0-rc12' : metadata.rc11Commit ? '1.0.0-rc11' : metadata.rc10Commit ? '1.0.0-rc10' : metadata.rc9Commit ? '1.0.0-rc9' : metadata.rc8Commit ? '1.0.0-rc8' : metadata.rc7Commit ? '1.0.0-rc7' : metadata.rc6Commit ? '1.0.0-rc6' : metadata.rc5Commit ? '1.0.0-rc5' : '1.0.0-rc4') || !/^[a-f0-9]{40}$/.test(metadata.rc4Commit)) fail('Wrong release version or pin for the staged RC4 client.');
    for (const route of ['/app/settings', '/app/settings/appearance', '/app/dms']) {
      const response = await hit(route);
      if (response.status !== 200 || !response.desktop || response.base !== '<base href="/app/">') fail('RC4 app route unavailable: ' + route);
    }
    const change = await hit('/changelog');
    if (!change.body.includes('id="rc4"')) fail('RC4 release notes not served.');
    ok(true, 'checked RC4 settings, DM inbox and release notes');
  }
  if (metadata.rc5Commit) {
    if (!/^[a-f0-9]{40}$/.test(metadata.rc5Commit)) fail('Wrong source pin for the staged RC5 client.');
    const changelog = await hit('/changelog');
    if (!changelog.body.includes('id="rc5"')) fail('RC5 release notes not served.');
    ok(true, 'checked the RC5 source pin and release notes');
  }
  if (metadata.rc6Commit) {
    if (!/^[a-f0-9]{40}$/.test(metadata.rc6Commit)) fail('Wrong source pin for the staged RC6 client.');
    const changelog = await hit('/changelog');
    if (!changelog.body.includes('id="rc6"')) fail('RC6 release notes not served.');
    const app = await hit('/app/settings');
    const sheet = app.body.match(/href="\.\/(assets\/[\w.-]+\.css)"/)?.[1];
    const css = sheet ? await hit('/app/' + sheet) : null;
    if (css?.status !== 200 || !css.body.includes('--glass-chrome-coverage') || !css.body.includes('--glass-inner-fill')) fail('RC6 glass stylesheet not served.');
    ok(true, 'checked the RC6 app glass stylesheet and release notes');
  }
  if (metadata.rc8Commit) {
    if (!/^[a-f0-9]{40}$/.test(metadata.rc8Commit)) fail('Wrong source pin for the staged RC8 client.');
    const changelog = await hit('/changelog');
    if (changelog.status !== 200 || !changelog.body.includes('id="rc8"')) fail('RC8 release notes not served.');
    const inbox = await hit('/app/dms');
    if (inbox.status !== 200 || !inbox.desktop) fail('RC8 messages entry is unavailable.');
    ok(true, 'checked the RC8 pin, messages entry and release notes');
  }
  if (metadata.rc14Commit) {
    if (!/^[a-f0-9]{40}$/.test(metadata.rc14Commit)) fail('Wrong source pin for staged RC14.');
    const changelog=await hit('/changelog');
    if (changelog.status!==200 || !changelog.body.includes('id="rc14"') || !changelog.body.includes('Tempered Signal')) {
      fail('RC14 release notes not served.');
    }
    for (const route of ['/app/home/activities','/app/home/bridge','/app/home/andromeda','/app/home/containment',
      '/app/home/velocity','/app/home/sovereign','/app/home/blackout','/app/admin/settings']) {
      const app=await hit(route);
      if (app.status!==200 || !app.desktop || app.base!=='<base href="/app/">') fail('RC14 app shell unavailable: ' + route);
    }
    ok(true, 'checked the RC14 pin, changelog, activities and administration entry points');
  }
  if (metadata.rc13Commit) {
    if (!/^[a-f0-9]{40}$/.test(metadata.rc13Commit)) fail('Wrong source pin for staged RC13.');
    const changelog=await hit('/changelog');
    if (changelog.status!==200 || !changelog.body.includes('id="rc13"')) fail('RC13 release notes not served.');
    const activities=await hit('/app/home/activities');
    if (activities.status!==200 || !activities.desktop) fail('Activities does not open the app shell.');
    ok(true, 'checked the RC13 tag, changelog and Activities entry');
  }
  if (metadata.rc12Commit) {
    if (!/^[a-f0-9]{40}$/.test(metadata.rc12Commit)) fail('Wrong source pin for staged RC12.');
    const changelog=await hit('/changelog');
    if (changelog.status!==200 || !changelog.body.includes('id="rc12"')) fail('RC12 release notes not served.');
  }
  if (metadata.rc11Commit) {
    if (!/^[a-f0-9]{40}$/.test(metadata.rc11Commit)) fail('Wrong source pin for staged RC11.');
    const changelog=await hit('/changelog');
    if (changelog.status!==200 || !changelog.body.includes('id="rc11"')) fail('RC11 release notes not served.');
    const admin=await hit('/app/admin/settings?area=features');
    if (admin.status!==200 || !admin.desktop) fail('Feature availability does not open the admin client.');
  }
  if (metadata.rc10Commit) {
    if (!/^[a-f0-9]{40}$/.test(metadata.rc10Commit)) fail('Wrong source pin for staged RC10.');
    const changelog=await hit('/changelog');
    if (changelog.status!==200 || !changelog.body.includes('id="rc10"')) fail('RC10 release notes not served.');
  }
  if (metadata.rc9Commit) {
    if (!/^[a-f0-9]{40}$/.test(metadata.rc9Commit)) fail('Wrong source pin for the staged RC9 client.');
    const changelog = await hit('/changelog');
    if (changelog.status !== 200 || !changelog.body.includes('id="rc9"')) fail('RC9 release notes not served.');
    for (const route of ['/app/home/activities', '/app/home/relay', '/app/server/demo/channel/general/relay/practice']) {
      const response = await hit(route);
      if (response.status !== 200 || !response.desktop || response.base !== '<base href="/app/">') fail('RC9 Relay entry not served: ' + route);
    }
    ok(true, 'checked RC9 source pin, Relay routes and release notes');
  }

}
console.log('\n--- system-wide announcement surfaces ---');
{
  const before = bad;
  const homepage = await hit('/');
  const homeModule = homepage.body.match(/src="(\/js\/home-announcements(?:\.[a-f0-9]+)?\.js)"/)?.[1];
  if (!homepage.body.includes('id="public-announcements" aria-label="Public announcements" hidden') || !homeModule || !(await hit(homeModule)).type.includes('javascript')) fail('Public homepage banner or script missing.');
  if (homepage.body.indexOf('id="public-announcements"') > homepage.body.indexOf('<header class="site-header">')) fail('Public banner is not at the top.');
  if(homeModule){
    const homeScript=await hit(homeModule);
    const dependency=homeScript.body.match(/from '\.\/(announcement-banner\.([a-f0-9]{12})\.js)'/);
    if(!dependency)fail('Public announcement dependency is not versioned.');
    else { const script=await hit('/js/'+dependency[1]); if(script.status!==200||createHash('sha256').update(script.body).digest('hex').slice(0,12)!==dependency[2])fail('Public announcement dependency hash mismatch.'); }
  }

  for (const route of ['/app/admin/announcements','/app/admin/announcements/','/app/mobile/admin/announcements','/app/mobile/admin/announcements/']) {
    const page = await hit(route);
    if (page.status !== 200 || !page.body.includes('id="manager-root"') || page.cache !== 'no-store' || page.frame !== 'DENY' || page.referrer !== 'no-referrer' || !page.robots.includes('noindex') || !page.csp.includes("script-src 'self'")) fail('Announcement manager route or security headers incorrect: ' + route);
    const startup=page.body.match(/<script async src="(\/announcement-runtime\/manager-startup-([a-f0-9]{12})\.js)"><\/script>/);
    if (!startup || page.body.includes('type="module"') || !page.body.includes('id="manager-retry"')) fail('Missing bounded classic manager startup: '+route);
    else { const js=await hit(startup[1]); if(js.status!==200||!js.type.includes('javascript')||createHash('sha256').update(js.body).digest('hex').slice(0,12)!==startup[2]) fail('Manager startup bundle invalid: '+route); }
    for(const name of ['announcement-surfaces.css','manager.css']){
      const inline=page.body.match(new RegExp('<style data-announcement-manager-style="'+name.replace('.','\\.')+'">([\\s\\S]*?)<\\/style>'));
      const asset=files.get('/announcement-runtime/'+name);
      if(!inline || !asset || inline[1]!==fs.readFileSync(asset,'utf8')) fail('Missing exact inline manager stylesheet: '+name);
    }
  }
  for (const route of ['/app/','/app/mobile/']) {
    const page = await hit(route);
    const entry = page.body.match(/src="(\/announcement-runtime\/app-entry\.[a-f0-9]{12}\.js)"/)?.[1];
    if (!entry || !page.body.includes('<style data-announcement-style>') || !page.body.includes('position:fixed;inset-block-start:')) { fail('Missing floating announcement entry or inline style: '+route); continue; }
    const script = await hit(entry);
    if (script.status !== 200 || !script.type.includes('javascript')) fail('Missing versioned announcement app script: '+entry);
    for (const name of script.body.matchAll(/from '\.\/((?:announcement-banner|session)\.[a-f0-9]{12}\.js)'/g)) {
      if ((await hit('/announcement-runtime/'+name[1])).status !== 200) fail('Missing versioned announcement dependency: '+name[1]);
    }
  }
  for (const name of ['app-entry.js','manager-entry.js','session.js','announcement-banner.js','announcement-manager.js','announcement-surfaces.css','app-banner.css','manager.css']) {
    const asset = await hit('/announcement-runtime/'+name);
    if (asset.status !== 200 || !/javascript|text\/css/.test(asset.type)) fail('Missing announcement asset: '+name);
  }
  if ((await hit('/announcement-runtime/manager.html')).status !== 404 || (await hit('/announcement-runtime/missing.js')).status !== 404) fail('Raw manager document or missing asset must not resolve.');
  ok(bad === before,'Public top banner, four isolated manager routes, desktop/mobile app entry and privacy headers');
}

console.log('\n--- public site must be untouched ---');
{
  let n = 0;
  const PAGES = { '/': 'index.html', '/features': 'features.html', '/docs': 'docs.html',
    '/download': 'download.html', '/about': 'about.html', '/support': 'support.html',
    '/security': 'security.html', '/status': 'status.html', '/privacy': 'privacy.html',
    '/terms': 'terms.html', '/trust-and-safety': 'trust-and-safety.html',
    '/instances-terms': 'instances-terms.html' };
  for (const p of Object.keys(PAGES)) {
    const r = await hit(p);
    if (r.status !== 200 || r.desktop || r.mobile) fail(p.padEnd(20) + 'status=' + r.status);
    else n++;
  }
  ok(n === Object.keys(PAGES).length, n + ' public routes return their own page and never an app document');
}

// Every page in the tree, by its clean address.
//
// The worker used to answer a page only if it was named in a hand-written
// map, and a page that was not in the map 404ed here while it worked on the
// origin. The list here is read from the tree rather than written out, so a
// page the tree holds is a page this checks.
console.log('\n--- every page in the tree, by its clean address ---');
{
  // The addresses that belong to the application rather than to the public
  // site. `/login`, `/register` and `/forgot` are the application's own, and
  // so is `/home`: the application's home route, with the public homepage at
  // `/`. Each is redirected into /app/ rather than answered with a second
  // copy, and each is checked above.
  const APPLICATION_ADDRESSES = ['/login', '/register', '/forgot', '/reset-password', '/verify-email', '/home'];
  const pages = [...files.keys()]
    .filter((p) => /^\/[^/]+\.html$/.test(p) && p !== '/index.html' && p !== '/404.html')
    .map((p) => p.replace(/\.html$/, ''))
    .map((p) => p === '/developers' ? '/developers/docs' : p)
    .filter((p) => APPLICATION_ADDRESSES.indexOf(p) === -1);
  let n = 0;
  for (const p of pages) {
    const r = await hit(p);
    if (r.status !== 200 || r.desktop || r.mobile) fail(p.padEnd(26) + 'status=' + r.status);
    else n++;
  }
  ok(n === pages.length, n + '/' + pages.length
    + ' pages are reachable by their clean address (a page cannot 404 by being forgotten)');
}

if (JSON.parse(fs.readFileSync(path.join(DIST, 'build-info.json'), 'utf8')).logoCommit) {
  console.log('\n--- app tab icon does not depend on a separate asset ---');
  {
    const { body } = await hit('/app/login');
    const icon = /<link rel="icon"[^>]+href="([^"]+)"/i.exec(body)?.[1];
    if (!icon?.startsWith('data:image/svg+xml,') || !decodeURIComponent(icon).includes('Trycord favicon')) {
      fail('The desktop app inline tab icon is missing or is not the Trycord mark');
    } else {
      ok(true, 'The login document includes the Trycord tab icon');
    }
    const legacyIcon = await hit('/app/assets/favicon-GBAbCnNy.svg');
    if (legacyIcon.status !== 200 || !legacyIcon.type.includes('image/svg+xml')) fail('Already-open tabs lost their previous favicon');
  }
}

console.log('\n--- app caching keeps documents current and hashed chunks reusable ---');
{
  const doc = await hit('/app/login');
  const js = /src="[^"]*?\/(client-[^"/]+\.js)"/.exec(doc.body)?.[1];
  const css = /href="[^"]*?\/(client-[^"/]+\.css)"/.exec(doc.body)?.[1];
  if (!doc.cache.includes('no-store') || !js || !css) fail('The app document must be fresh and reference hashed assets');
  else {
    for (const asset of [js, css]) {
      const result = await hit('/app/assets/' + asset);
      if (result.status !== 200 || !result.cache.includes('immutable')) fail(asset + ' was not served with immutable caching');
    }
    const config = await hit('/app/backend.json');
    if (config.cache.includes('immutable')) fail('Connection configuration must not be cached as immutable');
  }
}

console.log('\n--- the public support desk opens the mounted ticket app ---');
{
  const landing = await hit('/support');
  const desk = await hit('/app/support/tickets');
  const appeal = await hit('/support/tickets');
  if (landing.status !== 200 || landing.desktop || !landing.body.includes('href="/app/support/tickets#support-ticket-new"') || !landing.body.includes('href="/app/support/tickets#support-appeal-new"') ||
      [desk, appeal].some(result => result.status !== 200 || !result.desktop || !result.base.includes('/app/'))) {
    fail('The support landing or its ticket application is not reachable.');
  } else {
    ok(true, 'the support CTA and existing appeal links both reach the ticket application');
  }
}
console.log('\n--- the homepage has self-contained styling and preview images ---');
{
  const home = await hit('/');
  if (!home.body.includes('<title>Trycord | Community chat</title>') ||
      !home.body.includes('rel="icon" href="data:image/svg+xml;base64,')) fail('Homepage title or embedded icon is missing.');
  const styles = [...home.body.matchAll(/<style data-home-style="([^"]+)">([\s\S]*?)<\/style>/g)];
  const expectedStyles = ['design-tokens', 'site', 'ember-docs', 'workbench'];
  if (home.body.includes('data-public-tour')) expectedStyles.push('public-ground');
  const actualStyles = styles.map(([, file]) => file.replace(/\.[a-f0-9]{12}\.css$/, ''));
  if (expectedStyles.some(style => !actualStyles.includes(style))) fail('The homepage is missing required embedded styles.');
  if (home.body.includes('data-public-tour')) {
    for (const chapter of ['group-chat', 'voice', 'self-host']) {
      const match = home.body.match(new RegExp('/media/tour/' + chapter + '\\.[a-f0-9]{12}\\.webp'));
      if (!match) { fail('Missing lazy tour image for ' + chapter + '.'); continue; }
      const media = await hit(match[0]);
      if (media.status !== 200 || media.type !== 'image/webp' || !media.body.length) fail('Invalid tour image ' + chapter + '.');
    }
  }
  for (const [, file, inline] of styles) {
    const css = await hit('/css/' + file);
    if (css.status !== 200 || !/^text\/css\b/i.test(css.type) || css.body.trim() !== inline.trim()) {
      fail(file + ' does not match the deployed stylesheet.');
    }
  }
  const embedded = [...home.body.matchAll(/"data:image\/webp;base64,([A-Za-z0-9+/=]+)"/g)];
  if (embedded.length !== 5) fail('The hero and three showcase posters were not embedded.');
  for (const [, bytes] of embedded) {
    const contents = Buffer.from(bytes, 'base64');
    if (contents.length < 1024 || contents.toString('ascii', 8, 12) !== 'WEBP') fail('An embedded showcase image is invalid.');
  }
  const clips = [...new Set([...home.body.matchAll(/"(\/media\/[\w./-]+\.mp4)"/g)].map((match) => match[1]))];
  if (clips.length !== 3) fail('The showcase needs all three video clips.');
  for (const pathname of clips) {
    const media = await hit(pathname);
    if (media.status !== 200 || media.type !== 'video/mp4' || !media.body.length) fail(pathname + ' did not serve its video.');
  }
}

console.log('\n--- every public document includes its own styles ---');
{
  const staticHtml = [...files.keys()].filter(file => file.endsWith('.html') && !file.startsWith('/app/') && !['/portal-runtime/portal-only.html','/install-runtime/install-only.html','/observatory-runtime/observatory-only.html','/system-monitor-runtime/system-monitor-only.html','/announcement-runtime/manager.html'].includes(file) && file !== '/_errors/unavailable.html');
  const checkPublicStyles = (body, label) => {
    const styles = [...body.matchAll(/<style data-(?:home|public)-style="([^"]+)">([\s\S]*?)<\/style>/g)];
    if (styles.length < (label === '/try.html' ? 1 : 2) || /<link\b[^>]*\brel=["']stylesheet["']/i.test(body)) {
      fail(label + ' still depends on external styles.');
      return;
    }
    for (const [, file, inline] of styles) {
      const stored = files.get('/css/' + file);
      if (!stored || fs.readFileSync(stored, 'utf8').trim() !== inline.trim()) fail(label + ' has stale ' + file);
    }
  };
  for (const page of staticHtml) checkPublicStyles(fs.readFileSync(files.get(page), 'utf8'), page);
  for (const route of ['/communities','/docs','/developers/docs','/status','/privacy','/support']) {
    const page = await hit(route);
    checkPublicStyles(page.body, route);
    if (page.status !== 200 || page.desktop || page.cache !== 'no-store') fail(route + ' has unexpected routing or caching.');
  }
}

console.log('\n--- public assets still served ---');
{
  let n = 0;
  for (const p of ['/css/site.css', '/js/site.js', '/assets/trycord-assets/app/trycord-app-icon.svg']) {
    const r = await hit(p);
    if (r.status === 200) n++; else fail(p.padEnd(26) + 'status=' + r.status);
  }
  ok(n === 3, 'public css/js/icons resolve');
}

console.log('\n--- only the bundled product build can answer /app ---');
const shell = await hit('/app/');
if (shell.status !== 200 || !shell.desktop || shell.cache !== 'no-store') fail('canonical shell must be the current built client and not cached');
else ok(true, 'the current build serves /app/ without an upstream HTML request');
for (const m of shell.body.matchAll(/(?:src|href)="\.\/(assets\/client-[^"]+\.(?:js|css))"/g)) {
  const asset = await hit('/app/' + m[1]);
  if (asset.status !== 200 || asset.desktop || !/javascript|text\/css/.test(asset.type)) fail('broken compiled asset ' + m[1]);
}
for (const alias of ['/app?from=bookmark', '/app.html?from=bookmark', '/app/index.html?from=bookmark', '/app/client.html?from=bookmark']) {
  const result = await hit(alias);
  if (result.status !== 302 || result.location !== 'https://trycord.dev/app/?from=bookmark') {
    fail('competing entry point ' + alias + ': ' + result.location);
  }
}
for (const file of ['/backend.json', '/app/backend.json', '/app/mobile/backend.json']) {
  const result = await hit(file);
  if (result.status !== 200 || JSON.parse(result.body).backendUrl !== new URL(process.env.TRYCORD_DEPLOY_ORIGIN || 'https://api.trycord.dev').origin) fail('wrong API at ' + file);
}
{
  const login = await hit('/app/login');
  const raw = login.body.match(/<script type="application\/json" id="trycord-hosted-endpoints">([^<]+)<\/script>/)?.[1];
  const embedded = raw && JSON.parse(raw);
  const deployed = JSON.parse((await hit('/app/backend.json')).body);
  if (!embedded || !embedded.connectionSelector || embedded.backendUrl !== deployed.backendUrl ||
      JSON.stringify(embedded.fallbackUrls) !== JSON.stringify(deployed.fallbackUrls)) {
    fail('The sign-in document does not carry the configured hosted endpoints.');
  }
}
{
  const code = 'a'.repeat(43);
  const routes = ['/app/login','/app/register','/app/forgot','/app/two-step',
    '/app/reset-password/sample-token','/app/verify-email/sample-token','/app/invite/sample-code',
    '/app/bot-install/' + code,
    '/app/mobile/reset-password/sample-token'];
  for (const route of routes) {
    const page = await hit(route);
    if (page.status !== 200 || page.cache !== 'no-store' || page.referrer !== 'no-referrer' ||
        page.robots !== 'noindex' || page.body.includes('sample-token') || page.body.includes('sample-code') || page.body.includes(code)) {
      fail(route + ' has incorrect authentication document privacy headers.');
    }
  }
  const installAlias = await hit('/bot-install/' + code);
  const privateRedirect = installAlias.status === 302 && installAlias.location.endsWith('/app/bot-install/' + code)
    && installAlias.referrer === 'no-referrer' && installAlias.robots === 'noindex' && installAlias.cache === 'no-store';
  if (!privateRedirect) fail('Bot install alias does not redirect privately to the hosted app.');
}

console.log('\n--- the Desktop SPA fallback: every app route ---');
const APP = ['/app/', '/app/home', '/app/discover/templates', '/app/dms', '/app/dms/abc', '/app/friends', '/app/notifications',
  '/app/menu', '/app/discover', '/app/support', '/app/settings', '/app/settings/privacy',
  '/app/settings/security', '/app/settings/appearance', '/app/settings/notifications',
  '/app/settings/account', '/app/admin', '/app/admin/users', '/app/admin/reports', '/app/admin/audit',
  '/app/admin/pages', '/app/admin/gdpr', '/app/server/abc', '/app/server/abc/channel/xyz',
  '/app/server/abc/channel/xyz/pins', '/app/server/abc/members', '/app/server/abc/roles',
  '/app/server/abc/settings', '/app/c/slug', '/app/c/slug/channel/general',
  '/app/users/abc', '/app/invite/CODE', '/app/servers/new', '/app/login', '/app/register', '/app/forgot',
  '/app/account', '/app/support/appeals', '/app/federation',
  '/app/federation/community/eu.trycord.test/ember-test',
  '/app/federation/community/eu.trycord.test/ember-test/channel/general'];
{
  let n = 0;
  for (const p of APP) {
    const r = await hit(p);
    if (r.status === 200 && r.desktop && r.base === '<base href="/app/">') n++;
    else fail(p.padEnd(34) + 'status=' + r.status + ' desktop=' + r.desktop + ' base=' + r.base);
  }
  ok(n === APP.length, n + '/' + APP.length + ' Desktop routes return the shell with <base href="/app/">');
}

console.log('\n--- the Mobile module: its own document, its own base ---');
const MOBILE = ['/app/mobile/', '/app/mobile/settings', '/app/mobile/settings/security',
  '/app/mobile/home', '/app/mobile/dms', '/app/mobile/menu', '/app/mobile/discover',
  '/app/mobile/notifications', '/app/mobile/admin', '/app/mobile/login',
  '/app/mobile/register', '/app/mobile/forgot', '/app/mobile/support'];
{
  let n = 0;
  for (const p of MOBILE) {
    const r = await hit(p);
    if (r.status === 200 && r.mobile && r.base === '<base href="/app/mobile/">') n++;
    else fail(p.padEnd(34) + 'status=' + r.status + ' mobile=' + r.mobile + ' base=' + r.base);
  }
  ok(n === MOBILE.length, n + '/' + MOBILE.length + ' Mobile routes return the Mobile doc with <base href="/app/mobile/">');
}

console.log('\n--- /app/mobile with no trailing slash ---');
{
  const r = await hit('/app/mobile');
  if (!(r.status === 302 && r.location === 'https://trycord.dev/app/mobile/')) {
    fail('/app/mobile -> ' + r.status + ' ' + r.location);
  }
  ok(r.status === 302, '/app/mobile redirects to /app/mobile/');
}

console.log('\n--- the origin-root /mobile alias ---');
{
  const want = {
    '/mobile': 'https://trycord.dev/app/mobile/',
    '/mobile/': 'https://trycord.dev/app/mobile/',
    '/mobile/settings': 'https://trycord.dev/app/mobile/settings',
    '/mobile/settings/security': 'https://trycord.dev/app/mobile/settings/security',
  };
  let n = 0;
  for (const from of Object.keys(want)) {
    const r = await hit(from);
    if (r.status === 302 && r.location === want[from]) n++;
    else fail(from.padEnd(28) + '-> ' + r.status + ' ' + r.location + ' (want 302 ' + want[from] + ')');
  }
  ok(n === Object.keys(want).length, '/mobile/* redirects onto the mounted Mobile location');
}

console.log('\n--- real assets must be returned as themselves ---');
{
  const DESKTOP_ASSETS = ['/app/js/main.js', '/app/css/app.css', '/app/backend.json',
    '/app/packages/nav.js', '/app/assets/trycord-assets/brand/trycord-symbol.svg'];
  const MOBILE_ASSETS = ['/app/mobile/js/main.js', '/app/mobile/css/app.css', '/app/mobile/backend.json',
    // packages/ is shared at the client root, one directory up: the Mobile entry
    // reaches it as ../../packages/..., so there is no /app/mobile/packages.
    '/app/packages/brand.js', '/app/packages/nav.js'];
  let n = 0;
  for (const p of DESKTOP_ASSETS.concat(MOBILE_ASSETS)) {
    const r = await hit(p);
    if (r.status === 200 && !r.desktop && !r.mobile) n++;
    else fail(p.padEnd(52) + 'status=' + r.status + ' (served as a document?)');
  }
  ok(n === DESKTOP_ASSETS.length + MOBILE_ASSETS.length, n + ' real assets are returned as themselves');
}

const appManifest = path.join(DIST, 'app', 'app.webmanifest');
if (fs.existsSync(appManifest)) {
  const app = await hit('/app/');
  const manifest = await hit('/app/app.webmanifest');
  if (app.status !== 200 || !app.body.includes('rel="manifest" href="./app.webmanifest"') ||
      !app.body.includes('rel="apple-touch-icon"') || manifest.status !== 200) {
    fail('The app entry does not expose its install manifest and iPhone icon.');
  } else {
    const install = JSON.parse(manifest.body);
    const base = new URL('/app/app.webmanifest', 'https://trycord.dev');
    const start = new URL(install.start_url, base);
    if (start.pathname !== '/app/home' || install.display !== 'standalone' ||
        (await hit(start.pathname)).status !== 200) fail('Install launch does not resolve to the app home.');
    else ok(true, 'the install manifest opens the mounted app and uses its app icon');
    if (JSON.parse(fs.readFileSync(path.join(DIST, 'build-info.json'), 'utf8')).rc7Commit) {
      if (!manifest.type.startsWith('application/manifest+json') || manifest.cache !== 'no-cache' ||
          new URL(install.id, base).pathname !== '/app/home' || new URL(install.scope, base).pathname !== '/app/') {
        fail('The install manifest MIME type, cache policy, identity or scope is wrong.');
      }
      const touch = /<link rel="apple-touch-icon" sizes="180x180" href="([^"]+)"/.exec(app.body)?.[1];
      if (!touch) fail('The iPhone touch icon link is not a sized PNG.');
      async function png(url, pixels) {
        const response = await worker.fetch(new Request(url), env);
        const bytes = Buffer.from(await response.arrayBuffer());
        if (response.status !== 200 || !response.headers.get('content-type')?.startsWith('image/png') ||
            bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
            bytes.readUInt32BE(16) !== pixels || bytes.readUInt32BE(20) !== pixels) fail('Invalid PNG at ' + url);
      }
      if (touch) await png(new URL(touch, 'https://trycord.dev/app/'), 180);
      await png(new URL('https://trycord.dev/apple-touch-icon.png'), 180);
      for (const [purpose, pixels] of [['any', 192], ['any', 512], ['maskable', 512]]) {
        const icon = install.icons.find(icon => icon.purpose === purpose && icon.sizes === pixels + 'x' + pixels);
        if (!icon) fail('Missing install icon: ' + purpose + ' ' + pixels);
        else await png(new URL(icon.src, base), pixels);
      }
      const ico = await worker.fetch(new Request('https://trycord.dev/favicon.ico'), env);
      const icoBytes = Buffer.from(await ico.arrayBuffer());
      if (ico.status !== 200 || icoBytes.length < 6 || icoBytes.readUInt16LE(2) !== 1) fail('Missing favicon fallback.');
      else ok(true, 'validated Apple, adaptive, launcher and favicon assets');
    }
  }
}

const manifestFile = path.join(DIST, 'app', 'chunk-manifest.json');
if (fs.existsSync(manifestFile)) {
  const active = new Set(JSON.parse(fs.readFileSync(manifestFile, 'utf8')));
  const retained = fs.readdirSync(path.join(DIST, 'app', 'assets'))
    .filter(name => /^[-\w.]+-[-\w]{8}\.(?:js|css)$/.test(name) && !active.has(name));
  if (!retained.length) fail('No previous app chunks were retained.');
  for (const [kind, name] of [
    ['previous script', retained.find(name => name.endsWith('.js'))],
    ['previous CSS', retained.find(name => name.endsWith('.css'))],
  ]) {
    if (!name) continue;
    const asset = await hit('/app/assets/' + name);
    if (asset.status !== 200 || asset.desktop || asset.mobile || !asset.cache.includes('immutable')) {
      fail(kind + ' does not remain available as an immutable asset.');
    } else ok(true, kind + ' remains available to open tabs');
  }
}

console.log('\n--- a missing asset is a 404, never the shell ---');
{
  const MISSES = ['/app/js/nope.js', '/app/js/app/missing.mjs', '/app/css/nope.css',
    '/app/packages/nope.js', '/app/assets/nope.svg',
    '/app/mobile/js/nope.js', '/app/mobile/css/nope.css', '/app/mobile/packages/nope.js'];
  let n = 0;
  for (const p of MISSES) {
    const r = await hit(p);
    if (r.status === 404 && !r.desktop && !r.mobile) n++;
    else fail(p.padEnd(34) + 'status=' + r.status + ' desktop=' + r.desktop + ' mobile=' + r.mobile);
  }
  ok(n === MISSES.length, n + '/' + MISSES.length + ' missing assets under /app and /app/mobile return 404');
}

console.log('\n--- an extensionless app route still falls back to its own document ---');
{
  const r = await hit('/app/nope-not-real');
  ok(r.status === 200 && r.desktop, '/app/nope-not-real -> the Desktop shell (route, not asset)');
  const m = await hit('/app/mobile/nope-not-real');
  ok(m.status === 200 && m.mobile, '/app/mobile/nope-not-real -> the Mobile document (route, not asset)');
}

{
  const result = await hit('/admin?next=https://outside.example');
  if (result.status !== 302 || result.location !== 'https://trycord.dev/app/admin') fail('Admin bookmark must redirect to the canonical app route.');
  else ok(true, 'Admin bookmark reaches the app without forwarding its query');
}

console.log('\n--- auth aliases ---');
{
  let n = 0;
  for (const [from, to] of [['/login', '/app/login'], ['/register', '/app/register'], ['/forgot', '/app/forgot']]) {
    const r = await hit(from);
    const want = 'https://trycord.dev' + to;
    if (r.status === 302 && r.location === want) n++;
    else fail(from + ' -> ' + r.status + ' ' + r.location + ' (want 302 ' + want + ')');
  }
  ok(n === 3, '/login /register /forgot redirect into /app/*');
}

console.log('\n--- the application\'s home is reachable from the root ---');
{
  // `/home` is the application's home route. The public site keeps its
  // homepage in a file called home.html, so the catch-all answered `/home`
  // with a second copy of the marketing page - the same page as `/`, at a
  // URL that belongs to the application.
  let n = 0;
  for (const from of ['/home', '/home/']) {
    const r = await hit(from);
    const want = 'https://trycord.dev/app/home';
    if (r.status === 302 && r.location === want) n++;
    else fail(from + ' -> ' + r.status + ' ' + r.location + ' (want 302 ' + want + ')');
  }
  ok(n === 2, '/home and /home/ redirect into /app/home');
}

console.log('\n--- the public homepage is still at the root ---');
{
  const r = await hit('/');
  ok(r.status === 200, '/ status=' + r.status + ' (want 200)');
}

console.log('\n--- /app with no trailing slash ---');
{
  const r = await hit('/app');
  ok(r.status === 302 && r.location === 'https://trycord.dev/app/', '/app redirects to /app/');
}

console.log('\n--- unknown root paths 404 with the page ---');
{
  const r = await hit('/nothing-here');
  ok(r.status === 404, '/nothing-here status=' + r.status + ' (want 404)');
}

console.log('\n' + (bad ? bad + ' FAILURE(S)' : 'all checks passed'));
server.close();
process.exit(bad ? 1 : 0);
