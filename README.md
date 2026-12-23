# .trycord-cloudflare

Deployment for the Trycord public site and web client on Cloudflare.

This repository contains **only the deployment**. The product source lives in
[trycord/.trycord](https://github.com/trycord/.trycord) and is fetched by the
build at a pinned ref, so there is exactly one copy of the source and this
repository cannot drift into carrying a stale fork of it.

## Contents

| Path | Purpose |
| --- | --- |
| `build.js` | Fetches the product source and builds `dist/`. The build's only implementation. |
| `verify-dist.js` | Asserts the built tree is deployable. Exits non-zero if it is not. |
| `build-pages.sh` | Thin wrapper that runs both, for the existing build entry point. |
| `wrangler.jsonc` | Cloudflare Worker + static assets configuration. |
| `cloudflare/worker.js` | The Worker: clean-URL routing into `dist/`. |
| `dist/` | The built deployment tree, committed so a deploy needs no build step. |

## Building

```bash
node build.js          # fetch the product source at TRYCORD_REF and build dist/
node verify-dist.js    # or: ./build-pages.sh, which runs both
```

Environment:

| Variable | Default | Purpose |
| --- | --- | --- |
| `TRYCORD_REPO` | `https://github.com/trycord/.trycord.git` | Product source. A local path also works. The build refuses to fetch this deployment's own repository. |
| `TRYCORD_REF` | Pinned product commit in `build.js` | Branch, tag or commit to build. Pin a SHA for a reproducible deploy. |
| `TRYCORD_DEPLOY_ORIGIN` | `https://api.trycord.dev` | Primary API origin. |
| `TRYCORD_BACKEND_URL` | `https://trycord-api.wispbyte.app` | Backup API origin. |

```bash
TRYCORD_REF=<sha> node build.js
```

The build clones into `.build/`, which is gitignored. The resolved commit is
printed so a deploy can be traced back to a source revision.

The default pin temporarily tracks the API-compatible product revision,
then applies the pinned Ember sign-in, client startup, and administration
changes. This keeps other product features at the compatible revision
until the production backends support the newer routes. The Mail view reads
its provider catalogue from the connected server and only offers guarded
provider test actions when supported. Service credentials and database
password rotation also require their backend capabilities. Building an explicitly different
`TRYCORD_REF` skips the patches and uses that complete revision.

## Deploying

```bash
./deploy.sh
```

`deploy.sh` builds the tree, proves it with both verifiers, and only then
publishes. `npx wrangler deploy` on its own publishes whatever is in
`dist/` without checking it, which is how a tree with a broken import in it
reached a deployment once.

`dist/` is committed, so `wrangler deploy` alone is enough. Rebuild and commit
`dist/` whenever the product source changes; nothing regenerates it implicitly.

The build and verifier reject local credentials, database files, and symlinks
in the publish tree. Put runtime credentials in the hosting environment, not
in the source, static assets, or `public-overrides/`.

## One frontend build, one API

The wrapper builds and serves the product repository's public pages and compiled
React app together. The Worker serves the app only from `dist/app/`, without
proxying old HTML or JavaScript from the API host. The site and app both use
`https://api.trycord.dev` first, with `https://trycord-api.wispbyte.app` as the
backup. Automatic mode checks health at app startup. Users can pin an endpoint
on the sign-in screen or under Connection settings. Sessions remain scoped to
their issuing origin; requests and credentials are not replayed on another
endpoint. Both API origins must allow the wrapper origin in CORS.

Self-hosters can continue to serve the site, app, and API on one domain directly
from the product repository. No wrapper or Cloudflare account is required.

## Deploy tree shape

```
dist/
  index.html          public site at the root (from welcome.html or home.html)
  *.html  css/  js/   public site pages
  assets/             brand images, republished from the WAC tree
  app/                the web client
    index.html  js/  css/  assets/  backend.json
```

Two details are easy to get wrong and are asserted by `verify-dist.js`:

- **`index.html` must exist at the root.** The public source has used both
  `welcome.html` and `home.html` for the homepage. The build accepts either and
  fails loudly if it finds neither, because a missing `index.html` takes the
  whole site root down rather than degrading one page.
- **`assets/` must exist at the root.** The public pages and the web client both
  reference `/assets/...` absolutely, the client lives under `dist/app/`, and
  the product repo keeps one copy of the brand images. `build.js` republishes
  them at the deployment root.

## Why the build is one file

`build-pages.sh` and `verify-dist.js` previously had separate bash and Node
implementations of the same copy steps. The two drifted, the verifier went on
reporting 34/36 while asserting a tree the build no longer produced, and a
brand image 404'd in production. The logic now lives once, in `build.js`, and
both entry points run it.

`verify-dist.js` also checks the web client's module graph: 172 static imports,
4 dynamic imports, and that every module is reachable from the `app.js` entry
either by import or by a `<script>` tag. A dangling import renders a blank app
with no other signal, and neither the build nor a Wrangler deploy would notice.

### Standalone Developer Portal

The Worker serves `/developers/` and `/developers/console/*` from the
independently built `portal-runtime/portal-only.html`. This intentionally
does not rebuild or load the main app or Activities bundles. The portal uses
the existing `/app/backend.json` setting and makes API calls directly to
that backend. Account-owned controls are shown only on supporting servers.

To update the isolated runtime, run `npm run build:portal` in the product
frontend and copy the output from `dist-portal/` into both `portal-runtime/`
and `dist/portal-runtime/`. Before publishing, run both verifiers.

## Independently published Observatory

The hosted admin-only performance console is served at
`/app/admin/observatory/` and `/app/mobile/admin/observatory/`. It appears under Infrastructure in the desktop operator tool rail, and as a native Performance row in the mobile overview, configuration, and diagnostics. Both entries require platform administrator access. The mobile entry returns to the mobile admin dashboard.
It reuses the product's actual AdminConfiguration, resource graphs, and
restart confirmation. The shared app/game chunks and pinned chat build
remain unchanged. Source revision: product
`5c53fe5c9378012ed0736953499a2312556ed1a9`.

The isolated runtime uses the explicitly selected instance (or the configured
primary in automatic mode); no automatic standby switching for operator
actions. It verifies platform administration before rendering and uses the
existing session scoped to that instance, with no token copies to query
parameters or other origins, no analytics, and no redirect-following API
requests. Changes are limited to the performance catalogue and audited
backend restart endpoint.

To reproduce: check out the exact product revision into a disposable
workspace, run frontend dependency installation, copy
`observatory-runtime-src/hosted-observatory`, `observatory-only.html`
and `vite.observatory.config.ts` into that checkout's frontend directory,
then run `npm exec vite build -- --config vite.observatory.config.ts`.
Copy only `dist-observatory/` into `observatory-runtime/`, preserving the
navigation-only `admin-entry.js`. The build configuration rejects game,
Activities, Aether, Three and unrelated shared adapters and emits a module
inventory. The normal wrapper build copies this isolated runtime and adds its
entry link to the current app documents. No frontend-only deployment starts
or updates the backend.
