'use strict';

const fs = require('node:fs');

// The checked-in config uses full-line comments. Preserve strings and fail
// loudly if the config drifts to syntax this small reader cannot consume.
function readWranglerConfig(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\s*\/\/[^\r\n]*$/gm, ''));
}

function workerOwnsNavigation(mode) {
  if (mode === true) return true;
  if (!Array.isArray(mode) || mode[0] !== '/*') return false;
  const publicFile = /^!\/(?:assets|css|js|media)\/\*\.(?:jpg|jpeg|png|webp|gif|svg|ico|woff2|mp3|mp4|css|js)$/;
  return mode.slice(1).every(rule => typeof rule === 'string'
    && (publicFile.test(rule) || rule === '!/apple-touch-icon.png' || rule === '!/favicon.ico'));
}

module.exports = { readWranglerConfig, workerOwnsNavigation };
