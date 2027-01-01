// Routing for trycord.dev.
//
// Two surfaces share this origin: the public website at the root, and the WAC
// application under /app/. Everything that decides which one answers a request
// is in this file, because Cloudflare Pages-style _redirects is not an option
// here - wrangler validates it and rejects a rule whose target matches its own
// source pattern.
//
// The worker owns HTML routing. The asset binding serves exact files, so
// mapping a clean URL to its HTML file cannot redirect back to that URL.

// A path whose last segment carries a file extension is an asset, not a client
// route. The origin draws the same line (serve-client.js: `/\.[a-z0-9]+$/`), and
// it has to be drawn here too or the two hosts disagree: the generic fallback
// below answers a missing module with the shell, so a typo or a stale reference
// arrives at the browser as HTML where it expected JavaScript - a MIME/syntax
// error a long way from the cause, instead of a 404 at the address that is wrong.
const ASSET_PATH = /\.[a-z0-9]+$/i;
const APP_CHUNK = /^\/app\/assets\/[\w.-]+-[\w-]{8}\.(?:js|css)$/;
const INSTALL_CODE = '(?:(?:tcbi|tcba)_)?[A-Za-z0-9_-]{43}';
const APP_INSTALL_PATH = new RegExp('^/app/bot-install/' + INSTALL_CODE + '/?$');
const PUBLIC_INSTALL_PATH = new RegExp('^/bot-install/' + INSTALL_CODE + '/?$');
const ANNOUNCEMENT_PATH = /^\/app(?:\/mobile)?\/admin\/announcements\/?$/;
const SYSTEM_MONITOR_PATH = /^\/app(?:\/mobile)?\/admin\/system-monitor\/?$/;
const OBSERVATORY_PATH = /^\/app(?:\/mobile)?\/admin\/observatory\/?$/;
const PORTAL_PATH = /^\/developers\/(?:console(?:\/(?:applications|keys|webhooks))?\/?)?$/;

// Vite puts content hashes in these filenames. Documents and backend.json
// must revalidate independently; neither is part of this asset class.
function withAppChunkCache(path, response) {
  if (response.status === 200 && path === '/app/app.webmanifest') {
    const headers = new Headers(response.headers);
    headers.set('Content-Type', 'application/manifest+json; charset=utf-8');
    headers.set('Cache-Control', 'no-cache');
    return new Response(response.body, { status: 200, headers });
  }
  if (response.status !== 200 || !APP_CHUNK.test(path) ||
      !/javascript|^text\/css/i.test(response.headers.get('content-type') || '')) return response;
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  return new Response(response.body, { status: response.status, headers });
}

// The public 404 page, with a 404 status. Fetching it plainly would return a 200
// carrying the not-found page, so a client checking status would read a missing
// path as a real one.
async function notFound(request, env) {
  const page = await env.ASSETS.fetch(
    new Request(new URL('/404.html', request.url), request),
  );
  return new Response(page.body, { status: 404, headers: page.headers });
}

const ERROR_DOCUMENT = '/_errors/unavailable.html';

async function unavailable(request, env) {
  const headers = {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'retry-after': '5',
    'referrer-policy': 'no-referrer',
    'x-robots-tag': 'noindex',
  };
  if (request.method === 'HEAD') return new Response(null, { status: 503, headers });
  try {
    const page = await env.ASSETS.fetch(new Request(new URL(ERROR_DOCUMENT, request.url)));
    if (page.ok) return new Response(page.body, { status: 503, headers });
  } catch { /* The same binding can be unavailable for error assets too. */ }
  return new Response('<!doctype html><meta charset="utf-8"><title>Trycord temporarily unavailable</title><h1>We’ll be right back</h1><p><a href="">Try again</a> · <a href="/status">Service status</a></p>', { status: 503, headers });
}

// The page's own metadata.
//
// The instance adds the canonical link and the social tags to the pages it
// serves, using its own address. This deployment serves the same files from
// the asset binding, so it does the same thing - with the address the request
// came in on, so a self-hosted deployment points at itself.
async function withPageMeta(request, response) {
  const type = response.headers.get('content-type') || '';
  if (!type.includes('text/html')) return response;
  let html;
  try {
    html = await response.text();
  } catch {
    return response;
  }
  if (!html.includes('</head>')) return response;

  const origin = new URL(request.url).origin;
  const path = new URL(request.url).pathname.replace(/\/+$/, '') || '/';
  const url = origin + path;
  const esc = (s) => String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const titleM = /<title>([\s\S]*?)<\/title>/i.exec(html);
  const descM = /<meta\s+name="description"\s+content="([^"]*)"/i.exec(html);
  const promo = path === '/' || path === '/welcome';
  const title = promo ? 'Trycord | Your community. Your infrastructure.' : titleM ? esc(titleM[1].trim()) : 'Trycord';
  const image = origin + (promo ? '/media/trycord-social-card.png' : '/assets/trycord-assets/app/trycord-og-image.png');
  const meta = [
    '<link rel="canonical" href="' + esc(url) + '">',
    '<meta property="og:url" content="' + esc(url) + '">',
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="Trycord">',
    '<meta property="og:title" content="' + title + '">',
    '<meta property="og:image" content="' + esc(image) + '">',
    '<meta name="twitter:card" content="summary_large_image">',
    '<meta name="twitter:title" content="' + title + '">',
    '<meta name="twitter:image" content="' + esc(image) + '">',
  ];
  if (descM || promo) {
    const description = promo ? 'Chat · Voice · Activities · Free · Open-source · Self-hostable.' : descM[1];
    meta.push('<meta property="og:description" content="' + esc(description) + '">');
    meta.push('<meta name="twitter:description" content="' + esc(description) + '">');
  }
  if (promo) meta.push('<meta property="og:image:width" content="1200">', '<meta property="og:image:height" content="630">');
  // The intentionally authored static campaign document has a complete set.
  // Do not append a second, conflicting preview for Discord crawlers.
  const authoredPromo = (path === '/try' || path === '/try.html') && html.includes('property="og:title"');
  let head = authoredPromo ? html : html.replace('</head>', '  ' + meta.join('\n  ') + '\n</head>');
  if (request.method === 'GET' && path === '/') {
    // Keep the visible disclosure in the footer and retain normal site layout.
    const footer = '<div class="wrap footer-bottom">';
    if (head.includes(footer)) head = head.replace(footer, footer + HOME_ANALYTICS_DISCLOSURE);
    else if (head.includes('</footer>')) head = head.replace('</footer>', HOME_ANALYTICS_DISCLOSURE + '</footer>');
    else head = head.replace('</body>', HOME_ANALYTICS_DISCLOSURE + '</body>');
    if (origin === 'https://trycord.dev' && request.headers.get('Sec-GPC') !== '1' && request.headers.get('DNT') !== '1') {
      head = head.replace('</body>', homepageAnalyticsEmbed(new URL(request.url)) + '</body>');
    }
  }
  const headers = new Headers(response.headers);
  headers.set('content-type', 'text/html; charset=utf-8');
  headers.delete('content-length');
  headers.delete('content-encoding');
  headers.delete('etag');
  headers.set('Cache-Control', 'no-store');
  headers.delete('speculation-rules');
  return new Response(head, { status: response.status, statusText: response.statusText, headers });
}

// App documents always come from the same build as their assets. Wispbyte
// is the API, never a fallback UI (the compiled backend.json names it).
async function appShell(request, env, route, documentName = 'index.html') {
  let response;
  try {
    response = await env.ASSETS.fetch(new Request(new URL(route + documentName, request.url), request));
  } catch {
    return unavailable(request, env);
  }
  if (!response.ok) return unavailable(request, env);
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'no-store');
  const appPath = new URL(request.url).pathname;
  if (SYSTEM_MONITOR_PATH.test(appPath) || OBSERVATORY_PATH.test(appPath) || ANNOUNCEMENT_PATH.test(appPath)) {
    headers.set('Referrer-Policy', 'no-referrer');
    headers.set('X-Robots-Tag', 'noindex, nofollow');
    headers.set('X-Frame-Options', 'DENY');
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' https:; img-src 'self' data:; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; object-src 'none'");
  }
  if (PORTAL_PATH.test(appPath) || /^\/app(?:\/mobile)?\/(?:login|register|forgot|two-step|reset-password|verify-email|invite|bot-install)(?:\/|$)/i.test(appPath)) {
    headers.set('Referrer-Policy', 'no-referrer');
    headers.set('X-Robots-Tag', 'noindex');
  }
  return new Response(response.body, { status: 200, headers });
}

function redirect(request, from, to) {
  const destination = new URL(to, request.url);
  destination.search = from.search;
  return Response.redirect(destination, 302);
}

// Keep vendor JavaScript off documents with access to Trycord's session storage.
const HOME_ANALYTICS_FRAME = '/_analytics/home';
const PRIVATUS_ORIGIN = 'https://privatusstats.com';
const HOME_ANALYTICS_DISCLOSURE =
  '<p>Privatus Analytics tracks visits to this homepage. It is the only analytics tracker installed here.</p>';
// The sandbox cannot read the parent URL. Forward campaign labels only, not the
// raw query, click IDs, or referral/reset tokens, and validate both hops.
function homepageCampaignQuery(url) {
  const safe = new URLSearchParams();
  for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']) {
    const values = url.searchParams.getAll(key);
    if (values.length !== 1) continue;
    const value = values[0].toLowerCase();
    if (/^[a-z0-9][a-z0-9_-]{0,63}$/.test(value) &&
        !/^[0-9]{7,}$/.test(value) && !/^[0-9a-f]{24,}$/.test(value) &&
        !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)) safe.set(key, value);
  }
  const query = safe.toString();
  return query ? '?' + query.replace(/&/g, '&amp;') : '';
}
function homepageAnalyticsEmbed(url) {
  return '<iframe title="Homepage visit analytics" src="' + HOME_ANALYTICS_FRAME +
    homepageCampaignQuery(url) + '" sandbox="allow-scripts" referrerpolicy="no-referrer" hidden aria-hidden="true"></iframe>';
}

function homepageAnalytics(url) {
  // The frame has its own opaque origin: it cannot read the parent DOM, app tokens,
  // cookies, or local storage. Do not add allow-same-origin.
  return new Response(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Homepage visit analytics</title>
<link rel="canonical" href="https://trycord.dev/${homepageCampaignQuery(url)}">
<script defer src="${PRIVATUS_ORIGIN}/js/pa.js" data-site="pa_V0D7SAVB3B" data-modules="engage,auto,vitals,clicks,ask" data-canonical="true"></script>
</head><body></body></html>`, { headers: {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': [
      'sandbox allow-scripts',
      "default-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'self'",
      'script-src ' + PRIVATUS_ORIGIN,
      'connect-src ' + PRIVATUS_ORIGIN,
      'img-src ' + PRIVATUS_ORIGIN,
    ].join('; '),
  } });
}

const CODE = '[a-zA-Z0-9][a-zA-Z0-9-]{1,22}[a-zA-Z0-9]';
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
function codeFromPath(path) {
  return new RegExp('^/invite/(' + CODE + ')/?$').exec(path)?.[1]?.toUpperCase() || null;
}
async function fetchMetadata(apiBase, code) {
  try {
    const r = await fetch(apiBase + '/api/invites/' + encodeURIComponent(code) + '/social', {
      redirect: 'error', signal: AbortSignal.timeout(1500), headers: { Accept: 'application/json' },
    });
    if (!r.ok) return null;
    // The destination is configured by the operator, not by the link or requester.
    return await r.json();
  } catch { return null; }
}
function injectInviteMeta(html, { origin, path, apiBase, code, info }) {
  if (!/<\/head\s*>/i.test(html)) return html;
  const valid = info && typeof info.name === 'string' && info.name.trim();
  const title = valid ? 'Join ' + info.name.trim().slice(0,100) + ' on Trycord' : 'You’re invited to Trycord';
  const count = valid && Number.isSafeInteger(info.memberCount) && info.memberCount >= 0
    ? info.memberCount.toLocaleString('en-US') + (info.memberCount === 1 ? ' member' : ' members') : '';
  const description = valid
    ? [count, typeof info.description === 'string' ? info.description.trim().slice(0,240) : ''].filter(Boolean).join(' · ') || 'Join the community on Trycord.'
    : 'Open the invitation in Trycord to see details and join.';
  const media = apiBase + '/api/invites/' + encodeURIComponent(code) + '/social/';
  const banner = valid && info.banner === true ? media + 'banner' : null;
  const icon = valid && info.icon === true ? media + 'icon' : null;
  const primary = banner || icon || origin + '/assets/trycord-assets/app/trycord-pwa-512.png';
  const attrs = [
    ['og:type','website'], ['og:site_name','Trycord'], ['og:title',title],
    ['og:description',description], ...(valid ? [['og:url',origin+path]] : []), ['og:image',primary],
    ['og:image:alt', banner ? 'Community banner' : icon ? 'Community icon' : 'Trycord'],
    ...(banner && icon ? [['og:image',icon],['og:image:alt','Community icon']] : []),
  ].map(([k,v])=>'<meta property="'+esc(k)+'" content="'+esc(v)+'">');
  attrs.push(...[['twitter:card',banner?'summary_large_image':'summary'],['twitter:title',title],
    ['twitter:description',description],['twitter:image',primary]].map(([k,v])=>'<meta name="'+esc(k)+'" content="'+esc(v)+'">'));
  // Drop default OG/Twitter fields rather than sending two conflicting cards.
  const clean = html.replace(/<meta\b[^>]*\b(?:property|name)\s*=\s*["'](?:og:|twitter:)[^"']*["'][^>]*>/gi,'')
    .replace(/<title\b[^>]*>[\s\S]*?<\/title>/i,()=>'<title>'+esc(title)+'</title>');
  return clean.replace(/<\/head\s*>/i,()=>attrs.join('\n')+'\n</head>');
}


// This is an HTML metadata lookup only, never an API proxy. No cookies, auth,
// user-selected host, redirect follow, or request query is forwarded.
async function inviteShell(request, env, code) {
  const url = new URL(request.url);
  const page = await appShell(request, env, '/app/');
  if (!page.ok || request.method !== 'GET') return page;
  const upstream = 'https://api.trycord.dev';
  const info = url.origin === 'https://trycord.dev' ? await fetchMetadata(upstream, code) : null;
  const html = injectInviteMeta(await page.text(), {
    origin: url.origin, path: url.pathname, apiBase: upstream, code, info,
  });
  const headers = new Headers(page.headers);
  for (const k of ['content-length','content-encoding','etag']) headers.delete(k);
  headers.set('Cache-Control', 'no-store');
  headers.set('Referrer-Policy','no-referrer');
  headers.set('X-Robots-Tag','noindex');
  headers.set('Content-Type','text/html; charset=utf-8');
  return new Response(html, {status:200, headers});
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const inviteCode = codeFromPath(path.startsWith('/app/') ? path.slice(4) : path);
    if (inviteCode && ['GET','HEAD'].includes(request.method)) {
      if (!path.startsWith('/app/')) return new Response(null, {status:302, headers: {
        Location: new URL('/app' + path + url.search, url).href,
        'Cache-Control':'no-store', 'Referrer-Policy':'no-referrer', 'X-Robots-Tag':'noindex',
      }});
      return inviteShell(request, env, inviteCode);
    }
    if (path === HOME_ANALYTICS_FRAME) {
      // Only a same-origin embedded visit should run the tracker.
      if (url.origin !== 'https://trycord.dev' || request.method !== 'GET' ||
          request.headers.get('Sec-GPC') === '1' || request.headers.get('DNT') === '1' || request.headers.get('Sec-Fetch-Dest') !== 'iframe' ||
          request.headers.get('Sec-Fetch-Site') !== 'same-origin') return notFound(request, env);
      return homepageAnalytics(url);
    }
    if (ANNOUNCEMENT_PATH.test(path)) return appShell(request, env, '/announcement-runtime/', 'manager.html');
    if (path === '/announcement-runtime/manager.html') return notFound(request, env);
    if (SYSTEM_MONITOR_PATH.test(path)) return appShell(request, env, '/system-monitor-runtime/', 'system-monitor-only.html');
    if (path === '/system-monitor-runtime/system-monitor-only.html') return notFound(request, env);
    if (OBSERVATORY_PATH.test(path)) return appShell(request, env, '/observatory-runtime/', 'observatory-only.html');
    if (path === '/observatory-runtime/observatory-only.html') return notFound(request, env);
    if (path === ERROR_DOCUMENT) return notFound(request, env);
    if (path === '/developers') return redirect(request, url, '/developers/');
    if (PORTAL_PATH.test(path)) return appShell(request, env, '/portal-runtime/', 'portal-only.html');
    if (path === '/portal-runtime/portal-only.html') return redirect(request, url, '/developers/');
    if (/^\/applications\/?$/.test(path)) {
      return redirect(request, url, '/developers/console/applications');
    }
    const previousPortal = /^\/(?:app\/)?(?:home\/)?developer(?:\/(applications|keys|webhooks))?\/?$/.exec(path);
    if (previousPortal) {
      return redirect(request, url, '/developers/console/' + (previousPortal[1] || 'applications'));
    }


    if (APP_INSTALL_PATH.test(path)) return appShell(request, env, '/install-runtime/', 'install-only.html');
    if (path === '/install-runtime/install-only.html') return notFound(request, env);
    if (PUBLIC_INSTALL_PATH.test(path)) {
      const destination = new URL('/app' + path, url);
      return new Response(null, { status: 302, headers: {
        Location: destination.href,
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Robots-Tag': 'noindex',
      } });
    }

    // The application's own paths, reachable from the root of the site.
    //
    // Auth is part of the application, not the website. Someone who bookmarked
    // /login or followed a link from elsewhere should land on the app's own
    // sign-in rather than the public 404, but the canonical location is under
    // /app/ - a redirect rather than a second copy, so there is exactly one
    // place a session is established from.
    //
    // The application's home is the same. `/home` is the application's home
    // route, and the public homepage has its own address, which is `/`. So
    // `/home` is redirected into the application rather than answered with a
    // second copy of the marketing page - which is what the catch-all below
    // did with it, because the public site keeps its homepage in a file
    // called home.html.
    const APP_ALIASES = {
      '/login': '/app/login',
      '/register': '/app/register',
      '/forgot': '/app/forgot',
      '/reset-password': '/app/reset-password',
      '/verify-email': '/app/verify-email',
      '/home': '/app/home',
      '/home/activities': '/app/home/activities',
    };
    // A trailing slash is the same path: `/home/` is `/home`.
    const clean = path.replace(/\/+$/, '').replace(/\.html$/i, '');
    if (clean === '/admin') return new Response(null, { status: 302, headers: {
      Location: new URL('/app/admin', url).href,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex',
    } });
    const alias = APP_ALIASES[clean] || (/^\/(?:reset-password|verify-email)\/[^/]+$/.test(path) ? '/app' + path : null);
    if (alias) {
      const destination = new URL(alias, request.url);
      destination.search = url.search;
      return Response.redirect(destination, 302);
    }

    // The origin also serves the Mobile module at the origin-root alias /mobile/
    // (serve-client.js registers it beside /app/mobile/). Here the root belongs to
    // the public website, so the alias is a redirect to the canonical mounted
    // location rather than a second copy of the document - one place the base and
    // the router agree, exactly as /app and /app/mobile are handled.
    if (path === '/mobile' || path.startsWith('/mobile/')) {
      const rest = path.slice('/mobile'.length).replace(/^\/+/, '');
      return redirect(request, url, '/app/mobile/' + rest);
    }

    // Public pages use clean addresses; the binding receives exact files.
    const publicRoutes = {
      '/': '/index.html',
      '/welcome': '/index.html',
      '/features': '/features.html',
      '/docs': '/docs.html',
      '/developers/docs': '/developers.html',
      '/download': '/download.html',
      '/about': '/about.html',
      '/support': '/support.html',
      '/security': '/security.html',
      '/status': '/status.html',
      '/privacy': '/privacy.html',
      '/terms': '/terms.html',
      '/instances-terms': '/instances-terms.html',
      '/trust-and-safety': '/trust-and-safety.html',
    };

    if (path.replace(/\/+$/, '') === '/support/tickets') return appShell(request, env, '/app/');
    const publicPath = publicRoutes[path.replace(/\/+$/, '') || '/'];
    if (publicPath) {
      const page = await env.ASSETS.fetch(new Request(new URL(publicPath, request.url), request));
      if (page.ok) return withPageMeta(request, page);
      return notFound(request, env);
    }

    if (['/app', '/app.html', '/app/index.html', '/app/client.html'].includes(path)) {
      return redirect(request, url, '/app/');
    }

    if (path === '/app/mobile' || path === '/app/mobile/index.html') {
      return redirect(request, url, '/app/mobile/');
    }

    if (path.startsWith('/app/')) {
      const entry = path.startsWith('/app/mobile/') ? '/app/mobile/' : '/app/';
      if (path === entry) return appShell(request, env, entry);
      const response = await env.ASSETS.fetch(request);
      if (response.ok) return withAppChunkCache(path, response);
      if (ASSET_PATH.test(path)) return notFound(request, env);
      return appShell(request, env, entry);
    }

    // Real files at the site root - stylesheets, scripts, images, favicons,
    // and any page not in the clean-route map above.
    //
    // This has to come BEFORE the 404 fallback. The fallback used to be
    // unconditional, so /css/site.css and /js/site.js were answered with
    // 404.html: the browser was handed HTML where it expected CSS and JS, so
    // the entire public site loaded unstyled and inert.
    const direct = await env.ASSETS.fetch(request);
    if (direct.ok) return withPageMeta(request, direct);

    // A page addressed without its extension.
    //
    // The clean-route map above is a hand-written list, and a hand-written
    // list is a list that goes stale: the site grew a page, the map did
    // not, and the page 404ed here while it worked on the origin. Every
    // page in the tree is a file with a name, so a path that is not a file
    // may still be a page - and the answer is to ask for the file.
    //
    // This is what makes the map above a convenience rather than a
    // requirement: a page that is not in it is still answered, and a page
    // that is in it is answered the same way.
    if (!ASSET_PATH.test(path) && path !== '/') {
      const page = await env.ASSETS.fetch(
        new Request(new URL(path.replace(/\/+$/, '') + '.html', request.url), request),
      );
      if (page.ok) return withPageMeta(request, page);
    }

    // The 404 page, with a 404 status. Fetching it plainly would hand back a
    // 200 carrying the not-found page, so a crawler or a client checking status
    // would read a missing path as a real one.
    return notFound(request, env);
  },
};