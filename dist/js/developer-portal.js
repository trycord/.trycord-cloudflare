(function () {
  'use strict';
  var links = document.querySelectorAll('[data-dev-api]');
  var api = window.TrycordApi;
  if (!links.length || !api || typeof api.apiBase !== 'function') return;
  api.apiBase().then(function (base) {
    var resolved;
    try { resolved = new URL(base || window.location.origin); }
    catch (error) { return; }
    if (!/^https?:$/.test(resolved.protocol) || resolved.username || resolved.password) return;
    Array.prototype.forEach.call(links, function (link) {
      var endpoint = link.getAttribute('data-dev-api');
      if (endpoint !== 'openapi.json' && endpoint !== 'scopes') return;
      link.href = new URL('/api/v1/' + endpoint, resolved.origin).href;
    });
  }).catch(function () {}); // Relative, same-origin links remain usable.
})();
