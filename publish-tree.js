'use strict';

const fs = require('node:fs');
const path = require('node:path');

const localName = /^(?:\.env(?:$|[._-])|\.dev\.vars(?:$|\.)|\.npmrc$|\.netrc$|\.npm$|\.git$|\.ssh$|\.aws$|\.codex$|\.wrangler$|\.build$|\.ds_store$|thumbs\.db$|node_modules$|credentials\.json$|id_(?:rsa|ed25519|ecdsa|dsa)$)/i;
const localExtension = /\.(?:env|key|pem|pfx|p12|jks|keystore|sqlite3?(?:-[a-z]+)?|db(?:-[a-z]+)?|log|bak|swp)$/i;
const toolConfig = /^(?:agents\.md|claude\.md|gemini\.md|copilot-instructions\.md|kilo\.jsonc|opencode\.jsonc?|\.(?:agents|claude|cursor|cursorrules|kilo|kilocode|windsurf|windsurfrules))$/i;

function assertEntry(entry, file) {
  if ((!entry.isFile() && !entry.isDirectory()) || localName.test(entry.name) ||
      localExtension.test(entry.name) || toolConfig.test(entry.name) || entry.name.endsWith('~')) {
    throw new Error('Refusing to publish local or unsupported file: ' + file);
  }
}

function visit(root, callback, options = {}, prefix = '') {
  for (const entry of fs.readdirSync(path.join(root, prefix), { withFileTypes: true })) {
    const file = path.join(prefix, entry.name);
    if (!prefix && options.skipRoot?.has(entry.name.toLowerCase())) continue;
    assertEntry(entry, file);
    callback(entry, file);
    if (entry.isDirectory()) visit(root, callback, options, file);
  }
}

function copyPublishedTree(src, dest, options) {
  visit(src, (entry, file) => {
    const to = path.join(dest, file);
    if (entry.isDirectory()) fs.mkdirSync(to, { recursive: true });
    else {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(path.join(src, file), to);
    }
  }, options);
}

function checkPublishedTree(root) {
  visit(root, () => {});
}

module.exports = { assertEntry, copyPublishedTree, checkPublishedTree };
