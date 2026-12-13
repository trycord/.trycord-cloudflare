'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { checkPublishedTree, copyPublishedTree } = require('../publish-tree.js');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trycord-publish-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const src = path.join(dir, 'src');
  const out = path.join(dir, 'out');
  fs.mkdirSync(path.join(src, 'media'), { recursive: true });
  return { src, out };
}

test('copies ordinary assets and notices but skips non-public source roots', (t) => {
  const { src, out } = fixture(t);
  fs.mkdirSync(path.join(src, 'tests'));
  fs.writeFileSync(path.join(src, 'tests', 'fixture.txt'), 'test data');
  fs.writeFileSync(path.join(src, 'media', 'LICENSE.noble-curves'), 'notice');
  fs.writeFileSync(path.join(src, 'media', 'showcase.mp4'), 'media');
  copyPublishedTree(src, out, { skipRoot: new Set(['tests']) });
  assert.equal(fs.existsSync(path.join(out, 'tests')), false);
  assert.deepEqual(fs.readdirSync(path.join(out, 'media')).sort(), ['LICENSE.noble-curves', 'showcase.mp4']);
  checkPublishedTree(out);
});

for (const name of ['.env.production', 'backup.sqlite3-wal', 'signing.p12', '.dev.vars', 'credentials.json', 'AGENTS.md', 'kilo.jsonc', 'copilot-instructions.md']) {
  test('rejects ' + name + ' when nested below a published asset folder', (t) => {
    const { src, out } = fixture(t);
    fs.writeFileSync(path.join(src, 'media', name), 'fixture only');
    assert.throws(() => copyPublishedTree(src, out), /Refusing to publish/);
    assert.throws(() => checkPublishedTree(src), /Refusing to publish/);
  });
}

test('never follows a symlink during publication', { skip: process.platform === 'win32' }, (t) => {
  const { src, out } = fixture(t);
  fs.symlinkSync(path.join(src, 'missing-private-file'), path.join(src, 'media', 'apparently-public.txt'));
  assert.throws(() => copyPublishedTree(src, out), /Refusing to publish/);
});
