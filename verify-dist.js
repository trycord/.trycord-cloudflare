// Verifies the built tree in ./dist. Run after build.js; a non-zero exit means
// do not deploy.
//
// Checks three things, because each has broken this deployment in the past:
//   1. the public site and the WAC are present where the Worker expects them
//   2. Wrangler is pointed at a directory and entry point that exist
//   3. the WAC's module graph is intact, so the app cannot boot into a blank
//      page from a dangling import
const { readWranglerConfig, workerOwnsNavigation } = require('./wrangler-config');
const fs = require('fs');
const path = require('path');
const { checkPublishedTree } = require('./publish-tree');

const ROOT = __dirname;
const DIST = path.join(ROOT, 'dist');

let pass = 0, fail = 0;
const ok = (n, c, d) => { c ? pass++ : fail++; console.log((c ? '  ok   ' : ' FAIL  ') + n + (c ? '' : '  -> ' + d)); };
const has = (p) => fs.existsSync(path.join(DIST, p));

// Every file under a directory, so a check can cover the whole tree rather than
// a hand-kept list of the files it happened to remember.
function walkFiles(dir, ext) {
  const out = [];
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) stack.push(full);
      else if (!ext || full.endsWith(ext)) out.push(full);
    }
  }
  return out;
}
// Relative to dist/ unless given an absolute path. Accepting an absolute path
// matters: the Wrangler checks below resolve against the repo root, and a
// helper that silently re-rooted them at dist/ reported a directory that
// exists as missing.
const isDir = (p) => {
  try { return fs.statSync(path.isAbsolute(p) ? p : path.join(DIST, p)).isDirectory(); } catch { return false; }
};

if (!isDir('')) {
  console.error('dist/ does not exist. Run: node build.js');
  process.exit(1);
}
checkPublishedTree(DIST);

console.log('--- public site at the root ---');
for (const f of ['index.html', 'home.html', 'docs.html', 'documentation.html', '404.html',
  'about.html', 'download.html', 'features.html', 'privacy.html', 'security.html',
  'status.html', 'support.html', 'terms.html', 'instances-terms.html', 'trust-and-safety.html']) {
  ok('/' + f, has(f), 'missing');
}
ok('/css/site.css', has(path.join('css', 'site.css')), 'missing');
ok('/js/site.js', has(path.join('js', 'site.js')), 'missing');
ok('/js/status.js', has(path.join('js', 'status.js')), 'missing');
// Brand images are republished from the WAC tree. They are the one thing here
// that has no duplicate source any more, so a missed copy step is fatal.
//
// The site asks for the asset library, so the library is what has to be there:
// the app icons, the fonts and the brand images, all under the one path.
for (const a of [
  'trycord-assets/app/favicon.svg',
  'trycord-assets/app/trycord-app-icon.svg',
  'trycord-assets/app/trycord-logo.ico',
  'trycord-assets/app/trycord-og-image.png',
  'trycord-assets/brand/trycord-symbol.svg',
  'trycord-assets/fonts/manrope-latin-wght-normal.woff2',
  'trycord-assets/fonts/jetbrains-mono-latin-wght-normal.woff2',
  'trycord-assets/tokens/trycord.css',
]) {
  ok('/assets/' + a, has(path.join('assets', a)), 'missing');
}

console.log('\n--- WAC under /app/ ---');
ok('/app/ is a directory', isDir('app'), 'missing');
for (const f of ['index.html', 'backend.json']) ok('/app/' + f, has(path.join('app', f)), 'missing');
for (const d of ['css', 'js', 'packages', 'assets']) ok('/app/' + d + '/', isDir(path.join('app', d)), 'missing');
// The client split into an entry tree (app/js, one file per concern plus the
// lazy views/ under it) and a shared platform (app/packages). Both are real
// source directories now, so the module count covers the whole tree rather than
// app/js alone.
const moduleFiles = [
  ...walkFiles(path.join(DIST, 'app', 'js'), '.js'),
  ...walkFiles(path.join(DIST, 'app', 'packages'), '.js'),
];
ok('/app/js/ and /app/packages/ hold the WAC modules', moduleFiles.length > 20, 'found ' + moduleFiles.length);
ok('/app/assets/ preserved', isDir(path.join('app', 'assets')), 'missing');

// The Mobile module is a second entry document under the same mount, with its
// own <base>. It is what a phone is handed to, so a build that forgets it
// deploys a site where the handoff leads nowhere and every /app/mobile/ route
// is answered by the Desktop shell (or the 404 page).
ok('/app/mobile/ is a directory', isDir(path.join('app', 'mobile')), 'missing');
for (const f of ['index.html', 'backend.json']) ok('/app/mobile/' + f, has(path.join('app', 'mobile', f)), 'missing');
ok('/app/mobile/js/ has the mobile entry', isDir(path.join('app', 'mobile', 'js')), 'missing');
{
  const m = has('app/mobile/index.html') ? fs.readFileSync(path.join(DIST, 'app', 'mobile', 'index.html'), 'utf8') : '';
  ok('app/mobile/index.html declares its own mount', /<base\s+href=["']\/app\/mobile\//i.test(m),
    'no <base href="/app/mobile/"> in the mobile shell');
}
ok('no _redirects: the Worker owns the app routing', !has('_redirects'), 'remove the competing route map');
const shell = fs.readFileSync(path.join(DIST, 'app', 'index.html'), 'utf8');
ok('the modern app shell owns /app/', shell.includes('<meta name="trycord-auth" content="app"') &&
  /<base href="\/app\/"/.test(shell) && /id="root"/.test(shell) &&
  !/src="[^"]*js\/main\.js"/.test(shell), 'built React shell or mount missing, or legacy boot entry present');
const entry = [...shell.matchAll(/(?:src|href)="\.\/(assets\/client-[^"]+\.(?:js|css))"/g)].map((m) => m[1]);
ok('the Vite JS entry and stylesheet exist', entry.some((f) => f.endsWith('.js')) &&
  entry.some((f) => f.endsWith('.css')) && entry.every((f) => has('app/' + f)), entry.join(', '));
const rootBundles = fs.readdirSync(path.join(DIST, 'assets'), { withFileTypes: true })
  .filter((f) => f.isFile() && /\.(?:js|css)$/.test(f.name) && has('app/assets/' + f.name));
ok('compiled app chunks are not duplicated at the site root', rootBundles.length === 0,
  rootBundles.map((f) => f.name).join(', '));
ok('index.html is substantial', has('index.html') &&
  fs.statSync(path.join(DIST, 'index.html')).size > 2000, 'too small');
for (const f of ['terms', 'privacy']) {
  const page = fs.readFileSync(path.join(DIST, f + '.html'), 'utf8');
  ok(f + ' states its version and date', /Template last revised:/.test(page) &&
    /Effective on this instance:/.test(page), 'missing policy dates');
}
for (const f of ['terms', 'privacy', 'instances-terms', 'security', 'trust-and-safety']) {
  const page = fs.readFileSync(path.join(DIST, f + '.html'), 'utf8');
  ok(f + ' hides operator-only drafting banner', !/<strong>Legal review required before publication\.<\/strong>/.test(page));
}
ok('index.html and home.html are identical',
  has('index.html') && has('home.html') &&
  fs.readFileSync(path.join(DIST, 'index.html'), 'utf8') === fs.readFileSync(path.join(DIST, 'home.html'), 'utf8'), 'differ');

console.log('\n--- wrangler can actually use it ---');
const wrangler = path.join(ROOT, 'wrangler.jsonc');
if (!fs.existsSync(wrangler)) {
  ok('wrangler.jsonc exists', false, 'missing');
} else {
  ok('wrangler.jsonc exists', true);
  const config = readWranglerConfig(wrangler);
  const dir = typeof config.assets?.directory === 'string' ? config.assets.directory : null;
  const main = typeof config.main === 'string' ? config.main : null;
  ok('assets.directory is ./dist', !!dir && dir.replace(/^\.\//, '') === 'dist', dir || 'not set');
  ok('Worker owns canonical URLs before assets load', workerOwnsNavigation(config.assets?.run_worker_first), 'asset-first routing would bypass redirects');
  ok('assets.directory exists on disk', !!dir && isDir(path.join(ROOT, dir.replace(/^\.\//, ''))), 'missing');
  if (main) {
    ok('wrangler main target exists: ' + main, fs.existsSync(path.join(ROOT, main)), 'MISSING - wrangler would fail');
  } else {
    ok('wrangler.jsonc parses as JSONC', true, 'no main entry (worker-style config)');
  }
}

// These files configure the browser. Check their origins deterministically;
// production DNS and CORS are deployment smoke checks, not build dependencies.
{
  const read = (file) => JSON.parse(fs.readFileSync(path.join(DIST, file), 'utf8'));
  const app = read('app/backend.json');
  const site = read('backend.json');
  const mobile = read('app/mobile/backend.json');
  const target = new URL(app.backendUrl);
  const expected = process.env.TRYCORD_DEPLOY_ORIGIN || 'https://api.trycord.dev';
  ok('site, app, and mobile have the same configured HTTPS API origin',
    target.protocol === 'https:' && target.origin === new URL(expected).origin &&
    app.backendUrl === target.origin && app.backendUrl === site.backendUrl &&
    app.backendUrl === mobile.backendUrl, 'browser runtime config does not match');
  const backup = new URL(process.env.TRYCORD_BACKEND_URL || 'https://trycord-api.wispbyte.app').origin;
  const want = JSON.stringify(backup === target.origin ? [] : [backup]);
  ok('hosted backup is shared and the app opts in to automatic selection', app.connectionSelector === true &&
    [app, mobile, site].every((cfg) => JSON.stringify(cfg.fallbackUrls) === want), want);

}
// Every "Open the app" call to action must address the app, not the site root.
// On this deployment the root is the marketing site, so a link to "/" lands the
// reader on the homepage instead of in the application. It was inconsistent -
// terms, privacy and support were correct and the rest were not - and nothing
// caught the difference, because both destinations are valid pages.
{
  const offenders = [];
  for (const f of walkFiles(path.join(DIST), '.html')) {
    const html = fs.readFileSync(f, 'utf8');
    const re = /<a[^>]*href="([^"]*)"[^>]*>\s*Open the app\s*<\/a>/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
      if (m[1] !== '/app/' && m[1] !== '/app') {
        offenders.push(path.relative(DIST, f) + ' -> ' + m[1]);
      }
    }
  }
  ok('every "Open the app" links to /app/', offenders.length === 0,
    offenders.slice(0, 5).join(', '));
}

// The tree says where it came from, and the product has moved on since.
//
// The tree is committed and published by hand, so "is what I am about to
// publish the current product?" is a question the tree has to answer on its
// own. The marker the build writes says which revision it was built from,
// and this says out loud when that revision is not the one the branch points
// at - which is how a site ends up serving last month's pages while the
// repository says it was rebuilt.
//
// A tree built from an older revision on purpose - a rollback - is not a
// failure. It is said out loud, and the publish is left to the operator.
{
  const marker = path.join(DIST, 'build-info.json');
  ok('the tree says which revision it was built from', has('build-info.json'),
    'there is no build-info.json in the tree, so nothing can say how old it is');
  if (has('build-info.json')) {
    let info = null;
    try { info = JSON.parse(fs.readFileSync(marker, 'utf8')); } catch { info = null; }
    ok('the marker names the revision it was built from', !!(info && info.commit),
      'the marker does not name a commit');

    const ref = String((info && info.ref) || '').trim();
    const commit = String((info && info.commit) || '').trim();
    if (ref && commit) {
      // The branch's head, asked of the remote. A remote that cannot be
      // reached is not a failure: the tree is still what it says it is.
      let head = '';
      try {
        const { execFileSync } = require('child_process');
        const url = process.env.TRYCORD_REPO || 'https://github.com/trycord/.trycord.git';
        const out = execFileSync('git', ['ls-remote', url, ref], { encoding: 'utf8' });
        head = (out.split(/\s+/)[0] || '').trim();
      } catch { head = ''; }
      if (head) {
        const same = head.startsWith(commit) || commit.startsWith(head);
        if (!same) {
          console.log(`  note   the tree was built from ${commit.slice(0, 12)} and ${ref} is at `
            + `${head.slice(0, 12)} - rebuild before publishing, unless this is a rollback`);
        } else {
          pass++;
          console.log('  ok    the tree was built from the head of ' + ref);
        }
      }
    }
  }
}

console.log(`\nverify-dist: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
