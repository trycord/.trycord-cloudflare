'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

// The last three hosted bundles may still be open in a browser. Keep only
// hashed JavaScript/CSS, never last release's HTML, config, or public pages.
// Keep this bounded and rotate the references as releases age out.
const PREVIOUS = [
  'c996f8d85fdb7528fb6443e89839eb49d95ebef7',
  '814d1665e4669fa2a82f7b9c8145b4282369483d',
  '85dd216203868398287b329424ac1dc98dff7b63',
];
const chunk = /^[\w.-]+-[\w-]{8}\.(?:js|css)$/;
const assetPath = 'dist/app/assets/';
const manifestPath = 'dist/app/chunk-manifest.json';

function protectRollout(root, refs = PREVIOUS) {
  const dist = path.join(root, 'dist', 'app');
  const assets = path.join(dist, 'assets');
  if (!fs.existsSync(assets)) return 0;
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 8 * 1024 * 1024 });
  const currentManifest = path.join(dist, 'chunk-manifest.json');
  if (!fs.existsSync(currentManifest)) {
    const active = fs.readdirSync(assets, { withFileTypes: true })
      .filter(entry => entry.isFile() && chunk.test(entry.name)).map(entry => entry.name).sort();
    fs.writeFileSync(currentManifest, JSON.stringify(active) + '\n');
  }

  let retained = 0;
  for (const ref of refs) {
    if (!/^[a-f0-9]{40}$/.test(ref)) throw new Error('Invalid previous rollout commit.');
    try { git('cat-file', '-e', ref + '^{commit}'); }
    catch { git('fetch', '--depth=1', '--quiet', 'origin', ref); }
    let names;
    try {
      names = JSON.parse(git('show', ref + ':' + manifestPath).toString('utf8'));
      if (!Array.isArray(names)) throw new Error('Invalid chunk manifest');
    } catch {
      // The first deployments predate the manifest and kept no older chunks.
      names = git('ls-tree', '-r', '-z', '--name-only', ref, '--', assetPath)
        .toString('utf8').split('\0').filter(name => name.startsWith(assetPath)).map(name => name.slice(assetPath.length));
    }
    for (const name of names) {
      if (typeof name !== 'string' || !chunk.test(name)) continue;
      const to = path.join(assets, name);
      if (fs.existsSync(to)) continue;
      fs.writeFileSync(to, git('show', ref + ':' + assetPath + name));
      retained++;
    }
    const scripts = git('ls-tree', '-r', '-z', '--name-only', ref, '--', 'dist/js/')
      .toString('utf8').split('\0').filter(name => /^dist\/js\/(?:site|live-demos)\.[a-f0-9]{12}\.js$/.test(name));
    for (const script of scripts) {
      const to = path.join(root, script);
      if (fs.existsSync(to)) continue;
      fs.writeFileSync(to, git('show', ref + ':' + script));
    }
  }
  return retained;
}

module.exports = { protectRollout };
if (require.main === module) {
  console.log('Retained ' + protectRollout(__dirname) + ' chunks for open tabs.');
}
